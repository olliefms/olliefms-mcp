// How a record's values read to a person.

const words = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** "customer.name" is "Customer", "appointmentStart" is "Appointment start". */
export function label(column: string): string {
  const parts = column
    .split(".")
    .filter((part, i) => i === 0 || !/^(name|unitNumber|loadNumber)$/.test(part));
  return capital(parts.map(words).join(" "));
}

/** "in_transit" is "In transit". */
export const plain = (code: unknown): string => capital(String(code ?? "").replaceAll("_", " "));

const PAPERS: Record<string, string> = { bol: "Bill of lading", pod: "Proof of delivery" };
export const paper = (type: unknown): string => PAPERS[String(type)] ?? plain(type);

export function at(record: unknown, column: string): unknown {
  let value = record;
  for (const part of column.split(".")) {
    if (Array.isArray(value)) value = value.map((item) => at(item, part));
    else value = value && typeof value === "object" ? (value as Record<string, unknown>)[part] : undefined;
  }
  return value;
}

const MONEY = /(amount|total|balance|revenue|price|cost|paid|pay|fee|surcharge|due)$/i;
const DATE = /^\d{4}-\d\d-\d\d$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/;

export interface Place {
  locale?: string | undefined;
  timeZone?: string | undefined;
}

/**
 * A time given with an offset is local to its place, and is read as it stands: moving a dock appointment into the
 * reader's zone makes someone late. One in UTC goes to the reader's zone, which is named.
 */
export function when(value: string, { locale, timeZone }: Place = {}): string {
  if (DATE.test(value))
    return new Date(`${value}T00:00Z`).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const local = !value.endsWith("Z");
  return new Date(local ? `${value.slice(0, 16)}Z` : value).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: local ? "UTC" : timeZone,
    ...(local ? {} : { timeZoneName: "short" }),
  });
}

/** What stands for a record inside another. */
function naming(record: Record<string, unknown>): unknown {
  for (const name of ["name", "loadNumber", "tripNumber", "unitNumber", "invoiceNumber", "number", "label"])
    if (record[name]) return record[name];
  return Object.values(record).find((v) => typeof v === "string" || typeof v === "number");
}

export function show(value: unknown, column: string, place: Place = {}): string {
  if (value === null || value === undefined || value === "") return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number")
    return value.toLocaleString(
      place.locale,
      MONEY.test(column) ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {},
    );
  if (Array.isArray(value))
    return value
      .map((item) => show(item, column, place))
      .filter(Boolean)
      .join(", ");
  if (typeof value === "object") return show(naming(value as Record<string, unknown>), column, place);
  const text = String(value);
  if (DATE.test(text) || TIME.test(text)) return when(text, place);
  return /^[a-z]+(_[a-z]+)*$/.test(text) && /(status|type|kind|reason|method|category|source)$/i.test(column)
    ? plain(text)
    : text;
}

/** Orders two values as a person expects: numbers by size, text by letter, nothing last. */
export function compare(a: unknown, b: unknown): number {
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
  if (typeof a === "number" && typeof b === "number") return a - b;
  const key = (v: unknown) => (typeof v === "object" ? show(v, "") : String(v));
  return key(a).localeCompare(key(b), undefined, { numeric: true });
}
