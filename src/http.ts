import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { toNodeHandler } from "@modelcontextprotocol/node";
import {
  type AuthInfo,
  createMcpHandler,
  OAuthError,
  OAuthErrorCode,
  ResourceTemplate,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { Api } from "./api.js";
import type { Config } from "./config.js";
import { Events, Subscribers } from "./events.js";
import { FileLinks, serveLink } from "./files.js";
import { type Caller, Identities, UnauthenticatedError } from "./identity.js";
import { Library } from "./library.js";
import { failure, text } from "./results.js";
import { buildServer, INFO } from "./server.js";
import type { SkillShelf } from "./skills.js";
import type { FileAccess } from "./tools.js";

const RESOURCE_METADATA = "/.well-known/oauth-protected-resource";
const FILES = "/mcp/files/";
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;

const callerIn = (auth: AuthInfo | undefined) => auth?.extra?.caller as Caller | undefined;

/** What the person sees and an agent hands on, in place of a file too big or of a kind to show. */
function linkedFiles(links: FileLinks, caller: Caller): FileAccess {
  return {
    describe:
      "The pages in order, each a PDF or a photo as base64. Leave it out to get a link where the person can add the file themselves, or where you can POST it (multipart, field `page`).",
    async hand(operation, input, answer) {
      await answer.response.body?.cancel();
      const { url, until } = links.make(caller, operation, input);
      return {
        content: [
          {
            type: "text",
            text: `The file (${answer.type}) is at ${url} until ${until}. Anyone with the link can open it, so give it only to the person you act for.`,
          },
          {
            type: "resource_link",
            uri: `olliefms-file://${url.split("/").pop()}`,
            name: answer.name ?? operation.id,
            mimeType: answer.type,
          },
        ],
      };
    },
    link: (operation, input) => links.make(caller, operation, input),
    async take(operation, input, files) {
      if (files.some((f) => f.path))
        return { ...text("A path can't be read from here: give base64."), isError: true };
      if (files.some((f) => !f.base64))
        return failure("Nothing was added: one of the files is empty. Each needs its base64.");
      if (files.length)
        return files.map((f, i) => {
          const bytes = Buffer.from(f.base64 ?? "", "base64");
          return { name: f.name ?? `page-${i + 1}`, type: "", bytes: new Blob([bytes]) };
        });
      const { url, until } = links.make(caller, operation, input);
      return text(
        `Nothing is added yet. The file can be uploaded at ${url} until ${until}: give the person that link, or POST the file to it yourself. The document's details are kept with the link.`,
      );
    },
  };
}

async function send(response: Response, res: ServerResponse): Promise<void> {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  if (!response.body) return void res.end();
  await pipeline(Readable.fromWeb(response.body as never), res);
}

/** The MCP server over HTTP, on the same address as the OllieFMS it stands beside. */
export async function startHttp(
  config: Config,
  shelf: SkillShelf,
  log: (line: string) => void = (line) => console.error(line),
): Promise<{ server: Server; close(): Promise<void> }> {
  const api = new Api(config.internalUrl);
  const library = new Library(config.internalUrl, config);
  const identities = new Identities(config.internalUrl);
  const subscribers = new Subscribers();
  const links = new FileLinks(`${config.url}/mcp/files`);
  const events = new Events({
    api,
    library,
    subscribers,
    webhooks: config.webhooks ? { testOrigins: config.webhookTestOrigins } : null,
    callerOf: (ctx) => callerIn(ctx.http?.authInfo) ?? null,
  });
  const origins = new Set([config.url, ...config.allowedOrigins]);

  const mcp = createMcpHandler(
    async ({ authInfo }) => {
      const caller = callerIn(authInfo);
      if (!caller) throw new Error("A request reached the tools without a caller");
      const knowledge = await library.open();
      const server = buildServer(
        { api, caller, knowledge, files: linkedFiles(links, caller), all: config.tools === "all" },
        shelf,
        events,
      );
      server.registerResource(
        "file",
        new ResourceTemplate("olliefms-file://{id}", { list: undefined }),
        { description: "A file a tool answered with, for as long as its link lasts" },
        async (uri, { id }) => {
          const ticket = links.find(String(id));
          if (ticket?.caller.id !== caller.id || ticket.operation.answer !== "file")
            throw new Error("That link has ended: ask for the file again");
          const answer = await api.call(ticket.operation, ticket.input, caller.token);
          if (answer.kind !== "file") throw new Error("There is no file");
          const bytes = Buffer.from(await answer.response.arrayBuffer());
          return { contents: [{ uri: uri.href, mimeType: answer.type, blob: bytes.toString("base64") }] };
        },
      );
      return server;
    },
    { maxRequestBodySize: MAX_REQUEST_BYTES, onerror: (error) => log(`mcp: ${error.message}`) },
  );

  const authenticate = requireBearerAuth({
    resourceMetadataUrl: `${config.url}${RESOURCE_METADATA}/mcp`,
    verifier: {
      async verifyAccessToken(token) {
        try {
          const caller = await identities.of(token);
          subscribers.saw(caller);
          return {
            token,
            clientId: caller.client,
            scopes: [...caller.scopes],
            expiresAt: Math.floor(caller.expiresAt / 1000),
            extra: { caller },
          };
        } catch (error) {
          if (error instanceof UnauthenticatedError)
            throw new OAuthError(OAuthErrorCode.InvalidToken, error.message);
          log(`sign-in: ${(error as Error).message}`);
          throw error;
        }
      },
    },
  });

  type Metadata = { resource?: string; scopes_supported?: string[] };
  let signIn: { until: number; metadata: Metadata } | null = null;

  /** What the server says of its own sign-in, which is this one's too: they are one protected resource. */
  async function resourceMetadata(): Promise<Metadata> {
    if (signIn && signIn.until > Date.now()) return signIn.metadata;
    const read = (path: string) =>
      fetch(config.internalUrl + path, { signal: AbortSignal.timeout(8_000), redirect: "error" });
    // A server that knows this one's address by name has a document for it. An older one has only its own.
    let response = await read(`${RESOURCE_METADATA}/mcp`);
    if (!response.ok) {
      await response.body?.cancel();
      response = await read(RESOURCE_METADATA);
    }
    if (!response.ok) throw new Error(`OllieFMS answered ${response.status} when asked how to sign in`);
    const metadata = (await response.json()) as Metadata;
    if (metadata.resource !== config.url && metadata.resource !== `${config.url}/mcp`)
      log(
        `OLLIE_URL is ${config.url}, but OllieFMS calls itself ${metadata.resource}: programs may refuse to sign in`,
      );
    signIn = { until: Date.now() + 5 * 60_000, metadata };
    return metadata;
  }

  /** Asks for everything the person may do: some programs otherwise ask for nothing. The server narrows it. */
  async function challenge(refusal: Response): Promise<Response> {
    const said = refusal.headers.get("www-authenticate");
    if (refusal.status !== 401 || !said) return refusal;
    const { scopes_supported } = await resourceMetadata().catch((): Metadata => ({}));
    if (!scopes_supported?.length) return refusal;
    const headers = new Headers(refusal.headers);
    headers.set("www-authenticate", `${said}, scope="${scopes_supported.join(" ")}"`);
    return new Response(refusal.body, { status: 401, headers });
  }

  const card = () =>
    new Response(
      JSON.stringify({
        $schema: "https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json",
        ...INFO,
        remotes: [{ type: "streamable-http", url: `${config.url}/mcp` }],
      }),
      { headers: { "content-type": "application/mcp-server-card+json", "cache-control": "max-age=3600" } },
    );

  function withCors(request: Request, response: Response, open: boolean): Response {
    const origin = request.headers.get("origin");
    if (!origin || !(open || origins.has(origin))) return response;
    const headers = new Headers(response.headers);
    headers.set("access-control-allow-origin", open ? "*" : origin);
    if (!open) headers.append("vary", "Origin");
    headers.set("access-control-expose-headers", "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version");
    return new Response(response.body, { status: response.status, headers });
  }

  async function answer(request: Request): Promise<Response> {
    const { pathname } = new URL(request.url);
    const preflight = request.method === "OPTIONS" && request.headers.has("access-control-request-method");
    const open = pathname.startsWith(RESOURCE_METADATA) || pathname === "/mcp/server-card";
    if (preflight)
      return withCors(
        request,
        new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-methods": "GET, POST, DELETE",
            "access-control-allow-headers":
              request.headers.get("access-control-request-headers") ?? "authorization, content-type",
          },
        }),
        open,
      );
    if (pathname === `${RESOURCE_METADATA}/mcp`)
      return withCors(
        request,
        Response.json(
          { ...(await resourceMetadata()), resource_name: INFO.title },
          { headers: { "cache-control": "max-age=300" } },
        ),
        true,
      );
    if (pathname === "/mcp/server-card") return withCors(request, card(), true);
    if (pathname === "/mcp/health") return Response.json({ status: "ok" });
    if (pathname.startsWith(FILES))
      return serveLink(request, pathname.slice(FILES.length), links, api, config.uploadMaxBytes);
    return new Response("Not found", { status: 404 });
  }

  /** Who is calling, settled before any of a request's body is read. */
  async function admit(request: Request): Promise<AuthInfo | Response> {
    // A page on another site must not reach this through a visitor's browser.
    const origin = request.headers.get("origin");
    if (origin && !origins.has(origin)) return new Response("This origin is not allowed", { status: 403 });
    const auth = await authenticate(request);
    return auth instanceof Response ? withCors(request, await challenge(auth), false) : auth;
  }

  const tools = toNodeHandler(
    { fetch: async (request, options) => withCors(request, await mcp.fetch(request, options), false) },
    { maxRequestBodySize: MAX_REQUEST_BYTES },
  );

  async function handle(req: IncomingMessage & { auth?: AuthInfo }, res: ServerResponse): Promise<void> {
    const { pathname } = new URL(req.url ?? "/", config.url);
    if (pathname === "/mcp" && req.method !== "OPTIONS") {
      const headers = new Headers();
      for (const name of ["authorization", "origin"]) {
        const value = req.headers[name];
        if (typeof value === "string") headers.set(name, value);
      }
      const auth = await admit(new Request(`${config.url}/mcp`, { headers }));
      if (auth instanceof Response) {
        return send(auth, res);
      }
      req.auth = auth;
      return tools(req, res);
    }
    // Not the SDK's adapter, which reads a body as text: an upload is bytes, and is only read once its link is
    // known to be good.
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers))
      if (typeof value === "string") headers.set(name, value);
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const request = new Request(new URL(req.url ?? "/", config.url), {
      method: req.method ?? "GET",
      headers,
      signal: gone.signal,
      ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {}),
    } as RequestInit);
    return send(await answer(request), res);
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
      await mcp.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
