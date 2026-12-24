import { randomUUID } from "node:crypto";
import { EXTRA, type Operation } from "./operations.js";

/** Where a call gets its access token. `renew` is called once when the server refuses it. */
export interface TokenSource {
  get(): Promise<string>;
  renew?(refused: string): void;
}

export interface Upload {
  name: string;
  type: string;
  bytes: Blob;
}

export interface CallOptions {
  signal?: AbortSignal | undefined;
  /** For an operation that takes one: the same key never does the same thing twice. */
  key?: string | undefined;
  /** The pages of a `multipart` body. */
  files?: Upload[] | undefined;
}

export type Answer =
  | { kind: "json"; value: unknown }
  | { kind: "file"; type: string; name: string | null; response: Response }
  | { kind: "empty" };

/** The server said no: its problem document (RFC 9457) in words an agent can act on. */
export class RefusedError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
    readonly problem: Record<string, unknown>,
    readonly retryAfter: string | null,
    /** The switchable feature the operation itself belongs to. */
    private readonly feature: string | null = null,
  ) {
    super(RefusedError.describe(operation, status, problem, retryAfter, feature));
  }

  /** The same, with the routes it names ("POST /v1/accounting/books") as operations. */
  inWords(words: (text: string) => string): string {
    const { detail, title, errors, ...more } = this.problem;
    const say = (value: unknown) => (typeof value === "string" ? words(value) : value);
    const problem = {
      ...more,
      ...(detail !== undefined && { detail: say(detail) }),
      ...(title !== undefined && { title: say(title) }),
      ...(errors !== undefined && {
        errors: Array.isArray(errors) ? errors.map((e) => ({ ...e, message: say(e?.message) })) : errors,
      }),
    };
    return RefusedError.describe(this.operation, this.status, problem, this.retryAfter, this.feature);
  }

  private static describe(
    id: string,
    status: number,
    problem: Record<string, unknown>,
    retryAfter: string | null,
    feature: string | null,
  ): string {
    const { type, title, detail, status: _, errors, ...more } = problem;
    const code = typeof type === "string" ? type.split("/").pop() : undefined;
    const lines = [
      `${id} was refused (${status}${code ? ` ${code}` : ""}): ${detail ?? title ?? "no reason given"}`,
    ];
    if (Array.isArray(errors))
      for (const e of errors as { path?: string; message?: string }[])
        lines.push(`- ${e.path}: ${e.message}`);
    // What stands in the way: the totals now, the conflicting record, the scope that is missing.
    if (Object.keys(more).length) lines.push(JSON.stringify(more).slice(0, 4000));
    if (status === 403 && problem.requiredScope)
      lines.push(
        "The person you act for may not do this. An administrator can change what their account allows.",
      );
    if (code === "company-closed")
      lines.push("Tell the person, and don't try again until they say that the account is back on.");
    if (code === "feature-off")
      lines.push(
        problem.feature === feature
          ? "The company has switched this off for everyone, so it is not about what your person may do. Tell them, and don't try again unless they say that it is back on."
          : `Only a part of this belongs to ${String(problem.feature).replaceAll("_", " ")}, which the company has switched off for everyone. Nothing was saved. Leave that part out, such as a scale ticket's fee or a terminal's paySchedule, tell the person, and send the rest again.`,
      );
    if (retryAfter) lines.push(`Try again after ${retryAfter} seconds.`);
    return lines.join("\n");
  }
}

/** No answer came. For a change that means nobody knows whether it happened. */
export class NoAnswerError extends Error {
  constructor(operation: Operation, key: string | undefined, cause: unknown) {
    super(
      operation.risk === "read"
        ? `OllieFMS did not answer ${operation.id}. Try again shortly.`
        : key
          ? `OllieFMS did not answer ${operation.id}, so it may or may not have happened. Repeat the same call with "${EXTRA.key}": "${key}": it is then done once at most.`
          : operation.submission
            ? `OllieFMS did not answer ${operation.id}, so it may or may not have been saved. Repeat exactly the same call, times included: it is then saved once at most.`
            : `OllieFMS did not answer ${operation.id}, so it may or may not have happened. Read the record before trying again.`,
      { cause },
    );
  }
}

const TRANSIENT = new Set([502, 503, 504]);
const IN_PROGRESS = "https://olliefms.org/problems/idempotency-in-progress";
const ATTEMPTS = 3;
const TIMEOUT_MS = 60_000;
export const UPLOAD_TIMEOUT_MS = 300_000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** An answer that doesn't say whether the thing was done. */
class UnsettledError extends Error {
  constructor(
    message: string,
    readonly wait: number,
  ) {
    super(message);
  }
}

/** Calls the server's operations with a caller's own token. */
export class Api {
  constructor(
    readonly baseUrl: string,
    private readonly fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args),
  ) {}

  /** The address of an operation with these inputs. */
  static address(operation: Operation, input: Record<string, unknown>): string {
    const path = operation.path.replace(/\{(\w+)\}/g, (_, name: string) => {
      const value = String(input[name] ?? "");
      // A URL resolves dots, so ".." would reach another operation.
      if (/^\.{0,2}$/.test(value)) throw new TypeError(`"${value}" can't be a ${name}`);
      return encodeURIComponent(value);
    });
    const query = new URLSearchParams();
    for (const name of operation.queryParams) {
      const value = input[name];
      if (value === undefined || value === null) continue;
      query.set(name, Array.isArray(value) ? value.join(",") : String(value));
    }
    return query.size ? `${path}?${query}` : path;
  }

  async call(
    operation: Operation,
    input: Record<string, unknown>,
    token: TokenSource,
    options: CallOptions = {},
  ): Promise<Answer> {
    const url = this.baseUrl + Api.address(operation, input);
    const key = operation.repeatable ? (options.key ?? randomUUID()) : undefined;
    const safe = operation.risk === "read" || operation.submission || key !== undefined;
    const signals = [AbortSignal.timeout(options.files ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS)];
    if (options.signal) signals.push(options.signal);
    const signal = AbortSignal.any(signals);

    let renewed = false;
    for (let attempt = 1; ; attempt++) {
      const access = await token.get();
      const headers = new Headers({
        accept: "application/json, application/problem+json, */*;q=0.5",
        authorization: `Bearer ${access}`,
      });
      if (key) headers.set("idempotency-key", key);
      const body = requestBody(operation, input, headers, options.files);
      let response: Response;
      try {
        response = await this.fetch(url, {
          method: operation.method,
          headers,
          body,
          signal,
          redirect: "error",
        });
        if (response.status === 401 && token.renew && !renewed) {
          renewed = true;
          await response.body?.cancel();
          token.renew(access);
          continue;
        }
        if (!response.ok) {
          const refused = await refusal(operation, response);
          // Neither is a no: a proxy lost the answer, or the first try is still running under this key.
          const running = refused.problem.type === IN_PROGRESS;
          if (
            TRANSIENT.has(response.status) ||
            running ||
            (response.status >= 500 && operation.risk !== "read")
          )
            throw new UnsettledError(refused.message, running ? 1_000 : 250);
          throw refused;
        }
        return await readAnswer(operation, response);
      } catch (error) {
        if (error instanceof RefusedError) throw error;
        if (options.signal?.aborted) throw options.signal.reason;
        if (safe && attempt < ATTEMPTS && !signal.aborted) {
          await sleep((error instanceof UnsettledError ? error.wait : 250) * attempt);
          continue;
        }
        throw new NoAnswerError(operation, key, error);
      }
    }
  }
}

function requestBody(
  operation: Operation,
  input: Record<string, unknown>,
  headers: Headers,
  files: Upload[] | undefined,
): BodyInit | null {
  if (operation.body === "none") return null;
  if (operation.body === "file") {
    if (input[EXTRA.file] === undefined) return null;
    const bytes = Buffer.from(String(input[EXTRA.file]), "base64");
    headers.set("content-type", sniff(bytes) ?? operation.fileTypes[0] ?? "application/octet-stream");
    return bytes;
  }
  const fields =
    operation.bodyFields === null
      ? input.body
      : Object.fromEntries(
          operation.bodyFields.filter((f) => input[f] !== undefined).map((f) => [f, input[f]]),
        );
  if (operation.body === "multipart") {
    const form = new FormData();
    form.append("metadata", JSON.stringify(fields));
    for (const file of files ?? [])
      form.append("page", new File([file.bytes], file.name, { type: file.type }));
    return form;
  }
  if (fields === undefined || (!operation.bodyRequired && Object.keys(fields as object).length === 0))
    return null;
  headers.set("content-type", "application/json");
  return JSON.stringify(fields);
}

/** An image or PDF's media type, by its first bytes. */
export function sniff(bytes: Uint8Array): string | null {
  const head = Buffer.from(bytes.subarray(0, 16));
  if (head.subarray(0, 4).toString("latin1") === "%PDF") return "application/pdf";
  if (head[0] === 0xff && head[1] === 0xd8) return "image/jpeg";
  if (head.subarray(1, 4).toString("latin1") === "PNG") return "image/png";
  if (head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (/^(II\*\0|MM\0\*)/.test(head.subarray(0, 4).toString("latin1"))) return "image/tiff";
  if (/^ftyp(hei|hev|mif)/.test(head.subarray(4, 12).toString("latin1"))) return "image/heic";
  return null;
}

async function refusal({ id, feature }: Operation, response: Response): Promise<RefusedError> {
  const text = await response.text().catch(() => "");
  let problem: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      problem = parsed as Record<string, unknown>;
  } catch {
    // Not the API's own answer: a proxy's page, which says nothing an agent can use.
  }
  return new RefusedError(id, response.status, problem, response.headers.get("retry-after"), feature);
}

async function readAnswer(operation: Operation, response: Response): Promise<Answer> {
  if (operation.answer === "file") {
    const name = /filename="?([^";]+)"?/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? null;
    const type = (response.headers.get("content-type") ?? "application/octet-stream").split(";")[0] ?? "";
    return { kind: "file", type: type.trim().toLowerCase(), name, response };
  }
  const text = response.status === 204 ? "" : await response.text();
  return text ? { kind: "json", value: JSON.parse(text) } : { kind: "empty" };
}
