import type { OpenApi, Schema } from "./operations.js";

const METHOD = "(?:GET|POST|PUT|PATCH|DELETE)";
const ROUTE = new RegExp(
  `\\b(${METHOD}(?:(?:, ?|/|\\|| and | or )${METHOD})*)\\s(/v1/[\\w{}/.-]*[\\w}])`,
  "g",
);
const routeOf = (method: string, path: string) =>
  `${method.toUpperCase()} ${path.replaceAll(/\{[^}]*\}/g, "{}")}`;

/**
 * The server describes its API to people who write programs: routes, headers, comma lists. An agent has names and
 * inputs instead. Status codes stay, since a refusal here names them too.
 */
export function wordsFor(doc: OpenApi): (text: string) => string {
  const ids = new Map<string, string>();
  for (const [path, item] of Object.entries(doc.paths))
    for (const [method, raw] of Object.entries(item)) {
      const id = (raw as { operationId?: string }).operationId;
      if (id) ids.set(routeOf(method, path), id);
    }
  return (text) =>
    text
      .replace(ROUTE, (said, methods: string, path: string) => {
        const names = (methods.match(/[A-Z]+/g) ?? []).map((method) => ids.get(routeOf(method, path)));
        return names.every(Boolean) ? names.join(" and ") : said;
      })
      .replace(/\s*Accepts Idempotency-Key\./g, "")
      .replace(/: one, or several separated by commas(?: \(or the parameter repeated\))?/g, "")
      .replace(/\bPATCH (\w+) with null\b/g, "Set $1 to null");
}

/** The same document with every description in an agent's words. */
export function reworded(doc: OpenApi, words: (text: string) => string): OpenApi {
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, held]) => [
        key,
        typeof held === "string" && (key === "description" || key === "summary") ? words(held) : walk(held),
      ]),
    );
  };
  return walk(doc) as OpenApi;
}

/**
 * A filter as an agent expects it: yes or no as true or false, which a web address can only say in words, and a
 * list's choices in its description, since some programs leave out what is inside a list.
 */
export function filterSchema(schema: Schema): Schema {
  const { enum: choices, ...rest } = schema;
  if (choices?.length && choices.every((c) => c === "true" || c === "false"))
    return { ...rest, type: "boolean", ...(choices.length === 1 && { enum: [choices[0] === "true"] }) };
  const inside = schema.items?.enum;
  if (schema.type === "array" && inside?.length)
    return {
      ...schema,
      description: [schema.description?.replace(/([^.])$/, "$1."), `Any of: ${inside.join(", ")}`]
        .filter(Boolean)
        .join(" "),
    };
  return schema;
}

/** A choice or nothing, said in the way that programs read alike: some take a null among the choices for "". */
export function orNothing(schema: Schema): Schema {
  if (!schema.enum?.includes(null) || !Array.isArray(schema.type)) return schema;
  const { type, enum: choices, ...beside } = schema;
  const types = (type as string[]).filter((t) => t !== "null");
  return {
    ...beside,
    anyOf: [
      { type: types.length === 1 ? types[0] : types, enum: choices?.filter((c) => c !== null) },
      { type: "null" },
    ],
  };
}
