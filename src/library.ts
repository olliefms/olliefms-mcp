import { Catalog, type OpenApi } from "./operations.js";

/** What this server knows of the OllieFMS it stands beside: its operations, and its own guide to them. */
export interface Knowledge {
  catalog: Catalog;
  version: string;
  /** The guide's chapters, by title. */
  guide: ReadonlyMap<string, string>;
}

const FRESH_MS = 10 * 60_000;
const RETRY_MS = 15_000;

export function chapters(text: string): Map<string, string> {
  const parts = text.split(/^## /m).slice(1);
  return new Map(
    parts.map((part) => {
      const [title = "", ...rest] = part.split("\n");
      return [title.trim(), rest.join("\n").trim()];
    }),
  );
}

/**
 * Read from the running server, so what an agent is offered always matches it: an operation added by an upgrade
 * is there without a new release of this one.
 */
export class Library {
  private held: Knowledge | null = null;
  private until = 0;
  private reading: Promise<Knowledge> | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly options: { credentials: boolean },
    private readonly fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  /** What is known now. Reads it again in the background when it is getting old. */
  async open(): Promise<Knowledge> {
    if (this.held && this.until > this.now()) return this.held;
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    if (!this.held) return this.reading;
    this.reading.catch(() => {});
    return this.held;
  }

  private async read(): Promise<Knowledge> {
    // A server that is down is asked again soon, not by every call meanwhile.
    this.until = this.now() + RETRY_MS;
    const get = async (path: string) => {
      const response = await this.fetch(this.baseUrl + path, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`OllieFMS answered ${response.status} for ${path}`);
      return response;
    };
    const [doc, guide] = await Promise.all([
      get("/openapi.json").then((r) => r.json() as Promise<OpenApi & { info?: { version?: string } }>),
      get("/llms.txt").then((r) => r.text()),
    ]);
    this.held = {
      catalog: new Catalog(doc, this.options),
      version: doc.info?.version ?? "unknown",
      guide: chapters(guide),
    };
    this.until = this.now() + FRESH_MS;
    return this.held;
  }
}
