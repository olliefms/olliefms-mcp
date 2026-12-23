import { EventsError } from "@modelcontextprotocol/server/ext/events";
import { describe, expect, it } from "vitest";
import { RefusedError } from "../src/api.js";
import { type EventRow, newestId, refusedTo, whose } from "../src/events.js";
import { caller } from "./fixtures.js";

const event = (over: Partial<EventRow>) =>
  ({ actorId: "p1", onBehalfOfUserId: null, clientId: "agent", ...over }) as EventRow;
const of = (over: Partial<EventRow>) => whose(event(over), caller({ id: "p1", client: "agent" }));

describe("whose change it was", () => {
  it("tells this program from the person's others", () => {
    expect(of({})).toEqual({ byYou: true, byThisProgram: true, own: true });
    expect(of({ clientId: "app" })).toEqual({ byYou: true, byThisProgram: false, own: false });
    expect(of({ actorId: "bot", onBehalfOfUserId: "p1", clientId: "bot" }).own).toBe(false);
  });

  it("isn't misled by another person in the same program", () => {
    expect(of({ actorId: "p2" })).toEqual({ byYou: false, byThisProgram: false, own: false });
  });

  it("takes no chance when the program isn't known, as from an older server", () => {
    for (const clientId of [null, undefined])
      expect(of({ clientId })).toEqual({ byYou: true, byThisProgram: null, own: true });
    expect(of({ actorId: null, clientId: null }).own).toBe(false);
  });
});

describe("where to follow from", () => {
  /** A list of 1 to `last`, newest first, that leaves out what is above `seen` after paging. */
  const list = (last: number, seen = last, oldestFirst = false) => {
    const ids = Array.from({ length: last }, (_, i) => (oldestFirst ? i + 1 : last - i));
    const asked: object[] = [];
    const read = async (query: object) => {
      asked.push(query);
      const { limit, cursor = "0" } = query as { limit: number; cursor?: string };
      const end = Number(cursor) + limit;
      const page = ids.slice(Number(cursor), end).filter((id) => id <= seen);
      return { items: page.map((id) => ({ id })), nextCursor: end < last ? String(end) : null };
    };
    return { read, asked };
  };

  it("is the newest event the person may see", async () => {
    const all = list(1_000);
    expect(await newestId(all.read)).toBe(1_000);
    expect(all.asked).toEqual([{ order: "newest", limit: 2 }]);
    expect(await newestId(list(1_000, 700).read)).toBe(700);
    expect(await newestId(list(3, 0).read)).toBe(0);
    expect(await newestId(list(0).read)).toBe(0);
  });

  it("is left to the stream when the list doesn't say", async () => {
    expect(await newestId(list(10_000, 1).read)).toBeNull();
    expect(await newestId(list(1_000, 1_000, true).read)).toBeNull();
  });
});

it("ends a subscription for somebody shut out, but not for a company that is closed for now", () => {
  const refusal = (type: string) =>
    refusedTo(caller(), new RefusedError("events.list", 403, { type: `https://x/problems/${type}` }, null));
  expect(refusal("insufficient-scope")).toBeInstanceOf(EventsError);
  for (const type of ["company-closed", "tenant-suspended"])
    expect(refusal(type)).not.toBeInstanceOf(EventsError);
  expect(String(refusal("company-closed"))).toContain("is closed or suspended");
});
