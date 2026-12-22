// One agent on one computer, started by its program as a service account.
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, expect, it } from "vitest";
import { api, PUBLIC, signIn, startWorld, use } from "./world.js";

let world: Awaited<ReturnType<typeof startWorld>>;
let client: Client;

beforeAll(async () => {
  world = await startWorld();
  const ollie = api(await signIn("owner", "mcp-integration-owner"));
  const { scopePrefix } = await ollie.me.get();
  const made = await ollie.idp.clients.create({
    kind: "service",
    name: `Night dispatcher ${Date.now()}`,
    scopes: ["loads:read", "blobs:read", "blobs:write", "notifications:read"].map((s) => scopePrefix + s),
  } as never);
  const { clientId } = made.client;
  client = new Client({ name: "desktop", version: "1" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["--import", "tsx", "src/cli.ts", "stdio"],
      env: {
        PATH: process.env.PATH ?? "",
        OLLIE_URL: PUBLIC,
        OLLIE_CLIENT_ID: clientId,
        OLLIE_CLIENT_SECRET: made.clientSecret ?? "",
      },
      stderr: "inherit",
    }),
  );
});
afterAll(async () => {
  await client?.close();
  await world?.stop();
});

it("acts as the service account, with its own scopes", async () => {
  expect(client.getInstructions()).toContain("Night dispatcher");
  const { tools } = await client.listTools();
  expect(tools.map((t) => t.name)).toContain("loads_list");
  expect(tools.map((t) => t.name)).not.toContain("loads_create");
  expect((await use(client, "loads_list")).json()).toHaveProperty("items");
});

it("adds a document from a file on the computer, and nothing that isn't one", async () => {
  const folder = await mkdtemp(join(tmpdir(), "mcp-"));
  const png =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await writeFile(join(folder, "page.png"), Buffer.from(png, "base64"));
  await writeFile(join(folder, "key"), "secret");
  const add = (path: string) =>
    use(client, "make_change", {
      operation: "documents.create",
      input: { type: "photo", files: [{ path }] },
    });
  expect((await add(join(folder, "page.png"))).json().pages).toHaveLength(1);
  const refused = await add(join(folder, "key"));
  expect(refused.failed).toBe(true);
  expect(refused.text).toContain("is not a PDF");
});

it("takes pages as large as a page in the conversation may send", async () => {
  const base64 = Buffer.alloc(14 * 1024 * 1024, 1).toString("base64");
  const input = { type: "photo", files: [{ name: "big", base64 }] };
  const sent = await use(client, "make_change", { operation: "documents.create", input });
  expect(sent.text).toContain("unsupported-media-type");
  expect((await use(client, "loads_list")).failed).toBe(false);
});
