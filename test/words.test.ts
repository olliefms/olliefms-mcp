import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Api } from "../src/api.js";
import type { OpenApi, Schema } from "../src/operations.js";
import { SkillShelf } from "../src/skills.js";
import { COMMON, EXAMPLES, Toolbox } from "../src/tools.js";
import { wordsFor } from "../src/words.js";
import { caller, catalog, knowledge, operation } from "./fixtures.js";

const doc = JSON.parse(readFileSync(new URL("./openapi.json", import.meta.url), "utf8")) as OpenApi;
const words = wordsFor(doc);
const box = (all = false) =>
  new Toolbox({ api: new Api("http://ollie"), caller: caller(), knowledge, files: {} as never, all });
const input = (id: string, name: string) => operation(id).input.properties?.[name] as Schema;

it.each([
  ["Read GET /v1/trips/{id}/tips.", "Read trips.tips."],
  ["kept as POST /v1/hos/hours.", "kept as hos.hours.create."],
  ["GET and PATCH /v1/loads/{loadId}", "loads.get and loads.update"],
  ["GET|PATCH /v1/loads/{id}", "loads.get and loads.update"],
  ["GET\n/v1/loads", "loads.list"],
  ["POST /v1/nothing/here", "POST /v1/nothing/here"],
  ["GET and DELETE /v1/me", "GET and DELETE /v1/me"],
  ["On a trip. Accepts Idempotency-Key.", "On a trip."],
  ["is refused (409 stop-order)", "is refused (409 stop-order)"],
  ["PATCH miles with null to go back", "Set miles to null to go back"],
])("says %j as %j", (said, meant) => {
  expect(words(said)).toBe(meant);
});

it("leaves no words for a web client in what an agent reads of an operation", () => {
  for (const o of catalog.operations.values()) {
    const said = JSON.stringify([o.summary, o.description, o.input]);
    expect(said, o.id).not.toMatch(/Accepts Idempotency-Key|parameter repeated/);
    expect(said, o.id).not.toMatch(/(GET|POST|PUT|PATCH|DELETE) \/v1/);
  }
});

it("says what a filter takes", () => {
  expect(input("loads.list", "status")).toMatchObject({
    type: "array",
    description: "Only these statuses. Any of: open, cancelled, invoiced",
  });
  expect(input("documents.list", "archived")).toMatchObject({ type: "boolean" });
  // This one also takes "any".
  expect(input("terminals.list", "archived")).toMatchObject({ type: "string" });
});

it("says a choice or nothing without a null among the choices", () => {
  expect(input("checkCalls.create", "delayReason")).toMatchObject({
    anyOf: [{ type: "string", enum: expect.arrayContaining(["weather"]) }, { type: "null" }],
  });
  for (const o of catalog.operations.values())
    expect(JSON.stringify(o.input), o.id).not.toMatch(/"enum":\[[^\]]*null/);
});

it("still takes null for such a choice, and no other word", async () => {
  const check = (delayReason: unknown) =>
    box().check(operation("checkCalls.create"), { id: "00000000-0000-4000-8000-000000000001", delayReason });
  const of = async (value: unknown) => JSON.stringify(await check(value));
  expect(await of(null)).not.toContain("delayReason");
  expect(await of("weather")).not.toContain("delayReason");
  expect(await of("bored")).toContain("delayReason");
});

it("ends a summary before the description goes on", () => {
  const { about } = JSON.parse(box().explainOperation(operation("attention.list")));
  expect(about).toMatch(/^List what needs the caller's attention\.\n\n/);
});

it("sends an agent to a tool that is there", () => {
  const use = (id: string, all?: boolean) =>
    JSON.parse(box(all).explainOperation(operation(id))).use as string;
  expect(use("loads.get")).toBe("loads_get");
  expect(use("invoices.list")).toBe("read_data");
  expect(use("invoices.list", true)).toBe("invoices_list");
  for (const [risk, id] of Object.entries(EXAMPLES)) {
    expect(operation(id).risk).toBe(risk);
    expect(use(id)).not.toBe(id.replace(".", "_"));
  }
});

it("has skills call everyday operations by their tools' names", async () => {
  const { skills } = await SkillShelf.load();
  const daily = skills.find((s) => s.name === "daily-review");
  expect(daily?.content).toContain("`attention_list`");
  expect(daily?.content).toContain("`facilityTips.list`");
  for (const { name, content, needs } of skills) {
    const body = content.replace(/^---\n[\s\S]*?\n---\n/, "");
    for (const id of COMMON) expect(body.includes(`\`${id}\``), `${name} ${id}`).toBe(false);
    for (const id of needs) expect(catalog.operations.has(id), `${name} ${id}`).toBe(true);
  }
});
