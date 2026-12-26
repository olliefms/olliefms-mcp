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

  it("joins a record built on another, so that the fields of both may be sent", async () => {
    const { input, bodyFields } = operation("trips.update");
    expect(bodyFields).toEqual(expect.arrayContaining(["truckId", "stops", "loadedMiles", "tripNumber"]));
    expect(input.properties).not.toHaveProperty("body");
    expect(input.required).toEqual(["id"]);
    const takesBody = [...withCredentials.operations.values()].filter((o) => o.input.properties?.body);
    // One takes whatever a module has, the other two things by the same name.
    expect(takesBody.map((o) => o.id).sort()).toMatchInlineSnapshot(`
      [
        "idp.clients.create",
        "modules.settings.put",
      ]
    `);
  });

  it("puts the shapes a body can have in one, and says which go together", () => {
    const { input, bodyFields, description } = operation("payPlans.preview");
    expect(bodyFields).toEqual(expect.arrayContaining(["driverIds", "fleetId", "planId", "fromTerminals"]));
    expect(input.required).toEqual([]);
    expect(description).toContain(
      "never a mixture: driverIds with payPlanId; or fleetId with payPlanId; or planId",
    );
    // The API says that these terms may be null, which only holds for them as a field.
    expect(operation("drivers.minimumPay.put").input.required).toEqual(["id", "basis"]);
  });

  it("writes every reference out", () => {
    expect(JSON.stringify(all.map((o) => o.input))).not.toContain("$ref");
  });

  it("holds every common tool", () => {
    for (const id of COMMON) expect(catalog.operations.has(id), id).toBe(true);
  });

  it("takes no name of its own that an operation already uses", () => {
    for (const { id, body, input } of all) {
      const own = Object.keys(input.properties ?? {});
      expect(own, id).not.toContain("fields");
      expect(own, id).not.toContain("idempotencyKey");
      if (body === "multipart") expect(own, id).not.toContain("files");
    }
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
    // The server takes these from a tablet only.
    for (const id of ["me.changes", "me.reportHealth"])
      expect(withCredentials.withheld.get(id), id).toContain("tablet");
    // Everything the company has, in one link.
    for (const id of ["export.get", "export.records", "export.files"])
      expect(withCredentials.withheld.get(id), id).toContain("An owner can get it");
    for (const id of ["instance.tenants.scheduleDeletion", "instance.tenants.cancelDeletion"])
      expect(withCredentials.withheld.get(id), id).toContain("without an agent");
    // Recorded for the company as a person's own look. The company's administrators may ask who looked.
    expect(withCredentials.withheld.get("instance.tenants.supportLook")).toContain("themselves");
    expect(operation("settings.supportAccess.list").risk).toBe("read");
    expect(operation("idp.users.create").input.properties).not.toHaveProperty("password");
    // Nor who may sign in as almost anybody in the company. How it is set may be read.
    for (const id of ["idp.companySignIn.set", "idp.companySignIn.remove"])
      expect(withCredentials.withheld.get(id), id).toContain("without an agent");
    expect(operation("idp.companySignIn.get").risk).toBe("read");
    const later = { ...operation("idp.companySignIn.get"), id: "idp.companySignIn.rotateSecret" };
    expect(forbiddenHere(later, { credentials: true })).toContain("without an agent");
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
      [...needs.flat(), ...named].filter((id) => !catalog.operations.has(id)),
      name,
    ).toEqual([]);
  }
});
