import { createHash } from "node:crypto";
import type { TokenSource } from "./api.js";

/** Who is calling: the person or service account a token belongs to, with what they may do now. */
export interface Caller {
  id: string;
  name: string;
  kind: "user" | "service";
  /** Without the server's prefix. */
  scopes: ReadonlySet<string>;
  /** The company's account is closed: only signing in and taking its records out still work. */
  closed: boolean;
  /** What the company has on, of the features it can switch off. Null from a server that has no such switches. */
  features: ReadonlySet<string> | null;
  /** The connected program, as the authorization server knows it. */
  client: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  token: TokenSource;
}

/** The token is no good: expired, revoked, for something else, or a truck device's. */
export class UnauthenticatedError extends Error {}

/** OllieFMS serves nobody at this address: the company is suspended for now, or gone. It says nothing of the token. */
export class NotServedError extends Error {
  constructor(readonly status: 403 | 404) {
    super(status === 403 ? "OllieFMS is suspended at this address" : "There is no OllieFMS at this address");
  }
}
export const saysSuspended = (status: number, body: string) =>
  status === 403 && body.includes("tenant-suspended");

type Me = {
  id: string;
  displayName: string;
  kind: string;
  scopes: string[];
  scopePrefix: string;
  expiresAt?: string | number | null;
  /** From server f07a1b4 on. */
  company?: { status: string };
  /** From server e409e0b on. */
  features?: string[];
};

/** What a JWT says of itself. Only ever read after the server accepted the token. */
function claims(token: string): { exp?: number; client_id?: string; azp?: string } {
  try {
    return JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) ?? {};
  } catch {
    return {};
  }
}

const KEEP_MS = 30_000;
const KEEP_MAX = 5_000;
const NO_EXPIRY_MS = 5 * 60_000;

/**
 * Asks OllieFMS whose token this is. The server is the only judge of its own tokens, so a disabled account or
 * a changed role counts here within half a minute, and on every call at once.
 */
export class Identities {
  private readonly known = new Map<string, { until: number; caller: Promise<Caller> }>();

  constructor(
    private readonly baseUrl: string,
    private readonly fetch: typeof globalThis.fetch = (...args) => globalThis.fetch(...args),
    private readonly now: () => number = Date.now,
  ) {}

  /** The caller behind a token, asked at most twice a minute. */
  of(token: string): Promise<Caller> {
    const key = createHash("sha256").update(token).digest("base64url");
    const held = this.known.get(key);
    if (held && held.until > this.now()) return held.caller;
    const caller = this.ask(token, { get: async () => token });
    this.known.delete(key);
    this.known.set(key, { until: this.now() + KEEP_MS, caller });
    if (this.known.size > KEEP_MAX) this.known.delete(this.known.keys().next().value as string);
    caller.then(
      ({ expiresAt }) => {
        const entry = this.known.get(key);
        if (entry?.caller === caller) entry.until = Math.min(entry.until, expiresAt);
      },
      () => {
        if (this.known.get(key)?.caller === caller) this.known.delete(key);
      },
    );
    return caller;
  }

  async ask(token: string, source: TokenSource): Promise<Caller> {
    const response = await this.fetch(`${this.baseUrl}/v1/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
    if (response.status === 401 || response.status === 403) {
      if (saysSuspended(response.status, await response.text())) throw new NotServedError(403);
      throw new UnauthenticatedError("OllieFMS does not accept this access token");
    }
    if (response.status === 404) {
      await response.body?.cancel();
      throw new NotServedError(404);
    }
    if (!response.ok) throw new Error(`OllieFMS answered ${response.status} when asked who is calling`);
    const me = (await response.json()) as Me;
    if (me.kind !== "user" && me.kind !== "service")
      throw new UnauthenticatedError("A truck device can't use the MCP server");
    const { exp, client_id, azp } = claims(token);
    const says = typeof me.expiresAt === "string" ? Date.parse(me.expiresAt) : Number.NaN;
    return {
      id: me.id,
      name: me.displayName,
      kind: me.kind,
      closed: me.company?.status === "closed",
      features: me.features ? new Set(me.features) : null,
      scopes: new Set(
        me.scopes.map((s) => (s.startsWith(me.scopePrefix) ? s.slice(me.scopePrefix.length) : s)),
      ),
      client: client_id ?? azp ?? "unknown",
      expiresAt: exp ? exp * 1000 : Number.isNaN(says) ? this.now() + NO_EXPIRY_MS : says,
      token: source,
    };
  }
}
