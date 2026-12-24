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

const MONEY =
  /(amount|amountAdjusted|total|balance|revenue|price|cost|paid|pay|fee|surcharge|due|creditLimit|creditExposure|credit|debit|unapplied|cargoValue|earnings|deductions)$/i;
/** A number that names something or places it, and isn't counted. */
const EXACT = /(year|lat|lng)$/i;
const DATE = /^\d{4}-\d\d-\d\d$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)?$/;

export interface Place {
  locale?: string | undefined;
  timeZone?: string | undefined;
}

/**
 * A time given with an offset is local to its place, and is read as it stands: moving a dock appointment into the
 * reader's zone makes someone late. One in UTC goes to the reader's zone, which is named. `zone` is the place's own, to name that too.
 */
export function when(value: string, { locale, timeZone }: Place = {}, zone?: string): string {
  if (DATE.test(value))
    return new Date(`${value}T00:00Z`).toLocaleDateString(locale, { dateStyle: "medium", timeZone: "UTC" });
  const local = !zone && !value.endsWith("Z");
  return new Date(local ? `${value.slice(0, 16)}Z` : value).toLocaleString(locale, {
    // Left out while it is this year's, as people do.
    ...(value.startsWith(String(new Date().getFullYear())) ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: local ? "UTC" : (zone ?? timeZone),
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
    return EXACT.test(column)
      ? String(value)
      : value.toLocaleString(place.locale, {
          minimumFractionDigits: MONEY.test(column) ? 2 : 0,
          maximumFractionDigits: 6,
        });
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

/** "25 min late", "3 hr 5 min late", "51 hr late". */
export function lateBy(minutes: number): string {
  if (minutes < 120) return `${minutes} min late`;
  const hours = minutes / 60;
  const rest = minutes % 60;
  return hours < 10 && rest ? `${Math.floor(hours)} hr ${rest} min late` : `${Math.round(hours)} hr late`;
}

/** The day a moment fell on, in the zone given or the reader's own. */
export const day = (value: string, { locale, timeZone }: Place = {}, zone?: string): string =>
  new Date(value).toLocaleDateString(locale, { dateStyle: "medium", timeZone: zone ?? timeZone });

/** Orders two values as a person expects: numbers by size, text by letter, nothing last whichever way. */
export function compare(a: unknown, b: unknown, down = false): number {
  const empty = (v: unknown) => v === null || v === undefined || v === "";
  if (empty(a) || empty(b)) return Number(empty(a)) - Number(empty(b));
  const way = down ? -1 : 1;
  if (typeof a === "number" && typeof b === "number") return (a - b) * way;
  const key = (v: unknown) => (typeof v === "object" ? show(v, "") : String(v));
  return key(a).localeCompare(key(b), undefined, { numeric: true }) * way;
}
