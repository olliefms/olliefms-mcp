import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from "node:crypto";
import type { Api, Upload } from "./api.js";
import { RefusedError } from "./api.js";
import { type Caller, type Identities, NotServedError, UnauthenticatedError } from "./identity.js";
import type { Operation } from "./operations.js";

/** Something a link does once somebody opens it, with the access of the person it was made for. */
interface Ticket {
  /** Whose link it is. */
  owner: string;
  until: number;
  token: string;
  operation: string;
  input: Record<string, unknown>;
  /** Part of an upload's own key, so sending the same form twice files one document. */
  key: string;
}
type Opened = Pick<Ticket, "input" | "key"> & { caller: Caller; operation: Operation };

const LIFE_MS = 15 * 60_000;
const ASK_MS = 15_000;
const END_MS = 2_000;
/** What OllieFMS keeps for one link. */
const SEALED_MAX = 64 * 1024;
const PER_OWNER = 200;
const TOTAL = 20_000;
const SECRET = /^[\w-]{32}$/;
// Each is held in memory while it is passed on.
const UPLOADS_MAX = 8;
let uploads = 0;

/** Two things worked out from a link's secret: neither gives away the other, nor the secret. */
const derive = (secret: string, what: "name" | "key") =>
  Buffer.from(hkdfSync("sha256", secret, "", `olliefms-mcp file link ${what}`, 32));
const nameOf = (secret: string) => derive(secret, "name").toString("base64url");

function seal(secret: string, ticket: Ticket): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derive(secret, "key"), iv);
  const text = Buffer.concat([cipher.update(JSON.stringify(ticket), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64url");
}

function unseal(secret: string, sealed: string): Ticket | null {
  const bytes = Buffer.from(sealed, "base64url");
  try {
    const open = createDecipheriv("aes-256-gcm", derive(secret, "key"), bytes.subarray(0, 12), {
      authTagLength: 16,
    });
    open.setAuthTag(bytes.subarray(12, 28));
    return JSON.parse(Buffer.concat([open.update(bytes.subarray(28)), open.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

export interface LinkSources {
  /** Where links are, for whoever opens one. */
  url: string;
  /** Where OllieFMS is, for this server. */
  server: string;
  identities: Pick<Identities, "of">;
  operation(id: string): Promise<Operation | undefined>;
  now?: () => number;
  fetch?: typeof globalThis.fetch;
  /** Less than all there is room for where companies share it, so that one can't take it from the others. */
  uploadsMax?: number | undefined;
}

/**
 * Links for files too big, or of a kind, to go through a conversation. A link is a random secret. What it stands for,
 * the access behind it included, is kept by OllieFMS, encrypted with that secret, so that any copy of this server can
 * open it and OllieFMS can't. It ends with the access token it was made with.
 */
export class FileLinks {
  /** For an OllieFMS from before it kept links. */
  private readonly own = new Map<string, Ticket>();
  /** Links something is being uploaded through here. */
  readonly uploading = new Set<string>();
  readonly uploadsMax: number;
  private readonly now: () => number;
  private readonly fetch: typeof globalThis.fetch;

  constructor(private readonly from: LinkSources) {
    this.uploadsMax = from.uploadsMax ?? UPLOADS_MAX;
    this.now = from.now ?? Date.now;
    this.fetch = from.fetch ?? ((...args) => globalThis.fetch(...args));
  }

  async make(
    caller: Caller,
    operation: Operation,
    input: Record<string, unknown>,
  ): Promise<{ url: string; until: string }> {
    const secret = randomBytes(24).toString("base64url");
    const ticket: Ticket = {
      owner: caller.id,
      until: Math.min(this.now() + LIFE_MS, caller.expiresAt),
      token: await caller.token.get(),
      operation: operation.id,
      input,
      key: randomBytes(16).toString("hex"),
    };
    const sealed = seal(secret, ticket);
    if (sealed.length > SEALED_MAX)
      throw new Error("That is too much to keep with a link. Nothing was done: ask for less at once.");
    const answer = await this.ask("PUT", secret, ticket.token, { sealed });
    let until = ticket.until;
    if (answer.status === 404) this.keep(secret, ticket);
    else if (answer.ok)
      until = Math.min(until, Date.parse(((await answer.json()) as { expiresAt: string }).expiresAt));
    else {
      const { detail } = (await answer.json().catch(() => ({}))) as { detail?: string };
      throw new Error(
        `OllieFMS made no link for the file (${answer.status}): ${detail ?? "try again shortly"}`,
      );
    }
    return { url: `${this.from.url}/${secret}`, until: new Date(until).toISOString() };
  }

  /** What a link stands for, as far as its person may still do it. Null when it has ended. */
  async find(secret: string): Promise<Opened | null> {
    if (!SECRET.test(secret)) return null;
    const ticket = this.own.get(secret) ?? (await this.fetched(secret));
    if (!ticket || ticket.until <= this.now()) return null;
    const operation = await this.from.operation(ticket.operation);
    if (!operation) return null;
    try {
      const caller = await this.from.identities.of(ticket.token);
      return caller.id === ticket.owner ? { caller, operation, input: ticket.input, key: ticket.key } : null;
    } catch (error) {
      if (error instanceof UnauthenticatedError || error instanceof NotServedError) return null;
      throw error;
    }
  }

  /** It ends by itself soon, so nothing depends on this. */
  async end(secret: string, caller: Caller): Promise<void> {
    if (this.own.delete(secret)) return;
    // Somebody is waiting to hear that their file is there.
    await this.ask("DELETE", secret, await caller.token.get(), undefined, END_MS).catch(() => {});
  }

  private async fetched(secret: string): Promise<Ticket | null> {
    const answer = await this.ask("GET", secret);
    if (answer.ok) return unseal(secret, ((await answer.json()) as { sealed: string }).sealed);
    await answer.body?.cancel();
    if (answer.status >= 500 || answer.status === 429) throw new Error(`OllieFMS answered ${answer.status}`);
    return null;
  }

  /** Each can be sent twice and does the same. */
  private async ask(
    method: string,
    secret: string,
    token?: string,
    body?: object,
    ms = ASK_MS,
  ): Promise<Response> {
    const signal = AbortSignal.timeout(ms);
    for (let left = 1; ; left--) {
      try {
        const answer = await this.fetch(`${this.from.server}/v1/agent-links/${nameOf(secret)}`, {
          method,
          headers: {
            accept: "application/json, application/problem+json",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...(body ? { "content-type": "application/json" } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
          signal,
          redirect: "error",
        });
        if (answer.status < 502 || !left) return answer;
        await answer.body?.cancel();
      } catch (error) {
        if (!left) throw new Error("OllieFMS did not answer. Try again shortly.", { cause: error });
      }
    }
  }

  private keep(secret: string, ticket: Ticket): void {
    for (const [id, { until }] of this.own) if (until <= this.now()) this.own.delete(id);
    const theirs = [...this.own].filter(([, t]) => t.owner === ticket.owner);
    if (theirs.length >= PER_OWNER) this.own.delete(theirs[0]?.[0] as string);
    if (this.own.size >= TOTAL) throw new Error("Too many file links are open. Try again in a few minutes.");
    this.own.set(secret, ticket);
  }
}

const PAGE_HEADERS = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy":
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const html = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(status: number, title: string, body: string): Response {
  const markup = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${html(title)}</title>
<style>:root{color-scheme:light dark}body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:2rem auto;padding:0 1rem}
h1{font-size:1.25rem}input,button{font:inherit;min-height:2.75rem}button{padding:0 1.25rem}</style>
<h1>${html(title)}</h1>${body}</html>`;
  return new Response(markup, {
    status,
    headers: { ...PAGE_HEADERS, "content-type": "text/html; charset=utf-8" },
  });
}

const away = (request: Request) =>
  say(request, 502, "OllieFMS did not answer", "Try the link again in a moment.");

const wantsPage = (request: Request) => (request.headers.get("accept") ?? "").includes("text/html");

function say(request: Request, status: number, title: string, detail: string, extra: object = {}): Response {
  if (wantsPage(request)) return page(status, title, `<p>${html(detail)}</p>`);
  return Response.json({ message: `${title}. ${detail}`, ...extra }, { status, headers: PAGE_HEADERS });
}

/** Answers a link: a download, or the page and the form that take an upload. */
export async function serveLink(
  request: Request,
  id: string,
  links: FileLinks,
  api: Api,
  maxBytes: number,
): Promise<Response> {
  const ticket = await links.find(id).catch(() => undefined);
  if (ticket === undefined) return away(request);
  if (!ticket)
    return say(
      request,
      404,
      "This link has ended",
      "Links last a few minutes. Ask your assistant for a new one.",
    );
  const { caller, operation, input } = ticket;
  const upload = operation.body === "multipart";

  if (request.method === "GET" && upload)
    return page(
      200,
      "Add a document to OllieFMS",
      `<p>As ${html(caller.name)}. Choose a PDF, or a photo of each page in order.</p>
<form method="post" enctype="multipart/form-data"><p><input type="file" name="page" multiple required
accept="application/pdf,image/jpeg,image/png,image/heic,image/webp,image/tiff" aria-label="Pages"></p>
<p><button>Upload</button></p></form>`,
    );

  try {
    if (request.method === "GET") {
      const answer = await api.call(operation, input, caller.token, { signal: request.signal });
      if (answer.kind !== "file") throw new Error(`${operation.id} gave no file`);
      return new Response(answer.response.body, {
        headers: {
          ...PAGE_HEADERS,
          "content-security-policy": "sandbox; default-src 'none'",
          "content-type": answer.type,
          // Always saved, never shown as a page of this address.
          "content-disposition": `attachment; filename="${(answer.name ?? "file").replace(/[^\w.() -]/g, "_")}"`,
        },
      });
    }
    if (request.method !== "POST" || !upload)
      return new Response(null, { status: 405, headers: { allow: upload ? "GET, POST" : "GET" } });

    const length = Number(request.headers.get("content-length"));
    // Read into memory whole, so its size has to be known first.
    if (!length) return say(request, 411, "Nothing arrived", "Send the file with its length.");
    if (length > maxBytes)
      return say(
        request,
        413,
        "The file is too big",
        `Up to ${Math.floor(maxBytes / 1024 / 1024)} MB at a time.`,
      );
    if (links.uploading.has(id))
      return say(request, 409, "An upload is running", "Wait for the first one to finish.");
    if (uploads >= UPLOADS_MAX || links.uploading.size >= links.uploadsMax)
      return say(request, 503, "Too many uploads at once", "Try again in a minute.");
    uploads += 1;
    links.uploading.add(id);
    try {
      return await takeUpload(request, id, ticket, links, api);
    } finally {
      uploads -= 1;
      links.uploading.delete(id);
    }
  } catch (error) {
    if (error instanceof RefusedError) {
      const { detail: said, title, errors } = error.problem;
      const fields = Array.isArray(errors) ? errors.map((e) => `${e?.path}: ${e?.message}`).join("; ") : "";
      const detail = [said ?? title ?? "OllieFMS refused it", fields].filter(Boolean).join(". ");
      return say(request, error.status, upload ? "It was not added" : "The file can't be opened", detail);
    }
    return away(request);
  }
}

async function takeUpload(
  request: Request,
  id: string,
  { caller, operation, input, key }: Opened,
  links: FileLinks,
  api: Api,
): Promise<Response> {
  const form = await request.formData().catch(() => null);
  if (!form)
    return say(request, 400, "The upload can't be read", "Send it as a form, with each page as `page`.");
  const files: Upload[] = [];
  for (const value of form.getAll("page"))
    if (typeof value !== "string" && value.size)
      files.push({ name: value.name, type: value.type, bytes: value });
  if (!files.length) return say(request, 400, "No file was chosen", "Go back and choose one.");
  // The same pages again are the same document, whichever copies of this server they reach. Other pages are another:
  // OllieFMS would answer them with the first one's, and nobody would hear that they were lost.
  const pages = createHash("sha256").update(key);
  for (const { bytes } of files)
    pages.update(
      createHash("sha256")
        .update(new Uint8Array(await bytes.arrayBuffer()))
        .digest(),
    );
  const answer = await api.call(operation, input, caller.token, { files, key: pages.digest("hex") });
  await links.end(id, caller);
  const made = answer.kind === "json" ? (answer.value as { id?: string }) : {};
  return say(request, 201, "Uploaded", "You can close this page and tell your assistant it is there.", {
    id: made.id,
  });
}
