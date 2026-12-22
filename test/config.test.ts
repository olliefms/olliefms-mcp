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
    webhooks: true,
  });
});

it.each([
  [{}, "OLLIE_URL is needed"],
  [{ OLLIE_URL: "https://fleet.example.com/app" }, "no path"],
  [{ OLLIE_URL, OLLIE_MCP_TOOL: "all" }, "OLLIE_MCP_TOOL is not a setting"],
  [{ OLLIE_URL, OLLIE_MCP_TOOLS: "some" }, "common or all"],
  [{ OLLIE_URL, OLLIE_MCP_PORT: "0" }, "whole number"],
])("refuses %j", (env, message) => {
  expect(() => readConfig(env as Record<string, string>)).toThrow(message);
});
