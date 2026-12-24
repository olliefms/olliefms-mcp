import { expect, it } from "vitest";
import { SignIn } from "../src/sign-in.js";
import { fakeFetch } from "./fixtures.js";

const config = { url: "https://fleet.example.com", internalUrl: "http://ollie" };
const good = { body: { resource: "https://fleet.example.com/mcp", scopes_supported: ["loads:read"] } };

function start(...replies: Parameters<typeof fakeFetch>) {
  const { fetch, asked } = fakeFetch(...replies);
  const lines: string[] = [];
  const clock = { now: 0 };
  return {
    asked,
    lines,
    clock,
    signIn: new SignIn(
      config,
      (l) => lines.push(l),
      fetch,
      () => clock.now,
    ),
  };
}

it("asks once for everyone, and keeps the answer", async () => {
  const { signIn, asked, lines } = start(good);
  await Promise.all(Array.from({ length: 20 }, () => signIn.allScopes()));
  expect(await signIn.allScopes()).toEqual(["loads:read"]);
  expect(asked.map((a) => a.url)).toEqual(["http://ollie/.well-known/oauth-protected-resource/mcp"]);
  expect(lines).toEqual([]);
});

it("has nobody ask for the whole company's records", async () => {
  const { signIn } = start({
    body: {
      ...good.body,
      scopes_supported: ["x:loads:read", "x:company:export", "company:export", "x:company:import"],
    },
  });
  expect(await signIn.allScopes()).toEqual(["x:loads:read"]);
});

it("gets over a restart, and keeps what it knew meanwhile", async () => {
  const { signIn, asked, lines, clock } = start(good, { status: 503 }, new TypeError("refused"), good);
  await signIn.allScopes();
  for (const now of [300_000, 301_000, 315_000]) {
    clock.now = now;
    expect(await signIn.allScopes()).toEqual(["loads:read"]);
  }
  expect(asked).toHaveLength(3);
  expect(lines).toHaveLength(2);
  expect(lines[0]).not.toContain("upgrade");
});

it("says what an operator has to put right", async () => {
  const old = start({ status: 404 });
  expect(await old.signIn.allScopes()).toEqual([]);
  expect(old.lines[0]).toContain("may need an upgrade, or the proxy");
  const other = start({ body: { resource: "https://other/mcp" } });
  await other.signIn.allScopes();
  expect(other.lines[0]).toContain("OllieFMS calls it https://other/mcp");
});
