import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { Api } from "../src/api.js";
import { Catalog, type OpenApi, type Schema } from "../src/operations.js";
import { SkillShelf } from "../src/skills.js";
import { COMMON, EXAMPLES, Toolbox } from "../src/tools.js";
import { documentInput } from "../src/views.js";
import { wordsFor } from "../src/words.js";
import { caller, catalog, fakeFetch, knowledge, operation } from "./fixtures.js";

const doc = JSON.parse(readFileSync(new URL("./openapi.json", import.meta.url), "utf8")) as OpenApi;
const { description, guide } = wordsFor(doc);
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
  [
    "To change one stop, PATCH /v1/loads/{id}/stops/{stopId} instead.",
    "To change one stop, use loads.updateStop instead.",
  ],
  [
    "clear it (PATCH /v1/drivers/{id}, /v1/trucks/{id} or /v1/trailers/{id}).",
    "clear it (drivers.update, trucks.update or trailers.update).",
  ],
  [
    "To change one, PATCH /v1/loads/{id} or /v1/trips/{id}.",
    "To change one, use loads.update or trips.update.",
  ],
  ["GET and PATCH /v1/loads/{id} or /v1/trips/{id}", "loads.get and loads.update or /v1/trips/{id}"],
  ["PATCH /v1/loads/{id} or /v1/nothing/here", "loads.update or /v1/nothing/here"],
  ["/v1/trips/{id}/route draws it", "trips.route draws it"],
  ["/v1/loads/{id}", "/v1/loads/{id}"],
  ["https://tms.example.com/v1/events", "https://tms.example.com/v1/events"],
  ["Ask (/v1/events).", "Ask (events.list)."],
  ["POST /v1/devices/pair", "POST /v1/devices/pair"],
  ["On a trip. Accepts Idempotency-Key.", "On a trip."],
  ["is refused (409 stop-order)", "is refused (409 stop-order)"],
  ["PATCH miles with null to go back", "Set miles to null to go back"],
])("says %j as %j", (said, meant) => {
  expect(description(said)).toBe(meant);
});

it.each([
  [
    "PUT /v1/trips/{id}/completion closes it; DELETE reopens it",
    "trips.complete (PUT /v1/trips/{id}/completion) closes it; DELETE reopens it",
  ],
  ["`GET /v1/loads?status=open`", "`loads.list (GET /v1/loads?status=open)`"],
  ["GET /v1/me/changes/stream streams", "GET /v1/me/changes/stream streams"],
])("puts the name before a route in the guide: %j", (said, meant) => {
  expect(guide(said)).toBe(meant);
});

it("makes one schema for add_document, however many servers are built", () => {
  const add = operation("documents.create");
  expect(documentInput(add)).toBe(documentInput(add));
});

it("leaves no words for a web client in what an agent reads of an operation", () => {
  for (const o of catalog.operations.values()) {
    const said = JSON.stringify([o.summary, o.description, o.input]);
    expect(said, o.id).not.toMatch(/Accepts Idempotency-Key|parameter repeated/);
    // The address a browser comes back to is meant as one.
    if (o.id !== "modules.connect") expect(said, o.id).not.toMatch(/\/v1\//);
  }
});

it("describes every operation in words, not by its name", () => {
  // One that fails here needs a summary in the server's API, or in SUMMARIES until it has one.
  const raw = Object.values(doc.paths).flatMap((item) => Object.values(item) as Record<string, string>[]);
  for (const o of catalog.operations.values()) {
    const { summary, description: about } = raw.find((r) => r.operationId === o.id) ?? {};
    expect(o.summary, o.id).toMatch(/\w \w/);
    if (!summary && !about) expect(o.summary, o.id).toMatch(/^[A-Z]/);
  }
});

it("describes one that a later server adds without a word", () => {
  const paths = {
    "/v1/users/{id}/keys": {
      delete: { operationId: "users.deleteOldKeys", "x-required-scopes": [], responses: {} },
    },
  };
  const later = new Catalog({ paths } as never, { credentials: false });
  expect(later.operations.get("users.deleteOldKeys")?.summary).toBe("users: delete old keys");
});

it("names operations, not routes, when OllieFMS refuses", async () => {
  const refused = async (body: object) => {
    const { fetch } = fakeFetch({ status: 409, body });
    const toolbox = new Toolbox({
      api: new Api("http://ollie", fetch),
      caller: caller(),
      knowledge,
      files: {} as never,
      all: false,
    });
    return JSON.stringify((await toolbox.run(operation("accounting.getBooks"), {})).content);
  };
  const type = "https://olliefms.org/problems/books-not-open";
  expect(await refused({ type, detail: "Open the books first (POST /v1/accounting/books)" })).toContain(
    "(409 books-not-open): Open the books first (accounting.openBooks)",
  );
  expect(await refused({ type, errors: [{ path: "a", message: "see GET /v1/loads/{id}" }] })).toContain(
    "- a: see loads.get",
  );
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
    for (const id of needs.flat()) expect(catalog.operations.has(id), `${name} ${id}`).toBe(true);
  }
});

it("shows how to move from v2 to the office and to the account made for it, not to drivers", async () => {
  const shelf = await SkillShelf.load();
  const shown = (...ids: string[]) => shelf.for(new Set(ids)).map((s) => s.name);
  expect(shown("loads.create")).toContain("move-from-v2");
  expect(shown("v2Import.get")).toEqual(["move-from-v2"]);
  expect(shown("me.trips")).not.toContain("move-from-v2");
});
