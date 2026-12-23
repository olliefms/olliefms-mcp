import { randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { StdioServerTransport, serveStdio } from "@modelcontextprotocol/server/stdio";
import {
  clientCredentials,
  completeAuthorization,
  createAuthorizationRequest,
  refreshingToken,
  type StoreLock,
  signOut,
  type TokenProvider,
  type TokenSet,
  type TokenStore,
} from "@olliefms/sdk";
import { Api, type TokenSource } from "./api.js";
import type { Config } from "./config.js";
import { Events, Subscribers } from "./events.js";
import { Identities } from "./identity.js";
import { Library } from "./library.js";
import { failure, text } from "./results.js";
import { buildServer } from "./server.js";
import type { SkillShelf } from "./skills.js";
import type { FileAccess } from "./tools.js";

/** The port the browser comes back to after signing in. The client is registered with this address. */
export const CALLBACK = "http://127.0.0.1:8765/callback";
const PAGE_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".heic": "image/heic",
  ".webp": "image/webp",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
};

export interface Account {
  clientId: string;
  clientSecret?: string | undefined;
}

const folder = () => join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "olliefms-mcp");
const storeFile = (url: string, clientId: string) =>
  join(folder(), `${`${new URL(url).host}-${clientId}`.replace(/[^\w.-]/g, "_")}.json`);

/** Tokens in a file only this user can read. Every process signed in to the same server shares it. */
export function fileStore(file: string): TokenStore {
  return {
    async get() {
      try {
        return JSON.parse(await readFile(file, "utf8")) as TokenSet;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async set(tokens) {
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      const next = `${file}.${randomUUID()}`;
      await writeFile(next, JSON.stringify(tokens), { mode: 0o600 });
      await rename(next, file);
    },
    async clear() {
      await rm(file, { force: true });
    },
  };
}

const LOCK_STALE_MS = 60_000;
const isStale = (lock: string) =>
  stat(lock).then(
    (s) => Date.now() - s.mtimeMs > LOCK_STALE_MS,
    () => false,
  );

/** Removes a stale lock. One program at a time looks again and removes it, or it could remove its successor. */
async function clearStale(lock: string): Promise<void> {
  const guard = `${lock}.clearing`;
  try {
    await writeFile(guard, "", { flag: "wx", mode: 0o600 });
  } catch {
    if (await isStale(guard)) await rm(guard, { force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    return;
  }
  try {
    if (await isStale(lock)) await rm(lock, { force: true });
  } finally {
    await rm(guard, { force: true });
  }
}

/** A refresh token works once, so two programs sharing a sign-in take turns to use it. */
export function fileLock(file: string): StoreLock {
  return async (run) => {
    const lock = `${file}.lock`;
    const mine = randomUUID();
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    for (;;) {
      try {
        await writeFile(lock, mine, { flag: "wx", mode: 0o600 });
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // Left behind by a program that was stopped half way.
        if (await isStale(lock)) await clearStale(lock);
        else await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
    try {
      return await run();
    } finally {
      if ((await readFile(lock, "utf8").catch(() => "")) === mine) await rm(lock, { force: true });
    }
  };
}

function provider(url: string, { clientId, clientSecret }: Account): TokenProvider {
  if (clientSecret) return clientCredentials({ server: url, clientId, clientSecret });
  const file = storeFile(url, clientId);
  return refreshingToken({ server: url, clientId, store: fileStore(file), lock: fileLock(file) });
}

/** Signs in through the person's own browser and keeps the result for later runs. */
export async function login(url: string, clientId: string, say: (line: string) => void): Promise<void> {
  const request = await createAuthorizationRequest({ server: url, clientId, redirectUri: CALLBACK });
  const { port, hostname } = new URL(CALLBACK);
  const callbackUrl = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      if (!req.url?.startsWith("/callback")) return void res.writeHead(404).end();
      res.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" });
      res.end("You can close this page and go back to the terminal.");
      server.close();
      resolve(new URL(req.url, CALLBACK).href);
    });
    server.once("error", reject);
    server.listen(Number(port), hostname, () =>
      say(`Open this address in your browser to sign in:\n\n${request.url}\n`),
    );
  });
  const tokens = await completeAuthorization({ server: url, clientId, request, callbackUrl });
  const file = storeFile(url, clientId);
  await fileLock(file)(async () => fileStore(file).set(tokens));
  await chmod(file, 0o600);
  say("Signed in.");
}

export async function logout(url: string, clientId: string): Promise<void> {
  const file = storeFile(url, clientId);
  await signOut({ server: url, clientId, store: fileStore(file), lock: fileLock(file) });
}

/** Files where the agent runs too: read from a path, saved to a folder. */
const localFiles: FileAccess = {
  describe: "The pages in order: the path of a PDF or a photo on this computer, or its base64",
  async hand(operation, _input, answer) {
    const target = await mkdtemp(join(tmpdir(), "olliefms-mcp-"));
    const file = join(target, basename(answer.name ?? operation.id).replace(/[^\w.() -]/g, "_"));
    await writeFile(file, Buffer.from(await answer.response.arrayBuffer()), { mode: 0o600 });
    return text(`Saved the file (${answer.type}) to ${file}`);
  },
  async take(_operation, _input, files) {
    if (!files.length) return failure("Nothing was added: give the document's pages in files.");
    const pages = [];
    for (const { path, base64, name } of files) {
      if (path) {
        const type = PAGE_TYPES[extname(path).toLowerCase()];
        if (!type) return failure(`Nothing was added: ${path} is not a PDF, JPEG, PNG, HEIC, WebP or TIFF.`);
        let bytes: Buffer;
        try {
          bytes = await readFile(path);
        } catch (error) {
          return failure(`Nothing was added: ${path} can't be read (${(error as Error).message}).`);
        }
        pages.push({ name: name ?? basename(path), type, bytes: new Blob([new Uint8Array(bytes)]) });
      } else if (!base64) return failure("Nothing was added: one of the files is empty.");
      else
        pages.push({
          name: name ?? "page",
          type: "",
          bytes: new Blob([Buffer.from(base64, "base64")]),
        });
    }
    return pages;
  },
};

/** The MCP server for one program on this computer, over its standard input and output. */
export async function runStdio(config: Config, account: Account, shelf: SkillShelf): Promise<void> {
  const tokens = provider(config.url, account);
  const source: TokenSource = {
    get: () => tokens.getToken(),
    renew: (refused) => tokens.invalidate?.(refused),
  };
  const api = new Api(config.internalUrl);
  const library = new Library(config.internalUrl, config);
  const identities = new Identities(config.internalUrl);
  const subscribers = new Subscribers();
  // The sign-in renews itself, so it has no end that anything here should wait for.
  const caller = {
    ...(await identities.ask(await source.get(), source)),
    expiresAt: Number.POSITIVE_INFINITY,
  };
  subscribers.saw(caller);
  const events = new Events({
    api,
    library,
    subscribers,
    streams: true,
    webhooks: null,
    callerOf: () => caller,
  });
  await library.open();
  serveStdio(
    async () =>
      buildServer(
        { api, caller, knowledge: await library.open(), files: localFiles, all: config.tools === "all" },
        shelf,
        events,
      ),
    {
      // Room for a document's pages, which come as base64.
      transport: new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize: 25 * 1024 * 1024 }),
      onerror: (error) => console.error(`mcp: ${error.message}`),
    },
  );
}
