import { createHash } from "node:crypto";
import { Catalog, type OpenApi } from "./operations.js";
import { wordsFor } from "./words.js";

/** What this server knows of the OllieFMS it stands beside: its operations, and its own guide to them. */
export interface Knowledge {
  catalog: Catalog;
  version: string;
  /** The guide's chapters, by title. */
  guide: ReadonlyMap<string, string>;
}

const FRESH_MS = 10 * 60_000;
const RETRY_MS = 15_000;
const PATIENCE_MS = 5_000;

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
 * What was made of a server's documents, kept once for all the companies whose server gives the very same ones. The
 * documents are public and name no company; everything else is kept for each company by itself.
 */
export class Editions {
  private readonly held = new Map<string, WeakRef<Knowledge>>();

  of(documents: string[], make: () => Knowledge): Knowledge {
    const key = createHash("sha256").update(JSON.stringify(documents)).digest("base64url");
    const known = this.held.get(key)?.deref();
    if (known) return known;
    for (const [k, ref] of this.held) if (!ref.deref()) this.held.delete(k);
    const made = make();
    this.held.set(key, new WeakRef(made));
    return made;
  }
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
    private readonly options: { credentials: boolean; streams?: boolean },
    private readonly fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args),
    private readonly now: () => number = Date.now,
    private readonly editions = new Editions(),
  ) {}

  /**
   * What is known now. Reads it again in the background when it is getting old. A server without streams may be
   * stopped between requests, and what it does in the background with it, so there the request waits a little.
   */
  async open(): Promise<Knowledge> {
    if (this.held && this.until > this.now()) return this.held;
    this.reading ??= this.read().finally(() => {
      this.reading = null;
    });
    if (!this.held) return this.reading;
    const held = this.held;
    const read = this.reading.catch(() => held);
    if (this.options.streams !== false) return held;
    let timer: NodeJS.Timeout | undefined;
    const enough = new Promise<Knowledge>((resolve) => {
      timer = setTimeout(resolve, PATIENCE_MS, held);
    });
    return Promise.race([read, enough]).finally(() => clearTimeout(timer));
  }

  private async read(): Promise<Knowledge> {
    // A server that is down is asked again soon, not by every call meanwhile.
    this.until = this.now() + RETRY_MS;
    const get = async (path: string) => {
      const response = await this.fetch(this.baseUrl + path, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`OllieFMS answered ${response.status} for ${path}`);
      return response.text();
    };
    const [api, guide] = await Promise.all([get("/openapi.json"), get("/llms.txt")]);
    this.held = this.editions.of([api, guide], () => {
      const doc = JSON.parse(api) as OpenApi & { info?: { version?: string } };
      return {
        catalog: new Catalog(doc, this.options),
        version: doc.info?.version ?? "unknown",
        guide: chapters(wordsFor(doc).guide(guide)),
      };
    });
    this.until = this.now() + FRESH_MS;
    return this.held;
  }
}
