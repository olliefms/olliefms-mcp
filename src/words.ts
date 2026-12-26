import { type OpenApi, offered, type Schema } from "./operations.js";

const METHOD = "(?:GET|POST|PUT|PATCH|DELETE)";
const PATH = "/v1/[\\w{}/.-]*[\\w}]";
const ROUTE = new RegExp(`(, )?\\b(${METHOD}(?:(?:, ?|/|\\|| and | or )${METHOD})*)\\s(${PATH})`, "g");
const GUIDE_ROUTE = new RegExp(`${ROUTE.source}(\\?[^\\s\`),;]*)?`, "g");
/** "PATCH /v1/drivers/{id}, /v1/trucks/{id} or /v1/trailers/{id}": one method for several. */
const SEVERAL = new RegExp(
  `(?<!${METHOD}(?:, ?|/|\\|| and | or ))(, )?\\b(${METHOD})\\s(${PATH}(?:, ${PATH})*,? (?:or|and) ${PATH})`,
  "g",
);
/** Not the end of a longer address, which a refusal may quote. */
const BARE = new RegExp(`(?<![\\w.:-])${PATH}`, "g");
const plain = (path: string) => path.replaceAll(/\{[^}]*\}/g, "{}");

/**
 * The server describes its API to people who write programs: routes, headers, comma lists. An agent has names and
 * inputs instead. Status codes stay, since a refusal here names them too.
 */
export function wordsFor(doc: OpenApi) {
  const ids = new Map<string, Map<string, string>>();
  for (const [path, item] of Object.entries(doc.paths))
    ids.set(
      plain(path),
      new Map(offered(item).map(([method, raw]) => [method.toUpperCase(), raw.operationId])),
    );
  /** The operations meant, or null when one of them isn't here to be called. */
  const named = (methods: string, path: string) => {
    const there = ids.get(plain(path));
    const names = (methods.match(/[A-Z]+/g) ?? []).map((method) => there?.get(method));
    return names.every(Boolean) ? names.join(" and ") : null;
  };
  return {
    /** For a description, which stands by itself. */
    description: (text: string) =>
      text
        .replace(SEVERAL, (said, comma: string | undefined, method: string, paths: string) => {
          const all = paths.match(new RegExp(PATH, "g")) ?? [];
          return all.every((path) => named(method, path))
            ? (comma ? ", use " : "") +
                paths.replace(new RegExp(PATH, "g"), (path) => named(method, path) ?? path)
            : said;
        })
        .replace(ROUTE, (said, comma: string | undefined, methods: string, path: string) => {
          const names = named(methods, path);
          return names ? `${comma ? ", use " : ""}${names}` : said;
        })
        .replace(BARE, (path, at: number, all: string) => {
          const there = [...(ids.get(plain(path))?.values() ?? [])];
          const [only] = there;
          return there.length === 1 && only && !/[A-Z]\s$/.test(all.slice(0, at)) ? only : path;
        })
        .replace(/\s*Accepts Idempotency-Key\./g, "")
        .replace(/: one, or several separated by commas(?: \(or the parameter repeated\))?/g, "")
        .replace(/\bPATCH (\w+) with null\b/g, "Set $1 to null"),
    /** The guide goes on about a route ("DELETE undoes it"), so there the name is put before it. */
    guide: (text: string) =>
      text.replace(
        GUIDE_ROUTE,
        (said, comma: string | undefined, methods: string, path: string, query: string | undefined) => {
          const names = named(methods, path);
          return names ? `${comma ?? ""}${names} (${methods} ${path}${query ?? ""})` : said;
        },
      ),
  };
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
