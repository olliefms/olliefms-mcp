import { describe, expect, it } from "vitest";
import { type EventRow, whose } from "../src/events.js";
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
      expect(of({ clientId })).toEqual({ byYou: true, byThisProgram: false, own: true });
    expect(of({ actorId: null, clientId: null }).own).toBe(false);
  });
});
