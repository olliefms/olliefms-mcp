import { expect, it } from "vitest";
import { readConfig } from "../src/config.js";

const OLLIE_URL = "https://fleet.example.com";

it("needs only the server's address", () => {
  expect(readConfig({ OLLIE_URL })).toMatchObject({
    url: OLLIE_URL,
    internalUrl: OLLIE_URL,
    port: 3100,
    tools: "common",
    credentials: false,
    streams: true,
    webhooks: true,
  });
});

it.each([
  [{}, "OLLIE_URL is needed"],
  [{ OLLIE_URL: "https://fleet.example.com/app" }, "no path"],
  [{ OLLIE_URL, OLLIE_MCP_TOOL: "all" }, "OLLIE_MCP_TOOL is not a setting"],
  [{ OLLIE_URL, OLLIE_MCP_TOOLS: "some" }, "common or all"],
  [{ OLLIE_URL, OLLIE_MCP_STREAMS: "no" }, "on or off"],
  [{ OLLIE_URL, OLLIE_MCP_PORT: "0" }, "whole number"],
  [{ OLLIE_URL: "https://{tenant}" }, "only as the first part"],
  [{ OLLIE_URL: "https://{tenant}.com" }, "only as the first part"],
  [{ OLLIE_URL: "https://x-{tenant}.example.com" }, "only as the first part"],
  [{ OLLIE_URL: "https://www.{tenant}.example.com" }, "only as the first part"],
  [{ OLLIE_URL: "https://{tenant}.{tenant}.example.com" }, "only as the first part"],
  [{ OLLIE_URL: "https://{company}.example.com" }, "only as the first part"],
  [{ OLLIE_URL: "https://{tenant}.example.com/app" }, "no path"],
  [{ OLLIE_URL: "https://{tenant}.example.com", OLLIE_INTERNAL_URL: "http://ollie:3000" }, "or neither"],
  [{ OLLIE_URL, OLLIE_INTERNAL_URL: "http://{tenant}.ollie.internal:3000" }, "or neither"],
  [{ OLLIE_URL, OLLIE_MCP_ALLOWED_ORIGINS: "https://{tenant}.example.com" }, "only when OLLIE_URL has it"],
])("refuses %j", (env, message) => {
  expect(() => readConfig(env as Record<string, string>)).toThrow(message);
});
