import { randomBytes } from "node:crypto";
import type { Api, Upload } from "./api.js";
import { RefusedError } from "./api.js";
import type { Caller } from "./identity.js";
import type { Operation } from "./operations.js";

/** Something a link does once somebody opens it, with the access of the person it was made for. */
interface Ticket {
  owner: string;
  until: number;
  caller: Caller;
  operation: Operation;
  input: Record<string, unknown>;
  /** An upload's own key, so sending the form twice files one document. */
  key: string;
  uploading: boolean;
}

const LIFE_MS = 15 * 60_000;
const PER_OWNER = 200;
const TOTAL = 20_000;
// Each is held in memory while it is passed on.
const UPLOADS_MAX = 8;
let uploads = 0;

/**
 * Links for files too big, or of a kind, to go through a conversation. A link holds nothing but a random name:
 * the access behind it stays here, and ends with the access token it was made with.
 */
export class FileLinks {
  private readonly tickets = new Map<string, Ticket>();
  /** Uploads running now. */
  uploads = 0;

  constructor(
    private readonly baseUrl: string,
    private readonly now: () => number = Date.now,
    /** Less than all there is room for where companies share it, so that one can't take it from the others. */
    readonly uploadsMax = UPLOADS_MAX,
  ) {}

  make(caller: Caller, operation: Operation, input: Record<string, unknown>): { url: string; until: string } {
    this.sweep();
    const owner = `${caller.id} ${caller.client}`;
    const own = [...this.tickets].filter(([, t]) => t.owner === owner);
    if (own.length >= PER_OWNER) this.tickets.delete(own[0]?.[0] as string);
    if (this.tickets.size >= TOTAL)
      throw new Error("Too many file links are open. Try again in a few minutes.");
    const id = randomBytes(24).toString("base64url");
    const until = Math.min(this.now() + LIFE_MS, caller.expiresAt);
    this.tickets.set(id, {
      owner,
      until,
      caller,
      operation,
      input,
      key: randomBytes(16).toString("hex"),
      uploading: false,
    });
    return { url: `${this.baseUrl}/${id}`, until: new Date(until).toISOString() };
  }

  find(id: string): Ticket | null {
    const ticket = this.tickets.get(id);
    return ticket && ticket.until > this.now() ? ticket : null;
  }

  end(id: string): void {
    this.tickets.delete(id);
  }

  private sweep(): void {
    for (const [id, ticket] of this.tickets) if (ticket.until <= this.now()) this.tickets.delete(id);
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
  const ticket = links.find(id);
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
    if (ticket.uploading)
      return say(request, 409, "An upload is running", "Wait for the first one to finish.");
    if (uploads >= UPLOADS_MAX || links.uploads >= links.uploadsMax)
      return say(request, 503, "Too many uploads at once", "Try again in a minute.");
    uploads += 1;
    links.uploads += 1;
    ticket.uploading = true;
    try {
      return await takeUpload(request, id, ticket, links, api);
    } finally {
      uploads -= 1;
      links.uploads -= 1;
      ticket.uploading = false;
    }
  } catch (error) {
    if (error instanceof RefusedError) {
      const { detail: said, title, errors } = error.problem;
      const fields = Array.isArray(errors) ? errors.map((e) => `${e?.path}: ${e?.message}`).join("; ") : "";
      const detail = [said ?? title ?? "OllieFMS refused it", fields].filter(Boolean).join(". ");
      return say(request, error.status, upload ? "It was not added" : "The file can't be opened", detail);
    }
    return say(request, 502, "OllieFMS did not answer", "Try the link again in a moment.");
  }
}

async function takeUpload(
  request: Request,
  id: string,
  { caller, operation, input, key }: Ticket,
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
  const answer = await api.call(operation, input, caller.token, { files, key });
  links.end(id);
  const made = answer.kind === "json" ? (answer.value as { id?: string }) : {};
  return say(request, 201, "Uploaded", "You can close this page and tell your assistant it is there.", {
    id: made.id,
  });
}
