import type { McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { Api } from "../src/api.js";
import { Toolbox } from "../src/tools.js";
import { registerViews, type View } from "../src/views.js";
import { caller, everyScope, knowledge } from "./fixtures.js";

const tip = (over: object) => ({ topic: "restroom", doubts: [], status: "current", ...over });

/** What was asked about a trip's road. */
const asked: string[] = [];
/** What show_trip answers when the server says this of its tips. */
async function showTrip(
  tips: () => Response,
  scopes = everyScope,
  trip: object = { tripNumber: "T1", stops: [] },
  ahead: Record<string, object> = {},
  features: ReadonlySet<string> | null = null,
) {
  const fetch = (async (url: string | URL | Request) => {
    const [path = ""] = String(url).split("?");
    if (path.endsWith("/tips")) return tips();
    if (path.endsWith("/check-calls")) return Response.json({ items: [] });
    const last = /(latest|route|hours-plan)$/.exec(path)?.[0];
    if (!last) return Response.json(trip);
    asked.push(last);
    return ahead[last] ? Response.json(ahead[last]) : new Response("{}", { status: 500 });
  }) as typeof globalThis.fetch;
  type Handler = (
    input: object,
    ctx: object,
  ) => Promise<{ content: { text: string }[]; structuredContent: View }>;
  const tools = new Map<string, Handler>();
  registerViews(
    {
      server: { getClientCapabilities: () => undefined },
      registerResource: () => {},
      registerTool: (name: string, _: object, run: Handler) => tools.set(name, run),
    } as unknown as McpServer,
    new Toolbox({
      api: new Api("http://ollie", fetch),
      caller: caller({ scopes, features }),
      knowledge,
      files: { describe: "", hand: async () => ({ content: [] }), take: async () => [] },
      all: false,
    }),
    false,
  );
  const answer = await tools.get("show_trip")?.({ id: "t1" }, { mcpReq: {} });
  if (!answer) throw new Error("No show_trip");
  return {
    page: answer.structuredContent as View & { view: "trip" },
    said: answer.content.at(-1)?.text ?? "",
  };
}

it("keeps every hazard and every side of a disagreement, and says what it left out", async () => {
  const doubted = { status: "disputed", doubts: ["conflicting"] };
  const tips = [
    ...[1, 2, 3].map((n) => tip({ topic: "hazard", text: `hazard ${n}` })),
    ...[1, 2, 3].map((n) => tip({ topic: "entrance", text: `gate ${n}` })),
    tip({ answer: "inside", text: "a", ...doubted }),
    tip({ answer: "inside", text: "b", ...doubted }),
    tip({ answer: "none", text: "closed", ...doubted, createdBy: "someone" }),
  ];
  const { page, said } = await showTrip(() =>
    Response.json({ items: [{ facilityId: "f", facilityName: "Dock", stopIds: ["s"], tips }] }),
  );
  expect(page.tips?.[0]?.tips.map((t) => t.text)).toEqual([
    "hazard 1",
    "hazard 2",
    "hazard 3",
    "gate 1",
    "gate 2",
    "a",
    "b",
    "closed",
  ]);
  expect(page.tips?.[0]?.more).toBe(1);
  expect(said).toContain("1 more, which trips.tips has");
  expect(said).not.toContain("someone");
});

it("never passes off tips it couldn't read as none", async () => {
  const failed = await showTrip(() => new Response("{}", { status: 500 }));
  expect(failed.page).toMatchObject({ view: "trip", tips: null });
  expect(failed.said).toContain('"tips":"could not be read"');
  const without = await showTrip(() => Response.json({ items: [] }), new Set(["trips:read"]));
  expect(without.page).not.toHaveProperty("tips");
  expect(without.said).toContain('"tips":"not available');
});

it("points a driver's agent to the changes that wait, which only the office sees on the trip", async () => {
  const none = () => Response.json({ items: [] });
  expect((await showTrip(none)).said).toContain("me.tripChanges");
});

const none = () => Response.json({ items: [] });
const recordedAt = "2026-12-24T00:24:00.000Z";
const underWay = {
  id: "t1",
  tripNumber: "T1",
  status: "in_transit",
  truck: { id: "0b5b0c9e-1111-4111-8111-111111111111", unitNumber: "101" },
  stops: [
    { id: "a", actualArrival: "2026-12-23T08:00:00-05:00" },
    { id: "b", skipped: true },
    { id: "c" },
    { id: "d" },
  ],
};
const ahead = {
  latest: {
    items: [
      {
        truck: { id: "0b5b0c9e-1111-4111-8111-111111111111" },
        near: "Suwanee, GA",
        position: { recordedAt },
      },
    ],
  },
  route: {
    legs: [{ stopId: "c", progress: "current" }],
    truck: { recordedAt, milesToNextStop: 1703.8, minutesToNextStop: 1700 },
  },
  "hours-plan": {
    plannedAt: "2026-12-24T00:25:00.000Z",
    drivers: [{ assumedRested: true }],
    stops: [{ tripStopId: "c", arriveAt: "2026-12-26T12:02:00-07:00", lateMinutes: 3062 }],
    warnings: [{ code: "no_hours" }],
  },
};

it("says where a trip under way is and what is ahead of it", async () => {
  const { page, said } = await showTrip(none, everyScope, underWay, ahead);
  expect(page.road).toEqual({
    lastSeen: { near: "Suwanee, GA", recordedAt },
    nextStop: {
      id: "c",
      milesLeft: 1703.8,
      drivingMinutesLeft: 1700,
      asOf: recordedAt,
      estimatedArrival: "2026-12-26T12:02:00-07:00",
      minutesLate: 3062,
      assumesRested: true,
    },
  });
  expect(JSON.parse(said).road.nextStop.drivingMinutesLeft).toBe(1700);
});

it("says that an arrival counts on a rest nobody has confirmed", async () => {
  const plan = {
    ...ahead["hours-plan"],
    drivers: [{ assumedRested: false }],
    warnings: [{ code: "rest_estimated" }],
  };
  const { page, said } = await showTrip(none, everyScope, underWay, { ...ahead, "hours-plan": plan });
  expect(page.road?.nextStop).toMatchObject({ minutesLate: 3062, restUnconfirmed: true });
  expect(page.road?.nextStop).not.toHaveProperty("assumesRested");
  expect(JSON.parse(said).road.about).toContain("nobody has confirmed");
});

it("leaves out what it can't know of the road", async () => {
  const road = async (trip: object, given: Record<string, object>) =>
    (await showTrip(none, everyScope, { ...underWay, ...trip }, given)).page.road;
  // Nothing could be read, and nothing is known yet.
  expect(await road({}, {})).toBeUndefined();
  expect(
    await road(
      {},
      { latest: { items: [] }, route: { legs: [], truck: null }, "hours-plan": ahead["hours-plan"] },
    ),
  ).toEqual({ nextStop: expect.objectContaining({ id: "c", minutesLate: 3062 }) });
  // A plan that guesses where the truck is, or leaves miles out, is no estimate.
  for (const code of [
    "miles_unknown",
    "progress_estimated",
    "truck_moved",
    "busy_elsewhere",
    "earlier_trip_unplanned",
    "no_driver",
  ]) {
    const guess = { ...ahead["hours-plan"], warnings: [{ code }] };
    expect(
      (await road({}, { ...ahead, "hours-plan": guess }))?.nextStop?.estimatedArrival,
      code,
    ).toBeUndefined();
  }
  // Somebody gave an ETA.
  const stops = [{ id: "c", eta: "2026-12-25T09:00:00-07:00" }];
  expect((await road({ stops }, ahead))?.nextStop?.estimatedArrival).toBeUndefined();
  // One that has passed says nothing any more.
  const passed = [
    { id: "a", actualArrival: "x" },
    { id: "c", eta: "2026-12-23T09:00:00-07:00" },
  ];
  expect((await road({ stops: passed }, ahead))?.nextStop?.minutesLate).toBe(3062);
  // The route is still on the leg before.
  const before = { ...ahead.route, legs: [{ stopId: "a", progress: "current" }] };
  expect((await road({}, { ...ahead, route: before }))?.nextStop?.milesLeft).toBeUndefined();
});

it("asks for the road only of a trip under way, and only what the person may read", async () => {
  asked.length = 0;
  for (const status of ["planned", "assigned", "delivered", "completed"])
    expect((await showTrip(none, everyScope, { ...underWay, status }, ahead)).page.road).toBeUndefined();
  expect(asked).toEqual([]);
  const few = new Set([...everyScope].filter((s) => !/positions|hos/.test(s)));
  await showTrip(none, few, underWay, ahead);
  expect(asked).toEqual(["route"]);
});

it("gives no arrival at the first stop unless it knows where the truck is", async () => {
  const stops = [{ id: "c" }, { id: "d" }];
  const arrival = async (latest: object) =>
    (await showTrip(none, everyScope, { ...underWay, stops }, { ...ahead, latest })).page.road?.nextStop
      ?.estimatedArrival;
  const [item] = ahead.latest.items;
  expect(await arrival(ahead.latest)).toBeDefined();
  expect(await arrival({ items: [] })).toBeUndefined();
  const old = { recordedAt: "2026-12-23T22:20:00.000Z" };
  expect(await arrival({ items: [{ ...item, position: old }] })).toBeUndefined();
});

it("shows nothing of what the company has switched off", async () => {
  asked.length = 0;
  const { page, said } = await showTrip(
    () => {
      throw new Error("Tips were asked for");
    },
    everyScope,
    underWay,
    ahead,
    new Set(["invoicing"]),
  );
  expect(asked.sort()).toEqual(["latest", "route"]);
  expect(page.tips).toBeUndefined();
  expect(page.road?.nextStop?.estimatedArrival).toBeUndefined();
  expect(said).toContain("switched off driver tips");
});
