import { beforeEach, expect, it } from "vitest";
import { FileLinks } from "../src/files.js";
import { NotServedError, UnauthenticatedError } from "../src/identity.js";
import { caller, catalog, operation } from "./fixtures.js";

const pdf = operation("invoices.pdf");
const T0 = 1_000_000;
let now: number;
/** What OllieFMS keeps, by name, and everything it was sent. */
let kept: Map<string, { sealed: string; token: string }>;
let sent: string[];
let status: number | undefined;
let who: (token: string) => Promise<ReturnType<typeof caller>>;

const ollie = (async (url: string, init: RequestInit) => {
  const name = url.split("/").pop() as string;
  const token = new Headers(init.headers).get("authorization")?.replace("Bearer ", "") ?? "";
  sent.push(url, String(init.body ?? ""));
  if (status) return new Response(null, { status });
  if (init.method === "PUT") {
    kept.set(name, { sealed: JSON.parse(String(init.body)).sealed, token });
    return Response.json({ expiresAt: new Date(now + 900_000).toISOString() });
  }
  if (init.method === "DELETE") return new Response(null, { status: kept.delete(name) ? 204 : 500 });
  const found = kept.get(name);
  return found ? Response.json(found) : new Response(null, { status: 404 });
}) as typeof fetch;

/** One of several copies of this server. */
const copy = () =>
  new FileLinks({
    url: "http://ollie/mcp/files",
    server: "http://inside",
    identities: { of: (token) => who(token) },
    operation: async (id) => catalog.operations.get(id),
    now: () => now,
    fetch: ollie,
  });
const dana = () => caller({ expiresAt: T0 + 600_000 });
const secretOf = ({ url }: { url: string }) => url.split("/").pop() ?? "";

beforeEach(() => {
  now = T0;
  kept = new Map();
  sent = [];
  status = undefined;
  who = async () => dana();
});

it("opens a link on any copy, as the person it was made for", async () => {
  const made = await copy().make(dana(), pdf, { id: "1" });
  expect(made.until).toBe(new Date(T0 + 600_000).toISOString());
  const asked: string[] = [];
  who = async (token) => {
    asked.push(token);
    return dana();
  };
  const found = await copy().find(secretOf(made));
  expect(found).toMatchObject({
    operation: { id: "invoices.pdf" },
    input: { id: "1" },
    caller: { id: "p1" },
  });
  expect(asked).toEqual(["token"]);
});

it("tells OllieFMS neither the link nor what it stands for", async () => {
  const secret = secretOf(await copy().make(dana(), pdf, { id: "invoice-9" }));
  await copy().find(secret);
  const all = sent.join("\n");
  expect(all).not.toContain(secret);
  const { sealed } = [...kept.values()][0] as { sealed: string };
  expect(Buffer.from(sealed, "base64url").toString("latin1")).not.toMatch(/invoice|token/);
});

it("ends with the token behind it, with the person's access, and once it is used", async () => {
  const links = copy();
  const secret = secretOf(await links.make(dana(), pdf, { id: "1" }));
  for (const refusal of [new UnauthenticatedError(), new NotServedError(404)]) {
    who = () => Promise.reject(refusal);
    expect(await links.find(secret)).toBeNull();
  }
  who = async () => caller({ id: "p2" });
  expect(await links.find(secret)).toBeNull();
  who = async () => dana();
  now += 600_000;
  expect(await links.find(secret)).toBeNull();
  now = T0;
  await copy().end(secret, dana());
  expect(await links.find(secret)).toBeNull();
});

it("takes nothing that was changed, or is another link's", async () => {
  const links = copy();
  const one = secretOf(await links.make(dana(), pdf, { id: "1" }));
  const [first] = [...kept.values()];
  const two = secretOf(await links.make(dana(), pdf, { id: "2" }));
  for (const name of kept.keys()) kept.set(name, first as { sealed: string; token: string });
  expect(await links.find(one)).not.toBeNull();
  expect(await links.find(two)).toBeNull();
  expect(await links.find("../../v1/me")).toBeNull();
});

it("keeps links itself beside an older OllieFMS, and says when none can be made or opened", async () => {
  const links = copy();
  status = 404;
  const secret = secretOf(await links.make(dana(), pdf, { id: "1" }));
  expect(await links.find(secret)).not.toBeNull();
  // An older one wants a sign-in before it says that there is no such address.
  status = 401;
  expect(await copy().find(secret)).toBeNull();
  await links.end(secret, dana());
  expect(await links.find(secret)).toBeNull();
  status = 503;
  await expect(copy().find(secret)).rejects.toThrow("503");
  await expect(links.make(dana(), pdf, { id: "1" })).rejects.toThrow("made no link");
  await expect(links.make(dana(), pdf, { id: "x".repeat(70_000) })).rejects.toThrow("too much");
});
