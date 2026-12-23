import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Companies } from "./companies.js";
import { type Config, servesMany } from "./config.js";
import { openSite, type Site } from "./site.js";
import type { SkillShelf } from "./skills.js";

/** The MCP server over HTTP, on the same address as the OllieFMS it stands beside, or on every company's. */
export async function startHttp(
  config: Config,
  shelf: SkillShelf,
  log: (line: string) => void = (line) => console.error(line),
): Promise<{ server: Server; close(): Promise<void> }> {
  const site: Site = servesMany(config) ? new Companies(config, shelf, log) : openSite(config, shelf, log);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Whatever keeps this server running asks by an address of its own.
    if (new URL(req.url ?? "/", "http://here").pathname === "/mcp/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end('{"status":"ok"}');
    }
    return site.handle(req, res);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      // A link's address is as good as the file, so it stays out of the log.
      log(`${req.method} ${(req.url ?? "").replace(/(files\/).*/, "$1…")}: ${error}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });
  return {
    server,
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      await site.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
