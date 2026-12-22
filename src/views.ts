import { readFileSync } from "node:fs";
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import type { Operation } from "./operations.js";
import { failure, jsonResult, pick, type ToolResult, text } from "./results.js";
import { ANNOTATIONS, RUNNERS, type Toolbox, toolName } from "./tools.js";

/** What the page in the conversation is given to show. It shows nothing it wasn't given, and asks by tool. */
export type View = { title: string; at: string } & (
  | { view: "records"; columns: string[]; rows: Record<string, unknown>[]; nextCursor: string | null }
  | { view: "trip"; trip: Record<string, unknown>; calls: Record<string, unknown>[] }
  | { view: "document"; details: Record<string, unknown>; send: Send; link: string | null }
);
/** The call that files a document, but for its pages. */
export type Send = { name: string; arguments: Record<string, unknown> };

export const VIEW_URI = "ui://olliefms/view.html";
const VIEW_TYPE = "text/html;profile=mcp-app";
// The flat key is for programs from before the nested one.
const SHOWN = { ui: { resourceUri: VIEW_URI }, "ui/resourceUri": VIEW_URI };
const MAX_COLUMNS = 12;
const CALLS = 5;

let page: string | undefined;
/** Built by `npm run build:views`, one file with its script and style inside. */
const viewPage = () => {
  page ??= readFileSync(new URL("../dist/view.html", import.meta.url), "utf8");
  return page;
};

const shown = (view: View, said: ToolResult): CallToolResult =>
  said.isError ? (said as CallToolResult) : ({ ...said, structuredContent: view } as CallToolResult);

const note = (words: string, said: ToolResult): ToolResult =>
  said.isError ? said : { content: [...text(words).content, ...said.content] };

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
          "Shows the person a list as a table in the conversation, where they can page, sort, refresh and select rows. Use it when they want to look through records; to find something out for yourself, read the list instead. Don't repeat the table in words.",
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
        const answer = await box.answer(found, input, ctx.mcpReq.signal);
        if ("content" in answer) return answer as CallToolResult;
        if (answer.kind !== "json") return failure(`${found.id} gave no records.`) as CallToolResult;
        const { items, nextCursor } = answer.value as { items: unknown[]; nextCursor?: string | null };
        return shown(
          {
            view: "records",
            title,
            at: now(),
            columns,
            rows: pick(items, columns) as Record<string, unknown>[],
            nextCursor: nextCursor ?? null,
          },
          note("The person is shown these as a table.", jsonResult(found, answer, columns)),
        );
      },
    );

  if (trip)
    server.registerTool(
      "show_trip",
      {
        title: "Show a trip",
        description:
          "Shows the person one trip in the conversation: its truck and driver, each stop with its appointment and times, and the latest check calls. Don't repeat it in words.",
        inputSchema: z.object({ id: z.string().max(100).describe("The trip's id") }),
        annotations: { ...ANNOTATIONS.read, title: "Show a trip" },
        _meta: SHOWN,
      },
      async ({ id }, ctx) => {
        const [found, told] = await Promise.all([
          box.answer(trip, { id }, ctx.mcpReq.signal),
          calls && box.answer(calls, { tripId: id, limit: CALLS }, ctx.mcpReq.signal),
        ]);
        if ("content" in found) return found as CallToolResult;
        if (found.kind !== "json") return failure("There is no such trip.") as CallToolResult;
        const value = pick(found.value, TRIP) as Record<string, unknown>;
        // The trip is worth showing without them.
        const recent =
          told && "kind" in told && told.kind === "json"
            ? (pick((told.value as { items: unknown }).items, CALL) as Record<string, unknown>[])
            : [];
        return shown(
          { view: "trip", title: `Trip ${value.tripNumber}`, at: now(), trip: value, calls: recent },
          note("The person is shown this trip.", text(JSON.stringify({ ...value, checkCalls: recent }))),
        );
      },
    );

  if (add) registerDocument(server, box, add, all);
}

const TRIP = [
  "tripNumber",
  "status",
  "truck",
  "drivers",
  "trailers",
  "loadedMiles",
  "deadheadMiles",
  "notes",
  ...[
    "type",
    "name",
    "facility",
    "timezone",
    "appointmentStart",
    "appointmentEnd",
    "unscheduled",
    "load.loadNumber",
    "load.hazmat",
    "eta",
    "actualArrival",
    "actualDeparture",
    "skipped",
    "lateMinutes",
    "runningLateMinutes",
  ].map((field) => `stops.${field}`),
];
const CALL = ["recordedAt", "status", "delayReason", "location", "notes", "eta"];

function registerDocument(server: McpServer, box: Toolbox, add: Operation, all: boolean): void {
  server.registerTool(
    "add_document",
    {
      title: "Ask for a document",
      description:
        "Shows the person a place in the conversation to choose a PDF or photos, and files them as the document described here once they press Upload. Use it when they have the file and you don't, such as a rate confirmation or a signed delivery receipt.",
      inputSchema: z.object({
        input: z.record(z.string(), z.unknown()).describe("As for documents.create, without files"),
      }),
      annotations: { ...ANNOTATIONS.change, title: "Ask for a document" },
      _meta: SHOWN,
    },
    async ({ input }) => {
      const wrong = await box.check(add, input);
      if (wrong) return wrong as CallToolResult;
      const link = await box.uploadLink(add, input);
      const said = link
        ? `If they can't see it, they can upload at ${link.url} until ${link.until} instead.`
        : "If they can't see it, ask for the file's path and use documents.create.";
      return shown(
        {
          view: "document",
          title: "Add a document",
          at: new Date().toISOString(),
          details: input,
          send: all
            ? { name: toolName(add.id), arguments: input }
            : { name: RUNNERS[add.risk], arguments: { operation: add.id, input } },
          link: link?.url ?? null,
        },
        text(
          `Nothing is added yet. The person is shown a place to choose the file. ${said} Once they say it is done, documents.list finds it.`,
        ),
      );
    },
  );
}
