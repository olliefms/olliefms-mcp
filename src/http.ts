import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Socket } from "node:net";
import { Companies } from "./companies.js";
import { type Config, servesMany } from "./config.js";
import { openSite, type Site } from "./site.js";
import type { SkillShelf } from "./skills.js";

/** The MCP server over HTTP, on the same address as the OllieFMS it stands beside, or on every company's. */
export async function startHttp(
  config: Config,
  shelf: SkillShelf,
  // One line for each, whatever an error or a request brought along.
  log: (line: string) => void = (line) => console.error(line.replace(/[\r\n]+/g, " ")),
): Promise<{ server: Server; close(finishMs?: number): Promise<void> }> {
  const site: Site = servesMany(config) ? new Companies(config, shelf, log) : openSite(config, shelf, log);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Whatever keeps this server running asks by an address of its own.
    if (new URL(req.url ?? "/", "http://here").pathname === "/mcp/health") {
      res.writeHead(200, { "content-type": "application/json" });
      return void res.end('{"status":"ok"}');
    }
    return site.handle(req, res);
  }

  let stopping = false;
  // Connections nothing was asked on yet, as browsers and proxies keep ready. Node counts them as busy.
  const unused = new Set<Socket>();
  const open = new Set<ServerResponse>();
  const lastHere = (res: ServerResponse) => {
    if (!res.headersSent) res.setHeader("connection", "close");
  };
  const server = createServer((req, res) => {
    unused.delete(req.socket);
    open.add(res);
    res.once("close", () => open.delete(res));
    if (stopping) lastHere(res);
    handle(req, res).catch((error) => {
      // A link's address is as good as the file, so it stays out of the log.
      log(`${req.method} ${(req.url ?? "").replace(/(files\/).*/, "$1…")}: ${error}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.on("connection", (socket: Socket) => {
    unused.add(socket);
    socket.once("close", () => unused.delete(socket));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });
  return {
    server,
    /** Takes no new connections, and gives what is running that long to finish. */
    async close(finishMs = 0) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()));
      stopping = true;
      for (const res of open) lastHere(res);
      for (const socket of unused) socket.destroy();
      if (finishMs) {
        // A connection that falls idle later would otherwise hold it up.
        const idle = setInterval(() => server.closeIdleConnections(), 100);
        const enough = new Promise((resolve) => setTimeout(resolve, finishMs).unref());
        await Promise.race([closed, enough]);
        clearInterval(idle);
      }
      await site.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
