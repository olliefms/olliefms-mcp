import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { SkillsExtension, skillEntry } from "@modelcontextprotocol/server/ext/skills";
import * as z from "zod/v4";
import { text } from "./results.js";
import { asTools } from "./tools.js";

interface Skill {
  name: string;
  description: string;
  /** The operations it can't be done without: a caller who may not use them all is not shown it. Any of a group does. */
  needs: string[][];
  content: string;
  entry: Awaited<ReturnType<typeof skillEntry>>;
}

/** How common jobs are done in OllieFMS, each a folder in skills/ with a SKILL.md. */
export class SkillShelf {
  private constructor(readonly skills: readonly Skill[]) {}

  static async load(root = fileURLToPath(new URL("../skills/", import.meta.url))): Promise<SkillShelf> {
    const names = (await readdir(root, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    const skills = await Promise.all(
      names.sort().map(async (name) => {
        const written = await readFile(`${root}/${name}/SKILL.md`, "utf8");
        // The head names operations as the API does, for this server.
        const head = /^---\n[\s\S]*?\n---\n/.exec(written)?.[0] ?? "";
        const content = head + asTools(written.slice(head.length));
        const entry = await skillEntry(name, { "SKILL.md": content });
        const { description, metadata } = entry.frontmatter as {
          description: string;
          metadata?: { needs?: string };
        };
        return {
          name,
          description,
          needs: (metadata?.needs ?? "")
            .split(",")
            .filter(Boolean)
            .map((group) => group.split("|")),
          content,
          entry,
        };
      }),
    );
    return new SkillShelf(skills);
  }

  for(operations: { has(id: string): boolean }): Skill[] {
    return this.skills.filter((s) => s.needs.every((group) => group.some((id) => operations.has(id))));
  }
}

export function skillsExtension(skills: readonly Skill[]): SkillsExtension {
  const at = (uri: string) => skills.find((s) => s.entry.uri === uri);
  return new SkillsExtension({
    source: {
      list: async () => ({ skills: skills.map((s) => s.entry) }),
      get: async (uri) => at(uri)?.entry,
      read: async (uri) => {
        const skill = at(uri);
        return skill && { text: skill.content, mimeType: "text/markdown" };
      },
    },
  });
}

/** The same skills for a program that doesn't know the extension: as prompts to pick, and as a tool. */
export function registerSkills(server: McpServer, skills: readonly Skill[]): void {
  if (!skills.length) return;
  const body = (skill: Skill) => skill.content.replace(/^---\n[\s\S]*?\n---\n/, "").trim();
  for (const skill of skills)
    server.registerPrompt(skill.name, { description: skill.description }, () => ({
      messages: [{ role: "user", content: { type: "text", text: body(skill) } }],
    }));
  server.registerTool(
    "get_skill",
    {
      title: "Get a skill",
      description: `How a common job is done here, step by step. Read the one that fits before starting:\n${skills
        .map((s) => `- ${s.name}: ${s.description}`)
        .join("\n")}`,
      inputSchema: z.object({ name: z.enum(skills.map((s) => s.name) as [string, ...string[]]) }),
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async ({ name }) => text(body(skills.find((s) => s.name === name) as Skill)) as CallToolResult,
  );
}
