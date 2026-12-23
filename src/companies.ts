import type { IncomingMessage, ServerResponse } from "node:http";
import { type Address, addressAt, type Config } from "./config.js";
import { Editions } from "./library.js";
import { RESOURCE_METADATA } from "./sign-in.js";
import { openSite, type Site } from "./site.js";
import type { SkillShelf } from "./skills.js";

const IDLE_MS = 60 * 60_000;
const SWEEP_MS = 5 * 60_000;
// Short, so that a company made a moment ago is soon found.
const REFUSED_MS = 15_000;
const TROUBLE_MS = 3_000;
const REFUSED_MAX = 10_000;
// Anybody can ask for any name, and each new one is a question to OllieFMS.
const OPENING_MAX = 50;
const ASK_MS = 8_000;
// Half of what there is room for.
const UPLOADS_EACH = 4;

/** Why there is nothing for a request here, in words for whoever set the address up. */
class NotHere extends Error {
  constructor(
    readonly status: 403 | 404 | 503,
    message: string,
  ) {
    super(message);
  }
}
type Open = { site: Site; active: number; used: number };

/**
 * One MCP server for many companies, each at an address of its own. A company gets a site to itself, so nothing kept
 * for one can reach another, and it opens only once OllieFMS says that the address is its own: until then no token
 * or anything else from a request is sent there.
 */
export class Companies implements Site {
  private readonly open = new Map<string, Open>();
  private readonly opening = new Map<string, Promise<Open>>();
  private readonly refused = new Map<string, { until: number; error: NotHere }>();
  private readonly editions = new Editions();
  private readonly sweeper = setInterval(() => this.sweep(), SWEEP_MS).unref();
  private closed = false;
  private warned = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly config: Config,
    private readonly shelf: SkillShelf,
    private readonly log: (line: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Only Host: whatever a proxy adds beside it, a caller can add too.
    const address = addressAt(this.config, req.headers.host);
    let company: Open;
    try {
      if (!address) throw new NotHere(404, "There is no OllieFMS at this address");
      company = this.open.get(address.url) ?? (await this.find(address));
    } catch (error) {
      if (!(error instanceof NotHere)) throw error;
      res.writeHead(error.status, {
        "content-type": "text/plain; charset=utf-8",
        ...(error.status === 503 ? { "retry-after": "5" } : {}),
      });
      return void res.end(error.message);
    }
    company.active += 1;
    company.used = this.now();
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      company.active -= 1;
      company.used = this.now();
    };
    res.once("close", done);
    // Its caller may have gone while the company was looked for.
    if (res.destroyed) return done();
    await company.site.handle(req, res);
  }

  /** Forgets companies nobody has asked for in an hour. What a link or a subscription needs has ended by then. */
  sweep(): void {
    const now = this.now();
    for (const [url, company] of this.open)
      if (!company.active && company.used + IDLE_MS <= now) {
        this.open.delete(url);
        company.site.close().catch((error) => this.log(`${url}: ${error}`));
      }
    for (const [url, { until }] of this.refused) if (until <= now) this.refused.delete(url);
  }

  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.sweeper);
    await Promise.all([...this.open.values()].map(({ site }) => site.close()));
  }

  private find(address: Address): Promise<Open> {
    const { url } = address;
    const known = this.refused.get(url);
    if (known && known.until > this.now()) throw known.error;
    const already = this.opening.get(url);
    if (already) return already;
    if (this.opening.size >= OPENING_MAX) throw new NotHere(503, "Too busy: try again in a moment");
    const opening = this.check(address)
      .then(
        () => {
          if (this.closed) throw new NotHere(503, "This server is stopping");
          const site = openSite({ ...this.config, ...address }, this.shelf, (l) => this.log(`${url}: ${l}`), {
            editions: this.editions,
            uploadsMax: UPLOADS_EACH,
          });
          const company = { site, active: 0, used: this.now() };
          this.open.set(url, company);
          return company;
        },
        (error) => {
          this.refused.delete(url);
          if (this.refused.size >= REFUSED_MAX)
            this.refused.delete(this.refused.keys().next().value as string);
          const wait = error.status === 503 ? TROUBLE_MS : REFUSED_MS;
          this.refused.set(url, { until: this.now() + wait, error });
          throw error;
        },
      )
      .finally(() => this.opening.delete(url));
    this.opening.set(url, opening);
    return opening;
  }

  /** Whether OllieFMS answers at this address and knows itself by it. */
  private async check({ url, internalUrl }: Address): Promise<void> {
    const nobody = new NotHere(404, "There is no OllieFMS at this address");
    let response: Response;
    let said: string;
    try {
      response = await fetch(internalUrl + RESOURCE_METADATA, {
        signal: AbortSignal.timeout(ASK_MS),
        redirect: "manual",
      });
      said = await response.text();
    } catch (error) {
      this.warn(`${url}: OllieFMS can't be reached: ${(error as Error).message}`);
      throw new NotHere(503, "OllieFMS can't be reached: try again in a moment");
    }
    if (response.status === 403 && said.includes("tenant-suspended"))
      throw new NotHere(403, "OllieFMS is suspended at this address");
    if (response.status === 429 || response.status >= 500) {
      this.warn(`${url}: OllieFMS answered ${response.status}`);
      throw new NotHere(503, "OllieFMS can't answer: try again in a moment");
    }
    if (response.status !== 200) throw nobody;
    let resource: unknown;
    try {
      resource = JSON.parse(said)?.resource;
    } catch {}
    if (resource === `${url}/mcp`) return;
    this.warn(
      `${url}: what answers there calls itself ${JSON.stringify(resource)?.slice(0, 200)}, so nothing is sent to it. OLLIE_URL has to be the addresses OllieFMS knows its companies by`,
    );
    throw nobody;
  }

  /** At most once a minute: anybody can cause these. */
  private warn(line: string): void {
    if (this.warned + 60_000 > this.now()) return;
    this.warned = this.now();
    this.log(line);
  }
}
