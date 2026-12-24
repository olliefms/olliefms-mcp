import { expect, it } from "vitest";
import { keyOf, Subscribers } from "../src/events.js";
import { FileLinks } from "../src/files.js";
import { Identities, UnauthenticatedError } from "../src/identity.js";
import { caller, fakeFetch, operation } from "./fixtures.js";

const me = { id: "p1", displayName: "Dana", kind: "user", scopes: ["x:loads:read"], scopePrefix: "x:" };
const jwt = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;

it("asks the server who a token is, and remembers for half a minute", async () => {
  let now = 1_000_000;
  const { fetch, asked } = fakeFetch({ body: me });
  const identities = new Identities("http://ollie", fetch, () => now);
  const token = jwt({ exp: 2_000, client_id: "claude" });
  const who = await identities.of(token);
  expect(who).toMatchObject({ name: "Dana", client: "claude", expiresAt: 2_000_000 });
  expect(who.scopes).toEqual(new Set(["loads:read"]));
  await identities.of(token);
  expect(asked).toHaveLength(1);
  now += 31_000;
  await identities.of(token);
  expect(asked).toHaveLength(2);
});

it("never remembers a token past its end, nor a refusal", async () => {
  let now = 1_000_000;
  const { fetch, asked } = fakeFetch({ status: 401 }, { body: me });
  const identities = new Identities("http://ollie", fetch, () => now);
  const token = jwt({ exp: 1_005 });
  await expect(identities.of(token)).rejects.toThrow(UnauthenticatedError);
  await identities.of(token);
  await new Promise((resolve) => setTimeout(resolve));
  now += 6_000;
  await identities.of(token);
  expect(asked).toHaveLength(3);
});

it("knows a closed company, and takes an older server's for open", async () => {
  const of = async (company?: object) =>
    (await new Identities("http://ollie", fakeFetch({ body: { ...me, company } }).fetch).of("t")).closed;
  expect(await of({ status: "closed" })).toBe(true);
  expect(await of({ status: "active" })).toBe(false);
  expect(await of()).toBe(false);
});

it("turns a truck device away", async () => {
  const { fetch } = fakeFetch({ body: { ...me, kind: "device" } });
  await expect(new Identities("http://ollie", fetch).of("t")).rejects.toThrow(UnauthenticatedError);
});

it("follows events with a subscriber's newest token, and waits when that has expired", () => {
  let now = 0;
  const subscribers = new Subscribers(() => now);
  const key = keyOf(caller());
  subscribers.saw(caller({ expiresAt: 100 }));
  subscribers.saw(caller({ expiresAt: 50 }));
  // A sign-in allowed less never follows with one allowed more.
  const less = caller({ expiresAt: 200, scopes: new Set(["events:read"]) });
  subscribers.saw(less);
  expect(subscribers.current(key).expiresAt).toBe(100);
  expect(subscribers.current(keyOf(less))).toBe(less);
  now = 100;
  expect(() => subscribers.current(key)).toThrow(/expired/);
  expect(() => subscribers.current("nobody")).toThrow(/Sign in/);
});

it("ends a file link with the token behind it", () => {
  let now = 0;
  const links = new FileLinks("http://ollie/mcp/files", () => now);
  const { url } = links.make(caller({ expiresAt: 60_000 }), operation("invoices.pdf"), { id: "1" });
  const id = url.split("/").pop() ?? "";
  expect(links.find(id)).not.toBeNull();
  now = 60_000;
  expect(links.find(id)).toBeNull();
});

it("knows what the company has on, and that an older server switches nothing off", async () => {
  const of = async (more: object) =>
    (await new Identities("http://ollie", fakeFetch({ body: { ...me, ...more } }).fetch).of("t")).features;
  expect(await of({ features: ["invoicing"] })).toEqual(new Set(["invoicing"]));
  expect(await of({ features: [] })).toEqual(new Set());
  expect(await of({})).toBeNull();
});
