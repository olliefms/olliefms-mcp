import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { expect, it } from "vitest";
import { readConfig } from "../src/config.js";
import { startHttp } from "../src/http.js";
import { SkillShelf } from "../src/skills.js";

it("gives running calls their answers before it stops, and takes no new ones", async () => {
  let reached = () => {};
  const asked = new Promise<void>((resolve) => {
    reached = resolve;
  });
  // An OllieFMS that takes a while to say whose token it is.
  const ollie: Server = createServer((_, res) => {
    reached();
    setTimeout(() => res.writeHead(401).end(), 300);
  });
  await new Promise<void>((resolve) => ollie.listen(0, "127.0.0.1", resolve));
  const internal = `http://127.0.0.1:${(ollie.address() as AddressInfo).port}`;
  const config = readConfig({ OLLIE_URL: "http://localhost:1", OLLIE_INTERNAL_URL: internal });
  const mcp = await startHttp({ ...config, port: 0 }, await SkillShelf.load(), () => {});
  const at = `http://127.0.0.1:${(mcp.server.address() as AddressInfo).port}`;

  const call = fetch(`${at}/mcp`, { method: "POST", headers: { authorization: "Bearer t" }, body: "{}" });
  await asked;
  // Nothing was asked on this one, and nothing may wait for it.
  const ready = connect((mcp.server.address() as AddressInfo).port, "127.0.0.1").on("error", () => {});
  await once(ready, "connect");
  await new Promise((resolve) => setTimeout(resolve, 50));
  const began = Date.now();
  const stopped = mcp.close(5_000);
  await expect(fetch(`${at}/mcp/health`)).rejects.toThrow();
  expect((await call).status).toBe(401);
  await stopped;
  expect(Date.now() - began).toBeLessThan(3_000);
  ollie.closeAllConnections();
  ollie.close();
});
