import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import type { View } from "../src/views.js";
import { at, compare, label, type Place, paper, plain, show, when } from "./format.js";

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

/** Calls one of the server's tools, or throws what it said was wrong. */
async function call(name: string, args: Record<string, unknown>) {
  const result = await app.callServerTool({ name, arguments: args });
  if (result.isError) {
    const [first] = result.content;
    throw new Error(first?.type === "text" ? first.text : "OllieFMS refused it.");
  }
  return result;
}

/** Tells the assistant what the person did here. Not every program can. */
async function tell(text: string): Promise<boolean> {
  if (!app.getHostCapabilities()?.updateModelContext) return false;
  return app.updateModelContext({ content: [{ type: "text", text }] }).then(
    () => true,
    () => false,
  );
}

const canCall = () => Boolean(app.getHostCapabilities()?.serverTools);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A button that waits for its work, and says so when it goes wrong. */
function action(text: string, status: HTMLElement, work: () => Promise<void>): HTMLButtonElement {
  const button = el("button", { type: "button", textContent: text });
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.className = "quiet";
    status.textContent = "Working…";
    try {
      await work();
      status.textContent = "";
    } catch (error) {
      status.className = "bad";
      status.textContent = reason(error);
    }
    button.disabled = false;
  });
  return button;
}

function heading(view: View, tool: string, status: HTMLElement, ...more: Child[]): HTMLElement {
  return el(
    "header",
    {},
    el("h1", { textContent: view.title }),
    ...more,
    el("span", { className: "quiet end", textContent: `As of ${when(view.at, place)}` }),
    canCall() &&
      action("Refresh", status, async () => {
        const { cursor: _, ...input } = (asked.input ?? {}) as Record<string, unknown>;
        draw((await call(tool, asked.input ? { ...asked, input } : asked)).structuredContent as View);
      }),
  );
}

function records(view: View & { view: "records" }): Child[] {
  const { columns } = view;
  let rows = [...view.rows];
  let next = view.nextCursor;
  let order: { column: string; down: boolean } | null = null;
  const picked = new Set<string>();
  const status = el("span", { role: "status" });
  const count = el("span", { className: "quiet" });
  const body = el("tbody");
  const numeric = columns.map((c) => rows.some((r) => typeof at(r, c) === "number"));
  const first = columns[0] as string;
  const name = (row: Record<string, unknown>) => show(at(row, first), first, place) || String(row.id);
  const selects = Boolean(app.getHostCapabilities()?.updateModelContext) && rows.every((r) => r.id);

  const said = () => {
    const chosen = rows.filter((r) => picked.has(String(r.id)));
    count.textContent = chosen.length
      ? `${chosen.length} selected. Your assistant can see which.`
      : `${rows.length}${next ? "+" : ""} shown`;
  };
  const pickRow = async (row: Record<string, unknown>, on: boolean) => {
    const id = String(row.id);
    if (on) picked.add(id);
    else picked.delete(id);
    fill();
    const chosen = rows.filter((r) => picked.has(String(r.id)));
    await tell(
      chosen.length
        ? `In the table "${view.title}" the person has selected: ${JSON.stringify(chosen.map((r) => ({ id: r.id, [first]: name(r) })))}`
        : `In the table "${view.title}" the person has nothing selected.`,
    );
  };
  const boxes = new Map<string, HTMLInputElement>();
  const boxFor = (row: Record<string, unknown>) => {
    const id = String(row.id);
    let box = boxes.get(id);
    if (!box) {
      box = el("input", { type: "checkbox", ariaLabel: `Select ${name(row)}` });
      box.addEventListener("change", () => pickRow(row, (box as HTMLInputElement).checked));
      boxes.set(id, box);
    }
    return box;
  };
  const fill = () => {
    body.replaceChildren(
      ...rows.map((row) =>
        el(
          "tr",
          { className: picked.has(String(row.id)) ? "picked" : "" },
          selects && el("td", {}, boxFor(row)),
          ...columns.map((c, i) =>
            el("td", { className: numeric[i] ? "num" : "", textContent: show(at(row, c), c, place) }),
          ),
        ),
      ),
    );
    said();
  };
  const heads = columns.map((column, i) => {
    const button = el("button", { type: "button", textContent: label(column) });
    const head = el("th", { scope: "col", className: numeric[i] ? "num" : "" }, button);
    button.addEventListener("click", () => {
      order = { column, down: order?.column === column && !order.down };
      sort();
      for (const h of heads) h.removeAttribute("aria-sort");
      head.setAttribute("aria-sort", order.down ? "descending" : "ascending");
      heads.forEach((h, j) => {
        const mark = h === head ? (order?.down ? " ↓" : " ↑") : "";
        (h.firstChild as HTMLElement).textContent = label(columns[j] as string) + mark;
      });
      fill();
    });
    return head;
  });
  const sort = () => {
    if (!order) return;
    const { column, down } = order;
    rows = rows.toSorted((a, b) => compare(at(a, column), at(b, column)) * (down ? -1 : 1));
  };
  const more = action("Show more", status, async () => {
    const input = { ...(asked.input as object | undefined), cursor: next };
    const page = (await call("show_records", { ...asked, input })).structuredContent as typeof view;
    rows.push(...page.rows);
    next = page.nextCursor;
    more.hidden = !next;
    sort();
    fill();
  });
  more.hidden = !next || !canCall();
  fill();
  return [
    heading(view, "show_records", status),
    rows.length
      ? el(
          "div",
          { className: "wide", tabIndex: 0, role: "region", ariaLabel: view.title },
          el(
            "table",
            {},
            el(
              "thead",
              {},
              el("tr", {}, selects && el("th", {}, el("span", { ariaLabel: "Select" })), ...heads),
            ),
            body,
          ),
        )
      : el("p", { className: "quiet", textContent: "Nothing to show." }),
    el("footer", {}, rows.length > 0 && count, more, status),
  ];
}

type Stop = Record<string, string | number | boolean | null> & {
  facility?: { city?: string; state?: string };
  load?: { loadNumber?: string; hazmat?: boolean } | null;
};

function stopItem(stop: Stop): HTMLElement {
  const time = (v: unknown) => when(String(v), place);
  const planned = stop.unscheduled
    ? "Appointment not set"
    : stop.appointmentStart &&
      `Appointment ${time(stop.appointmentStart)}${stop.appointmentEnd ? ` to ${time(stop.appointmentEnd)}` : ""}`;
  const late = Number(stop.lateMinutes ?? stop.runningLateMinutes ?? 0);
  const actual = [
    stop.actualArrival && `Arrived ${time(stop.actualArrival)}`,
    stop.actualDeparture && `Left ${time(stop.actualDeparture)}`,
    !stop.actualArrival && stop.eta && `Expected ${time(stop.eta)}`,
  ].filter(Boolean);
  const where = [stop.facility?.city, stop.facility?.state].filter(Boolean).join(", ");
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
    ),
    el(
      "div",
      { className: "row" },
      planned && el("span", { className: "quiet", textContent: planned }),
      ...actual.map((text) => el("span", { textContent: String(text) })),
      late > 0 && el("span", { className: "bad", textContent: `${late} min late` }),
    ),
  );
}

function trip(view: View & { view: "trip" }): Child[] {
  const { trip: t, calls } = view;
  const status = el("p", { role: "status" });
  const stops = t.stops as Stop[] | undefined;
  const facts = (
    [
      ["Truck", t.truck],
      ["Driver", t.drivers],
      ["Trailer", t.trailers],
      ["Loaded miles", t.loadedMiles],
      ["Empty miles", t.deadheadMiles],
    ] as const
  )
    .map(([name, value]) => [name, show(value, "", place)] as const)
    .filter(([, value]) => value);
  return [
    heading(view, "show_trip", status, el("span", { className: "chip", textContent: plain(t.status) })),
    el(
      "div",
      { className: "row" },
      ...facts.map(([name, value]) =>
        el("span", {}, el("span", { className: "quiet", textContent: `${name} ` }), value),
      ),
    ),
    typeof t.notes === "string" && el("p", { textContent: t.notes }),
    stops?.length && el("h2", { textContent: "Stops" }),
    stops?.length && el("ol", {}, ...stops.map(stopItem)),
    calls.length > 0 && el("h2", { textContent: "Latest check calls" }),
    ...calls.map((c) =>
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

function documentForm(view: View & { view: "document" }): Child[] {
  const { details, send, link } = view;
  const status = el("p", { role: "status" });
  const canLink = link && app.getHostCapabilities()?.openLinks;
  const files = el("input", {
    type: "file",
    multiple: true,
    accept: "application/pdf,image/jpeg,image/png,image/heic,image/webp,image/tiff",
    ariaLabel: "Pages",
  });
  // The same choice sent again after a lost answer files one document.
  let key = crypto.randomUUID();
  files.addEventListener("change", () => {
    key = crypto.randomUUID();
    status.textContent = "";
  });
  const upload = action("Upload", status, async () => {
    const chosen = [...(files.files ?? [])];
    if (!chosen.length) throw new Error("Choose a file first.");
    if (chosen.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES)
      throw new Error(`That is over 14 MB.${canLink ? " Use the upload page instead." : ""}`);
    const given = {
      files: await Promise.all(chosen.map(async (f) => ({ name: f.name, base64: await base64(f) }))),
      idempotencyKey: key,
    };
    const { operation, input } = send.arguments as { operation?: string; input?: object };
    const args = operation ? { operation, input: { ...input, ...given } } : { ...send.arguments, ...given };
    status.textContent = "Uploading…";
    files.disabled = true;
    try {
      const { content } = await call(send.name, args);
      const [first] = content;
      let id = "";
      try {
        id = first?.type === "text" ? String(JSON.parse(first.text).id ?? "") : "";
      } catch {}
      const told = await tell(`The person uploaded the document. Its id is ${id}.`);
      root.replaceChildren(
        el("p", {
          className: "good",
          role: "status",
          textContent: told ? "Added to OllieFMS." : "Added to OllieFMS. Tell your assistant it is there.",
        }),
      );
      app.sendSizeChanged(size());
    } finally {
      files.disabled = false;
    }
  });
  const kind = details.type;
  return [
    el("header", {}, el("h1", { textContent: kind ? `Add: ${paper(kind)}` : view.title })),
    el("p", { className: "quiet", textContent: "A PDF, or a photo of each page in order." }),
    canCall() ? el("div", { className: "row" }, files, upload) : null,
    canLink &&
      el(
        "footer",
        {},
        action("Open the upload page", status, async () => {
          await app.openLink({ url: link });
        }),
      ),
    status,
  ];
}

const size = () => ({ width: root.scrollWidth, height: root.scrollHeight });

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

function adapt(context: McpUiHostContext | undefined): void {
  if (!context) return;
  if (context.theme) applyDocumentTheme(context.theme);
  if (context.styles?.variables) applyHostStyleVariables(context.styles.variables);
  if (context.styles?.css?.fonts) applyHostFonts(context.styles.css.fonts);
  if (context.locale || context.timeZone) place = { locale: context.locale, timeZone: context.timeZone };
}

app.ontoolinput = ({ arguments: args }) => {
  asked = args ?? {};
};
app.ontoolresult = (result) => {
  if (result.isError || !result.structuredContent) {
    const [first] = result.content;
    root.replaceChildren(
      el("p", { className: "bad", textContent: first?.type === "text" ? first.text : "Nothing to show." }),
    );
  } else draw(result.structuredContent as View);
};
app.onhostcontextchanged = adapt;
app.connect().then(() => {
  adapt(app.getHostContext());
  if (current) draw(current);
});
