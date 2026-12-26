import { forbiddenHere, riskOf } from "./rules.js";
import { filterSchema, orNothing, reworded, wordsFor } from "./words.js";

/** A JSON Schema, as the server's OpenAPI document writes it. */
export type Schema = {
  type?: string | string[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  description?: string;
  enum?: unknown[];
  $ref?: string;
  [key: string]: unknown;
};

/** What a call does: only reads, changes something, or does what can't simply be taken back. */
export type Risk = "read" | "change" | "lasting";

/** One operation of the server's API, as an agent sees it. */
export interface Operation {
  /** Such as `loads.create`. */
  id: string;
  method: string;
  path: string;
  section: string;
  summary: string;
  description: string;
  /** Any one of these admits a caller. Empty: signing in is enough. */
  scopes: string[];
  risk: Risk;
  /** The feature it belongs to, if it is of one that a company can switch off. */
  feature: string | null;
  /** Still answered while that feature is off: it reads, or takes something back. */
  answersWhileOff: boolean;
  /** Every input under one roof: the path's, the query's and the body's. */
  input: Schema;
  pathParams: string[];
  queryParams: string[];
  body: "none" | "json" | "multipart" | "file";
  /** The body's fields sit beside the others, unless the body is not a plain object: then it is `body`. */
  bodyFields: string[] | null;
  bodyRequired: boolean;
  /** Whether it is saved once by an id that comes with it. */
  submission: boolean;
  /** The media types a `file` body may have. */
  fileTypes: string[];
  answer: "json" | "file" | "empty";
  /** The names in the answer, or in each item of a list. */
  answerFields: string[];
  /** Where a record holds a line to draw on a map, such as `legs.ahead`: thousands of numbers. */
  lines: string[];
  /** Where it holds the colors an app is painted with, such as `brand.palette`: dozens that tell an agent nothing. */
  palettes: string[];
  /** Where it holds a small picture as text, such as `apps.icon`: thousands of letters each. */
  pictures: string[];
  paged: boolean;
  /** The answer holds its records under `items`. */
  listed: boolean;
  /** Takes an Idempotency-Key. */
  repeatable: boolean;
}

type Media = Record<string, { schema?: Schema }>;
type RawParameter = { name: string; in: string; required?: boolean; description?: string; schema?: Schema };
type RawOperation = {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: RawParameter[];
  requestBody?: { required?: boolean; content: Media };
  responses?: Record<string, { description?: string; content?: Media }>;
  "x-required-scopes"?: string[];
  "x-feature"?: string;
  "x-taken-while-off"?: boolean;
};
export type OpenApi = {
  paths: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, Schema> };
  "x-scope-prefix"?: string;
};

const METHODS = ["get", "post", "put", "patch", "delete"];

/** What there is at a path for somebody who is signed in. */
export function offered(
  item: Record<string, unknown>,
): [method: string, raw: RawOperation & { operationId: string }][] {
  return METHODS.flatMap((method) => {
    const raw = item[method] as RawOperation | undefined;
    // A public operation is for somebody with no account: a customer's tracking page, a tablet's unlock.
    if (!raw?.operationId || raw["x-required-scopes"] === undefined) return [];
    if (successOf(raw)?.content?.["text/event-stream"]) return [];
    return [[method, raw as RawOperation & { operationId: string }] as const];
  }) as [string, RawOperation & { operationId: string }][];
}
const successOf = (raw: RawOperation) =>
  Object.entries(raw.responses ?? {}).find(([status]) => status.startsWith("2"))?.[1];

/** The names this server adds to an operation's own inputs. */
export const EXTRA = { fields: "fields", key: "idempotencyKey", file: "base64", files: "files" } as const;

/** Copies a schema with every reference written out, since many clients can't follow one. */
function inline(schema: Schema, all: Record<string, Schema>, within: string[] = []): Schema {
  if (schema.$ref) {
    const name = schema.$ref.split("/").pop() ?? "";
    const target = all[name];
    // A schema that holds itself goes round once.
    if (!target || within.includes(name))
      return schema.description ? { description: schema.description } : {};
    const { $ref: _, ...beside } = schema;
    return { ...inline(target, all, [...within, name]), ...beside };
  }
  const copy = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(copy);
    if (value && typeof value === "object") return inline(value as Schema, all, within);
    return value;
  };
  return orNothing(
    joined(Object.fromEntries(Object.entries(schema).map(([key, value]) => [key, copy(value)]))),
  );
}

const isObject = (schema: Schema | undefined): schema is Schema & { properties: Record<string, Schema> } =>
  schema?.properties !== undefined && (schema.type === "object" || schema.type === undefined);

/**
 * One schema out of the parts of an allOf. The API builds a record on another this way, and closes the added part
 * to other fields: taken at its word, that would refuse every field of the first.
 */
function joined(schema: Schema): Schema {
  const { allOf, ...beside } = schema as Schema & { allOf?: Schema[] };
  if (!allOf) return schema;
  const said = (part: Schema) => Object.keys(part).every((key) => key === "description");
  const parts = allOf.filter((part) => !said(part));
  const notes = Object.assign({}, ...allOf.filter(said), beside) as Schema;
  if (parts.length === 1) return { ...parts[0], ...notes };
  if (!parts.every(isObject)) return schema;
  const required = [...new Set(parts.flatMap((part) => part.required ?? []))];
  return {
    ...(Object.assign({}, ...parts) as Schema),
    ...notes,
    properties: Object.assign({}, ...parts.map((part) => part.properties)),
    ...(required.length && { required }),
  };
}

/**
 * A body's own fields, so that an agent can give them beside the others. With several shapes to choose from it is the
 * fields of all, and `shapes` says which go together: the server refuses a mixture.
 */
function bodyOf(schema: Schema): { schema: Schema; shapes: string } {
  // A body that has to be there is never null, whatever a schema shared with a field that can be says.
  if (schema.properties && Array.isArray(schema.type) && schema.type.includes("object"))
    return { schema: { ...schema, type: "object" }, shapes: "" };
  const parts = schema.anyOf as Schema[] | undefined;
  if (!parts?.every(isObject)) return { schema, shapes: "" };
  const properties: Record<string, Schema> = {};
  for (const [name, field] of parts.flatMap((part) => Object.entries(part.properties))) {
    // The same name for two things can't be put in one.
    if (properties[name] && JSON.stringify(properties[name]) !== JSON.stringify(field))
      return { schema, shapes: "" };
    properties[name] = field;
  }
  const required = Object.keys(properties).filter((name) => parts.every((p) => p.required?.includes(name)));
  const shape = (part: (typeof parts)[number]) => {
    const [must, may] = [true, false].map((asked) =>
      Object.keys(part.properties).filter((name) => (part.required ?? []).includes(name) === asked),
    ) as [string[], string[]];
    return `${must.join(" with ")}${may.length ? ` (and any of ${may.join(", ")})` : ""}`;
  };
  return {
    schema: { type: "object", properties, required, additionalProperties: false },
    shapes: `Give one of these sets of inputs, never a mixture: ${parts.map(shape).join("; or ")}.`,
  };
}

/** Where in a record something is, by the names that lead to it. */
function placesOf(is: (part: Schema) => boolean, schema: Schema, path: string[] = []): string[] {
  const parts = [schema, ...((schema.allOf ?? schema.anyOf ?? []) as Schema[])];
  if (parts.some(is)) return [path.join(".")];
  return parts.flatMap((p) => [
    ...(p.items ? placesOf(is, p.items, path) : []),
    ...Object.entries(p.properties ?? {}).flatMap(([name, inner]) => placesOf(is, inner, [...path, name])),
  ]);
}
/** A GeoJSON line. */
const isLine = ({ properties: p }: Schema) => Boolean(p?.coordinates && p.type?.enum?.includes("LineString"));
const isPicture = ({ description }: Schema) => /\bdata:image\//.test(description ?? "");
const isPalette = ({ properties: p }: Schema) => Boolean(p?.light?.properties?.background && p.dark);

/** What an answer holds: a list's items, or the record itself. */
function answerOf(
  schema: Schema | undefined,
): Pick<Operation, "lines" | "palettes" | "pictures" | "paged" | "listed"> & { fields: string[] } {
  if (!schema) return { fields: [], lines: [], palettes: [], pictures: [], paged: false, listed: false };
  const items = schema.properties?.items?.items;
  return {
    fields: Object.keys((items ?? schema).properties ?? {}),
    lines: placesOf(isLine, items ?? schema),
    palettes: placesOf(isPalette, items ?? schema),
    pictures: placesOf(isPicture, items ?? schema),
    paged: schema.properties?.nextCursor !== undefined,
    listed: items !== undefined,
  };
}

/** Taken while off only when signed before the switch, on a phone with no signal. An agent has nothing of the kind. */
const SIGNED_BEFORE = new Set(["me.submitInspection", "me.reviewInspection"]);

/** What the server's API gives no words of its own. */
const SUMMARIES: Record<string, string> = {
  "events.list": "List what changed: who did it, when, and with which program",
  "users.listCredentials": "List the passkeys that a person signs in with",
  "users.deleteCredential": "Remove one of a person's passkeys, so that it no longer signs them in",
};
/** For one that a later server adds: "users: delete credential" says more than its name. */
const spelled = (id: string) =>
  id.replaceAll(".", ": ").replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`);

const firstSentence = (text: string) => text.split(/(?<=\.)\s/)[0] ?? "";

function compile(
  path: string,
  method: string,
  raw: RawOperation & { operationId: string },
  prefix: string,
  all: Record<string, Schema>,
): Operation {
  const id = raw.operationId;
  const success = successOf(raw);

  const properties: Record<string, Schema> = {};
  const required: string[] = [];
  const named = (where: string) => (raw.parameters ?? []).filter((p) => p.in === where);
  for (const p of [...named("path"), ...named("query")]) {
    const schema = inline(p.schema ?? {}, all);
    const said = p.description ? { ...schema, description: p.description } : schema;
    properties[p.name] = p.in === "query" ? filterSchema(said) : said;
    if (p.required || p.in === "path") required.push(p.name);
  }

  const content = raw.requestBody?.content ?? {};
  const types = Object.keys(content);
  const bodyRequired = raw.requestBody?.required ?? false;
  let body: Operation["body"] = "none";
  let bodyFields: string[] | null = [];
  let shapes = "";
  if (content["application/json"]) {
    body = "json";
    const given = inline(content["application/json"].schema ?? {}, all);
    const { schema, ...found } = bodyRequired ? bodyOf(given) : { schema: given, shapes: "" };
    const clash = isObject(schema) && Object.keys(schema.properties).some((name) => name in properties);
    if (isObject(schema) && !clash) {
      bodyFields = Object.keys(schema.properties);
      shapes = found.shapes;
      Object.assign(properties, schema.properties);
      if (bodyRequired) required.push(...(schema.required ?? []));
    } else {
      bodyFields = null;
      properties.body = schema;
      if (bodyRequired) required.push("body");
    }
  } else if (content["multipart/form-data"]) {
    body = "multipart";
    const metadata = inline(content["multipart/form-data"].schema?.properties?.metadata ?? {}, all);
    bodyFields = Object.keys(metadata.properties ?? {});
    Object.assign(properties, metadata.properties);
    required.push(...(metadata.required ?? []));
  } else if (types.length) {
    body = "file";
    properties[EXTRA.file] = { type: "string", description: `The file, base64: ${types.join(", ")}` };
    if (bodyRequired) required.push(EXTRA.file);
  }

  // Made here, and never asked of an agent (submissionOf in tools.ts).
  const submission = Boolean(properties.submissionId) && method === "post";
  if (submission) delete properties.submissionId;

  const answerTypes = Object.keys(success?.content ?? {});
  const json = success?.content?.["application/json"]?.schema;
  const { fields, lines, palettes, pictures, paged, listed } = answerOf(json && inline(json, all));
  const description = [raw.description, shapes].filter(Boolean).join(" ");
  const operation: Operation = {
    id,
    method: method.toUpperCase(),
    path,
    section: raw.tags?.[0] ?? "other",
    summary: raw.summary || SUMMARIES[id] || firstSentence(description) || spelled(id),
    description,
    scopes: (raw["x-required-scopes"] ?? []).map((s) => (s.startsWith(prefix) ? s.slice(prefix.length) : s)),
    risk: riskOf(id, method),
    feature: raw["x-feature"] ?? null,
    answersWhileOff: method === "get" || (raw["x-taken-while-off"] === true && !SIGNED_BEFORE.has(id)),
    input: {
      type: "object",
      properties,
      required: [...new Set(required)].filter((name) => !submission || name !== "submissionId"),
      additionalProperties: false,
    },
    pathParams: named("path").map((p) => p.name),
    queryParams: named("query").map((p) => p.name),
    body,
    bodyFields,
    bodyRequired,
    submission,
    fileTypes: body === "file" ? types : [],
    // A read that names no JSON is a file, whether or not its type is written down.
    answer: json ? "json" : answerTypes.length || method === "get" ? "file" : "empty",
    answerFields: fields,
    lines,
    palettes,
    pictures,
    paged,
    listed,
    // A key used again would bring back the first report's answer for a corrected one.
    repeatable: !submission && named("header").some((p) => p.name.toLowerCase() === "idempotency-key"),
  };
  return operation;
}

/** The server's API, read from its own OpenAPI document. */
export class Catalog {
  readonly operations: ReadonlyMap<string, Operation>;
  /** Left out on purpose, with what to say instead. */
  readonly withheld: ReadonlyMap<string, string>;
  /** Puts what the server says to programmers in an agent's words. */
  readonly words: (text: string) => string;

  constructor(raw: OpenApi, options: { credentials: boolean }) {
    this.words = wordsFor(raw).description;
    const doc = reworded(raw, this.words);
    const operations = new Map<string, Operation>();
    const withheld = new Map<string, string>();
    for (const [path, item] of Object.entries(doc.paths)) {
      for (const [method, found] of offered(item)) {
        const operation = compile(
          path,
          method,
          found,
          doc["x-scope-prefix"] ?? "",
          doc.components?.schemas ?? {},
        );
        const why = forbiddenHere(operation, options);
        if (why) withheld.set(operation.id, why);
        else operations.set(operation.id, operation);
      }
    }
    this.operations = operations;
    this.withheld = withheld;
  }
}

/** Whether the company has switched off the feature an operation belongs to. */
export const isOff = (on: ReadonlySet<string> | null, { feature }: Pick<Operation, "feature">): boolean =>
  feature !== null && on !== null && !on.has(feature);

/** Whether these scopes (without their prefix) admit a caller. A scope also satisfies its own `:self` form. */
export function admits(held: ReadonlySet<string>, operation: Pick<Operation, "scopes">): boolean {
  return (
    operation.scopes.length === 0 ||
    operation.scopes.some((s) => held.has(s) || (s.endsWith(":self") && held.has(s.slice(0, -5))))
  );
}
