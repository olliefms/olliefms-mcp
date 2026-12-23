import { describe, expect, it } from "vitest";
import { admits, type Operation, type Risk } from "../src/operations.js";
import { forbiddenHere } from "../src/rules.js";
import { SkillShelf } from "../src/skills.js";
import { COMMON } from "../src/tools.js";
import { catalog, operation, withCredentials } from "./fixtures.js";

const all = [...catalog.operations.values()];

describe("the catalog", () => {
  it("puts an operation's path, query and body inputs together", () => {
    const { input } = operation("loads.update");
    expect(input.required).toContain("id");
    expect(input.properties).toHaveProperty("specialInstructions");
    expect(operation("invoices.pdf").answer).toBe("file");
    expect(operation("loads.list")).toMatchObject({
      paged: true,
      answerFields: expect.arrayContaining(["loadNumber"]),
    });
  });

  it("writes every reference out", () => {
    expect(JSON.stringify(all.map((o) => o.input))).not.toContain("$ref");
  });

  it("holds every common tool", () => {
    for (const id of COMMON) expect(catalog.operations.has(id), id).toBe(true);
  });

  // Read together: a host may let the first group run unasked. A new operation shows up here to be placed.
  it.each(["read", "change", "lasting"] as Risk[])("knows which operations are %s", (risk) => {
    const some = all.filter((o) => o.risk === risk && (risk !== "read" || o.method !== "GET"));
    expect(some.map((o) => o.id).sort()).toMatchSnapshot();
  });

  it("keeps passwords and secrets out of conversations unless told otherwise", () => {
    expect([...catalog.withheld.keys()].sort()).toMatchSnapshot();
    expect(withCredentials.operations.has("webhooks.create")).toBe(true);
    expect(catalog.withheld.has("devices.createPairingCode")).toBe(true);
    // Public: only the tablet itself trades its code for a secret.
    expect(withCredentials.operations.has("devices.pair")).toBe(false);
    expect(operation("idp.users.create").input.properties).not.toHaveProperty("password");
    // One nobody has listed yet, from a newer server.
    const code = withCredentials.operations.get("devices.createPairingCode") as Operation;
    const unknown = { ...code, id: "gates.createCode" };
    expect(forbiddenHere(unknown, { credentials: false })).toContain("secret");
    expect(forbiddenHere(unknown, { credentials: true })).toBeNull();
  });
});

it("lets a scope stand for its own :self form, not the other way round", () => {
  const own = { scopes: ["loads:read:self"] };
  expect(admits(new Set(["loads:read"]), own)).toBe(true);
  expect(admits(new Set(["loads:read:self"]), { scopes: ["loads:read"] })).toBe(false);
  expect(admits(new Set(), { scopes: [] })).toBe(true);
});

it("has skills that name only operations there are", async () => {
  const { skills } = await SkillShelf.load();
  expect(skills.length).toBeGreaterThan(5);
  for (const { name, content, needs } of skills) {
    const named = [...content.matchAll(/`([a-zA-Z]+(?:\.[a-zA-Z]+)+)`/g)].map((m) => m[1] as string);
    expect(
      [...needs, ...named].filter((id) => !catalog.operations.has(id)),
      name,
    ).toEqual([]);
  }
});
