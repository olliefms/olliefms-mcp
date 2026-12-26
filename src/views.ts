import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  type CallToolResult,
  fromJsonSchema,
  type McpServer,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Operation } from "./operations.js";
import { failure, jsonResult, pick, type ToolResult, text } from "./results.js";
import { ANNOTATIONS, RUNNERS, type Toolbox, toolName } from "./tools.js";

/** What the page in the conversation is given to show. It shows nothing it wasn't given, and asks by tool. */
export type View = {
  title: string;
  at: string;
  /** What the agent is told, for a program that gives it this in place of the text. */
  note?: string;
} & (
  | {
      view: "records";
      columns: string[];
      rows: Record<string, unknown>[];
      nextCursor: string | null;
      /** How many match on all pages, where the list says. Only counted for a first page. */
      total?: number;
    }
  | {
      view: "trip";
      trip: Record<string, unknown>;
      calls: Record<string, unknown>[] | null;
      /** Null when they could not be read, absent when this account or server has none to read. */
      tips?: Tips[] | null;
      /** Only while it is under way, and only what is known. */
      road?: Road;
    }
  | { view: "document"; about: [label: string, value: string][]; send: Send; key: string; link: Link | null }
);
/** Where the truck of a trip under way is, and what it has ahead of it. */
export type Road = {
  lastSeen?: { near?: string; recordedAt: string };
  nextStop?: {
    id: string;
    /** From where the truck was at `asOf`. */
    milesLeft?: number;
    drivingMinutesLeft?: number;
    asOf?: string;
    /** By the hours plan, when nobody has given an ETA or the one given has passed. */
    estimatedArrival?: string;
    minutesLate?: number;
    assumesRested?: boolean;
  };
};
/** What drivers say of a place the trip goes to. */
export type Tips = {
  facilityName: string;
  stopIds: string[];
  tips: Record<string, unknown>[];
  /** Tips left out for length, never a hazard or one that another contradicts. */
  more: number;
};
export type Link = { url: string; until: string };
/** The call that files a document, but for its pages. */
export type Send = { name: string; arguments: Record<string, unknown> };

export const VIEW_URI = "ui://olliefms/view.html";
const VIEW_TYPE = "text/html;profile=mcp-app";
// The flat key is for programs from before the nested one.
const SHOWN = { ui: { resourceUri: VIEW_URI }, "ui/resourceUri": VIEW_URI };
const MAX_COLUMNS = 12;
const CALLS = 5;
const TIPS_A_TOPIC = 2;

let page: string | undefined;
/** Built by `npm run build:views`, one file with its script and style inside. */
const viewPage = () => {
  page ??= readFileSync(new URL("../dist/view.html", import.meta.url), "utf8");
  return page;
};

const UI = "io.modelcontextprotocol/ui";
/**
 * An answer with its page. Whether the program shows pages isn't always known (an older one says so only when it
 * connects), and an agent told that the person sees something they don't would leave them with nothing.
 */
function shown(server: McpServer, view: View, said: ToolResult, instead: string): CallToolResult {
  const known = server.server.getClientCapabilities();
  const pages = known && Boolean(known.extensions?.[UI]);
  const seen = `The person is shown this in the conversation: don't repeat it.`;
  const note =
    pages === undefined
      ? `If this program shows pages (MCP Apps), the person sees this already: don't repeat it. If it doesn't, ${instead}`
      : pages
        ? seen
        : `This program doesn't show pages, so the person sees nothing yet: ${instead}`;
  return {
    content: [...text(note).content, ...said.content],
    ...(pages !== false && { structuredContent: { ...view, note } }),
  } as CallToolResult;
}

/**
 * Tools whose answer a person sees as a page in the conversation, in programs that show MCP Apps. In others they
 * answer in text like any tool.
 */
export function registerViews(server: McpServer, box: Toolbox, all: boolean): void {
  const { operations } = box;
  const now = () => new Date().toISOString();
  const lists = [...operations.values()].filter((o) => o.risk === "read" && o.listed);
  const trip = operations.get("trips.get");
  const calls = operations.get("checkCalls.list");
  /** Nothing is shown of what the company has switched off. */
  const inUse = (id: string) => {
    const found = operations.get(id);
    return found && !box.isOff(found) ? found : undefined;
  };
  const tips = inUse("trips.tips");
  const ahead = ["positions.latest", "trips.route", "trips.hoursPlan"].map(inUse);
  const add = operations.get("documents.create");
  if (!lists.length && !trip && !add) return;

  server.registerResource(
    "OllieFMS view",
    VIEW_URI,
    { mimeType: VIEW_TYPE, description: "Shows what the show_ tools and add_document answer" },
    async (uri) => ({
      contents: [
        { uri: uri.href, mimeType: VIEW_TYPE, text: viewPage(), _meta: { ui: { prefersBorder: true } } },
      ],
    }),
  );

  if (lists.length)
    server.registerTool(
      "show_records",
      {
        title: "Show a table",
        description:
          "Shows the person a list as a table in the conversation, where they can page, sort, refresh and select rows. Use it when they want to look through records; to find something out for yourself, read the list instead.",
        inputSchema: z.object({
          title: z.string().max(100),
          operation: z.string().max(100).describe("One that lists, such as loads.list or invoices.list"),
          input: z.record(z.string(), z.unknown()).optional().describe("The list's own filters"),
          columns: z
            .array(z.string().max(100))
            .min(1)
            .max(MAX_COLUMNS)
            .describe(
              "Fields of each record, what identifies it first. customer.name reaches inside. describe_operation names them",
            ),
        }),
        annotations: { ...ANNOTATIONS.read, title: "Show a table" },
        _meta: SHOWN,
      },
      async ({ title, operation: name, input = {}, columns }, ctx) => {
        const found = box.find(name);
        if (typeof found === "string") return failure(found) as CallToolResult;
        if (found.risk !== "read" || !found.listed)
          return failure(`${found.id} doesn't list records, so it can't be a table.`) as CallToolResult;
        const wrong = columns.filter((c) => !found.answerFields.includes(c.split(".")[0] ?? ""));
        if (wrong.length)
          return failure(
            `Not a field of ${found.id}: ${wrong.join(", ")}. Its fields: ${found.answerFields.join(", ")}`,
          ) as CallToolResult;
        const counts = found.queryParams.includes("total") && !input.cursor;
        const answer = await box.answer(found, counts ? { total: true, ...input } : input, ctx.mcpReq.signal);
        if ("content" in answer) return answer as CallToolResult;
        if (answer.kind !== "json") return failure(`${found.id} gave no records.`) as CallToolResult;
        const { items, nextCursor, total } = answer.value as {
          items: unknown[];
          nextCursor?: string | null;
          total?: number;
        };
        const said = jsonResult(found, answer, columns);
        if (said.isError)
          return failure(
            "The table is too long to show. Name fewer columns, ask for a smaller limit in input, or narrow its filters.",
          ) as CallToolResult;
        const rows = pick(items, columns) as Record<string, unknown>[];
        // Only the outer name can be checked beforehand.
        const absent = columns.filter((c) => c.includes(".") && !rows.some((r) => reaches(r, c.split("."))));
        if (rows.length && absent.length)
          said.content.push(
            ...text(`No record has ${absent.join(", ")}: that column is empty, or its name is wrong.`)
              .content,
          );
        return shown(
          server,
          {
            view: "records",
            title,
            at: now(),
            columns,
            rows,
            nextCursor: nextCursor ?? null,
            ...(total !== undefined && { total }),
          },
          said,
          "give it to them in words.",
        );
      },
    );

  if (trip)
    server.registerTool(
      "show_trip",
      {
        title: "Show a trip",
        description:
          "Shows the person one trip in the conversation: its truck and driver, where the truck was last seen and how far it has to go, each stop with its address, appointment, reference, instructions and times, tips about the place, which drivers have yet to confirm a change, and the latest check calls.",
        inputSchema: z.object({ id: z.string().max(100).describe("The trip's id") }),
        annotations: { ...ANNOTATIONS.read, title: "Show a trip" },
        _meta: SHOWN,
      },
      async ({ id }, ctx) => {
        const [found, told, said] = await Promise.all([
          box.answer(trip, { id }, ctx.mcpReq.signal),
          calls && box.answer(calls, { tripId: id, limit: CALLS }, ctx.mcpReq.signal),
          tips && box.answer(tips, { id }, ctx.mcpReq.signal),
        ]);
        if ("content" in found) return found as CallToolResult;
        if (found.kind !== "json") return failure("There is no such trip.") as CallToolResult;
        const value = pick(found.value, TRIP) as Record<string, unknown>;
        // The trip is worth showing without them. Null says they couldn't be read.
        const recent =
          told && "kind" in told && told.kind === "json"
            ? (pick((told.value as { items: unknown }).items, CALL) as Record<string, unknown>[])
            : calls
              ? null
              : [];
        const advice =
          said && "kind" in said && said.kind === "json"
            ? tipsOf((said.value as { items: Tips[] }).items)
            : tips
              ? null
              : undefined;
        const road = await roadOf(value, async (i, input) => {
          const operation = ahead[i];
          if (!operation) return undefined;
          let timer: NodeJS.Timeout | undefined;
          const enough = new Promise<undefined>((done) => {
            timer = setTimeout(done, ROAD_WAIT_MS, undefined);
          });
          const asked = box.answer(operation, input, ctx.mcpReq.signal);
          // One that comes too late may fail with nobody waiting.
          asked.catch(() => {});
          const answer = await Promise.race([asked, enough]).finally(() => clearTimeout(timer));
          return answer && "kind" in answer && answer.kind === "json" ? answer.value : undefined;
        });
        return shown(
          server,
          {
            view: "trip",
            title: `Trip ${value.tripNumber}`,
            at: now(),
            trip: value,
            calls: recent,
            ...(tips && { tips: advice }),
            ...(road && { road }),
          },
          text(
            JSON.stringify({
              ...value,
              ...(!("confirmations" in value) &&
                box.operations.has("me.tripChanges") && {
                  changes: "me.tripChanges says whether the driver has yet to confirm any",
                }),
              ...(road && {
                road: {
                  ...road,
                  about:
                    "drivingMinutesLeft is driving alone, from asOf. estimatedArrival is OllieFMS's estimate, with breaks and rests, not the driver's word; assumesRested: there are no usable hours, so it can be later still. minutesLate is there only when that is late. No estimatedArrival: the stop has an eta still to come, or there is no plan to rely on, or none here: your person may not read it, or the company has switched off hours of service.",
                },
              }),
              checkCalls: recent ?? "could not be read",
              tips:
                advice?.map(({ more, ...place }) => ({
                  ...place,
                  ...(more && { more: `${more} more, which trips.tips has` }),
                })) ??
                (tips
                  ? "could not be read"
                  : operations.has("trips.tips")
                    ? "the company has switched off driver tips"
                    : "not available to this account or on this server"),
            }),
          ),
          "tell them about it in words.",
        );
      },
    );

  if (add) registerDocument(server, box, add, all);
}

const reaches = (value: unknown, [name, ...rest]: string[]): boolean =>
  name === undefined
    ? true
    : Array.isArray(value)
      ? value.some((item) => reaches(item, [name, ...rest]))
      : value && typeof value === "object" && name in (value as object)
        ? reaches((value as Record<string, unknown>)[name], rest)
        : false;

/** Where a linked record's own name is found. Without one, the person is shown only what kind it is. */
const NAMED: Record<string, [operation: string, field: string]> = {
  load: ["loads.get", "loadNumber"],
  trip: ["trips.get", "tripNumber"],
  driver: ["drivers.get", "name"],
  truck: ["trucks.get", "unitNumber"],
  trailer: ["trailers.get", "unitNumber"],
  customer: ["customers.get", "name"],
  facilityTip: ["facilityTips.get", "facilityName"],
};
const words = (code: unknown) =>
  String(code)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase();

/** What the person agrees to by pressing Upload, in words, with names from the server and not from the agent. */
async function aboutDocument(
  box: Toolbox,
  input: Record<string, unknown>,
  signal: AbortSignal,
): Promise<[string, string][] | ToolResult> {
  const about: [string, string][] = [];
  for (const [label, name] of [
    ["Title", "title"],
    ["Notes", "notes"],
    ["Expires", "expiresOn"],
    ["Tags", "tags"],
  ] as const)
    if (input[name]) about.push([label, String(input[name])]);
  const links = await Promise.all(
    ((input.links ?? []) as { kind: string; id: string }[]).map(async ({ kind, id }) => {
      const [operation = "", field = ""] = NAMED[kind] ?? [];
      const get = box.operations.get(operation);
      if (!get) return words(kind);
      const found = await box.answer(get, { id }, signal);
      if ("content" in found) return found;
      return `${words(kind)} ${found.kind === "json" ? (found.value as Record<string, unknown>)[field] : ""}`;
    }),
  );
  for (const link of links) {
    if (typeof link !== "string") return link;
    about.push(["For", link]);
  }
  return about;
}

const TRIP = [
  "tripNumber",
  "status",
  "truck",
  "drivers",
  "trailers",
  "loadedMiles",
  "loadedMilesSource",
  "deadheadMiles",
  "deadheadMilesSource",
  "notes",
  "origin.facility",
  "confirmations",
  ...[
    "type",
    "name",
    "facility",
    "timezone",
    "appointmentStart",
    "appointmentEnd",
    "unscheduled",
    "appointmentKind",
    "serviceType",
    "reference",
    "notes",
    "load.loadNumber",
    "load.specialInstructions",
    "load.hazmat",
    "eta",
    "actualArrival",
    "actualDeparture",
    "skipped",
    "lateMinutes",
    "runningLateMinutes",
  ].map((field) => `stops.${field}`),
];
const TIP = [
  "topic",
  "answer",
  "text",
  "place",
  "status",
  "doubts",
  "confirmations",
  "reports",
  "lastConfirmedAt",
  "photoIds",
  "source",
];
type Latest = {
  items: { truck: { id: string }; near?: string | null; position: { recordedAt: string } }[];
};
type Route = {
  legs: { stopId: string; progress: string }[];
  truck: { recordedAt: string; milesToNextStop: number | null; minutesToNextStop?: number | null } | null;
};
type Plan = {
  plannedAt: string;
  drivers: { assumedRested: boolean }[];
  stops: { tripStopId: string | null; arriveAt: string; lateMinutes: number }[];
  warnings: { code: string }[];
};
/** With these the plan leaves out part of the way, or guesses where the truck is. */
const GUESSED =
  /^(miles_unknown|progress_estimated|truck_moved|busy_elsewhere|earlier_trip_unplanned|no_driver)$/;

/** How old a position the server takes for where the truck is now. */
const FRESH_MS = 2 * 3_600_000;
/** The page is worth more soon than whole. */
const ROAD_WAIT_MS = 8_000;

/** What is ahead of a trip under way. The trip is worth showing without it, so what can't be had is left out. */
async function roadOf(
  trip: Record<string, unknown>,
  read: (from: 0 | 1 | 2, input: Record<string, unknown>) => Promise<unknown>,
): Promise<Road | undefined> {
  if (trip.status !== "dispatched" && trip.status !== "in_transit") return undefined;
  const { id } = trip;
  const truckId = (trip.truck as { id: string } | null | undefined)?.id;
  const [latest, route, plan] = (await Promise.all([
    truckId ? read(0, { truckId }) : undefined,
    read(1, { id }),
    read(2, { id }),
  ])) as [Latest | undefined, Route | undefined, Plan | undefined];
  const road: Road = {};
  const seen = latest?.items.find((item) => item.truck.id === truckId);
  if (seen) road.lastSeen = { ...(seen.near && { near: seen.near }), recordedAt: seen.position.recordedAt };
  const stops = (trip.stops ?? []) as Record<string, unknown>[];
  // As the server has it: a stop before one that was reached is behind the truck, recorded or not.
  const reached = stops.findLastIndex((stop) => stop.actualArrival);
  const next = stops.slice(reached + 1).find((stop) => !stop.skipped);
  if (!next) return seen && road;
  const nextStop: Road["nextStop"] = { id: String(next.id) };
  const truck = route?.legs.some((leg) => leg.progress === "current" && leg.stopId === next.id)
    ? route.truck
    : null;
  if (truck && truck.milesToNextStop !== null) {
    nextStop.milesLeft = truck.milesToNextStop;
    if (typeof truck.minutesToNextStop === "number") nextStop.drivingMinutesLeft = truck.minutesToNextStop;
    nextStop.asOf = truck.recordedAt;
  }
  const planned = Date.parse(plan?.plannedAt ?? "");
  // Before the first stop, a plan that doesn't know where the truck is has it set off now, and doesn't say so.
  const placed = reached >= 0 || (seen && planned - Date.parse(seen.position.recordedAt) <= FRESH_MS);
  const due =
    !placed || plan?.warnings.some(({ code }) => GUESSED.test(code))
      ? undefined
      : plan?.stops.find((stop) => stop.tripStopId === next.id);
  // What somebody said comes before what is worked out, until it has passed.
  if (due && !(next.eta && Date.parse(String(next.eta)) >= planned)) {
    nextStop.estimatedArrival = due.arriveAt;
    if (due.lateMinutes > 0) nextStop.minutesLate = due.lateMinutes;
    if (plan?.drivers.some((driver) => driver.assumedRested)) nextStop.assumesRested = true;
  }
  if (Object.keys(nextStop).length > 1) road.nextStop = nextStop;
  return Object.keys(road).length ? road : undefined;
}

/** The server puts hazards first, then what nobody doubts. */
const tipsOf = (places: Tips[]): Tips[] =>
  places
    .filter(({ tips }) => tips.length)
    .map(({ facilityName, stopIds, tips }) => {
      const kept = tips.filter(
        ({ topic, doubts }, i) =>
          topic === "hazard" ||
          (doubts as string[]).includes("conflicting") ||
          tips.slice(0, i).filter((t) => t.topic === topic).length < TIPS_A_TOPIC,
      );
      return {
        facilityName,
        stopIds,
        tips: pick(kept, TIP) as Record<string, unknown>[],
        more: tips.length - kept.length,
      };
    });
const CALL = ["recordedAt", "status", "delayReason", "location", "notes", "eta"];

type DocumentInput = StandardSchemaWithJSON<{ input?: unknown }, { input?: unknown }>;
/** Kept, since a server is built for each request, and the SDK holds on to every schema it is given. */
const documentInputs = new WeakMap<Operation, DocumentInput>();

/** What documents.create takes, but for the file and who may read it. Checked in words of our own, below. */
export function documentInput(add: Operation): DocumentInput {
  const held = documentInputs.get(add);
  if (held) return held;
  const { audience: _, ...properties } = add.input.properties ?? {};
  const own = fromJsonSchema<{ input?: unknown }>({
    type: "object",
    properties: { input: { ...add.input, properties, description: "What the document is and belongs to" } },
    required: ["input"],
  } as never);
  const made = {
    "~standard": { ...own["~standard"], validate: (value: unknown) => ({ value: value ?? {} }) },
  } as DocumentInput;
  documentInputs.set(add, made);
  return made;
}

function registerDocument(server: McpServer, box: Toolbox, add: Operation, all: boolean): void {
  server.registerTool(
    "add_document",
    {
      title: "Ask for a document",
      description:
        "Shows the person a place in the conversation to choose a PDF or photos, and files them as the document described here once they press Upload. Use it when they have the file and you don't, such as a rate confirmation or a signed delivery receipt.",
      inputSchema: documentInput(add),
      annotations: { ...ANNOTATIONS.change, title: "Ask for a document" },
      _meta: SHOWN,
    },
    async ({ input: given }, ctx) => {
      if (!given || typeof given !== "object" || Array.isArray(given))
        return failure("Put what the document is inside input, as an object.") as CallToolResult;
      const input = given as Record<string, unknown>;
      const wrong = await box.check(add, input);
      if (wrong) return wrong as CallToolResult;
      if ((input.audience as unknown[] | undefined)?.length)
        return failure(
          "Leave audience out: a paper drivers will read isn't handed over this way. Add it, then change who may read it with documents.update.",
        ) as CallToolResult;
      const about = await aboutDocument(box, input, ctx.mcpReq.signal);
      if (!Array.isArray(about)) return about as CallToolResult;
      const link = await box.uploadLink(add, input);
      const said = link
        ? `give them this link, where they can upload it until ${link.until}: ${link.url}`
        : "ask for the file's path and use documents.create.";
      return shown(
        server,
        {
          view: "document",
          title: String(input.type),
          at: new Date().toISOString(),
          about,
          send: all
            ? { name: toolName(add.id), arguments: input }
            : { name: RUNNERS[add.risk], arguments: { operation: add.id, input } },
          key: randomUUID(),
          link: link ?? null,
        },
        text(
          "Nothing is added yet: that takes the person choosing the file. Once they say it is done, documents.list finds it.",
        ),
        said,
      );
    },
  );
}
