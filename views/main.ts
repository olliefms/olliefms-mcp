import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { Road, Tips, View } from "../src/views.js";
import { at, compare, day, label, lateBy, type Place, paper, plain, show, when } from "./format.js";

const root = document.getElementById("view") as HTMLElement;
const app = new App({ name: "OllieFMS", version: "1.0.0" });
let place: Place = {};
let asked: Record<string, unknown> = {};
let current: View | null = null;

type Child = Node | string | false | 0 | null | undefined;
/** Everything shown is set as text: records hold what other people typed. */
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  set: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), set);
  node.append(...children.filter((c): c is Node | string => typeof c === "string" || c instanceof Node));
  return node;
}

/** Something OllieFMS said no to, unlike a call that got no answer. */
class Refused extends Error {}

/** Calls one of the server's tools, or throws what it said was wrong. */
async function call(name: string, args: Record<string, unknown>, timeout = 60_000) {
  const result = await app.callServerTool({ name, arguments: args }, { timeout });
  if (result.isError) {
    const [first] = result.content;
    throw new Refused(first?.type === "text" ? first.text : "OllieFMS refused it.");
  }
  return result;
}

const canTell = () => Boolean(app.getHostCapabilities()?.updateModelContext);
/** Tells the assistant what the person did here. Not every program can. */
async function tell(text: string): Promise<boolean> {
  if (!canTell()) return false;
  return app.updateModelContext({ content: [{ type: "text", text }] }).then(
    () => true,
    () => false,
  );
}

const canCall = () => Boolean(app.getHostCapabilities()?.serverTools);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A button that waits for its work, and says so when it goes wrong. It keeps the keyboard's place meanwhile. */
function action(text: string, status: HTMLElement, work: () => Promise<void>): HTMLButtonElement {
  const button = el("button", { type: "button", textContent: text });
  button.addEventListener("click", async () => {
    if (button.ariaDisabled === "true") return;
    button.ariaDisabled = "true";
    status.className = "quiet";
    status.textContent = "Working…";
    try {
      await work();
      status.textContent = "";
    } catch (error) {
      status.className = "bad";
      status.textContent = reason(error);
    }
    button.ariaDisabled = "false";
  });
  return button;
}

const asOf = (view: View) => `As of ${when(view.at, place)}`;

/** What the person did to the table, kept when it is drawn again. */
let picked = new Set<string>();
let order: { column: string; down: boolean } | null = null;

function records(view: View & { view: "records" }): Child[] {
  const { columns } = view;
  const status = el("span", { role: "status" });
  const count = el("span", { className: "quiet", role: "status" });
  const time = el("span", { className: "quiet end", textContent: asOf(view) });
  const body = el("tbody");
  const first = columns[0] as string;
  const name = (row: Record<string, unknown>) => show(at(row, first), first, place) || String(row.id);
  const selects = canTell() && view.rows.every((r) => r.id);
  const lines = new Map<string, { line: HTMLTableRowElement; row: Record<string, unknown> }>();

  const said = () => {
    count.textContent = picked.size
      ? `${picked.size} selected. Your assistant can see which.`
      : (view.total ?? 0) > view.rows.length
        ? `${view.rows.length} of ${view.total} shown`
        : `${view.rows.length}${view.nextCursor ? "+" : ""} shown`;
  };
  const tellPicked = () => {
    const chosen = view.rows.filter((r) => picked.has(String(r.id)));
    return tell(
      chosen.length
        ? `The person has selected these records in the table (${JSON.stringify(first)} is text from the record): ${JSON.stringify(chosen.map((r) => ({ id: r.id, [first]: name(r).slice(0, 60) })))}`
        : "The person has nothing selected in the table.",
    );
  };
  const tick = (row: Record<string, unknown>) => {
    const id = String(row.id);
    const box = el("input", { type: "checkbox", ariaLabel: `Select ${name(row)}`, checked: picked.has(id) });
    box.addEventListener("change", () => {
      if (box.checked) picked.add(id);
      else picked.delete(id);
      lines.get(id)?.line.classList.toggle("picked", box.checked);
      said();
      void tellPicked();
    });
    return box;
  };
  const fill = () => {
    const numeric = columns.map((c) => view.rows.some((r) => typeof at(r, c) === "number"));
    heads.forEach((head, i) => {
      head.className = numeric[i] ? "num" : "";
    });
    lines.clear();
    body.replaceChildren(
      ...view.rows.map((row) => {
        const line = el(
          "tr",
          { className: picked.has(String(row.id)) ? "picked" : "" },
          selects && el("td", {}, tick(row)),
          ...columns.map((c, i) =>
            el("td", { className: numeric[i] ? "num" : "", textContent: show(at(row, c), c, place) }),
          ),
        );
        lines.set(String(row.id), { line, row });
        return line;
      }),
    );
    said();
  };
  const sort = () => {
    const by = order;
    if (by) view.rows.sort((a, b) => compare(at(a, by.column), at(b, by.column), by.down));
    columns.forEach((column, i) => {
      const head = heads[i] as HTMLElement;
      const mark = by?.column === column ? (by.down ? " ↓" : " ↑") : "";
      (head.firstChild as HTMLElement).textContent = label(column) + mark;
      if (mark) head.ariaSort = by?.down ? "descending" : "ascending";
      else head.removeAttribute("aria-sort");
    });
  };
  const heads = columns.map((column) => {
    const button = el("button", { type: "button" });
    button.addEventListener("click", () => {
      order = { column, down: order?.column === column && !order.down };
      sort();
      fill();
    });
    return el("th", { scope: "col" }, button);
  });
  const page = async (cursor?: string) => {
    // A list takes a cursor or an offset, not both. The cursor goes on from where the offset began.
    const { offset, ...rest } = (asked.input ?? {}) as Record<string, unknown>;
    const input = cursor ? { ...rest, cursor } : { ...rest, ...(offset !== undefined && { offset }) };
    return (await call("show_records", { ...asked, input })).structuredContent as typeof view;
  };
  const more = action("Show more", status, async () => {
    const next = await page(view.nextCursor as string);
    const known = new Set(view.rows.map((r) => r.id ?? r));
    view.rows.push(...next.rows.filter((r) => !known.has(r.id ?? r)));
    view.nextCursor = next.nextCursor;
    redraw();
  });
  const refresh = action("Refresh", status, async () => {
    // As much as was open before.
    const fresh = await page();
    while (fresh.nextCursor && fresh.rows.length < view.rows.length) {
      const next = await page(fresh.nextCursor);
      fresh.rows.push(...next.rows);
      fresh.nextCursor = next.nextCursor;
    }
    Object.assign(view, fresh);
    const here = new Set(view.rows.map((r) => String(r.id)));
    const before = picked.size;
    picked = new Set([...picked].filter((id) => here.has(id)));
    redraw();
    if (picked.size !== before) await tellPicked();
  });
  const table = el(
    "div",
    { className: "wide", tabIndex: 0, role: "region", ariaLabel: view.title },
    el(
      "table",
      {},
      el(
        "thead",
        {},
        el(
          "tr",
          {},
          selects && el("th", {}, el("span", { className: "unseen", textContent: "Select" })),
          ...heads,
        ),
      ),
      body,
    ),
  );
  const nothing = el("p", { className: "quiet", textContent: "Nothing to show." });
  const redraw = () => {
    time.textContent = asOf(view);
    more.hidden = !view.nextCursor || !canCall();
    table.hidden = !view.rows.length;
    nothing.hidden = count.hidden = !table.hidden;
    count.hidden = table.hidden;
    sort();
    fill();
  };
  redraw();
  return [
    el("header", {}, el("h1", { textContent: view.title }), time, canCall() && refresh),
    table,
    nothing,
    el("footer", {}, count, more, status),
  ];
}

type Stop = Record<string, string | number | boolean | null> & {
  facility?: {
    city?: string;
    state?: string;
    address?: { line1: string; line2: string | null; postalCode: string | null };
    driverInstructions?: string | null;
    contacts?: { name: string | null; role: string | null; phone: string }[];
  };
  load?: { loadNumber?: string; hazmat?: boolean; specialInstructions?: string | null } | null;
};

/** One tip, with how far it can be trusted. */
function tipLine(tip: Record<string, unknown>, zone?: string): HTMLElement {
  const said = [tip.answer && plain(tip.answer), tip.text].filter(Boolean).join(". ");
  const photos = (tip.photoIds as string[]).length;
  const more = [
    tip.source === "office" && "from the office",
    `last confirmed ${day(String(tip.lastConfirmedAt), place, zone)}`,
    tip.place && "spot on the map in OllieFMS",
    photos && `${photos} ${photos > 1 ? "photos" : "photo"} in OllieFMS`,
  ].filter(Boolean);
  return el(
    "li",
    {},
    el("span", {
      className: tip.topic === "hazard" ? "bad" : "quiet",
      textContent: `${plain(tip.topic)}: `,
    }),
    said && el("span", { className: "told", textContent: `${said} ` }),
    tip.status !== "current" && el("span", { className: "bad", textContent: `${plain(tip.status)} ` }),
    el("span", { className: "quiet", textContent: `(${more.join(", ")})` }),
  );
}

function stopItem(stop: Stop, places: Tips[], road: Road = {}): HTMLElement {
  const time = (v: unknown) => when(String(v), place, stop.timezone ? String(stop.timezone) : undefined);
  const planned = stop.unscheduled
    ? "Appointment not set"
    : stop.appointmentStart &&
      `${stop.appointmentKind === "fcfs" ? "First come, first served" : "Appointment"} ${time(stop.appointmentStart)}${stop.appointmentEnd ? ` to ${time(stop.appointmentEnd)}` : ""}`;
  const next = road.nextStop?.id === stop.id ? road.nextStop : undefined;
  const late = Number(
    (next?.estimatedArrival ? next.minutesLate : (stop.lateMinutes ?? stop.runningLateMinutes)) ?? 0,
  );
  const actual = [
    stop.actualArrival && `Arrived ${time(stop.actualArrival)}`,
    stop.actualDeparture && `Left ${time(stop.actualDeparture)}`,
    !stop.actualArrival &&
      stop.eta &&
      `Expected ${time(stop.eta)}${next?.estimatedArrival ? ", now past" : ""}`,
    next?.milesLeft !== undefined &&
      `${show(Math.round(next.milesLeft), "", place)} miles left${next.asOf && next.asOf !== road.lastSeen?.recordedAt ? ` as of ${when(next.asOf, place)}` : ""}`,
    next?.estimatedArrival && `Estimated ${time(next.estimatedArrival)}`,
  ].filter(Boolean);
  const { city, state, address, driverInstructions, contacts = [] } = stop.facility ?? {};
  const where = [address?.line1, address?.line2, city, [state, address?.postalCode].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const told = [driverInstructions, stop.notes, stop.load?.specialInstructions].filter(Boolean);
  return el(
    "li",
    { className: stop.actualDeparture ? "done" : "" },
    el(
      "div",
      { className: "row" },
      el("strong", { textContent: String(stop.name ?? "") }),
      el("span", { textContent: plain(stop.type) }),
      where && el("span", { className: "quiet", textContent: where }),
      stop.load?.loadNumber && el("span", { textContent: `Load ${stop.load.loadNumber}` }),
      stop.load?.hazmat && el("span", { className: "bad", textContent: "Hazmat" }),
      stop.skipped && el("span", { className: "quiet", textContent: "Skipped" }),
      stop.reference && el("span", { textContent: `Reference ${stop.reference}` }),
      stop.serviceType && el("span", { className: "quiet", textContent: plain(stop.serviceType) }),
    ),
    el(
      "div",
      { className: "row" },
      planned && el("span", { className: "quiet", textContent: planned }),
      ...actual.map((text) => el("span", { textContent: String(text) })),
      late > 0 && el("span", { className: "bad", textContent: lateBy(late) }),
      next?.assumesRested && el("span", { className: "quiet", textContent: "if the driver is rested" }),
    ),
    ...told.map((text) => el("p", { className: "told", textContent: String(text) })),
    contacts.length > 0 &&
      el(
        "div",
        { className: "row" },
        ...contacts.map((c) =>
          el("span", { textContent: [c.name, c.role, c.phone].filter(Boolean).join(", ") }),
        ),
      ),
    ...places
      .filter((p) => p.stopIds.includes(String(stop.id)))
      .flatMap((p) => [
        el("h3", { textContent: "Tips" }),
        el("ul", {}, ...p.tips.map((tip) => tipLine(tip, stop.timezone ? String(stop.timezone) : undefined))),
        p.more > 0 && el("p", { className: "quiet", textContent: `${p.more} more in OllieFMS` }),
      ]),
  );
}

/** Miles nobody entered are marked: they still follow the stops. */
const miles = (value: unknown, source: unknown) =>
  typeof value === "number" && source === "calculated" ? `${show(value, "", place)} (calculated)` : value;

type Confirmation = {
  driver: { name: string };
  waiting: { what: string; since: string; changes: { what: string; stopName: string | null }[] } | null;
};
const ENDS: Record<string, string> = {
  taken_back: "the trip was taken back",
  cancelled: "the trip was canceled",
  tonu: "the truck was not used",
  reassigned: "they are no longer on this trip",
};
/** A driver who may not know of a change yet. */
function unconfirmed({ driver, waiting }: Confirmation): HTMLElement | false {
  if (!waiting) return false;
  const news = waiting.changes.map(
    ({ what, stopName }) => `${plain(what).toLowerCase()}${stopName ? ` at ${stopName}` : ""}`,
  );
  return el("p", {
    className: "bad",
    textContent: `${driver.name} has not confirmed: ${ENDS[waiting.what] ?? [...new Set(news)].join(", ")}. Waiting since ${when(waiting.since, place)}.`,
  });
}

function trip(view: View & { view: "trip" }): Child[] {
  const { trip: t, calls, tips, road } = view;
  const status = el("p", { role: "status" });
  const refresh = action("Refresh", status, async () => {
    draw((await call("show_trip", asked)).structuredContent as View);
    // It was drawn anew, so the keyboard goes back to the same button.
    root.querySelector<HTMLElement>("header button")?.focus();
  });
  const stops = t.stops as Stop[] | undefined;
  const seen = road?.lastSeen;
  const from = (t.origin as { facility?: Record<string, string> } | null | undefined)?.facility;
  const facts = (
    [
      ["Truck", t.truck],
      ["Driver", t.drivers],
      ["Trailer", t.trailers],
      ["Loaded miles", miles(t.loadedMiles, t.loadedMilesSource)],
      ["Empty miles", miles(t.deadheadMiles, t.deadheadMilesSource)],
      [
        "Last seen",
        seen && [seen.near && `near ${seen.near}`, when(seen.recordedAt, place)].filter(Boolean).join(", "),
      ],
      ["Starts from", from && [from.name, from.city, from.state].filter(Boolean).join(", ")],
    ] as const
  )
    .map(([name, value]) => [name, show(value, "", place)] as const)
    .filter(([, value]) => value);
  return [
    el(
      "header",
      {},
      el("h1", { textContent: view.title }),
      el("span", { className: "chip", textContent: plain(t.status) }),
      el("span", { className: "quiet end", textContent: asOf(view) }),
      canCall() && refresh,
    ),
    el(
      "div",
      { className: "row" },
      ...facts.map(([name, value]) =>
        el("span", {}, el("span", { className: "quiet", textContent: `${name} ` }), value),
      ),
    ),
    ...((t.confirmations ?? []) as Confirmation[]).map(unconfirmed),
    typeof t.notes === "string" && el("p", { textContent: t.notes }),
    stops?.length && el("h2", { textContent: "Stops" }),
    stops?.length && el("ol", {}, ...stops.map((stop) => stopItem(stop, tips ?? [], road))),
    tips === null && el("p", { className: "bad", textContent: "Tips could not be read. Try Refresh." }),
    calls?.length !== 0 && el("h2", { textContent: "Latest check calls" }),
    !calls && el("p", { className: "bad", textContent: "They could not be read. Try Refresh." }),
    ...(calls ?? []).map((c) =>
      el(
        "div",
        { className: "row" },
        el("span", { className: "quiet", textContent: when(String(c.recordedAt), place) }),
        el("span", { textContent: plain(c.status) }),
        ...(["delayReason", "location", "notes"] as const).map(
          (f) =>
            Boolean(c[f]) && el("span", { textContent: f === "delayReason" ? plain(c[f]) : String(c[f]) }),
        ),
      ),
    ),
    status,
  ];
}

// The call carries the pages as base64, a third longer, and the server takes 20 MB.
const MAX_BYTES = 14 * 1024 * 1024;

const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""));
    reader.onerror = () => reject(new Error(`${file.name} can't be read.`));
    reader.readAsDataURL(file);
  });

const UPLOAD_MS = 330_000;

/** The same files sent again are one document, even from this page opened anew. */
async function keyFor(call: string, files: { name: string; base64: string }[]): Promise<string> {
  const bytes = new TextEncoder().encode(files.map((f) => f.base64).join("|"));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `${call}-${[...digest.slice(0, 16)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

function documentForm(view: View & { view: "document" }): Child[] {
  const { about, send, link, key } = view;
  const status = el("p", { role: "status" });
  const open = link && Date.parse(link.until) > Date.now() ? link : null;
  const files = el("input", {
    type: "file",
    multiple: true,
    accept: "application/pdf,image/jpeg,image/png,image/heic,image/webp,image/tiff",
    ariaLabel: "Pages",
  });
  files.addEventListener("change", () => {
    status.textContent = "";
  });
  const upload = action("Upload", status, async () => {
    const chosen = [...(files.files ?? [])];
    if (!chosen.length) throw new Error("Choose a file first.");
    const empty = chosen.find((f) => !f.size);
    if (empty) throw new Error(`${empty.name} is empty. Nothing was added.`);
    if (chosen.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES)
      throw new Error(`That is over 14 MB.${open ? " Use the upload page instead." : ""}`);
    status.textContent = "Uploading…";
    files.disabled = true;
    try {
      const pages = await Promise.all(chosen.map(async (f) => ({ name: f.name, base64: await base64(f) })));
      const given = { files: pages, idempotencyKey: await keyFor(key, pages) };
      const { operation, input } = send.arguments as { operation?: string; input?: object };
      const args = operation ? { operation, input: { ...input, ...given } } : { ...send.arguments, ...given };
      const { content } = await call(send.name, args, UPLOAD_MS).catch((error) => {
        if (error instanceof Refused) throw error;
        throw new Error(
          "No answer came, so it may have been added. You can press Upload again: the same file is added once.",
        );
      });
      const [first] = content;
      const id = first?.type === "text" ? /^\{.*?"id":"([\w-]+)"/.exec(first.text)?.[1] : undefined;
      if (!id) throw new Error("OllieFMS did not confirm it. Ask your assistant whether it is there.");
      const told = await tell(`The person uploaded the document. Its id is ${id}.`);
      const done = el("p", {
        className: "good",
        role: "status",
        tabIndex: -1,
        textContent: told ? "Added to OllieFMS." : "Added to OllieFMS. Tell your assistant it is there.",
      });
      root.replaceChildren(done);
      done.focus();
    } finally {
      files.disabled = false;
    }
  });
  return [
    el("header", {}, el("h1", { textContent: `Add: ${paper(view.title)}` })),
    ...about.map(([name, value]) =>
      el("p", {}, el("span", { className: "quiet", textContent: `${name} ` }), value),
    ),
    el("p", { className: "quiet", textContent: "A PDF, or a photo of each page in order." }),
    canCall() && el("div", { className: "row" }, files, upload),
    open &&
      app.getHostCapabilities()?.openLinks &&
      el(
        "footer",
        {},
        action("Open the upload page", status, async () => {
          const { isError } = await app.openLink({ url: open.url });
          if (isError) throw new Error(`Your program didn't open it. The address is ${open.url}`);
        }),
      ),
    status,
  ];
}

const say = (text: string, bad = false) =>
  root.replaceChildren(el("p", { className: bad ? "bad" : "quiet", role: "status", textContent: text }));

function draw(view: View | undefined): void {
  if (!view?.view) return;
  current = view;
  root.replaceChildren(
    ...(view.view === "records"
      ? records(view)
      : view.view === "trip"
        ? trip(view)
        : documentForm(view)
    ).filter((c): c is Node | string => Boolean(c)),
  );
}

/** Takes on the program's look, and the person's language and time zone where they are usable. */
function adapt(): void {
  const context: McpUiHostContext = app.getHostContext() ?? {};
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
  const next: Place = {};
  try {
    next.locale = Intl.getCanonicalLocales(context.locale?.replaceAll("_", "-") ?? [])[0];
  } catch {}
  try {
    next.timeZone = new Intl.DateTimeFormat("en", { timeZone: context.timeZone }).resolvedOptions().timeZone;
  } catch {}
  const moved = next.locale !== place.locale || next.timeZone !== place.timeZone;
  place = next;
  // Not the form, which would lose the files chosen in it.
  if (moved && current && current.view !== "document") draw(current);
}

app.ontoolinput = ({ arguments: args }) => {
  asked = args ?? {};
};
app.ontoolresult = (result) => {
  const [first] = result.content;
  if (result.isError || !result.structuredContent)
    return say(first?.type === "text" ? first.text : "Nothing to show.", true);
  const had = picked.size;
  picked = new Set();
  order = null;
  // The program's own copy stays as it came.
  draw(structuredClone(result.structuredContent) as View);
  if (had) void tell("The person has nothing selected in the table.");
};
app.ontoolcancelled = () => say("This was stopped before there was anything to show.");
app.onhostcontextchanged = adapt;
app.connect().then(
  () => {
    adapt();
    // What a program lets a page do is known only now.
    if (current) draw(current);
  },
  (error) => say(`This page couldn't start: ${reason(error)}`, true),
);
