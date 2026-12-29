import { readFileSync } from "node:fs";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it, vi } from "vitest";
import { Companies } from "../src/companies.js";
import { addressAt, readConfig } from "../src/config.js";
import { startHttp } from "../src/http.js";
import { SkillShelf } from "../src/skills.js";

const OLLIE_URL = "https://{tenant}.fleets.example";
const many = readConfig({ OLLIE_URL });
const openapi = readFileSync(new URL("./openapi.json", import.meta.url), "utf8");
const shelf = await SkillShelf.load();

/** OllieFMS as two companies, north and south, whose people have the same id. A token names its company. */
function ollie() {
  const asked: { url: URL; token: string | null }[] = [];
  const links = new Map<string, string>();
  const state = { down: false, suspended: false, deleted: false, hold: null as Promise<void> | null };
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const token = new Headers(init.headers).get("authorization");
    asked.push({ url, token });
    if (state.hold) await state.hold;
    if (state.down) throw new TypeError("refused");
    if (state.suspended) return Response.json({ type: "/problems/tenant-suspended" }, { status: 403 });
    if (state.deleted) return new Response(null, { status: 404 });
    const tenant = url.hostname.split(".")[0] ?? "";
    if (tenant === "blog") return Response.json({ resource: "https://www.fleets.example/mcp" });
    if (!["north", "south"].includes(tenant)) return new Response(null, { status: 404 });
    if (url.pathname.startsWith("/v1/agent-links/")) {
      if (init.method === "PUT") links.set(url.href, JSON.parse(String(init.body)).sealed);
      const sealed = links.get(url.href);
      const expiresAt = new Date(Date.now() + 60_000).toISOString();
      return sealed ? Response.json({ sealed, expiresAt }) : new Response(null, { status: 404 });
    }
    switch (url.pathname) {
      case "/.well-known/oauth-protected-resource/mcp":
        return Response.json({ resource: `${url.origin}/mcp`, scopes_supported: [`only:${tenant}`] });
      case "/openapi.json":
        return new Response(openapi);
      case "/llms.txt":
        return new Response("# Guide\n\n## Loads\n\nAbout loads");
      case "/v1/me":
        if (!token?.startsWith(`Bearer ${tenant}`)) return new Response(null, { status: 401 });
        return Response.json({
          id: "p1",
          displayName: `Dana of ${tenant}`,
          kind: "user",
          scopes: ["loads:read", "blobs:read"],
          scopePrefix: "",
        });
      case "/v1/documents/00000000-0000-4000-8000-000000000001/pages/1/content":
        return new Response(`a page of ${tenant}'s`, { headers: { "content-type": "application/pdf" } });
      default:
        return Response.json({ items: [{ id: "l1", loadNumber: `${tenant}-1` }], nextCursor: null });
    }
  });
  return { asked, state };
}

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(stops.splice(0).map((stop) => stop()));
  vi.unstubAllGlobals();
});

it("keeps each thing it logs on one line", async () => {
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("refused\r\nPOST /mcp: made up");
  });
  const said = vi.spyOn(console, "error").mockImplementation(() => {});
  const { server, close } = await startHttp({ ...many, port: 0 }, shelf);
  stops.push(close);
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve, reject) =>
    request({ port, path: "/mcp", headers: { host: "north.fleets.example" } }, resolve)
      .on("error", reject)
      .end(),
  );
  expect(said.mock.calls).toEqual([[expect.stringContaining("refused POST /mcp: made up")]]);
  said.mockRestore();
});

async function start(env: Record<string, string> = {}) {
  const lines: string[] = [];
  const config = { ...readConfig({ OLLIE_URL, ...env }), port: 0 };
  const { server, close } = await startHttp(config, shelf, (l) => lines.push(l));
  stops.push(close);
  const { port } = server.address() as AddressInfo;
  const ask = (host: string, path = "/mcp", headers: Record<string, string> = {}, body?: string) =>
    new Promise<{ status: number; headers: Record<string, unknown>; text: string }>((resolve, reject) => {
      const req = request(
        { port, path, method: body ? "POST" : "GET", headers: { ...headers, host } },
        async (res) => {
          let text = "";
          for await (const chunk of res.setEncoding("utf8")) text += chunk;
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text });
        },
      );
      req.on("error", reject);
      req.end(body);
    });
  const call = (host: string, token: string, method: string, params: object = {}) =>
    ask(
      host,
      "/mcp",
      {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-11-25",
      },
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    );
  return { ask, call, lines };
}

it.each([
  ["north.fleets.example", "https://north.fleets.example"],
  ["North.Fleets.Example:443", "https://north.fleets.example"],
  ["a-1.fleets.example", "https://a-1.fleets.example"],
])("knows %s", (host, url) => {
  expect(addressAt(many, host)).toEqual({ url, internalUrl: url, allowedOrigins: [] });
});

it.each([
  undefined,
  "",
  "fleets.example",
  ".fleets.example",
  "a.north.fleets.example",
  "north.fleets.example.",
  "north.fleets.example:8443",
  "north.fleets.example:80",
  "north.fleets.example.evil.example",
  "evil.example",
  "evil.example/.fleets.example",
  "evil.example#.fleets.example",
  "evil.example?.fleets.example",
  "evil.example:1@north.fleets.example",
  "evil.example\\.fleets.example",
  "north@evil.fleets.example",
  "{tenant}.fleets.example",
  "-north.fleets.example",
  "north_.fleets.example",
  "nörth.fleets.example",
  "north .fleets.example",
  "north.fleets.example, evil.example",
  `${"n".repeat(64)}.fleets.example`,
  "northxfleets.example",
  "10.0.0.7",
  "[::1]:3100",
])("does not take %j for a company", (host) => {
  expect(addressAt(many, host)).toBeNull();
});

it("fills in the company's name everywhere", () => {
  const config = readConfig({
    OLLIE_URL: "http://{tenant}.localhost:3000",
    OLLIE_INTERNAL_URL: "http://{tenant}.ollie.internal:3001",
    OLLIE_MCP_ALLOWED_ORIGINS: "https://{tenant}.app.example, https://tools.example",
  });
  expect(addressAt(config, "north.localhost:3000")).toEqual({
    url: "http://north.localhost:3000",
    internalUrl: "http://north.ollie.internal:3001",
    allowedOrigins: ["https://north.app.example", "https://tools.example"],
  });
});

it("asks nobody about an address of another form, and sends no token to one that isn't a company's", async () => {
  const { asked } = ollie();
  const { call, ask, lines } = await start();
  for (const host of ["evil.example", "north.fleets.example.evil.example", "127.0.0.1"])
    expect((await call(host, "north", "tools/list")).status).toBe(404);
  // Beside Host, nothing a caller adds counts.
  const { status } = await ask("evil.example", "/mcp", {
    authorization: "Bearer north",
    "x-forwarded-host": "north.fleets.example",
    forwarded: "host=north.fleets.example",
  });
  expect(status).toBe(404);
  expect(asked).toEqual([]);

  for (const host of ["nobody.fleets.example", "blog.fleets.example"])
    for (let i = 0; i < 3; i++) expect((await call(host, "north", "tools/list")).status).toBe(404);
  expect(asked.map(({ url, token }) => [url.href, token])).toEqual([
    ["https://nobody.fleets.example/.well-known/oauth-protected-resource/mcp", null],
    ["https://blog.fleets.example/.well-known/oauth-protected-resource/mcp", null],
  ]);
  expect(lines).toEqual([expect.stringContaining('calls itself "https://www.fleets.example/mcp"')]);
});

it("ignores a whole address in the request line", async () => {
  const { asked } = ollie();
  const { ask } = await start();
  await ask("north.fleets.example", "http://south.fleets.example/mcp", { authorization: "Bearer north" });
  expect(new Set(asked.map(({ url }) => url.host))).toEqual(new Set(["north.fleets.example"]));
});

it("answers each company from its own server, with its own sign-in", async () => {
  const { asked } = ollie();
  const { call, ask } = await start();
  for (const tenant of ["north", "south"]) {
    const host = `${tenant}.fleets.example`;
    const refused = await ask(host);
    expect(refused.status).toBe(401);
    expect(refused.headers["www-authenticate"]).toContain(
      `resource_metadata="https://${host}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(refused.headers["www-authenticate"]).toContain(`scope="only:${tenant}"`);
    expect((await ask(host, "/mcp/server-card")).text).toContain(`"https://${host}/mcp"`);
  }
  // North's person first, so that anything kept about them could be found by the other company.
  const list = { name: "loads_list", arguments: {} };
  expect((await call("north.fleets.example", "north", "tools/call", list)).text).toContain("north-1");
  expect((await call("south.fleets.example", "north", "tools/call", list)).status).toBe(401);
  expect((await call("south.fleets.example", "south", "tools/call", list)).text).toContain("south-1");
  expect((await call("north.fleets.example", "south", "tools/call", list)).status).toBe(401);
  // A token goes only to the address it came in at.
  const sent = asked.filter(({ token }) => token).map(({ url, token }) => `${token} ${url.host}`);
  expect(new Set(sent)).toEqual(
    new Set([
      "Bearer north north.fleets.example",
      "Bearer north south.fleets.example",
      "Bearer south south.fleets.example",
      "Bearer south north.fleets.example",
    ]),
  );
});

it("keeps one company's links and pages from another's address", async () => {
  ollie();
  const { call, ask } = await start({ OLLIE_MCP_TOOLS: "all" });
  const got = await call("north.fleets.example", "north", "tools/call", {
    name: "documents_pageContent",
    arguments: { id: "00000000-0000-4000-8000-000000000001", page: 1 },
  });
  const link = /https:\/\/north\.fleets\.example(\/mcp\/files\/[\w-]+)/.exec(got.text)?.[1] ?? got.text;
  // Of its own: not the 404 of an address that is nobody's.
  const elsewhere = await ask("south.fleets.example", link);
  expect(elsewhere.status).toBe(404);
  expect(elsewhere.text).not.toContain("There is no OllieFMS");
  expect(await ask("north.fleets.example", link)).toMatchObject({ status: 200, text: "a page of north's" });
  const page = { origin: "https://north.fleets.example", authorization: "Bearer south" };
  expect((await ask("south.fleets.example", "/mcp", page)).status).toBe(403);
  expect(
    (await ask("north.fleets.example", "/mcp", { ...page, authorization: "Bearer north" })).status,
  ).not.toBe(403);
});

it("says that it is well at any address, without asking anyone", async () => {
  const { asked } = ollie();
  const { ask } = await start();
  expect(await ask("10.0.0.7:3100", "/mcp/health")).toMatchObject({ status: 200, text: '{"status":"ok"}' });
  expect(asked).toEqual([]);
});

it("tells a pause and trouble from an address that is nobody's", async () => {
  const { state } = ollie();
  const { ask, lines } = await start();
  state.down = true;
  const down = await ask("north.fleets.example");
  expect([down.status, down.headers["retry-after"]]).toEqual([503, "5"]);
  expect(lines).toEqual([expect.stringContaining("north.fleets.example: OllieFMS can't be reached")]);
  state.down = false;
  state.suspended = true;
  expect((await ask("south.fleets.example")).status).toBe(403);
});

it("gets over trouble, and a company paused while in use is told so, not that its sign-ins are bad", async () => {
  const { state } = ollie();
  const { ask, call, lines } = await start();
  state.down = true;
  expect((await ask("north.fleets.example")).status).toBe(503);
  state.down = false;
  await vi.waitFor(async () => expect((await ask("north.fleets.example")).status).toBe(401), 5_000);
  state.suspended = true;
  const paused = await call("north.fleets.example", "north", "tools/list");
  expect([paused.status, paused.text]).toEqual([403, "OllieFMS is suspended at this address"]);
  expect(paused.headers["www-authenticate"]).toBeUndefined();
  state.suspended = false;
  state.deleted = true;
  for (let i = 0; i < 2; i++) {
    const gone = await call("north.fleets.example", "north", "tools/list");
    expect([gone.status, gone.text]).toEqual([404, "There is no OllieFMS at this address"]);
  }
  state.deleted = false;
  expect((await call("north.fleets.example", "north", "tools/list")).status).toBe(200);
  // The trouble at first, and once that nobody is there.
  expect(lines).toHaveLength(2);
}, 10_000);

it("lets companies it knows in while a crowd asks for made-up ones", async () => {
  const { state } = ollie();
  let now = 0;
  const lines: string[] = [];
  const companies = new Companies(
    many,
    shelf,
    (l) => lines.push(l),
    () => now,
  );
  stops.push(() => companies.close());
  const visit = async (host: string) => {
    let status = 0;
    const res = {
      destroyed: true,
      once: () => res,
      writeHead: (s: number) => {
        status = s;
      },
      end: () => {},
    };
    await companies.handle({ headers: { host } } as never, res as never);
    // Nothing is said to a caller who has gone, once the company is found.
    return status;
  };
  expect(await visit("north.fleets.example")).toBe(0);
  now = 60 * 60_000;
  companies.sweep();
  state.hold = new Promise(() => {});
  for (let i = 0; i < 200; i++) void visit(`made-up-${i}.fleets.example`);
  state.hold = null;
  expect(await visit("south.fleets.example")).toBe(503);
  expect(await visit("north.fleets.example")).toBe(0);
  expect(lines).toEqual([expect.stringContaining("Too many new addresses")]);
});

it("asks once for a crowd, and forgets a company nobody asks for", async () => {
  const { asked } = ollie();
  let now = 0;
  const companies = new Companies(
    many,
    shelf,
    () => {},
    () => now,
  );
  stops.push(() => companies.close());
  const ends: (() => void)[] = [];
  const visit = async () => {
    const res = {
      destroyed: false,
      once: (_: string, done: () => void) => ends.push(done),
      writeHead: () => res,
      end: () => {},
    };
    const req = { headers: { host: "north.fleets.example" }, url: "/mcp/nothing", method: "GET" };
    // Nothing is read of either but this.
    await companies.handle(req as never, res as never).catch(() => {});
  };
  const opened = () => asked.filter(({ url }) => url.pathname.startsWith("/.well-known")).length;
  await Promise.all([visit(), visit(), visit()]);
  expect(opened()).toBe(1);
  for (const end of ends.splice(1)) end();
  now = 3 * 60 * 60_000;
  // One is still being answered.
  companies.sweep();
  await visit();
  expect(opened()).toBe(1);
  for (const end of ends) end();
  now += 59 * 60_000;
  companies.sweep();
  await visit();
  expect(opened()).toBe(1);
  for (const end of ends) end();
  now += 60 * 60_000;
  companies.sweep();
  await visit();
  expect(opened()).toBe(2);
});

it("without streams, cuts a request that would never be answered", async () => {
  const { state } = ollie();
  const { ask, call } = await start({ OLLIE_MCP_STREAMS: "off" });
  expect((await call("north.fleets.example", "north-1", "tools/list")).status).toBe(200);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    let go = () => {};
    state.hold = new Promise((resolve) => {
      go = resolve;
    });
    let over = false;
    const asked = ask(
      "north.fleets.example",
      "/mcp",
      {
        authorization: "Bearer north-1",
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2025-03-26",
      },
      JSON.stringify([
        { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "loads_list", arguments: {} } },
        { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 7 } },
      ]),
    ).then(
      () => "answered",
      () => "cut",
    );
    void asked.then(() => {
      over = true;
    });
    await new Promise((resolve) => setImmediate(resolve));
    go();
    const wait = (ms: number) =>
      new Promise<void>((resolve) => {
        const until = performance.now() + ms;
        const look = () => (performance.now() > until ? resolve() : void setImmediate(look));
        look();
      });
    await wait(300);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    await wait(50);
    expect(over).toBe(false);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await asked).toBe("cut");
  } finally {
    vi.useRealTimers();
  }
});
