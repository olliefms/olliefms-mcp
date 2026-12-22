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
  if (Array.isArray(record.items) && "nextCursor" in record)
    return { ...record, items: record.items.map((item) => pick(item, fields)) };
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
  const value = fields?.length ? pick(answer.value, fields) : answer.value;
  const said = JSON.stringify(value);
  if (said.length <= MAX_CHARS) return text(said);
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
