// A server that may sleep between requests: OLLIE_MCP_STREAMS=off, OLLIE_MCP_WEBHOOKS=off.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { afterAll, beforeAll, expect, it } from "vitest";
import { api, PUBLIC, signIn, startWorld } from "./world.js";

const MODERN = "2026-07-28";
let world: Awaited<ReturnType<typeof startWorld>>;
let token: string;

beforeAll(async () => {
  world = await startWorld({ OLLIE_MCP_STREAMS: "off", OLLIE_MCP_WEBHOOKS: "off" });
  token = await signIn("owner", "mcp-integration-owner");
}, 60_000);
afterAll(() => world?.stop());

/** One request as a program sends it, read to its end: a response that stays open fails the test. */
async function ask(method: string, params: Record<string, unknown> = {}) {
  const response = await fetch(`${PUBLIC}/mcp`, {
    method: "POST",
    signal: AbortSignal.timeout(5_000),
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": MODERN,
      "mcp-method": method,
      ...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": MODERN,
          "io.modelcontextprotocol/clientInfo": { name: "sleepy", version: "1" },
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { "io.modelcontextprotocol/events": {} },
          },
        },
      },
    }),
  });
  const said = await response.text();
  return JSON.parse(/^data: (.*)$/m.exec(said)?.[1] ?? said);
}

it("offers no streams", async () => {
  const { result } = await ask("server/discover");
  expect(result.capabilities).toMatchObject({
    tools: { listChanged: false },
    resources: { listChanged: false },
    prompts: { listChanged: false },
  });
  const { result: listed } = await ask("events/list");
  expect(listed.events.map((e: { name: string; delivery: string[] }) => [e.name, e.delivery])).toEqual([
    ["notification", ["poll"]],
    ["record.changed", ["poll"]],
  ]);
});

it("refuses each kind of stream at once", async () => {
  const opened = await fetch(`${PUBLIC}/mcp`, {
    headers: { authorization: `Bearer ${token}`, accept: "text/event-stream" },
    signal: AbortSignal.timeout(5_000),
  });
  expect(opened.status).toBe(405);
  await opened.text();
  expect(await ask("subscriptions/listen", { notifications: { toolsListChanged: true } })).toMatchObject({
    error: { message: "Subscription limit reached" },
  });
  expect(await ask("events/stream", { name: "record.changed", arguments: {} })).toMatchObject({
    error: { message: "Event type record.changed does not offer push delivery" },
  });
});

it("tells a program of a change when it asks again", async () => {
  const events = new EventsClientExtension();
  const client = new Client(
    { name: "sleepy", version: "1" },
    { versionNegotiation: { mode: "auto" }, extensions: [events] },
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${PUBLIC}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  const subscription = await events.subscribe({ name: "record.changed", arguments: { includeOwn: true } });
  expect(subscription.deliveryMode).toBe("poll");
  const ollie = api(token);
  const customer = await ollie.customers.create({ name: `Sleepy ${Date.now()}` } as never);
  for await (const event of subscription) {
    expect(event.data).toMatchObject({ recordId: customer.id });
    break;
  }
  await client.close();
}, 40_000);

it("has nothing to say about it in the log", () => {
  expect(world.problems).toEqual([]);
});
