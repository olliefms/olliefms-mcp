// The pages shown in a conversation, in a real browser, against a real OllieFMS.
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { clientCredentials, createClient, type OllieClient } from "@olliefms/sdk";
import { build } from "esbuild";
import { type Browser, chromium, type FrameLocator, type Page } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { VIEW_URI } from "../src/views.js";
import { api, connect, PUBLIC, signIn, startWorld } from "./world.js";

const run = Date.now().toString(36);
const NASTY = `<img src=x onerror="document.title='owned'"> ${run}`;
/** Where to leave a picture of each view, for a person to look at. */
const PICTURES = process.env.VIEW_PICTURES;

let world: Awaited<ReturnType<typeof startWorld>>;
let token: string;
let ollie: OllieClient;
let owner: Client;
let browser: Browser;
let page: Page;
let html: string;
const told: { kind: string; what: unknown }[] = [];
const complaints: string[] = [];

beforeAll(async () => {
  world = await startWorld();
  token = await signIn("owner", "mcp-integration-owner");
  ollie = api(token);
  owner = await connect(token);
  const [read] = (await owner.readResource({ uri: VIEW_URI })).contents;
  expect(read?.mimeType).toBe("text/html;profile=mcp-app");
  html = (read as { text: string }).text;
  const host = await build({
    entryPoints: [new URL("host.ts", import.meta.url).pathname],
    bundle: true,
    write: false,
    format: "iife",
  });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 720, height: 800 }, deviceScaleFactor: 2 });
  page.on("pageerror", (error) => complaints.push(String(error)));
  page.on("console", (line) => line.type() === "error" && complaints.push(line.text()));
  // A page of this address, as one opened from nowhere is not a secure one.
  await page.route(`${PUBLIC}/host`, (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>host</title><body></body>" }),
  );
  await page.goto(`${PUBLIC}/host`);
  await page.exposeFunction("callTool", (name: string, args: Record<string, unknown>) =>
    owner.callTool({ name, arguments: args }),
  );
  await page.exposeFunction("told", (kind: string, what: unknown) => told.push({ kind, what }));
  await page.addScriptTag({ content: host.outputFiles[0]?.text ?? "" });
});
afterAll(async () => {
  await browser?.close();
  await owner?.close();
  await world?.stop();
});

/** Has the agent call a tool, and shows its answer as a program would. */
async function open(name: string, args: Record<string, unknown>, theme = "light"): Promise<FrameLocator> {
  const result = await owner.callTool({ name, arguments: args });
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  await page.evaluate(([h, a, r, t]) => window.openView(h as string, a as never, r as never, t as never), [
    html,
    args,
    result,
    theme,
  ] as const);
  return page.frameLocator("iframe");
}
async function picture(name: string) {
  if (PICTURES) await page.screenshot({ path: `${PICTURES}/${name}.png` });
}

it("tells programs which tools have a page", async () => {
  const { tools } = await owner.listTools();
  const withPage = tools.filter((t) => (t._meta?.ui as { resourceUri?: string })?.resourceUri === VIEW_URI);
  expect(withPage.map((t) => t.name).sort()).toEqual(["add_document", "show_records", "show_trip"]);
});

it("shows a list to page, sort and select from", async () => {
  for (const name of [`B ${run}`, `A ${run}`, NASTY])
    await ollie.customers.create({ name, creditLimit: 25_000 });
  const args = {
    title: "Customers",
    operation: "customers.list",
    input: { q: run, limit: 2 },
    columns: ["name", "phone", "creditLimit", "createdAt"],
  };
  const view = await open("show_records", args);
  const names = () => view.locator("tbody tr td:nth-child(2)").allTextContents();
  await view.locator("tbody tr").nth(1).waitFor();
  expect(await names()).toHaveLength(2);
  await view.getByText("2 of 3 shown").waitFor();
  await view.getByRole("button", { name: "Show more" }).click();
  await view.locator("tbody tr").nth(2).waitFor();
  expect((await names()).sort()).toEqual([NASTY, `A ${run}`, `B ${run}`].sort());
  await view.getByRole("button", { name: "Name" }).click();
  await view.getByRole("button", { name: "Name" }).click();
  expect((await names())[0]).toBe(`B ${run}`);
  await view.getByRole("checkbox", { name: `Select A ${run}` }).check();
  await view.getByText("1 selected. Your assistant can see which.").waitFor();
  await expect.poll(() => JSON.stringify(told.at(-1))).toContain(`A ${run}`);
  await picture("records");
  // Drawn again, it keeps what was selected, sorted and opened, and the keyboard's place.
  await ollie.customers.create({ name: `C ${run}` });
  const refresh = view.getByRole("button", { name: "Refresh" });
  await refresh.press("Enter");
  await expect.poll(names).toHaveLength(4);
  expect((await names())[0]).toBe(`C ${run}`);
  expect(await view.getByRole("checkbox", { name: `Select A ${run}` }).isChecked()).toBe(true);
  expect(await refresh.evaluate((b) => b === document.activeElement)).toBe(true);
  expect(await view.locator("img").count()).toBe(0);
});

it("goes on from a table opened part of the way down a list", async () => {
  for (const n of [1, 2, 3, 4]) await ollie.customers.create({ name: `Way${run} ${n}` });
  const view = await open("show_records", {
    title: "Customers",
    operation: "customers.list",
    input: { q: `Way${run}`, limit: 1, offset: 1 },
    columns: ["name"],
  });
  const names = () => view.locator("tbody tr td:nth-child(2)").allTextContents();
  await view.getByText("1 of 4 shown").waitFor();
  await view.getByRole("button", { name: "Show more" }).click();
  await expect.poll(names).toEqual([`Way${run} 2`, `Way${run} 3`]);
  await view.getByRole("button", { name: "Refresh" }).click();
  await expect.poll(names).toEqual([`Way${run} 2`, `Way${run} 3`]);
  await view.getByText("2 of 4 shown").waitFor();
});

it("says what a table can't show", async () => {
  const wrong = await owner.callTool({
    name: "show_records",
    arguments: { title: "x", operation: "customers.list", columns: ["nmae"] },
  });
  expect(wrong.isError).toBe(true);
  expect(JSON.stringify(wrong.content)).toContain("Not a field of customers.list: nmae");
  const write = await owner.callTool({
    name: "show_records",
    arguments: { title: "x", operation: "customers.create", input: { name: "Sneaky" }, columns: ["name"] },
  });
  expect(write.isError).toBe(true);
});

let loadId: string;
let loadNumber: string;
it("shows a trip with its stops, in each stop's own time", async () => {
  const customer = await ollie.customers.create({ name: `Trip ${run}` });
  const facility = (name: string, city: string, state: string, timezone: string) =>
    ollie.facilities.create({
      name: `${name} ${run}`,
      address: { line1: "1 Main St", city, state, postalCode: "38103" },
      lat: 35.14,
      lng: -90.05,
      timezone,
      driverInstructions: "Check in at Gate C.\nDocks 10 to 20.",
      contacts: [
        { name: "Shipping desk", phone: "901-555-0100", forDrivers: true },
        { name: "Pat Lee", email: "pat@example.com" },
      ],
    });
  const from = await facility("Shipper", "Memphis", "TN", "America/Chicago");
  const to = await facility("Receiver", "Denver", "CO", "America/Denver");
  const truck = await ollie.trucks.create({ unitNumber: `V-${run}` });
  const driver = await ollie.drivers.create({ name: "Dee Driver" });
  const stop = (type: "pickup" | "delivery", facilityId: string, appointmentStart: string) => ({
    type,
    facilityId,
    appointmentKind: "appointment" as const,
    appointmentStart,
    reference: `${type}-77`,
  });
  const load = await ollie.loads.create({
    customerId: customer.id,
    stops: [stop("pickup", from.id, "2027-01-04T08:00"), stop("delivery", to.id, "2027-01-05T15:00")],
  });
  ({ id: loadId, loadNumber } = load);
  const trip = await ollie.trips.create({
    truckId: truck.id,
    driverId: driver.id,
    stops: (load.stops ?? []).map((s) => ({ loadStopId: s.id })),
  });
  await ollie.trips.dispatch(trip.id);
  const tip = async (topic: string, rest: object) => {
    const input = { facilityId: from.id, topic, ...rest };
    const left = await owner.callTool({
      name: "make_change",
      arguments: { operation: "facilityTips.create", input },
    });
    expect(left.isError, JSON.stringify(left.content)).toBeFalsy();
  };
  await tip("overnight_parking", { answer: "ask_first" });
  await tip("hazard", { text: NASTY });
  for (let i = 0; i < 4; i++) await tip("entrance", { text: `Gate ${i}` });
  for (const lot of ["B", "C", "D"]) await tip("restroom", { answer: "inside", text: `Lot ${lot}` });
  await tip("restroom", { answer: "none", text: "Closed", place: { lat: 35.1, lng: -90 } });
  await tip("hazard", { text: "Low wire over the exit" });
  const view = await open("show_trip", { id: trip.id }, "dark");
  await view.getByRole("heading", { name: `Trip ${trip.tripNumber}` }).waitFor();
  await view.getByText("Appointment Jan 4, 2027, 8:00 AM CST").waitFor();
  await view.getByText("Appointment Jan 5, 2027, 3:00 PM MST").waitFor();
  await view.getByText("1 Main St, Denver, CO 38103").waitFor();
  await view.getByText("Reference delivery-77").waitFor();
  await view.getByText("Check in at Gate C.").first().waitFor();
  await view.getByText("Shipping desk, 901-555-0100").first().waitFor();
  expect(await view.getByText("Pat Lee").count()).toBe(0);
  const tips = view.locator("ul li");
  await tips.getByText("Low wire over the exit").waitFor();
  await tips.getByText("Ask first").waitFor();
  await view.getByText(NASTY).waitFor();
  // Two a topic, but every hazard and every side of a disagreement. The office's newest answer stands.
  expect(await tips.count()).toBe(9);
  const closed = tips.filter({ hasText: "None. Closed" });
  expect(await tips.filter({ hasText: "Disputed" }).count()).toBe(3);
  await closed.getByText(/from the office, last confirmed .*, spot on the map/).waitFor();
  await view.getByText("2 more in OllieFMS").waitFor();
  expect(await view.locator("img").count()).toBe(0);
  await ollie.checkCalls.create(trip.id, { status: "en_route", location: "Near Little Rock" });
  expect(await view.getByText("has not confirmed").count()).toBe(0);
  await ollie.trips.update(trip.id, { notes: "Use the north gate" });
  await view.getByRole("button", { name: "Refresh" }).click();
  await view.getByText("Near Little Rock").waitFor();
  await view.getByText("Dee Driver has not confirmed: trip notes. Waiting since").waitFor();
  const other = await ollie.drivers.create({ name: "Sam Second" });
  await ollie.trips.update(trip.id, { driverId: other.id });
  await view.getByRole("button", { name: "Refresh" }).click();
  await view.getByText("Dee Driver has not confirmed: they are no longer on this trip.").waitFor();
  await picture("trip");
});

it("shows where the truck of a trip under way is, and that it can't make the next stop", async () => {
  const customer = await ollie.customers.create({ name: `Road ${run}` });
  const facility = (name: string, city: string, state: string, lat: number, lng: number, timezone: string) =>
    ollie.facilities.create({
      name: `${name} ${run}`,
      address: { line1: "1 Main St", city, state },
      lat,
      lng,
      timezone,
    });
  const from = await facility("Mill", "Memphis", "TN", 35.14, -90.05, "America/Chicago");
  const to = await facility("Store", "Denver", "CO", 39.74, -104.99, "America/Denver");
  const truck = await ollie.trucks.create({ unitNumber: `R-${run}` });
  const driver = await ollie.drivers.create({ name: "Rae Road" });
  const now = Date.now();
  const inHours = (hours: number) => new Date(now + hours * 3_600_000).toISOString();
  const load = await ollie.loads.create({
    customerId: customer.id,
    stops: [
      { type: "pickup", facilityId: from.id, appointmentKind: "appointment", appointmentStart: inHours(-1) },
      { type: "delivery", facilityId: to.id, appointmentKind: "appointment", appointmentStart: inHours(5) },
    ],
  });
  const trip = await ollie.trips.create({
    truckId: truck.id,
    driverId: driver.id,
    stops: (load.stops ?? []).map((s) => ({ loadStopId: s.id })),
  });
  await ollie.trips.dispatch(trip.id);
  const [pickup] = trip.stops ?? [];
  await ollie.trips.updateStop(trip.id, pickup?.id ?? "", {
    actualArrival: inHours(-0.1),
    actualDeparture: inHours(-0.05),
  });
  const { scopePrefix } = await ollie.me.get();
  const { client, clientSecret } = await ollie.idp.clients.create({
    kind: "service",
    name: `Telematics ${run}`,
    scopes: [`${scopePrefix}positions:write`],
  } as never);
  const telematics = createClient({
    baseUrl: PUBLIC,
    auth: clientCredentials({ server: PUBLIC, clientId: client.clientId, clientSecret: clientSecret ?? "" }),
  });
  await telematics.positions.send({
    positions: [{ truckId: truck.id, recordedAt: inHours(0), lat: 35.15, lng: -90.05 }],
  });
  // The road is worked out a moment later.
  await expect
    .poll(async () => (await ollie.trips.route(trip.id)).truck?.milesToNextStop ?? 0, { timeout: 90_000 })
    .toBeGreaterThan(900);
  // Nobody entered hours, but no driver could make it.
  const listed = await owner.callTool({ name: "attention_list", arguments: { kind: "trip_late" } });
  const { items } = JSON.parse((listed.content[0] as { text: string }).text);
  const { facts } = items.find((item: { subject: { id: string } }) => item.subject.id === trip.id);
  expect(facts.basis).toBe("best_case");
  // Some 880 miles in a straight line at 75 mph, with five hours to do it in.
  expect(facts.minutesLate).toBeGreaterThan(300);
  expect(facts.minutesLate).toBeLessThan(600);
  const view = await open("show_trip", { id: trip.id });
  await view.getByText(/near Memphis, TN, /).waitFor();
  const stops = view.locator("ol > li");
  await stops
    .nth(1)
    .getByText(/^1,\d\d\d miles left$/)
    .waitFor();
  await stops
    .nth(1)
    .getByText(/^Estimated .* M[SD]T$/)
    .waitFor();
  await stops
    .nth(1)
    .getByText(/^\d+ hr late$/)
    .waitFor();
  await stops.nth(1).getByText("if the driver is rested").waitFor();
  expect(
    await stops
      .nth(0)
      .getByText(/miles left|Estimated/)
      .count(),
  ).toBe(0);
  await picture("road");
  // The driver's own word takes its place.
  await ollie.checkCalls.create(trip.id, { status: "en_route", eta: inHours(30) });
  await view.getByRole("button", { name: "Refresh" }).click();
  await stops
    .nth(1)
    .getByText(/^Expected /)
    .waitFor();
  expect(
    await stops
      .nth(1)
      .getByText(/Estimated|if the driver/)
      .count(),
  ).toBe(0);
  await stops.nth(1).getByText("25 hr late").waitFor();
});

it("takes a document from the person and files it", async () => {
  const input = { type: "bol", links: [{ kind: "load", id: loadId }] };
  const view = await open("add_document", { input });
  await view.getByText(`For load ${loadNumber}`).waitFor();
  await view.getByRole("button", { name: "Upload", exact: true }).click();
  await view.getByText("Choose a file first.").waitFor();
  await picture("document");
  const files = view.locator("input[type=file]");
  await files.setInputFiles({ name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(0) });
  await view.getByRole("button", { name: "Upload", exact: true }).click();
  await view.getByText("scan.pdf is empty. Nothing was added.").waitFor();
  await files.setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await view.getByRole("button", { name: "Upload", exact: true }).click();
  await view.getByText(/unsupported-media-type/).waitFor();
  await files.setInputFiles({
    name: "bol.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  await view.getByRole("button", { name: "Upload", exact: true }).click();
  await view.getByText("Added to OllieFMS.").waitFor();
  const { items } = await ollie.documents.list({ loadId } as never);
  expect(items).toHaveLength(1);
  expect(JSON.stringify(told.at(-1))).toContain(items[0]?.id);
  const link = await open("add_document", { input });
  await link.getByRole("button", { name: "Open the upload page" }).click();
  await expect.poll(() => String(told.at(-1)?.what)).toContain(`${PUBLIC}/mcp/files/`);
});

it("doesn't let an agent have a paper shown to drivers on the person's click", async () => {
  const input = { type: "policy", audience: [{ kind: "allDrivers" }] };
  const asked = await owner.callTool({ name: "add_document", arguments: { input } });
  expect(asked.isError).toBe(true);
});

it("tells an agent whose program shows no pages to use words", async () => {
  // This client says what it can do with every request, and shows no pages.
  const plain = new Client(
    { name: "terminal", version: "1" },
    { versionNegotiation: { mode: "auto" }, capabilities: {} },
  );
  await plain.connect(
    new StreamableHTTPClientTransport(new URL(`${PUBLIC}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    }),
  );
  const args = { title: "Trucks", operation: "trucks.list", columns: ["unitNumber"] };
  const answer = await plain.callTool({ name: "show_records", arguments: args });
  expect(answer.structuredContent).toBeUndefined();
  expect(JSON.stringify(answer.content)).toContain("the person sees nothing yet");
  await plain.close();
});

it("ran without a complaint", () => {
  expect(complaints).toEqual([]);
  expect(world.problems).toEqual([]);
});
