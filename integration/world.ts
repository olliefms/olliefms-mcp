// The pieces an installation has: OllieFMS, this server beside it, and the proxy that puts both on one address.
import { createServer, request, type Server } from "node:http";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import {
  completeAuthorization,
  createAuthorizationRequest,
  createClient,
  type OllieClient,
  staticToken,
} from "@olliefms/sdk";
import { readConfig } from "../src/config.js";
import { startHttp } from "../src/http.js";
import { SkillShelf } from "../src/skills.js";

export const PUBLIC = "http://localhost:3000";
const INTERNAL = "http://localhost:3001";
const MCP_PORT = 3100;
const REDIRECT = "http://localhost:8765/callback";

function proxy(): Promise<Server> {
  const server = createServer((req, res) => {
    const mcp = /^\/mcp(\/|$|\?)/.test(req.url ?? "");
    const onward = request(
      { port: mcp ? MCP_PORT : 3001, path: req.url, method: req.method, headers: req.headers },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers);
        res.flushHeaders();
        answer.pipe(res);
      },
    );
    onward.on("error", () => res.destroy());
    res.on("close", () => onward.destroy());
    req.pipe(onward);
  });
  return new Promise((resolve) => server.listen(3000, () => resolve(server)));
}

export async function startWorld(env: Record<string, string> = {}) {
  const front = await proxy();
  const problems: string[] = [];
  const copy = async (port: number) =>
    startHttp(
      readConfig({ OLLIE_URL: PUBLIC, OLLIE_INTERNAL_URL: INTERNAL, OLLIE_MCP_PORT: String(port), ...env }),
      await SkillShelf.load(),
      (line) => problems.push(line),
    );
  const mcp = await copy(MCP_PORT);
  return {
    problems,
    /** Another copy of this server, beside the one the proxy sends people to. */
    copy,
    async stop() {
      await mcp.close();
      front.closeAllConnections();
      await new Promise((resolve) => front.close(resolve));
    },
  };
}

/** A browser at the sign-in page: keeps cookies, follows the form, stops at the program's own address. */
export async function browse(url: string, username: string, password: string): Promise<string> {
  const cookies = new Map<string, string>();
  // Not fetch: Node's says Sec-Fetch-Mode: cors, and the page is for navigation.
  const go = (to: string, form?: URLSearchParams) =>
    new Promise<{ status: number; location: string | undefined; text: string }>((resolve, reject) => {
      const headers: Record<string, string> = {
        cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(form ? { origin: new URL(to).origin, "content-type": "application/x-www-form-urlencoded" } : {}),
      };
      const req = request(to, { method: form ? "POST" : "GET", headers }, async (res) => {
        for (const line of res.headers["set-cookie"] ?? []) {
          const [, name, value] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
          if (name) cookies.set(name, value ?? "");
        }
        let text = "";
        for await (const chunk of res.setEncoding("utf8")) text += chunk;
        resolve({ status: res.statusCode ?? 0, location: res.headers.location, text });
      });
      req.on("error", reject);
      req.end(form?.toString());
    });
  let at = url;
  for (let i = 0; i < 10; i++) {
    let res = await go(at);
    if (res.status === 200) {
      const page = res.text;
      const field = (name: string) =>
        (new RegExp(`name="${name}" value="([^"]*)"`).exec(page)?.[1] ?? "").replaceAll("&amp;", "&");
      const form = {
        oauth_query: field("oauth_query"),
        csrf: field("csrf"),
        method: "password",
        username,
        password,
      };
      res = await go(new URL("/idp/sign-in", at).href, new URLSearchParams(form));
    }
    if (!res.location) throw new Error(`Sign-in stopped at ${at}: ${res.status} ${res.text}`);
    at = new URL(res.location, at).href;
    if (/^http:\/\/(localhost|127\.0\.0\.1):8765\/callback/.test(at)) return at;
  }
  throw new Error("Sign-in went round in circles");
}

export async function signIn(username: string, password: string, clientId = "agent"): Promise<string> {
  const web = { server: PUBLIC, clientId };
  const asked = await createAuthorizationRequest({ ...web, redirectUri: REDIRECT });
  const callbackUrl = await browse(asked.url, username, password);
  return (await completeAuthorization({ ...web, request: asked, callbackUrl })).access_token;
}

export const api = (token: string): OllieClient =>
  createClient({ baseUrl: PUBLIC, auth: staticToken(token) });

export async function connect(token: string, extensions: unknown[] = []): Promise<Client> {
  const client = new Client({ name: "integration", version: "1.0.0" }, { extensions } as never);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${PUBLIC}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

/** What a tool said, and whether it called it a failure. */
export async function use(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: args });
  const [first] = result.content as { type: string; text?: string }[];
  const text = first?.text ?? "";
  return {
    failed: result.isError === true,
    text,
    content: result.content as { type: string; [key: string]: unknown }[],
    // biome-ignore lint/suspicious/noExplicitAny: an answer's shape is the server's own.
    json: (): any => JSON.parse(text),
  };
}
