import { readFileSync } from "node:fs";
import { McpServer, type ServerExtension } from "@modelcontextprotocol/server";
import type { Events } from "./events.js";
import { registerSkills, type SkillShelf, skillsExtension } from "./skills.js";
import { instructions, registerTools, Toolbox, type ToolContext } from "./tools.js";
import { registerViews } from "./views.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};
export const VERSION = version;
export const INFO = {
  name: "org.olliefms/mcp",
  title: "OllieFMS",
  version,
  description: "Run a trucking company's OllieFMS with your own agent, as yourself.",
  websiteUrl: "https://github.com/olliefms/olliefms-mcp",
};

/**
 * The server as one caller sees it: only what they may do is there at all. Without streams it doesn't offer to tell
 * of changes to its lists, which programs would open one for.
 */
export function buildServer(
  context: ToolContext,
  shelf: SkillShelf,
  events: Events,
  streams = true,
): McpServer {
  const skills = shelf.for(new Toolbox(context).operations);
  const extensions: ServerExtension[] = [];
  if (skills.length) extensions.push(skillsExtension(skills));
  const followed = events.for(context.caller);
  if (followed) extensions.push(followed);
  const fixed = { listChanged: false };
  const server = new McpServer(INFO, {
    instructions: instructions(context, skills.length > 0),
    extensions,
    ...(streams
      ? {}
      : { capabilities: { tools: fixed, resources: fixed, ...(skills.length ? { prompts: fixed } : {}) } }),
  });
  registerViews(server, registerTools(server, context), context.all);
  registerSkills(server, skills);
  return server;
}
