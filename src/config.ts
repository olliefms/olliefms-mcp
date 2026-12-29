/** The settings, from the environment. docs/setup.md describes each one. */
export interface Config {
  /**
   * Where people and agents reach OllieFMS: an origin. The MCP server answers at `<url>/mcp`. With `{tenant}` as the
   * first part of the host name it stands for every company's address, and `addressAt` gives the one asked for.
   */
  url: string;
  /** Where this server reaches OllieFMS, when that is another address. */
  internalUrl: string;
  host: string;
  port: number;
  /** `common`: the everyday operations as tools of their own, the rest by name. `all`: a tool for each. */
  tools: "common" | "all";
  /** Offer the operations that take or give out passwords and secrets. */
  credentials: boolean;
  /** Browser origins, besides OllieFMS's own, whose pages may call this server. May have `{tenant}` too. */
  allowedOrigins: string[];
  /** Let programs follow by a request that stays open. Without it every request ends with its answer. */
  streams: boolean;
  webhooks: boolean;
  /** For trying webhooks out on one computer. */
  webhookTestOrigins: string[];
  uploadMaxBytes: number;
}

const KNOWN = new Set([
  "OLLIE_MCP_HOST",
  "OLLIE_MCP_PORT",
  "OLLIE_MCP_TOOLS",
  "OLLIE_MCP_CREDENTIAL_TOOLS",
  "OLLIE_MCP_ALLOWED_ORIGINS",
  "OLLIE_MCP_STREAMS",
  "OLLIE_MCP_WEBHOOKS",
  "OLLIE_MCP_WEBHOOK_TEST_ORIGINS",
  "OLLIE_MCP_UPLOAD_MAX_MB",
]);

export class ConfigError extends Error {}

function origin(name: string, value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`${name} is not a URL: ${value}`);
  }
  if (!/^https?:$/.test(url.protocol) || url.pathname !== "/" || url.search || url.hash || url.username)
    throw new ConfigError(`${name} must be an address with no path, such as https://fleet.example.com`);
  return url.origin;
}

/** The same placeholder, and the same place for it, as in the server's own settings. */
const TENANT = "{tenant}";
export const servesMany = (config: Pick<Config, "url">) => config.url.includes(TENANT);

/** An origin that may stand for every company's: `{tenant}` is then the whole first part of its host name. */
function originOfEach(name: string, value: string): string {
  if (!value.includes("{")) return origin(name, value);
  const parts = /^(https?:\/\/)\{tenant\}\.([^{}]+)$/i.exec(value);
  // Under a bare top-level domain it would take in everybody's addresses, not only the companies'.
  if (!parts?.[1] || !parts[2] || !/^(localhost(:|\/|$)|[^./:]+\.[^./:])/i.test(parts[2]))
    throw new ConfigError(
      `${name} may have ${TENANT} only as the first part, as in https://${TENANT}.example.com`,
    );
  return origin(name, `${parts[1]}t.${parts[2]}`).replace("//t.", `//${TENANT}.`);
}

/** One company's addresses. */
export type Address = Pick<Config, "url" | "internalUrl" | "allowedOrigins">;

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The company a request is for, from its Host header. Anybody can write anything there, so it only ever fills in
 * the one label that the settings leave open: null when it isn't an address of that form.
 */
export function addressAt(config: Address, host: string | undefined): Address | null {
  const { protocol, host: pattern } = new URL(config.url.replace(TENANT, "t"));
  const suffix = pattern.slice(1);
  const asked = (host ?? "").toLowerCase().replace(protocol === "https:" ? /:443$/ : /:80$/, "");
  if (!asked.endsWith(suffix)) return null;
  const tenant = asked.slice(0, -suffix.length);
  if (!LABEL.test(tenant)) return null;
  // LABEL lets nothing through that this would change. It keeps the name a name if LABEL is ever loosened.
  const fill = (address: string) => address.replace(TENANT, encodeURIComponent(tenant));
  return {
    url: fill(config.url),
    internalUrl: fill(config.internalUrl),
    allowedOrigins: config.allowedOrigins.map(fill),
  };
}

function choice<T extends string>(name: string, value: string | undefined, options: readonly [T, ...T[]]): T {
  if (!value) return options[0];
  const found = options.find((o) => o === value);
  if (!found) throw new ConfigError(`${name} must be ${options.join(" or ")}, not ${value}`);
  return found;
}

function whole(name: string, value: string | undefined, fallback: number, max: number): number {
  if (!value) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max)
    throw new ConfigError(`${name} must be a whole number from 1 to ${max}`);
  return n;
}

const list = (name: string, value: string | undefined, read = origin) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => read(name, s));

export function readConfig(env: Record<string, string | undefined>): Config {
  // A misspelt setting that is quietly ignored leaves someone believing it is on.
  for (const name of Object.keys(env))
    if (name.startsWith("OLLIE_MCP_") && !KNOWN.has(name)) throw new ConfigError(`${name} is not a setting`);
  if (!env.OLLIE_URL)
    throw new ConfigError(
      "OLLIE_URL is needed: the address people open OllieFMS at, https://fleet.example.com",
    );
  const url = originOfEach("OLLIE_URL", env.OLLIE_URL);
  const internalUrl = env.OLLIE_INTERNAL_URL
    ? originOfEach("OLLIE_INTERNAL_URL", env.OLLIE_INTERNAL_URL)
    : url;
  // OllieFMS tells companies apart by the address it is called at.
  if (url.includes(TENANT) !== internalUrl.includes(TENANT))
    throw new ConfigError(`OLLIE_URL and OLLIE_INTERNAL_URL must both have ${TENANT}, or neither`);
  const allowedOrigins = list("OLLIE_MCP_ALLOWED_ORIGINS", env.OLLIE_MCP_ALLOWED_ORIGINS, originOfEach);
  if (!url.includes(TENANT) && allowedOrigins.some((o) => o.includes(TENANT)))
    throw new ConfigError(`OLLIE_MCP_ALLOWED_ORIGINS may have ${TENANT} only when OLLIE_URL has it`);
  return {
    url,
    internalUrl,
    host: env.OLLIE_MCP_HOST || "127.0.0.1",
    port: whole("OLLIE_MCP_PORT", env.OLLIE_MCP_PORT, 3100, 65535),
    tools: choice("OLLIE_MCP_TOOLS", env.OLLIE_MCP_TOOLS, ["common", "all"]),
    credentials: choice("OLLIE_MCP_CREDENTIAL_TOOLS", env.OLLIE_MCP_CREDENTIAL_TOOLS, ["off", "on"]) === "on",
    allowedOrigins,
    streams: choice("OLLIE_MCP_STREAMS", env.OLLIE_MCP_STREAMS, ["on", "off"]) === "on",
    webhooks: choice("OLLIE_MCP_WEBHOOKS", env.OLLIE_MCP_WEBHOOKS, ["on", "off"]) === "on",
    webhookTestOrigins: list("OLLIE_MCP_WEBHOOK_TEST_ORIGINS", env.OLLIE_MCP_WEBHOOK_TEST_ORIGINS),
    uploadMaxBytes: whole("OLLIE_MCP_UPLOAD_MAX_MB", env.OLLIE_MCP_UPLOAD_MAX_MB, 25, 1024) * 1024 * 1024,
  };
}
