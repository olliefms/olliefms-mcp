import type { McpServer } from "@modelcontextprotocol/server";
import { expect, it } from "vitest";
import { Api } from "../src/api.js";
import { Toolbox } from "../src/tools.js";
import { registerViews, type View } from "../src/views.js";
import { caller, everyScope, knowledge } from "./fixtures.js";

const tip = (over: object) => ({ topic: "restroom", doubts: [], status: "current", ...over });

/** What show_trip answers when the server says this of its tips. */
async function showTrip(tips: () => Response, scopes = everyScope) {
  const fetch = (async (url: string | URL | Request) =>
    /\/tips$/.test(String(url))
      ? tips()
      : Response.json(
          /check-calls/.test(String(url)) ? { items: [] } : { tripNumber: "T1", stops: [] },
        )) as typeof globalThis.fetch;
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
      caller: caller({ scopes }),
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
