import type { IncomingMessage, ServerResponse } from "node:http";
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
import { Api, UPLOAD_TIMEOUT_MS } from "./api.js";
import type { Config } from "./config.js";
import { Events, Subscribers } from "./events.js";
import { FileLinks, serveLink } from "./files.js";
import { type Caller, Identities, NotServedError, UnauthenticatedError } from "./identity.js";
import { type Editions, Library } from "./library.js";
import { failure, text } from "./results.js";
import { buildServer, INFO } from "./server.js";
import { RESOURCE_METADATA, SignIn } from "./sign-in.js";
import type { SkillShelf } from "./skills.js";
import type { FileAccess } from "./tools.js";

const FILES = "/mcp/files/";
const MAX_REQUEST_BYTES = 20 * 1024 * 1024;
/** Longer than any call takes. */
const HOLD_MS = UPLOAD_TIMEOUT_MS + 60_000;

const callerIn = (auth: AuthInfo | undefined) => auth?.extra?.caller as Caller | undefined;

/** What the person sees and an agent hands on, in place of a file too big or of a kind to show. */
function linkedFiles(links: FileLinks, caller: Caller): FileAccess {
  return {
    describe:
      "The pages in order, each a PDF or a photo as base64. Leave it out to get a link where the person can add the file themselves, or where you can POST it (multipart, field `page`).",
    async hand(operation, input, answer) {
      await answer.response.body?.cancel();
      const { url, until } = await links.make(caller, operation, input);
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
      const { url, until } = await links.make(caller, operation, input);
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

/** What answers at one address. Everything it remembers of the people there is its own. */
export interface Site {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  close(): Promise<void>;
}

export function openSite(
  config: Config,
  shelf: SkillShelf,
  log: (line: string) => void,
  shared: { editions?: Editions; uploadsMax?: number } = {},
): Site {
  const api = new Api(config.internalUrl);
  const library = new Library(config.internalUrl, config, undefined, undefined, shared.editions);
  const identities = new Identities(config.internalUrl);
  const subscribers = new Subscribers();
  const links = new FileLinks({
    url: `${config.url}/mcp/files`,
    server: config.internalUrl,
    identities,
    operation: async (id) => (await library.open()).catalog.operations.get(id),
    uploadsMax: shared.uploadsMax,
  });
  const events = new Events({
    api,
    library,
    subscribers,
    streams: config.streams,
    webhooks: config.webhooks ? { testOrigins: config.webhookTestOrigins } : null,
    callerOf: (ctx) => callerIn(ctx.http?.authInfo) ?? null,
    log,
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
        config.streams,
      );
      server.registerResource(
        "file",
        new ResourceTemplate("olliefms-file://{id}", { list: undefined }),
        { description: "A file a tool answered with, for as long as its link lasts" },
        async (uri, { id }) => {
          const ticket = await links.find(String(id));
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
    {
      maxRequestBodySize: MAX_REQUEST_BYTES,
      // Its own stream, of changes to the list of tools: with none allowed, it refuses each at once.
      ...(config.streams ? {} : { maxSubscriptions: 0 }),
      onerror: (error) => {
        if (config.streams || !error.message.startsWith("subscriptions/listen refused"))
          log(`mcp: ${error.message}`);
      },
    },
  );

  let missed = false;
  const authenticate = async (request: Request): Promise<AuthInfo | Response> => {
    let unserved: NotServedError | undefined;
    const auth = await requireBearerAuth({
      resourceMetadataUrl: `${config.url}${RESOURCE_METADATA}`,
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
            if (error instanceof NotServedError) unserved = error;
            if (error instanceof UnauthenticatedError)
              throw new OAuthError(OAuthErrorCode.InvalidToken, error.message);
            // Known for good after the first time: a deleted company, or a wrong OLLIE_URL.
            if (unserved?.status === 404 && !missed)
              log(`sign-in: OllieFMS answered 404 when asked who is calling`);
            if (unserved?.status === 404) missed = true;
            if (!unserved) log(`sign-in: ${(error as Error).message}`);
            throw error;
          }
        },
      },
    })(request);
    // Not a refusal of the token, which would have the program throw a good sign-in away.
    return unserved ? new Response(unserved.message, { status: unserved.status }) : auth;
  };

  const signIn = new SignIn(config, log);
  /** Asks for everything the person may do: some programs otherwise ask for nothing. The server narrows it. */
  async function challenge(refusal: Response): Promise<Response> {
    const said = refusal.headers.get("www-authenticate");
    if (refusal.status !== 401 || !said) return refusal;
    const scopes = await signIn.allScopes();
    if (!scopes.length) return refusal;
    const headers = new Headers(refusal.headers);
    headers.set("www-authenticate", `${said}, scope="${scopes.join(" ")}"`);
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
    const open = pathname === "/mcp/server-card";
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
    if (pathname === "/mcp/server-card") return withCors(request, card(), true);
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
      if (!config.streams) {
        // A 2025 program that cancels a call in the same request is never answered, and would keep it open.
        const timer = setTimeout(() => res.destroy(), HOLD_MS);
        res.once("close", () => clearTimeout(timer));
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

  return {
    handle,
    close: () => mcp.close(),
  };
}
