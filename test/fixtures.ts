import { readFileSync } from "node:fs";
import type { Caller } from "../src/identity.js";
import type { Knowledge } from "../src/library.js";
import { Catalog, type OpenApi } from "../src/operations.js";

const doc = JSON.parse(readFileSync(new URL("./openapi.json", import.meta.url), "utf8")) as OpenApi;
export const catalog = new Catalog(doc, { credentials: false });
export const withCredentials = new Catalog(doc, { credentials: true });
export const knowledge: Knowledge = { catalog, version: "3", guide: new Map([["Loads", "About loads"]]) };
export const everyScope = new Set([...catalog.operations.values()].flatMap((o) => o.scopes));

export const operation = (id: string) => {
  const found = catalog.operations.get(id);
  if (!found) throw new Error(`No ${id}`);
  return found;
};

export const caller = (over: Partial<Caller> = {}): Caller => ({
  id: "p1",
  name: "Dana",
  kind: "user",
  closed: false,
  features: null,
  scopes: everyScope,
  client: "agent",
  expiresAt: Date.now() + 600_000,
  token: { get: async () => "token" },
  ...over,
});

type Reply = { status?: number; body?: unknown; headers?: Record<string, string> };
/** A stand-in for the server: answers in turn, and keeps what it was asked. */
export function fakeFetch(...replies: (Reply | Error)[]) {
  const asked: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string | URL | Request, init: RequestInit = {}) => {
    asked.push({ url: String(url), init });
    const reply = replies.length > 1 ? replies.shift() : replies[0];
    if (reply instanceof Error) throw reply;
    const { status = 200, body, headers = {} } = reply ?? {};
    const text = body === undefined ? null : typeof body === "string" ? body : JSON.stringify(body);
    return new Response(text, { status, headers: { "content-type": "application/json", ...headers } });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}
