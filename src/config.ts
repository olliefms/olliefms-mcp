/** The settings, from the environment. docs/setup.md describes each one. */
export interface Config {
  /** Where people and agents reach OllieFMS: an origin. The MCP server answers at `<url>/mcp`. */
  url: string;
  /** Where this server reaches OllieFMS, when that is another address. */
  internalUrl: string;
  host: string;
  port: number;
  /** `common`: the everyday operations as tools of their own, the rest by name. `all`: a tool for each. */
  tools: "common" | "all";
  /** Offer the operations that take or give out passwords and secrets. */
  credentials: boolean;
  /** Browser origins, besides OllieFMS's own, whose pages may call this server. */
  allowedOrigins: string[];
  webhooks: boolean;
  /** For trying webhooks out on one computer. */
  webhookTestOrigins: string[];
  uploadMaxBytes: number;
}

const KNOWN = new Set([
  "MCP_HOST",
  "MCP_PORT",
  "MCP_TOOLS",
  "MCP_CREDENTIAL_TOOLS",
  "MCP_ALLOWED_ORIGINS",
  "MCP_WEBHOOKS",
  "MCP_WEBHOOK_TEST_ORIGINS",
  "MCP_UPLOAD_MAX_MB",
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

const list = (name: string, value: string | undefined) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => origin(name, s));

export function readConfig(env: Record<string, string | undefined>): Config {
  // A misspelt setting that is quietly ignored leaves someone believing it is on.
  for (const name of Object.keys(env))
    if (name.startsWith("MCP_") && !KNOWN.has(name)) throw new ConfigError(`${name} is not a setting`);
  if (!env.OLLIE_URL)
    throw new ConfigError(
      "OLLIE_URL is needed: the address people open OllieFMS at, https://fleet.example.com",
    );
  const url = origin("OLLIE_URL", env.OLLIE_URL);
  return {
    url,
    internalUrl: env.OLLIE_INTERNAL_URL ? origin("OLLIE_INTERNAL_URL", env.OLLIE_INTERNAL_URL) : url,
    host: env.MCP_HOST || "127.0.0.1",
    port: whole("MCP_PORT", env.MCP_PORT, 3100, 65535),
    tools: choice("MCP_TOOLS", env.MCP_TOOLS, ["common", "all"]),
    credentials: choice("MCP_CREDENTIAL_TOOLS", env.MCP_CREDENTIAL_TOOLS, ["off", "on"]) === "on",
    allowedOrigins: list("MCP_ALLOWED_ORIGINS", env.MCP_ALLOWED_ORIGINS),
    webhooks: choice("MCP_WEBHOOKS", env.MCP_WEBHOOKS, ["on", "off"]) === "on",
    webhookTestOrigins: list("MCP_WEBHOOK_TEST_ORIGINS", env.MCP_WEBHOOK_TEST_ORIGINS),
    uploadMaxBytes: whole("MCP_UPLOAD_MAX_MB", env.MCP_UPLOAD_MAX_MB, 25, 1024) * 1024 * 1024,
  };
}
