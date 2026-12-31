// Agents against a real OllieFMS, through the proxy, as their programs connect.
import { createServer } from "node:http";
import {
  Client,
  type OAuthClientInformationContext,
  type OAuthClientProvider,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { EventsClientExtension } from "@modelcontextprotocol/client/ext/events";
import { SkillsClient } from "@modelcontextprotocol/client/ext/skills";
import type { OllieClient } from "@olliefms/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { api, browse, connect, PUBLIC, signIn, startWorld, use } from "./world.js";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const run = Date.now().toString(36);
const HOOK_PORT = 3190;

let world: Awaited<ReturnType<typeof startWorld>>;
let token: string;
let ollie: OllieClient;
let owner: Client;
let driverToken: string;
let driver: Client;
let driverPrincipal: string;
let loadId: string;

beforeAll(async () => {
  world = await startWorld({ OLLIE_MCP_WEBHOOK_TEST_ORIGINS: `http://127.0.0.1:${HOOK_PORT}` });
  token = await signIn("owner", "mcp-integration-owner");
  ollie = api(token);
  owner = await connect(token);
  await ollie.idp.users.create({
    username: `driver-${run}`,
    displayName: "Dee Driver",
    roles: ["driver"],
    password: `correct-horse-${run}`,
  });
  driverToken = await signIn(`driver-${run}`, `correct-horse-${run}`);
  driver = await connect(driverToken);
  driverPrincipal = (await api(driverToken).me.get()).id;
});
afterAll(async () => {
  await Promise.all([owner?.close(), driver?.close()]);
  await world?.stop();
});

describe("signing in", () => {
  it("sends a program to OllieFMS's own sign-in, and works with what it brings back", async () => {
    let sentTo: URL | undefined;
    let tokens: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
    let verifier = "";
    let discovery: ReturnType<NonNullable<OAuthClientProvider["discoveryState"]>>;
    const provider: OAuthClientProvider = {
      redirectUrl: "http://localhost:8765/callback",
      clientMetadata: { client_name: "Test agent", redirect_uris: ["http://localhost:8765/callback"] },
      clientInformation: (_: OAuthClientInformationContext | undefined) => ({ client_id: "agent" }),
      tokens: () => tokens,
      saveTokens: (t) => {
        tokens = t;
      },
      redirectToAuthorization: (url) => {
        sentTo = url;
      },
      saveCodeVerifier: (v) => {
        verifier = v;
      },
      codeVerifier: () => verifier,
      saveDiscoveryState: (s) => {
        discovery = s;
      },
      discoveryState: () => discovery,
    };
    const url = new URL(`${PUBLIC}/mcp`);
    const first = new StreamableHTTPClientTransport(url, { authProvider: provider });
    await expect(new Client({ name: "agent", version: "1" }).connect(first)).rejects.toThrow(
      UnauthorizedError,
    );
    expect(sentTo?.origin).toBe(PUBLIC);
    // The name some programs insist on: the address exactly as it was typed.
    expect(sentTo?.searchParams.get("resource")).toBe(`${PUBLIC}/mcp`);
    const back = await browse(sentTo?.href ?? "", "owner", "mcp-integration-owner");
    await first.finishAuth(new URL(back).searchParams);
    const client = new Client({ name: "agent", version: "1" });
    await client.connect(new StreamableHTTPClientTransport(url, { authProvider: provider }));
    expect((await use(client, "loads_list")).json()).toHaveProperty("items");
    await client.close();
  });

  it("refuses a bad token, and says where to get a good one", async () => {
    const response = await fetch(`${PUBLIC}/mcp`, {
      method: "POST",
      headers: { authorization: "Bearer nope" },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      `resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`,
    );
    expect(response.headers.get("www-authenticate")).toMatch(/scope="[^"]*olliefms:loads:write/);
  });

  it("describes itself to anyone who asks", async () => {
    const card = (await (await fetch(`${PUBLIC}/mcp/server-card`)).json()) as { remotes: unknown[] };
    expect(card.remotes).toEqual([{ type: "streamable-http", url: `${PUBLIC}/mcp` }]);
  });

  it("refuses a page on another site", async () => {
    const response = await fetch(`${PUBLIC}/mcp`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, origin: "https://evil.example" },
    });
    expect(response.status).toBe(403);
  });
});

describe("privileges", () => {
  const names = async (client: Client) => (await client.listTools()).tools.map((t) => t.name);

  it("offers each person what they may do, and nothing else", async () => {
    expect(await names(owner)).toEqual(
      expect.arrayContaining(["loads_create", "trips_dispatch", "make_change"]),
    );
    const own = await names(driver);
    expect(own).toContain("loads_list");
    expect(own).not.toContain("loads_create");
    const refused = await use(driver, "make_change", {
      operation: "loads.create",
      input: { customerId: "x" },
    });
    expect(refused.failed).toBe(true);
    expect(refused.text).toContain("Dee Driver may not use loads.create");
  });

  it("says who the agent acts as, and shows a driver no office skills", async () => {
    expect(driver.getInstructions()).toContain("You act as Dee Driver");
    const listed = async (client: Client) =>
      (await new SkillsClient(client).list()).skills.map((s) => String(s.frontmatter.name));
    expect(await listed(owner)).toContain("load-from-rate-confirmation");
    expect(await listed(driver)).not.toContain("load-from-rate-confirmation");
    expect(await listed(driver)).toContain("drive-my-trip");
  });

  it("reads every list and report the owner can", async () => {
    const found = await use(owner, "find_operations", { query: "", area: "loads" });
    expect(found.text).toContain("loads.list (loads_list)");
    const spec = (await (await fetch(`${PUBLIC}/openapi.json`)).json()) as {
      paths: Record<string, { get?: { operationId: string; parameters?: { required?: boolean }[] } }>;
    };
    const ids = Object.values(spec.paths)
      .map((p) => p.get)
      .filter((o) => o && !o.parameters?.some((p) => p.required))
      .map((o) => o?.operationId as string);
    const failures: string[] = [];
    for (const id of ids) {
      const { failed, text } = await use(owner, "read_data", { operation: id });
      if (failed) failures.push(text.split("\n")[0] ?? "");
    }
    // What a new installation can't answer yet, and what isn't an agent's to ask.
    const expected =
      /^There is no operation|^The answer is \d+ characters|not available here|may not use|\(404 not-found\)|\(409 books-not-open\)|^positions\.list was/;
    expect(failures.filter((f) => !expected.test(f))).toEqual([]);
    expect(failures.length).toBeLessThan(ids.length / 3);
  });
});

describe("a day's work", () => {
  it("books a load, puts it on a truck and dispatches it", async () => {
    const make = async (operation: string, input: object) => {
      const made = await use(owner, "make_change", { operation, input });
      expect(made.failed, made.text).toBe(false);
      return made.json().id as string;
    };
    const customerId = await make("customers.create", { name: `Acme ${run}` });
    const address = { line1: "1 Main St", city: "Memphis", state: "TN", postalCode: "38103" };
    const facility = (name: string, lat: number, lng: number) =>
      make("facilities.create", {
        name: `${name} ${run}`,
        address,
        lat,
        lng,
        timezone: "America/Chicago",
        driverInstructions: `Gate C for ${name}`,
        contacts: [{ name: "Dock", phone: "901-555-0100", forDrivers: true }, { name: "Pat in accounts" }],
      });
    const [from, to] = [await facility("Shipper", 35.14, -90.05), await facility("Receiver", 34.74, -92.29)];
    const driverId = await make("drivers.create", { name: "Dee Driver", principalId: driverPrincipal });
    const truckId = await make("trucks.create", { unitNumber: `T-${run}` });

    const load = await use(owner, "loads_create", {
      customerId,
      customerRef: "RC-1",
      stops: [
        {
          type: "pickup",
          facilityId: from,
          appointmentKind: "appointment",
          appointmentStart: "2027-01-04T08:00",
        },
        {
          type: "delivery",
          facilityId: to,
          reference: "DEL-9",
          appointmentKind: "appointment",
          appointmentStart: "2027-01-04T15:00",
        },
      ],
      rateItems: [{ type: "linehaul", amount: 900 }],
    });
    expect(load.failed, load.text).toBe(false);
    loadId = load.json().id;
    const stops = (load.json().stops as { id: string }[]).map((s) => ({ loadStopId: s.id }));
    const trip = await use(owner, "trips_create", { truckId, driverId, stops });
    expect(trip.failed, trip.text).toBe(false);
    const sent = await use(owner, "trips_dispatch", { id: trip.json().id });
    expect(sent.failed, sent.text).toBe(false);
    // Drawn in the background, from the server's own map of main roads.
    const routeOf = async (operation: string, input: object) =>
      (await use(owner, "read_data", { operation, input })).json();
    const routed = () => routeOf("trips.route", { id: trip.json().id });
    await expect.poll(async () => (await routed()).legs.at(-1).kind, { timeout: 20_000 }).toBe("road");
    const route = await routed();
    expect(route).toMatchObject({ provider: "highways", attribution: expect.stringContaining("USGS") });
    expect(route.legs.at(-1)).toMatchObject({ provider: "highways", loaded: true });
    // Memphis to Little Rock.
    expect(route.legs.at(-1).miles).toBeGreaterThan(125);
    expect(route.legs.at(-1).miles).toBeLessThan(160);
    expect(route.legs.at(-1)).not.toHaveProperty("ahead");
    // That map's miles are shown and not filled in, for a person to accept.
    const miles = async () =>
      (
        await use(owner, "trips_get", {
          id: trip.json().id,
          fields: ["loadedMiles", "loadedMilesSource", "suggestedMiles"],
        })
      ).json();
    expect(await miles()).toMatchObject({ loadedMiles: null, loadedMilesSource: null });
    const { loaded } = (await miles()).suggestedMiles;
    const accepted = await use(owner, "make_change", {
      operation: "trips.update",
      input: { id: trip.json().id, loadedMiles: loaded, tripNumber: `TR-${run}` },
    });
    expect(accepted.failed, accepted.text).toBe(false);
    expect(await miles()).toMatchObject({ loadedMiles: loaded, loadedMilesSource: "entered" });
    const drawn = await routeOf("loads.route", { id: loadId, fields: ["legs.ahead"] });
    expect(drawn.legs[0].ahead).toMatchObject({ type: "LineString" });
    expect(drawn.legs[0].ahead.coordinates.length).toBeGreaterThan(10);
    const found = await use(owner, "loads_list", { q: "RC-1", fields: ["loadNumber", "customer.name"] });
    expect(found.json().items.at(-1)).toEqual({
      id: loadId,
      loadNumber: load.json().loadNumber,
      customer: { id: customerId, name: `Acme ${run}` },
    });
  });

  it("helps the driver with the trip they are on, as far as a driver may", async () => {
    const { items } = (await use(driver, "trips_list", { status: "dispatched,in_transit" })).json();
    expect(items).toHaveLength(1);
    const { id } = items[0];
    const { stops } = (await use(driver, "trips_get", { id })).json();
    expect(stops[1]).toMatchObject({ reference: "DEL-9", appointmentKind: "appointment", loadStop: null });
    expect(stops[1].facility).toMatchObject({
      address: { line1: "1 Main St" },
      driverInstructions: "Gate C for Receiver",
      contacts: [{ name: "Dock", phone: "901-555-0100" }],
    });
    expect(JSON.stringify(stops)).not.toContain("Pat in accounts");
    // The office changes the trip, and sees when the driver knows.
    const noted = await use(owner, "make_change", {
      operation: "trips.update",
      input: { id, notes: "Use the north gate" },
    });
    expect(noted.failed, noted.text).toBe(false);
    const confirming = async () =>
      (await use(owner, "trips_get", { id, fields: ["confirmations"] })).json().confirmations[0];
    expect(await confirming()).toMatchObject({
      waiting: { what: "changed", changes: [{ what: "trip_notes" }] },
    });
    const news = (await use(driver, "read_data", { operation: "me.tripChanges", input: {} })).json().items;
    expect(news).toMatchObject([{ tripId: id, changes: [{ now: { text: "Use the north gate" } }] }]);
    const confirm = { operation: "me.confirmTrip", input: { tripId: id, version: news[0].version } };
    expect((await use(driver, "make_change", confirm)).failed).toBe(true);
    const knows = await use(driver, "make_lasting_change", confirm);
    expect(knows.failed, knows.text).toBe(false);
    expect(await confirming()).toMatchObject({
      waiting: null,
      confirmed: { version: news[0].version, via: "app" },
    });
    // Changed again between hearing and confirming, the newer change still waits. Then the office makes a call.
    const renote = (notes: string) =>
      use(owner, "make_change", { operation: "trips.update", input: { id, notes } });
    const heard = async () =>
      (await use(driver, "read_data", { operation: "me.tripChanges", input: {} })).json().items[0];
    await renote("Use the south gate");
    const { version } = await heard();
    await renote("Use the east gate");
    const late = await use(driver, "make_lasting_change", {
      operation: "me.confirmTrip",
      input: { tripId: id, version },
    });
    expect(late.failed, late.text).toBe(false);
    expect((await heard()).changes).toMatchObject([
      { was: { text: "Use the south gate" }, now: { text: "Use the east gate" } },
    ]);
    const { planVersion, drivers } = (await use(owner, "trips_get", { id })).json();
    const phoned = await use(owner, "make_lasting_change", {
      operation: "trips.confirmFor",
      input: { id, driverId: drivers[0].id, version: planVersion },
    });
    expect(phoned.failed, phoned.text).toBe(false);
    expect(await confirming()).toMatchObject({ waiting: null, confirmed: { via: "office" } });
    const minuteAgo = new Date(Date.now() - 60_000).toLocaleString("sv-SE", { timeZone: "America/Chicago" });
    const arrived = await use(driver, "trips_updateStop", {
      id,
      stopId: stops[0].id,
      actualArrival: minuteAgo.slice(0, 16).replace(" ", "T"),
    });
    expect(arrived.failed, arrived.text).toBe(false);
    const called = await use(driver, "checkCalls_create", { id, status: "at_stop", location: "Gate C" });
    expect(called.failed, called.text).toBe(false);
    // Hours read off again, without what comes back at midnight, keep what was entered before.
    // At an hour with no midnight near it anywhere in the country: the server keeps none across one it can't place.
    const noon = new Date();
    noon.setUTCHours(18, 0, 0, 0);
    if (Date.now() - noon.getTime() < 3_600_000) noon.setUTCDate(noon.getUTCDate() - 1);
    const hours = { status: "on_duty", driveMinutes: 400, windowMinutes: 500, cycleMinutes: 2000 };
    const entered = await use(driver, "make_change", {
      operation: "hos.hours.create",
      input: { ...hours, recapMinutes: [300, 200], asOf: noon.toISOString() },
    });
    expect(entered.failed, entered.text).toBe(false);
    const again = await use(driver, "checkCalls_create", {
      id,
      status: "at_stop",
      recordedAt: new Date(noon.getTime() + 1_800_000).toISOString(),
      hours: { ...hours, driveMinutes: 390 },
    });
    expect(again.failed, again.text).toBe(false);
    // The trip's history tells the office who did it, and with what.
    const history = { entityKind: "trip", entityId: id, related: true, order: "newest", limit: 200 };
    const told = (await use(owner, "read_data", { operation: "events.list", input: history })).json();
    const calls = told.items.filter((e: { entityKind: string }) => e.entityKind === "check_call");
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[0]).toMatchObject({ actorName: expect.any(String), clientName: "Test agent" });
    const remaining = await use(driver, "read_data", { operation: "hos.available", input: {} });
    expect(remaining.text).toContain("390");
    expect(remaining.text.replace(/\s/g, "")).toContain('"recapMinutes":[300,200]');
    // A rest entered again with its old start, though the driver worked in between, is said to be broken.
    const other = (
      await use(owner, "make_change", { operation: "drivers.create", input: { name: "Bo Broken" } })
    ).json();
    const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
    const rest = { status: "off_duty", restingSince: hoursAgo(9) };
    let rested = "";
    for (const [h, said] of [
      [8, rest],
      [3, { status: "driving" }],
      [1, { ...rest, driveMinutes: 200 }],
    ] as const) {
      const input = { ...hours, ...said, driverId: other.id, asOf: hoursAgo(h) };
      const answer = await use(owner, "make_change", { operation: "hos.hours.create", input });
      expect(answer.failed, answer.text).toBe(false);
      rested = answer.text;
    }
    expect(rested).toContain('"restBroken":true');
    const paper = await use(driver, "make_change", {
      operation: "documents.create",
      input: {
        type: "bol",
        links: [{ kind: "trip", id }],
        files: [{ name: "bol.png", base64: PNG.toString("base64") }],
      },
    });
    expect(paper.failed, paper.text).toBe(false);
    for (const operation of ["trips.route", "trips.hoursPlan"]) {
      const said = await use(driver, "read_data", { operation, input: { id } });
      expect(said.failed, said.text).toBe(false);
    }
    expect((await use(driver, "positions_latest")).json()).toEqual({ items: [] });

    // What the driver tells the next one, and what the office sees of it.
    const change = (client: Client, operation: string, input: object) =>
      use(client, "make_change", { operation, input });
    const stopId = stops[0].id;
    const low = { id, stopId, topic: "hazard", text: "Low wire over the exit" };
    const left = await change(driver, "trips.leaveTip", low);
    expect(left.failed, left.text).toBe(false);
    const parking = await change(driver, "trips.leaveTip", {
      id,
      stopId,
      topic: "overnight_parking",
      answer: "ask_first",
    });
    expect(parking.failed, parking.text).toBe(false);
    const photo = await change(driver, "documents.create", {
      type: "photo",
      links: [{ kind: "facilityTip", id: left.json().id }],
      files: [{ name: "wire.png", base64: PNG.toString("base64") }],
    });
    expect(photo.failed, photo.text).toBe(false);
    const read = async (client: Client) =>
      (await use(client, "read_data", { operation: "trips.tips", input: { id } })).json().items[0].tips;
    const own = await read(driver);
    expect(own.map((t: { topic: string }) => t.topic)).toEqual(["hazard", "overnight_parking"]);
    expect(own[0]).toMatchObject({ mine: true, status: "current", photoIds: [photo.json().id] });
    expect(own[0]).not.toHaveProperty("votes");
    const reported = await change(owner, "trips.voteOnTip", {
      id,
      stopId,
      tipId: parking.json().id,
      verdict: "outdated",
    });
    expect(reported.failed, reported.text).toBe(false);
    const waiting = await use(owner, "read_data", {
      operation: "facilityTips.list",
      input: { needsReview: true, facilityId: stops[0].facility.id },
    });
    expect(waiting.json().items).toHaveLength(2);
    const checked = await change(owner, "facilityTips.update", { id: left.json().id, checked: true });
    expect(checked.failed, checked.text).toBe(false);
    const refused = await change(driver, "facilityTips.update", { id: parking.json().id, checked: true });
    expect(refused.failed).toBe(true);
  });

  it("sends an inspection the driver signed once, and has them review it once it is settled", async () => {
    const { items: trips } = (
      await use(owner, "trips_list", {
        status: "dispatched,in_transit",
        fields: ["tripNumber", "truck", "drivers"],
      })
    ).json();
    const { truck, drivers } = trips.find((t: { tripNumber: string }) => t.tripNumber === `TR-${run}`);
    const seated = await use(owner, "make_change", {
      operation: "trucks.setRoster",
      input: { id: truck.id, driverIds: [drivers[0].id] },
    });
    expect(seated.failed, seated.text).toBe(false);
    const form = (await use(driver, "read_data", { operation: "me.inspectionForm", input: {} })).json();
    expect(form.units).toHaveLength(1);
    const items = form.items.truck.map(({ key }: { key: string }, i: number) => ({
      key,
      result: i ? "ok" : "defect",
    }));
    const report = {
      operation: "me.submitInspection",
      input: {
        kind: "pre_trip",
        truckId: form.units[0].id,
        inspectedAt: new Date().toISOString(),
        signedName: "Dee Driver",
        truck: { items, defects: [{ itemKey: items[0].key, description: "Pulls to the left" }] },
      },
    };
    const signed = await use(driver, "make_lasting_change", report);
    expect(signed.failed, signed.text).toBe(false);
    expect((await use(driver, "make_lasting_change", report)).json().id).toBe(signed.json().id);
    const listed = await use(owner, "read_data", {
      operation: "maintenance.inspections.list",
      input: { withDefects: true, truckId: form.units[0].id },
    });
    expect(listed.json().items).toHaveLength(1);
    const waiting = async () =>
      (
        await use(owner, "read_data", {
          operation: "maintenance.inspections.list",
          input: { awaitsReview: true, truckId: form.units[0].id },
        })
      ).json().items;
    expect(await waiting()).toMatchObject([
      { units: [{ awaitsReview: true, defects: [{ certification: null }] }] },
    ]);
    const { defectId } = listed.json().items[0].units[0].defects[0];
    const closed = await use(owner, "make_lasting_change", {
      operation: "maintenance.defects.close",
      input: { id: defectId, note: "Road crown, checked by the shop" },
    });
    expect(closed.failed, closed.text).toBe(false);
    const toSign = (await use(driver, "read_data", { operation: "me.inspectionForm", input: {} })).json();
    expect(toSign.toReview).toMatchObject([{ id: signed.json().id }]);
    expect((await waiting())[0].units[0].defects[0].certification).not.toBeNull();
    const reviewed = await use(driver, "make_lasting_change", {
      operation: "me.reviewInspection",
      input: { id: signed.json().id, signedName: "Dee Driver", readAt: new Date().toISOString() },
    });
    expect(reviewed.failed, reviewed.text).toBe(false);
    expect(await waiting()).toEqual([]);
    const sheet = await use(driver, "read_data", {
      operation: "me.inspectionPdf",
      input: { id: signed.json().id },
    });
    expect(sheet.failed, sheet.text).toBe(false);
  });

  it("keeps the trailer picked for a trip until the driver hooks it", async () => {
    const add = async (unitNumber: string) => {
      const input = { unitNumber, type: "dry_van" };
      const added = await use(owner, "make_change", { operation: "trailers.create", input });
      expect(added.failed, added.text).toBe(false);
      return added.json().id as string;
    };
    const planned = await add(`P-${run}`);
    const wrong = await add(`W-${run}`);
    const { items: trips } = (
      await use(owner, "trips_list", {
        status: "dispatched,in_transit",
        fields: ["tripNumber", "truck", "drivers"],
      })
    ).json();
    const { id } = trips.find((t: { tripNumber: string }) => t.tripNumber === `TR-${run}`);
    const calledFor = async () => {
      const trip = await use(owner, "trips_get", { id, fields: ["trailers", "trailersFollowTruck"] });
      const { trailers, trailersFollowTruck } = trip.json();
      return [trailersFollowTruck, trailers.map((t: { id: string }) => t.id)];
    };
    const hook = async (trailers: unknown[]) => {
      const hooked = await use(driver, "make_change", { operation: "me.hookTrailers", input: { trailers } });
      expect(hooked.failed, hooked.text).toBe(false);
    };
    await hook([{ trailerId: wrong }]);
    const picked = await use(owner, "make_change", {
      operation: "trips.update",
      input: { id, trailerIds: [planned] },
    });
    expect(picked.failed, picked.text).toBe(false);
    expect(await calledFor()).toEqual([false, [planned]]);
    await hook([]);
    expect(await calledFor()).toEqual([false, [planned]]);
    await hook([{ unitNumber: `P-${run}` }]);
    expect((await calledFor())[1]).toEqual([planned]);
    // Another one hooked takes its place.
    await hook([{ trailerId: wrong }]);
    expect((await calledFor())[1]).toEqual([wrong]);
    await hook([]);
  });

  it("explains a mistake so that it can be mended", async () => {
    const wrong = await use(owner, "loads_create", { customer: "Acme", stopz: [] });
    expect(wrong.failed).toBe(true);
    expect(wrong.text).toContain("Did you mean customerId");
    const early = await use(owner, "make_lasting_change", {
      operation: "invoices.create",
      input: { loadId },
    });
    expect(early.text).toContain("409 load-not-delivered");
    const sneaky = await use(owner, "read_data", { operation: "loads.delete", input: { id: loadId } });
    expect(sneaky.text).toBe("Nothing was done: loads.delete is run with make_lasting_change.");
  });

  it("sets what a truck's tablet may do, but hands out no code to pair one", async () => {
    const { items } = (await use(owner, "read_data", { operation: "trucks.list", input: { q: run } })).json();
    const { id } = items[0];
    const set = (tool: string, photos: boolean | null) =>
      use(owner, tool, { operation: "trucks.updateTabletSettings", input: { id, photos } });
    expect((await set("make_change", true)).failed).toBe(true);
    const on = await set("make_lasting_change", true);
    expect(on.failed, on.text).toBe(false);
    const own = await use(owner, "read_data", { operation: "trucks.getTabletSettings", input: { id } });
    expect(own.text).toContain('"photos":true');
    await set("make_lasting_change", null);
    const code = await use(owner, "make_lasting_change", {
      operation: "devices.createPairingCode",
      input: { truckId: id, name: "Cab" },
    });
    expect(code.failed).toBe(true);
    expect(code.text).toContain("not available here");
  });

  it("does a repeated call once", async () => {
    const input = { name: `Once ${run}`, idempotencyKey: `once-${run}` };
    const [a, b] = [
      await use(owner, "make_change", { operation: "customers.create", input }),
      await use(owner, "make_change", { operation: "customers.create", input }),
    ];
    expect(a.json().id).toBe(b.json().id);
  });
});

describe("documents", () => {
  const input = () => ({ type: "bol", links: [{ kind: "load", id: loadId }] });

  it("adds one from the conversation and shows its page", async () => {
    const files = [{ name: "bol.png", base64: PNG.toString("base64") }];
    const added = await use(owner, "make_change", {
      operation: "documents.create",
      input: { ...input(), files },
    });
    expect(added.failed, added.text).toBe(false);
    const page = await use(owner, "read_data", {
      operation: "documents.pageContent",
      input: { id: added.json().id, page: 1 },
    });
    expect(page.content[0]).toMatchObject({ type: "image", mimeType: "image/png" });
  });

  it("gives a link the person can upload through, once", async () => {
    const asked = await use(owner, "make_change", { operation: "documents.create", input: input() });
    const link = /http\S+/.exec(asked.text)?.[0] ?? "";
    const page = await fetch(link, { headers: { accept: "text/html" } });
    expect(await page.text()).toContain('type="file"');
    const form = new FormData();
    form.append("page", new Blob([PNG], { type: "image/png" }), "photo.png");
    const sent = await fetch(link, { method: "POST", body: form });
    expect(sent.status, await sent.clone().text()).toBe(201);
    expect(((await sent.json()) as { id: string }).id).toBeTruthy();
    expect((await fetch(link)).status).toBe(404);
  });

  it("opens a link on another copy of this server, and files a document sent to both once", async () => {
    const other = await world.copy(3101);
    try {
      const asked = await use(owner, "make_change", { operation: "documents.create", input: input() });
      const link = /http\S+/.exec(asked.text)?.[0] ?? "";
      const there = link.replace(PUBLIC, "http://localhost:3101");
      const send = (to: string, bytes = PNG, type = "image/png") => {
        const form = new FormData();
        form.append("page", new Blob([bytes], { type }), "page");
        return fetch(to, { method: "POST", body: form });
      };
      const [one, two] = await Promise.all([send(link), send(there)]);
      const made = await Promise.all([one, two].filter((r) => r.status === 201).map((r) => r.json()));
      expect(made.length).toBeGreaterThan(0);
      expect(new Set(made.map((m) => (m as { id: string }).id)).size).toBe(1);
      expect((await fetch(there)).status).toBe(404);

      // Different files at once are two documents, and none is lost.
      const again = await use(owner, "make_change", { operation: "documents.create", input: input() });
      const next = /http\S+/.exec(again.text)?.[0] ?? "";
      const PDF = Buffer.from("%PDF-1.4\n%%EOF\n");
      const files = await Promise.all([
        send(next),
        send(next.replace(PUBLIC, "http://localhost:3101"), PDF, "application/pdf"),
      ]);
      const ids = await Promise.all(
        files.filter((r) => r.status === 201).map(async (r) => ((await r.json()) as { id: string }).id),
      );
      expect(new Set(ids).size).toBe(ids.length);
      expect(files.every((r) => [201, 404].includes(r.status))).toBe(true);
    } finally {
      await other.close();
    }
  });

  it("hands over a PDF by link", async () => {
    const answer = await use(owner, "read_data", {
      operation: "ifta.returns.pdf",
      input: { quarter: "2026-Q3" },
    });
    if (answer.failed) throw new Error(answer.text);
    const link = /http\S+/.exec(answer.text)?.[0] ?? "";
    const file = await fetch(link);
    expect(file.headers.get("content-disposition")).toMatch(/^attachment/);
    expect(
      Buffer.from(await file.arrayBuffer())
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    const uri = String(answer.content[1]?.uri);
    const [read] = (await owner.readResource({ uri })).contents as { blob?: string }[];
    expect(
      Buffer.from(read?.blob ?? "", "base64")
        .subarray(0, 4)
        .toString(),
    ).toBe("%PDF");
    await expect(driver.readResource({ uri })).rejects.toThrow();
  });
});

describe("events", () => {
  async function follow(extension: EventsClientExtension) {
    const client = new Client(
      { name: "follower", version: "1" },
      { versionNegotiation: { mode: "auto" }, extensions: [extension] },
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${PUBLIC}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    return client;
  }
  const change = (notes: string) => ollie.loads.update(loadId, { notes });

  it.each(["push", "poll"] as const)("tells a follower of a change by %s", async (delivery) => {
    const events = new EventsClientExtension();
    const client = await follow(events);
    const subscription = await events.subscribe({
      name: "record.changed",
      arguments: { kinds: ["load"], includeOwn: true },
      delivery,
    });
    await change(`by ${delivery}`);
    for await (const event of subscription) {
      expect(event.data).toMatchObject({ type: "load.updated", recordId: loadId });
      expect(event.data).toMatchObject({ byYou: true, byThisProgram: true, program: "agent" });
      expect(event.data).toMatchObject({
        whoKind: "user",
        who: expect.any(String),
        programName: "Test agent",
      });
      expect(event.data.details).toMatchObject({ after: { notes: `by ${delivery}` } });
      break;
    }
    await client.close();
  });

  it("calls a webhook, and leaves out what this program did unless asked", async () => {
    const events = new EventsClientExtension({ webhook: { url: `http://127.0.0.1:${HOOK_PORT}/hook` } });
    const receive = events.createWebhookHandler();
    const { toNodeHandler } = await import("@modelcontextprotocol/node");
    const node = toNodeHandler({ fetch: (request) => receive(request) });
    const hook = createServer((req, res) => void node(req, res));
    await new Promise<void>((resolve) => hook.listen(HOOK_PORT, "127.0.0.1", resolve));
    const client = await follow(events);
    const loud = await events.subscribe({ name: "record.changed", arguments: { includeOwn: true } });
    const quiet = await events.subscribe({ name: "record.changed", arguments: {} });
    expect(loud.deliveryMode).toBe("webhook");
    const heard: unknown[] = [];
    void (async () => {
      for await (const event of quiet) heard.push(event.data);
    })().catch(() => {});
    await change("by webhook");
    for await (const event of loud) {
      expect(event.data).toMatchObject({ type: "load.updated" });
      break;
    }
    // The same person, in the app.
    const app = api(await signIn("owner", "mcp-integration-owner", "app"));
    await app.loads.update(loadId, { notes: "in the app" });
    await expect.poll(() => heard.length, { timeout: 15_000 }).toBe(1);
    expect(heard[0]).toMatchObject({ byYou: true, byThisProgram: false, program: "app" });
    expect(heard[0]).toMatchObject({ details: { after: { notes: "in the app" } } });
    await client.close();
    hook.closeAllConnections();
    hook.close();
  });
});

it("sets a driver's per diem, and records and shows their days away", async () => {
  const ask = (who: Client, tool: string, operation: string, input: object) =>
    use(who, tool, { operation, input });
  const id = (await use(driver, "read_data", { operation: "me.get", input: {} })).json().driverProfileId;
  const terms = { id, method: "per_day", dailyAmount: 80, homeMiles: null };
  const set = await ask(owner, "make_lasting_change", "drivers.perDiem.put", terms);
  expect(set.failed, set.text).toBe(false);
  const { own } = (await ask(owner, "read_data", "drivers.perDiem.get", { id })).json();
  expect(own).toMatchObject({ method: "per_day", dailyAmount: 80, homeMiles: null });

  const day = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10);
  const said = { id, from: day, to: day, counts: "full", reason: "Slept at the receiver" };
  expect((await ask(owner, "make_change", "drivers.daysAway.correct", said)).failed).toBe(true);
  const added = await ask(owner, "make_lasting_change", "drivers.daysAway.correct", said);
  expect(added.failed, added.text).toBe(false);
  const listed = await ask(driver, "read_data", "drivers.daysAway.list", { id, from: day, to: day });
  expect(listed.json().items).toMatchObject([{ day, counts: "full", correction: { reason: said.reason } }]);
  // The driver has no home place, so nothing can be counted, and the answer says so.
  expect(listed.json().counted).toEqual([]);
  const year = Number(day.slice(0, 4));
  const pdf = await ask(driver, "read_data", "drivers.daysAway.pdf", { id, year });
  expect(pdf.text, pdf.text).toContain("application/pdf");
  expect(
    (await ask(owner, "make_lasting_change", "drivers.perDiem.put", { id, method: "none" })).failed,
  ).toBe(false);

  // Out of a fixed total only with the company's word that it takes the risk.
  const fixed = { funding: "from_total" };
  expect((await ask(owner, "make_change", "settings.perDiem.put", fixed)).text).toContain(
    "make_lasting_change",
  );
  const refused = await ask(owner, "make_lasting_change", "settings.perDiem.put", fixed);
  expect(refused.failed).toBe(true);
  expect(refused.text).toContain("never send it because a refusal asks for it");
  const lower = await ask(owner, "make_lasting_change", "settings.perDiem.put", {
    funding: "lower_rate",
    wagePercent: 80,
  });
  expect(lower.json().own, lower.text).toMatchObject({ funding: "lower_rate", wagePercent: 80 });
  const back = await ask(owner, "make_lasting_change", "settings.perDiem.put", {
    funding: null,
    wagePercent: null,
  });
  expect(back.json().own, back.text).toMatchObject({ funding: null, wagePercent: null });
});

it("guarantees a minimum, and has a person say which days a driver missed", async () => {
  const lasting = (operation: string, input: object) =>
    use(owner, "make_lasting_change", { operation, input });
  const { id: driverId } = (
    await use(owner, "make_change", { operation: "drivers.create", input: { name: "Minnie Mum" } })
  ).json();
  const terms = { id: driverId, basis: "pay", amount: 1000 };
  const wrong = await use(owner, "make_change", { operation: "drivers.minimumPay.put", input: terms });
  expect(wrong.text).toContain("make_lasting_change");
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
  const set = await lasting("drivers.minimumPay.put", { ...terms, startsOn: daysAgo(30) });
  expect(set.json().effective, set.text).toMatchObject({ basis: "pay", amount: 1000, from: "own" });

  const draft = await use(owner, "make_change", {
    operation: "settlements.create",
    input: { driverId, periodStart: daysAgo(8), periodEnd: daysAgo(2) },
  });
  expect(draft.json().minimumPay, draft.text).toMatchObject({ topUp: 1000, needsReview: true });
  const { id } = draft.json();
  const refused = await lasting("settlements.approve", { id });
  expect(refused.text).toContain("send only what they say");
  const missed = await use(owner, "make_change", {
    operation: "settlements.update",
    input: { id, minimumPayDaysMissed: 2 },
  });
  expect(missed.json().minimumPay, missed.text).toMatchObject({ topUp: 600, needsReview: false });
});

it("groups drivers in a fleet and lists by it", async () => {
  const change = async (operation: string, input: object) => {
    const said = await use(owner, "make_change", { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const fleet = await change("fleets.create", { name: `Regional ${Date.now()}` });
  const driver = await change("drivers.create", { name: "Flo Fleet" });
  expect(await change("fleets.addMembers", { id: fleet.id, driverIds: [driver.id] })).toMatchObject({
    drivers: 1,
  });
  const listed = await use(owner, "drivers_list", { fleetId: fleet.id });
  expect(listed.json().items, listed.text).toMatchObject([{ id: driver.id, fleetId: fleet.id }]);
  // The count comes beside the page, whatever fields were asked for.
  const counted = await use(owner, "drivers_list", { total: true, limit: 1, fields: ["name"] });
  expect(counted.json().items, counted.text).toHaveLength(1);
  expect(counted.json().total).toBeGreaterThan(1);
  const zone = await use(owner, "read_data", { operation: "settings.timeZone.get", input: {} });
  expect(zone.json(), zone.text).toHaveProperty("source");
});

it("moves a company to pay plans, and shows whose pay a change would change", async () => {
  const run = async (tool: string, operation: string, input: object = {}) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const read = (operation: string, input?: object) => run("read_data", operation, input);
  const lasting = (operation: string, input?: object) => run("make_lasting_change", operation, input);
  // Moving can be done once, so a server used before has been moved already.
  if (!(await read("payPlans.list", { archived: "any" })).items.length) {
    const tried = await read("payPlans.preview", { fromTerminals: true });
    expect(tried.drivers.filter((d: { changed: string[] }) => d.changed.length)).toEqual([]);
    expect(tried.drivers.length + tried.unchanged).toBeGreaterThan(0);
    expect((await read("payPlans.list", { archived: "any" })).items).toEqual([]);
    const early = await use(owner, "make_change", { operation: "payPlans.moveFromTerminals", input: {} });
    expect(early.text).toContain("make_lasting_change");
    expect(await lasting("payPlans.moveFromTerminals")).toMatchObject({ moved: true });
  }
  const plan = await lasting("payPlans.create", {
    name: `Trainees ${Date.now()}`,
    payRates: { payMethod: "per_mile", loadedRatePerMile: 0.45 },
  });
  const driver = await run("make_change", "drivers.create", { name: "Penny Plan" });
  const change = { driverIds: [driver.id], payPlanId: plan.id };
  const tried = await read("payPlans.preview", change);
  expect(tried.drivers).toMatchObject([
    { name: "Penny Plan", after: { payRates: { loadedRatePerMile: 0.45 }, payPlan: { chosenBy: "driver" } } },
  ]);
  const short = await use(owner, "read_data", {
    operation: "payPlans.preview",
    input: { ...change, fields: ["drivers.name", "drivers.changed", "drivers.after.payRates", "unchanged"] },
  });
  expect(Object.keys(short.json().drivers[0]).sort(), short.text).toEqual(["after", "changed", "name"]);
  expect(Object.keys(short.json().drivers[0].after)).toEqual(["payRates"]);
  expect((await read("drivers.pay", { id: driver.id })).payPlan?.id).not.toBe(plan.id);
  const began = new Date(Date.now() - 20 * 86_400_000).toISOString().slice(0, 10);
  await run("make_change", "drivers.update", { id: driver.id, payPlanId: plan.id });
  expect(await read("drivers.pay", { id: driver.id })).toMatchObject({
    payPlan: { id: plan.id, chosenBy: "driver" },
    rateSources: { loadedRatePerMile: "plan" },
  });
  expect((await use(owner, "drivers_list", { payPlanId: plan.id })).json().items).toMatchObject([
    { id: driver.id },
  ]);
  expect(
    await lasting("payPlans.minimumPay.put", { id: plan.id, basis: "pay", amount: 900, startsOn: began }),
  ).toMatchObject({
    effective: { amount: 900 },
  });
  // The example in the skill driver-pay-plans: a fleet's plan reaches a driver once theirs is cleared.
  const dedicated = await lasting("payPlans.create", { name: `Dedicated ${Date.now()}`, copyFrom: plan.id });
  await lasting("payPlans.minimumPay.put", { id: dedicated.id, basis: "pay", amount: 1750, per: "week" });
  const fleet = await run("make_change", "fleets.create", {
    name: `Dedicated ${Date.now()}`,
    payPlanId: dedicated.id,
  });
  // It keeps the day the copied minimum began, unless told another.
  expect((await read("payPlans.minimumPay.get", { id: dedicated.id })).own.startsOn).toBe(began);
  await run("make_change", "fleets.addMembers", { id: fleet.id, driverIds: [driver.id] });
  expect((await read("drivers.pay", { id: driver.id })).payPlan).toMatchObject({ id: plan.id });
  await run("make_change", "drivers.update", { id: driver.id, payPlanId: null });
  expect(await read("drivers.pay", { id: driver.id })).toMatchObject({
    payPlan: { id: dedicated.id, chosenBy: "fleet" },
    payRates: { loadedRatePerMile: 0.45 },
    minimumPay: { amount: 1750, per: "week" },
  });
});

it("sets up a bonus, and pays it when a person approves what they saw", async () => {
  const lasting = (operation: string, input: object) =>
    use(owner, "make_lasting_change", { operation, input });
  const read = async (operation: string, input: object = {}) => {
    const said = await use(owner, "read_data", { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
  const hired = await use(owner, "make_change", {
    operation: "drivers.create",
    input: { name: "Bonnie Bonus", hiredOn: day(20) },
  });
  const driverId = hired.json().id;
  const rules = {
    who: { driverIds: [driverId] },
    event: { on: "hired", installments: [{ days: 5, amount: 300 }] },
  };
  expect(
    await read("bonusPrograms.preview", { period: "event", rules, from: day(25), to: day(1) }),
  ).toMatchObject({
    total: 300,
  });
  const program = await lasting("bonusPrograms.create", {
    name: `Sign-on ${Date.now()}`,
    category: "sign_on",
    period: "event",
    startsOn: day(25),
    rules,
  });
  expect(program.failed, program.text).toBe(false);
  const programId = program.json().id;
  const [due] = (await read("bonusAwards.review", { programId })).items;
  expect(due).toMatchObject({ driverId, status: "to_review", result: { amount: 300 } });
  const item = { programId, driverId, key: due.key };
  const wrong = await lasting("bonusAwards.decide", {
    decision: "approved",
    items: [{ ...item, seen: 250 }],
  });
  expect(wrong.text).toContain("never just send the new amount");
  const paid = await lasting("bonusAwards.decide", { decision: "approved", items: [{ ...item, seen: 300 }] });
  expect(paid.failed, paid.text).toBe(false);
  expect((await read("drivers.bonuses", { id: driverId })).decided).toMatchObject([{ amount: 300 }]);

  // By the week, with a must that looks back further than the week.
  const weekly = {
    who: { driverIds: [driverId] },
    musts: [{ measure: "preventable_accidents", goal: 0, days: 90 }],
    base: { basis: "per_mile", rate: 0.05 },
  };
  const accident = await use(owner, "make_change", {
    operation: "safetyRecords.create",
    input: { driverId, kind: "accident", occurredOn: day(10), finding: "preventable" },
  });
  expect(accident.failed, accident.text).toBe(false);
  const byWeek = await lasting("bonusPrograms.create", {
    name: `Weekly safety ${Date.now()}`,
    category: "safety",
    period: "pay_period",
    startsOn: day(1),
    rules: weekly,
  });
  expect(byWeek.failed, byWeek.text).toBe(false);
  const { current } = await read("drivers.bonuses", { id: driverId });
  const [must] = current.find((one: { program: { id: string } }) => one.program.id === byWeek.json().id)
    .result.musts;
  expect(must).toMatchObject({ days: 90, met: false, clearOn: day(-80) });
});

it("enters a carrier's statement, and records it once it adds up", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const change = (operation: string, input: object) => run("make_change", operation, input);
  const mark = Date.now();
  const customerId = (await change("customers.create", { name: `Carrier ${mark}` })).id;
  const load = await change("loads.create", {
    customerId,
    customerRef: `FB${mark}`,
    kind: "administrative",
    rateItems: [{ type: "linehaul", description: "Our share", amount: 1000 }],
  });
  const day = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
  const lines = [
    { description: "Linehaul", amount: 900, freightBill: `FB${mark}` },
    { description: "Trailer insurance", amount: 50 },
    { description: "Scanning", amount: -2, kind: "deduction", category: "other", freightBill: `FB${mark}` },
    {
      description: "Toll paid back",
      amount: 2,
      kind: "deduction",
      category: "toll",
      freightBill: `FB${mark}`,
    },
  ];
  // The insurance with the wrong sign, as a paper prints it.
  const draft = await change("carrierStatements.create", { customerId, periodEnd: day, netPay: 850, lines });
  expect(draft.lines).toMatchObject([
    { loadId: load.id, category: "linehaul" },
    { amount: 50 },
    { kind: "deduction" },
    { kind: "deduction", loadId: load.id },
  ]);
  const early = await use(owner, "make_lasting_change", {
    operation: "carrierStatements.record",
    input: { id: draft.id },
  });
  expect(early.failed).toBe(true);
  expect(early.text).toContain("does_not_add_up");
  const right = await change("carrierStatements.update", {
    id: draft.id,
    // Sent back as they were read, but for the wrong one.
    lines: draft.lines.map(
      (line: Record<string, unknown> & { expenses: { expenseId: string }[] }, i: number) => {
        const { id, loadNumber, categorySource, expenses, ...sent } = line;
        return {
          ...sent,
          expenseIds: expenses.map((e) => e.expenseId),
          ...(i === 1 ? { amount: -50, kind: "deduction", category: "insurance" } : {}),
        };
      },
    ),
  });
  expect(right.checks.filter((check: { blocks: boolean }) => check.blocks)).toEqual([]);
  expect(right.effects).toMatchObject({ onAccount: 900, expensesMade: 52, costsRefunded: 2 });
  await run("make_lasting_change", "carrierStatements.record", { id: draft.id });
  const { items } = await run("read_data", "carrierStatements.loads", { customerId, state: ["short"] });
  expect(items).toMatchObject([{ loadId: load.id, quoted: 1000, paid: 900, difference: -100 }]);
  const undone = await run("make_lasting_change", "carrierStatements.void", {
    id: draft.id,
    reason: "A test",
  });
  expect(undone.status).toBe("void");
});

it("takes in a toll file, and books what was checked", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const mark = Date.now();
  const truckId = (await run("make_change", "trucks.create", { unitNumber: `TOLL-${mark}` })).id;
  const { id } = await run("make_change", "tolls.createAccount", { name: `Tolls ${mark}` });
  await run("make_change", "tolls.createTag", { accountId: id, number: `${mark}`, vehicles: [{ truckId }] });
  const toll = { amount: 12.5, occurredOn: "2026-12-01", agency: "PTC", exitPlaza: "Valley Forge" };
  const lines = [
    { ...toll, tagNumber: `${mark}` },
    { ...toll, tagNumber: "unknown", amount: 3 },
  ];
  expect(await run("read_data", "tolls.previewImport", { id, lines })).toMatchObject({
    added: 2,
    total: 15.5,
  });
  const taken = await run("make_change", "tolls.import", { id, lines });
  const open = await run("read_data", "tolls.listCharges", { importId: taken.id, status: "unmatched" });
  expect(open.items).toMatchObject([{ amount: 3 }]);
  const book = (more: object) => run("make_change", "tolls.book", { importId: taken.id, ...more });
  expect(await book({ dryRun: true })).toMatchObject({
    groups: [{ expenseId: null, truckId, amount: 12.5 }],
    left: { unmatched: 1 },
  });
  const changed = await use(owner, "make_change", {
    operation: "tolls.book",
    input: { importId: taken.id, expectedAmount: 99 },
  });
  expect(changed.failed).toBe(true);
  const { groups } = await book({ expectedAmount: 12.5 });
  const made = await run("read_data", "expenses.get", { id: groups[0].expenseId });
  expect(made).toMatchObject({ category: "toll", status: "submitted" });

  // One typed in before is named, and the toll goes under it.
  const typed = await run("make_change", "expenses.create", {
    category: "toll",
    amount: 3,
    incurredOn: toll.occurredOn,
    truckId,
    paidBy: "company",
  });
  // A plate put right matches nothing until it is asked for.
  const plate = `P${`${mark}`.slice(-6)}`;
  const byPlate = [{ ...toll, amount: 3, plate, exitPlaza: "Carlisle" }];
  await run("make_change", "tolls.import", { id, lines: byPlate });
  const unmatched = () => run("read_data", "tolls.listCharges", { accountId: id, status: "unmatched" });
  const waiting = (await unmatched()).items.find((c: { plate: string }) => c.plate === plate);
  await run("make_change", "trucks.update", { id: truckId, plate });
  expect((await unmatched()).items).toHaveLength(2);
  await run("make_change", "tolls.match", { accountId: id });
  expect((await unmatched()).items).toHaveLength(1);
  const twice = await use(owner, "make_change", { operation: "tolls.book", input: { accountId: id } });
  expect(twice.failed).toBe(true);
  expect(twice.text).toContain(typed.id);
  await run("make_change", "tolls.putUnderExpense", { id: typed.id, chargeIds: [waiting.id] });
  expect(await run("read_data", "tolls.listCharges", { expenseId: typed.id })).toMatchObject({
    items: [{ id: waiting.id, attached: true }],
  });
});

it("lets a customer's loose times be said, and a strict load differ", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const name = `Loose ${Date.now()}`;
  const customer = await run("make_change", "customers.create", { name });
  await run("make_change", "customers.update", { id: customer.id, arrivalGraceMinutes: 240 });
  const load = await run("make_change", "loads.create", {
    customerId: customer.id,
    kind: "administrative",
    arrivalGraceMinutes: 0,
  });
  expect(load.arrivalGraceMinutes).toBe(0);
  const back = await run("make_change", "loads.update", { id: load.id, arrivalGraceMinutes: null });
  expect(back.arrivalGraceMinutes).toBeNull();
  expect(await run("read_data", "customers.get", { id: customer.id })).toMatchObject({
    arrivalGraceMinutes: 240,
  });
});

it("lists an expense that waits, until the person has decided", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const spent = await run("make_change", "expenses.create", {
    category: "supplies",
    amount: 7,
    incurredOn: "2026-12-01",
    paidBy: "company",
  });
  const waiting = async () => {
    const { items } = await run("read_data", "attention.list", { section: "expenses", limit: 200 });
    return items.filter((item: { subject: { id: string } }) => item.subject.id === spent.id);
  };
  expect(await waiting()).toMatchObject([{ kind: "expense_to_review", facts: { cost: 7 } }]);
  await run("make_change", "expenses.review", { id: spent.id, decision: "approve" });
  expect(await waiting()).toEqual([]);
});

it("leases a truck to a carrier, whose permit then counts for it", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const mark = Date.now();
  const day = (days: number) => new Date(mark + days * 86_400_000).toISOString().slice(0, 10);
  const carrierId = (await run("make_change", "customers.create", { name: `Big carrier ${mark}` })).id;
  const truckId = (await run("make_change", "trucks.create", { unitNumber: `L-${mark}` })).id;
  const lease = await run("make_change", "leases.create", {
    carrierId,
    startsOn: day(-30),
    truckIds: [truckId],
  });
  expect(lease).toMatchObject({ status: "active", agreementInCab: false });
  const { items: types } = await run("read_data", "compliance.types", {});
  const type = types.find(
    (t: { kind: string; holders: string[] }) => t.kind === "permit" && t.holders.includes("carrier"),
  );
  const permit = await run("make_change", "compliance.records.create", {
    kind: "permit",
    type: type.type,
    carrierId,
    expiresOn: day(200),
  });
  const counts = async () =>
    (await run("read_data", "compliance.records.list", { forTruckId: truckId })).items.map(
      (r: { id: string }) => r.id,
    );
  expect(await counts()).toContain(permit.id);
  await run("make_lasting_change", "leases.removeTruck", { id: lease.id, entryId: lease.trucks[0].id });
  expect(await counts()).not.toContain(permit.id);
});

it("finds what nobody has filed, and leaves out what is", async () => {
  const run = async (tool: string, operation: string, input: object) => {
    const said = await use(owner, tool, { operation, input });
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const page = { name: "scan.png", base64: PNG.toString("base64") };
  const upload = (title: string) =>
    run("make_change", "documents.create", { type: "other", title, files: [page] });
  const [loose, filed] = [await upload("Loose paper"), await upload("Filed paper")];
  await run("make_change", "documents.update", { id: filed.id, links: [{ kind: "load", id: loadId }] });
  const unfiled = await use(owner, "documents_list", { linked: false, shared: false, sort: "-createdAt" });
  const ids = unfiled.json().items.map((d: { id: string }) => d.id);
  expect(ids).toContain(loose.id);
  expect(ids).not.toContain(filed.id);
  expect(await run("read_data", "documents.get", { id: filed.id })).toMatchObject({
    about: [{ kind: "load", id: loadId }],
  });
});

it("says how the company did, and nothing of it to a driver", async () => {
  const said = await use(owner, "read_data", { operation: "performance.get", input: { every: 14 } });
  expect(said.failed, said.text).toBe(false);
  const { current, previous, series } = said.json();
  expect(series).toHaveLength(2);
  expect(current).toMatchObject({ work: { trips: expect.any(Number) }, revenue: {}, spending: {} });
  expect(Date.parse(current.from) - Date.parse(previous.to)).toBe(86_400_000);
  const theirs = await use(driver, "read_data", { operation: "performance.get", input: {} });
  expect(theirs.failed).toBe(true);
});

it("leaves alone what the company has switched off", async () => {
  const said = await use(owner, "make_lasting_change", {
    operation: "settings.features.update",
    input: { ifta: false },
  });
  expect(said.failed, said.text).toBe(false);
  // A token of its own, as what is known of a caller is kept for half a minute.
  const later = await connect(await signIn("owner", "mcp-integration-owner"));
  try {
    expect(later.getInstructions()).toContain("switched off: ifta.");
    const [skills] = (await later.listTools()).tools.filter((tool) => tool.name === "get_skill");
    expect(skills?.description).not.toContain("ifta-quarter");
    expect((await use(later, "find_operations", { query: "ifta rates" })).text).toContain(
      "ifta.rates.list (read_data) [switched off by the company]",
    );
    const add = { operation: "ifta.recomputeDistance", input: { from: "2026-07-01", to: "2026-07-02" } };
    for (const agent of [later, owner])
      expect((await use(agent, "make_change", add)).text).toMatch(/403 feature-off.*for everyone/s);
    const read = await use(later, "read_data", {
      operation: "ifta.rates.list",
      input: { quarter: "2026-Q3" },
    });
    expect(read.failed, read.text).toBe(false);
  } finally {
    const back = { operation: "settings.features.update", input: { ifta: true } };
    expect((await use(later, "make_lasting_change", back)).failed).toBe(false);
    // It counts at once, also for one that was told it is off.
    const again = { operation: "ifta.recomputeDistance", input: { from: "2026-07-01", to: "2026-07-02" } };
    expect((await use(later, "make_change", again)).text).not.toContain("feature-off");
    await later.close();
  }
});

it("gives the company a theme with a logo, and takes it off again", async () => {
  const input = {
    theme: { format: 1, name: "Test look", brand: { logo: "logo.png" }, radius: 4 },
    files: { "logo.png": PNG.toString("base64") },
  };
  const set = await use(owner, "make_lasting_change", { operation: "brand.themeSet", input });
  expect(set.failed, set.text).toBe(false);
  const read = await use(owner, "read_data", { operation: "brand.theme" });
  const { logo } = read.json().theme.brand;
  const shown = await fetch(new URL(logo, PUBLIC));
  expect(Buffer.from(await shown.arrayBuffer()).equals(PNG)).toBe(true);
  const removed = await use(owner, "make_lasting_change", { operation: "brand.themeRemove", input: {} });
  expect(removed.failed, removed.text).toBe(false);
  expect((await use(owner, "read_data", { operation: "brand.theme" })).json().theme).toBeNull();
  const none = await use(owner, "make_lasting_change", {
    operation: "settings.chrome.update",
    input: { on: false },
  });
  expect(none.text).toContain("no-chrome");
});

it("ran without a complaint in the log", () => {
  expect(world.problems).toEqual([]);
});

it("records what a driver was paid back outside a statement, and takes it back", async () => {
  const say = (tool: string, operation: string, input: object) => use(owner, tool, { operation, input });
  const run = async (tool: string, operation: string, input: object) => {
    const said = await say(tool, operation, input);
    expect(said.failed, said.text).toBe(false);
    return said.json();
  };
  const mark = Date.now();
  const today = new Date(mark).toISOString().slice(0, 10);
  const driverId = (await run("make_change", "drivers.create", { name: `Paid ${mark}` })).id;
  const spend = async (amount: number) => {
    const { id } = await run("make_change", "expenses.create", {
      category: "scale",
      amount,
      incurredOn: today,
      paidBy: "driver",
      driverId,
    });
    await run("make_change", "expenses.review", {
      id,
      decision: "approve",
      waiveDocuments: { reason: "Receipt lost" },
    });
    return id;
  };
  const expenseIds = [await spend(14.5), await spend(20)];
  const owed = async () =>
    (await run("read_data", "expenses.list", { owedToDriver: true, driverId })).items.map(
      (e: { id: string }) => e.id,
    );
  expect((await owed()).sort()).toEqual([...expenseIds].sort());

  const payment = { paidOn: today, method: "ach", reference: "trace 1" };
  const short = await say("make_lasting_change", "driverReimbursements.record", {
    ...payment,
    expenseIds: expenseIds.slice(0, 1),
    amount: 34.5,
  });
  expect(short.failed).toBe(true);
  expect(short.text).toContain("14.5");
  const paid = await run("make_lasting_change", "driverReimbursements.record", {
    ...payment,
    expenseIds,
    amount: 34.5,
  });
  expect(paid).toMatchObject({ amount: 34.5, inBooks: false, undone: null });
  expect(await owed()).toEqual([]);
  await run("make_lasting_change", "driverReimbursements.undo", { id: paid.id, reason: "Wrong day" });
  expect(await owed()).toHaveLength(2);
});
