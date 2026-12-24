import type { Answer } from "./api.js";
import type { Operation } from "./operations.js";

export type Content =
  | { type: "text"; text: string }
  | { type: "image"; data: string; mimeType: string }
  | { type: "resource_link"; uri: string; name: string; mimeType: string };
export type ToolResult = { content: Content[]; isError?: boolean };

export const text = (value: string): ToolResult => ({ content: [{ type: "text", text: value }] });
export const failure = (value: string): ToolResult => ({ ...text(value), isError: true });

/** About as much as a client lets one answer hold. */
export const MAX_CHARS = 60_000;

/** Keeps the named fields of a record, or of every record in a list. `customer.name` reaches inside. */
export function pick(value: unknown, fields: readonly string[]): unknown {
  if (Array.isArray(value)) return value.map((item) => pick(item, fields));
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  const inside = new Map<string, string[] | null>([["id", null]]);
  for (const field of fields) {
    const dot = field.indexOf(".");
    const name = dot < 0 ? field : field.slice(0, dot);
    const held = inside.get(name);
    if (dot < 0) inside.set(name, null);
    else if (held !== null) inside.set(name, [...(held ?? []), field.slice(dot + 1)]);
  }
  return Object.fromEntries(
    [...inside]
      .filter(([name]) => name in record)
      .map(([name, rest]) => [name, rest ? pick(record[name], rest) : record[name]]),
  );
}

type Line = { coordinates: unknown[] };
/** Changes what is found at the end of a path, in a copy. Undefined takes it out. */
function at(value: unknown, [name, ...rest]: string[], change: (found: unknown) => unknown): unknown {
  if (name === undefined) return change(value);
  if (Array.isArray(value)) return value.map((item) => at(item, [name, ...rest], change));
  if (!value || typeof value !== "object" || !(name in value)) return value;
  const { [name]: found, ...others } = value as Record<string, unknown>;
  const now = at(found, rest, change);
  return now === undefined ? others : { ...(value as object), [name]: now };
}

/** Every nth point of a line, and always its last. */
const thinned = (nth: number) => (line: unknown) => {
  const points = (line as Line | null)?.coordinates;
  if (!Array.isArray(points)) return line;
  return {
    ...(line as Line),
    coordinates: points.filter((_, i) => i % nth === 0 || i === points.length - 1),
  };
};

/** A record cut down to its plain values, for a change whose answer is too long to show. */
const plain = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter(([, v]) => v === null || typeof v !== "object"))
    : null;

export function jsonResult(
  operation: Operation,
  answer: Exclude<Answer, { kind: "file" }>,
  fields?: readonly string[],
): ToolResult {
  if (answer.kind === "empty") return text(`${operation.id}: done.`);
  const whole = answer.value as { items?: unknown; attribution?: unknown } | null;
  const asked = (path: string) => fields?.some((f) => f === path || f.startsWith(`${path}.`));
  const named = operation.lines.filter(asked);
  const wanted = fields?.length
    ? [
        ...fields,
        // What a line is, a road or a guess, is said beside it.
        ...named.map((l) => l.split(".").slice(0, -1).join(".")).filter(Boolean),
        // The map's makers are to be credited wherever their route is shown.
        ...(whole?.attribution ? ["attribution"] : []),
      ]
    : undefined;
  let value: unknown = !wanted?.length
    ? whole
    : operation.listed
      ? { ...whole, items: pick(whole?.items, wanted) }
      : pick(whole, wanted);
  const inRecord = (line: string) => [...(operation.listed ? ["items"] : []), ...line.split(".")];
  for (const path of [...operation.lines, ...operation.palettes, ...operation.pictures])
    if (!asked(path)) value = at(value, inRecord(path), () => undefined);
  const said = JSON.stringify(value);
  if (said.length <= MAX_CHARS) return text(said);
  // There is no asking for less of a line, so a long one is given with fewer points.
  for (let nth = 2; named.length && nth <= 1024; nth *= 2) {
    const less = JSON.stringify(named.reduce((v, l) => at(v, inRecord(l), thinned(nth)), value));
    if (less.length <= MAX_CHARS)
      return {
        content: [
          ...text(less).content,
          ...text(`The lines were too long to show whole: they have one point in ${nth}, and cut corners.`)
            .content,
        ],
      };
  }
  const pictures = operation.pictures.filter(asked);
  if (pictures.length) {
    const cut = (v: unknown, change: (found: unknown) => unknown) =>
      pictures.reduce((all, path) => at(all, inRecord(path), change), v);
    // Room for the name beside each, which the first cut takes out too.
    let room = MAX_CHARS - JSON.stringify(cut(value, () => undefined)).length;
    const some = cut(value, (found) => {
      const size = JSON.stringify(found ?? null).length + 40;
      if (size > room) return undefined;
      room -= size;
      return found;
    });
    const fitting = JSON.stringify(some);
    if (fitting.length <= MAX_CHARS)
      return {
        content: [
          ...text(fitting).content,
          ...text("Not every picture fits: the rest were left out.").content,
        ],
      };
  }
  // A change happened whatever its answer's size, and must not look as if it hadn't.
  if (operation.risk !== "read")
    return text(
      `${operation.id}: done. The answer is too long to show whole: ${JSON.stringify(plain(value))}`,
    );
  const less = [
    operation.answerFields.length
      ? `name only the "fields" you need (${operation.answerFields.join(", ")})`
      : "",
    operation.queryParams.includes("limit") ? "ask for a smaller limit and page on with cursor" : "",
    "narrow the filters",
  ].filter(Boolean);
  return failure(`The answer is ${said.length} characters, too long to show. Instead: ${less.join("; ")}.`);
}
