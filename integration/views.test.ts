// The pages shown in a conversation, in a real browser, against a real OllieFMS.
import type { Client } from "@modelcontextprotocol/client";
import type { OllieClient } from "@olliefms/sdk";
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
let ollie: OllieClient;
let owner: Client;
let browser: Browser;
let page: Page;
let html: string;
const told: { kind: string; what: unknown }[] = [];
const complaints: string[] = [];

beforeAll(async () => {
  world = await startWorld();
  const token = await signIn("owner", "mcp-integration-owner");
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
  await view.getByRole("button", { name: "Refresh" }).click();
  await view.locator("tbody tr").nth(2).waitFor({ state: "detached" });
  expect(await view.locator("img").count()).toBe(0);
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
it("shows a trip with its stops, in each stop's own time", async () => {
  const customer = await ollie.customers.create({ name: `Trip ${run}` });
  const facility = (name: string, city: string, state: string, timezone: string) =>
    ollie.facilities.create({
      name: `${name} ${run}`,
      address: { line1: "1 Main St", city, state, postalCode: "38103" },
      lat: 35.14,
      lng: -90.05,
      timezone,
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
  });
  const load = await ollie.loads.create({
    customerId: customer.id,
    stops: [stop("pickup", from.id, "2027-01-04T08:00"), stop("delivery", to.id, "2027-01-05T15:00")],
  });
  loadId = load.id;
  const trip = await ollie.trips.create({
    truckId: truck.id,
    driverId: driver.id,
    stops: (load.stops ?? []).map((s) => ({ loadStopId: s.id })),
  });
  await ollie.trips.dispatch(trip.id);
  const view = await open("show_trip", { id: trip.id }, "dark");
  await view.getByRole("heading", { name: `Trip ${trip.tripNumber}` }).waitFor();
  await view.getByText("Appointment Jan 4, 8:00 AM").waitFor();
  await view.getByText("Appointment Jan 5, 3:00 PM").waitFor();
  await view.getByText("Denver, CO").waitFor();
  await ollie.checkCalls.create(trip.id, { status: "en_route", location: "Near Little Rock" });
  await view.getByRole("button", { name: "Refresh" }).click();
  await view.getByText("Near Little Rock").waitFor();
  await picture("trip");
});

it("takes a document from the person and files it", async () => {
  const input = { type: "bol", links: [{ kind: "load", id: loadId }] };
  const view = await open("add_document", { input });
  await view.getByRole("button", { name: "Upload", exact: true }).click();
  await view.getByText("Choose a file first.").waitFor();
  await picture("document");
  const files = view.locator("input[type=file]");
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

it("ran without a complaint", () => {
  expect(complaints).toEqual([]);
  expect(world.problems).toEqual([]);
});
