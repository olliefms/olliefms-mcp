import { expect, it } from "vitest";
import { Library } from "../src/library.js";

function world(streams: boolean) {
  const state = { now: 0, version: "1", down: false };
  const answer = async (url: string | URL | Request) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (state.down) throw new TypeError("refused");
    return String(url).endsWith("/openapi.json")
      ? Response.json({ openapi: "3.1.0", info: { version: state.version }, paths: {} })
      : new Response("# Guide");
  };
  const library = new Library("http://ollie", { credentials: false, streams }, answer, () => state.now);
  return { state, version: async () => (await library.open()).version };
}

it("reads an upgraded server again in the background", async () => {
  const { state, version } = world(true);
  expect(await version()).toBe("1");
  Object.assign(state, { now: 11 * 60_000, version: "2" });
  expect(await version()).toBe("1");
  await expect.poll(version).toBe("2");
});

it("reads it within the request where the server may be stopped after it", async () => {
  const { state, version } = world(false);
  expect(await version()).toBe("1");
  Object.assign(state, { now: 11 * 60_000, version: "2" });
  expect(await version()).toBe("2");
  Object.assign(state, { now: 22 * 60_000, down: true });
  expect(await version()).toBe("2");
});
