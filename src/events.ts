import { createHash } from "node:crypto";
import type { ServerContext } from "@modelcontextprotocol/server";
import { EventsError, EventsExtension } from "@modelcontextprotocol/server/ext/events";
import { nodeWebhookSender } from "@modelcontextprotocol/server/ext/events/node";
import * as z from "zod/v4";
import { type Api, RefusedError } from "./api.js";
import type { Caller } from "./identity.js";
import type { Library } from "./library.js";
import { admits } from "./operations.js";

const CHECK_MS = 5_000;
const POLL_MS = 10_000;
// A webhook is read with its subscriber's latest access token, which lives 15 minutes by default. Renewing the
// subscription this often brings a fresh one before events have waited long.
const WEBHOOK_LIFE_MS = 5 * 60_000;
const PAGES = 5;

type EventRow = {
  id: number;
  occurredAt: string;
  type: string;
  entityKind: string;
  entityId: string;
  actorId: string | null;
  onBehalfOfUserId: string | null;
  severity: string;
  payload: Record<string, unknown>;
};
type NotificationRow = {
  id: number;
  type: string;
  entityKind: string | null;
  entityId: string | null;
  title: string;
  body: string;
  path: string;
  urgency: "high" | "normal";
  createdAt: string;
};
type Page<T> = { items: T[]; nextCursor: string | null };

/** One subscriber: a person through one of their programs, with what that sign-in was allowed. */
export const keyOf = (caller: Caller) =>
  createHash("sha256")
    .update(JSON.stringify([caller.id, caller.client, [...caller.scopes].sort()]))
    .digest("base64url");

/** The newest sign-in of each subscriber. A subscription outlives the request that made it, and one token. */
export class Subscribers {
  private readonly callers = new Map<string, Caller>();

  constructor(private readonly now: () => number = Date.now) {}

  saw(caller: Caller): void {
    const key = keyOf(caller);
    const held = this.callers.get(key);
    if (!held || held.expiresAt <= caller.expiresAt) this.callers.set(key, caller);
    if (this.callers.size > 10_000)
      for (const [k, c] of this.callers) if (c.expiresAt <= this.now()) this.callers.delete(k);
  }

  current(key: string | null): Caller {
    const caller = key === null ? undefined : this.callers.get(key);
    if (!caller) throw new EventsError("forbidden", "Sign in to follow events");
    // Not final: the next request with a fresh token carries on from the same place.
    if (caller.expiresAt <= this.now()) throw new Error("The access token has expired; refresh to go on");
    return caller;
  }
}

const recordInput = z.object({
  kinds: z
    .array(z.string())
    .min(1)
    .max(50)
    .optional()
    .describe(
      "Only these kinds of record, such as trip, load, invoice, driver, document, maintenance, expense",
    ),
  recordId: z.string().optional().describe("Only this record; name its kind too"),
  types: z.array(z.string()).min(1).max(50).optional().describe("Only these events, such as trip.updated"),
  includeOwn: z
    .boolean()
    .optional()
    .describe("Also what you or your person did. Off unless asked for, so an agent doesn't set itself off"),
});
const notificationInput = z.object({
  types: z
    .array(z.string())
    .min(1)
    .max(50)
    .optional()
    .describe("Such as stop.running_late or compliance.expiring"),
  urgency: z.enum(["high", "normal"]).optional().describe("Only the urgent ones, or only the others"),
});

export interface EventsOptions {
  api: Api;
  library: Library;
  subscribers: Subscribers;
  /** Null when there is no address to receive on, as over stdio. */
  webhooks: { testOrigins: string[] } | null;
  /** Over stdio every request is the same caller's. */
  callerOf: (ctx: ServerContext) => Caller | null;
}

/** The events a caller may follow, by what they may read. */
export class Events {
  private readonly both: EventsExtension;
  private readonly notifications: EventsExtension;

  constructor(private readonly options: EventsOptions) {
    this.both = this.build(true);
    this.notifications = this.build(false);
  }

  /** None when the caller may read neither the journal nor notifications. */
  for(caller: Caller): EventsExtension | null {
    if (admits(caller.scopes, { scopes: ["events:read"] })) return this.both;
    return admits(caller.scopes, { scopes: ["notifications:read"] }) ? this.notifications : null;
  }

  async close(): Promise<void> {
    await Promise.all([this.both, this.notifications].map((e) => (e as { close?: () => unknown }).close?.()));
  }

  private build(records: boolean): EventsExtension {
    const { webhooks, subscribers, callerOf } = this.options;
    const extension = new EventsExtension({
      checkIntervalMs: CHECK_MS,
      defaultNextPollMs: POLL_MS,
      getPrincipal: (ctx) => {
        const caller = callerOf(ctx);
        return caller ? keyOf(caller) : null;
      },
      ...(webhooks
        ? {
            webhookTtlMs: WEBHOOK_LIFE_MS,
            webhookSender: nodeWebhookSender(),
            trustedOrigins: webhooks.testOrigins,
          }
        : {}),
    });

    extension.registerEvent("notification", {
      description:
        "Something OllieFMS thinks this person should know: a truck running late, a permit about to expire, an invoice that did not arrive, maintenance due.",
      inputSchema: notificationInput,
      payloadSchema: z.object({
        type: z.string(),
        title: z.string(),
        body: z.string(),
        urgency: z.string(),
        kind: z.string().nullable(),
        recordId: z.string().nullable(),
        path: z.string(),
      }),
      check: async (ctx, { types, urgency }, cursor) => {
        const caller = subscribers.current(ctx.principal);
        const read = (query: object) =>
          this.read<NotificationRow>(caller, "notifications.list", { order: "newest", ...query }, ctx.signal);
        const newest = (await read({ limit: 1 })).items[0]?.id ?? 0;
        if (cursor === null || !/^\d+$/.test(cursor))
          return { events: [], cursor: String(newest), truncated: cursor !== null };
        const from = Number(cursor);
        if (newest <= from) return { events: [], cursor };
        const rows: NotificationRow[] = [];
        let next: string | undefined;
        let missed = false;
        for (let page = 0; ; page++) {
          const { items, nextCursor } = await read({ limit: 100, ...(next ? { cursor: next } : {}) });
          rows.push(...items.filter((n) => n.id > from));
          if (!nextCursor || items.some((n) => n.id <= from)) break;
          if (page + 1 === PAGES) {
            missed = true;
            break;
          }
          next = nextCursor;
        }
        rows.reverse();
        const some = rows.slice(0, ctx.maxEvents ?? rows.length);
        return {
          events: some
            .filter((n) => (!types || types.includes(n.type)) && (!urgency || n.urgency === urgency))
            .map((n) => ({
              eventId: `notification-${n.id}`,
              timestamp: n.createdAt,
              data: {
                type: n.type,
                title: n.title,
                body: n.body,
                urgency: n.urgency,
                kind: n.entityKind,
                recordId: n.entityId,
                path: n.path,
              },
            })),
          cursor: String(some.at(-1)?.id ?? newest),
          hasMore: some.length < rows.length,
          ...(missed ? { truncated: true } : {}),
        };
      },
    });
    if (!records) return extension;

    extension.registerEvent("record.changed", {
      description:
        "Somebody or something changed a record in OllieFMS: a load booked, a stop reached, a document added, an invoice paid. Says what changed, from what, to what.",
      inputSchema: recordInput,
      payloadSchema: z.object({
        type: z.string(),
        kind: z.string(),
        recordId: z.string(),
        severity: z.string(),
        byYou: z.boolean(),
        details: z.record(z.string(), z.unknown()),
      }),
      check: async (ctx, { kinds, recordId, types, includeOwn }, cursor) => {
        const caller = subscribers.current(ctx.principal);
        if (cursor === null || !/^(s\d+|c.+)$/.test(cursor))
          return {
            events: [],
            cursor: `s${await this.head(caller, ctx.signal)}`,
            truncated: cursor !== null,
          };
        const page = await this.read<EventRow>(
          caller,
          "events.list",
          {
            limit: Math.min(ctx.maxEvents ?? 100, 200),
            ...(cursor.startsWith("s") ? { since: Number(cursor.slice(1)) } : { cursor: cursor.slice(1) }),
            // The server can narrow to one kind; the rest is sorted out here.
            ...(kinds?.length === 1 ? { entityKind: kinds[0] } : {}),
            ...(recordId ? { entityId: recordId } : {}),
          },
          ctx.signal,
        );
        const last = page.items.at(-1);
        const byYou = (e: EventRow) => e.actorId === caller.id || e.onBehalfOfUserId === caller.id;
        return {
          events: page.items
            .filter(
              (e) =>
                (!kinds || kinds.includes(e.entityKind)) &&
                (!types || types.includes(e.type)) &&
                (includeOwn || !byYou(e)),
            )
            .map((e) => ({
              eventId: `event-${e.id}`,
              timestamp: e.occurredAt,
              data: {
                type: e.type,
                kind: e.entityKind,
                recordId: e.entityId,
                severity: e.severity,
                byYou: byYou(e),
                details: e.payload,
              },
            })),
          // The page's own cursor also passes what this person may not see.
          cursor: page.nextCursor ? `c${page.nextCursor}` : last ? `s${last.id}` : cursor,
          hasMore: page.nextCursor !== null,
        };
      },
    });
    return extension;
  }

  private async read<T>(
    caller: Caller,
    id: string,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<Page<T>> {
    const operation = (await this.options.library.open()).catalog.operations.get(id);
    if (!operation) throw new EventsError("unsupported", `This OllieFMS server has no ${id}`);
    try {
      const answer = await this.options.api.call(operation, input, caller.token, { signal });
      return (answer as { value: Page<T> }).value;
    } catch (error) {
      if (error instanceof RefusedError && error.status === 403)
        throw new EventsError("forbidden", `${caller.name} may no longer read this`);
      throw error;
    }
  }

  /** The newest event's id. Only the stream tells it, in the first thing it says. */
  private async head(caller: Caller, signal: AbortSignal): Promise<number> {
    const done = new AbortController();
    const response = await fetch(`${this.options.api.baseUrl}/v1/events/stream`, {
      headers: { authorization: `Bearer ${await caller.token.get()}`, accept: "text/event-stream" },
      signal: AbortSignal.any([signal, done.signal, AbortSignal.timeout(15_000)]),
    });
    try {
      if (response.status === 403) throw new EventsError("forbidden", `${caller.name} may not follow events`);
      if (!response.ok || !response.body)
        throw new Error(`OllieFMS answered ${response.status} for its events`);
      let said = "";
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        said += chunk;
        const id = /^id: ?(\d+)\r?\n/m.exec(said)?.[1];
        if (id) return Number(id);
      }
      throw new Error("OllieFMS ended its event stream early");
    } finally {
      done.abort();
    }
  }
}
