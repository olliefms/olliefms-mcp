import { describe, expect, it } from "vitest";
import { Api, sniff } from "../src/api.js";
import { catalog, fakeFetch, operation } from "./fixtures.js";

const token = { get: async () => "t1" };
const header = (init: RequestInit | undefined, name: string) => new Headers(init?.headers).get(name);

describe("calling an operation", () => {
  it("puts each input where it belongs", async () => {
    const { fetch, asked } = fakeFetch({ body: { id: "a/b" } });
    await new Api("http://ollie", fetch).call(operation("loads.update"), { id: "a/b", notes: null }, token);
    expect(asked[0]?.url).toBe("http://ollie/v1/loads/a%2Fb");
    expect(asked[0]?.init.body).toBe('{"notes":null}');
    expect(header(asked[0]?.init, "authorization")).toBe("Bearer t1");
    expect(Api.address(operation("loads.list"), { status: ["open", "invoiced"], q: "x y" })).toBe(
      "/v1/loads?status=open%2Cinvoiced&q=x+y",
    );
  });

  it("never lets an id climb to another address", () => {
    for (const id of ["..", ".", ""]) expect(() => Api.address(operation("loads.get"), { id })).toThrow();
    expect(Api.address(operation("loads.get"), { id: "../trips" })).toBe("/v1/loads/..%2Ftrips");
  });

  it("tries a change again only under the key that makes it safe", async () => {
    const { fetch, asked } = fakeFetch(new Error("reset"), { body: { id: "1" } });
    await new Api("http://ollie", fetch).call(operation("customers.create"), { name: "A" }, token);
    const keys = asked.map(({ init }) => header(init, "idempotency-key"));
    expect(keys[0]).toBeTruthy();
    expect(keys).toEqual([keys[0], keys[0]]);

    const once = [...catalog.operations.values()].find((o) => o.risk !== "read" && !o.repeatable);
    if (!once) throw new Error("Every change takes a key now");
    const lost = fakeFetch(new Error("reset"));
    await expect(
      new Api("http://ollie", lost.fetch).call({ ...once, path: "/x" }, {}, token),
    ).rejects.toThrow(/may or may not have happened/);
    expect(lost.asked).toHaveLength(1);
  });

  it.each([
    [504, {}],
    [500, {}],
    [409, { type: "https://olliefms.org/problems/idempotency-in-progress" }],
  ])("never calls a change refused when %i leaves it open", async (status, body) => {
    const { fetch, asked } = fakeFetch({ status, body });
    const call = new Api("http://ollie", fetch).call(operation("customers.create"), {}, token, { key: "k1" });
    await expect(call).rejects.toThrow('"idempotencyKey": "k1"');
    expect(asked).toHaveLength(3);
  });

  it("says why it was refused, field by field", async () => {
    const { fetch } = fakeFetch({
      status: 409,
      body: {
        type: "https://olliefms.org/problems/documents-missing",
        detail: "Papers are missing",
        errors: [{ path: "loadId", message: "no pod" }],
        missing: ["pod"],
      },
    });
    await expect(
      new Api("http://ollie", fetch).call(operation("invoices.create"), {}, token),
    ).rejects.toThrow(
      'invoices.create was refused (409 documents-missing): Papers are missing\n- loadId: no pod\n{"missing":["pod"]}',
    );
  });

  it("says that a feature is off for everyone, not for this person", async () => {
    const off = (feature: string) =>
      new Api(
        "http://ollie",
        fakeFetch({
          status: 403,
          body: { type: "https://olliefms.org/problems/feature-off", detail: "Switched off.", feature },
        }).fetch,
      );
    await expect(off("ifta").call(operation("ifta.recomputeDistance"), {}, token)).rejects.toThrow(
      /403 feature-off.*not about what your person may do/s,
    );
    // The ticket itself is on: only its fee is an expense.
    await expect(off("expenses").call(operation("scaleTickets.create"), {}, token)).rejects.toThrow(
      /Only a part of this belongs to expenses.*Nothing was saved/s,
    );
  });

  it("has an agent stop asking a closed company", async () => {
    const { fetch, asked } = fakeFetch({
      status: 403,
      body: { type: "https://olliefms.org/problems/company-closed", detail: "This account is closed." },
    });
    await expect(new Api("http://ollie", fetch).call(operation("loads.list"), {}, token)).rejects.toThrow(
      "(403 company-closed): This account is closed.\nTell the person, and don't try again",
    );
    expect(asked).toHaveLength(1);
  });

  it("renews a refused token once", async () => {
    const { fetch, asked } = fakeFetch({ status: 401, body: {} }, { body: { items: [] } });
    let now = "old";
    await new Api("http://ollie", fetch).call(
      operation("loads.list"),
      {},
      {
        get: async () => now,
        renew: () => {
          now = "new";
        },
      },
    );
    expect(asked.map(({ init }) => header(init, "authorization"))).toEqual(["Bearer old", "Bearer new"]);
  });
});

it("knows a file by its first bytes", () => {
  expect(sniff(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
  expect(sniff(Buffer.from("<html>"))).toBeNull();
});
