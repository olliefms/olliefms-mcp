import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { at, compare, label, lateBy, show, when } from "../views/format.js";

const place = { locale: "en-US", timeZone: "America/New_York" };

beforeAll(() => void vi.useFakeTimers({ now: new Date("2026-12-22T12:00Z") }));
afterAll(() => void vi.useRealTimers());

it("reads values as a person would", () => {
  expect(show(1234.5, "totalAmount", place)).toBe("1,234.50");
  expect(show(1234.5, "loadedMiles", place)).toBe("1,234.5");
  expect(show(3.459, "unitPrice", place)).toBe("3.459");
  expect(show(2022, "year", place)).toBe("2022");
  expect(show(35.149534, "lat", place)).toBe("35.149534");
  expect(show(1000.5, "creditLimit", place)).toBe("1,000.50");
  expect(show("in_transit", "status", place)).toBe("In transit");
  expect(show("in_transit", "notes", place)).toBe("in_transit");
  expect(
    show(
      [
        { id: "1", name: "Dee" },
        { id: "2", name: "Lee" },
      ],
      "drivers",
      place,
    ),
  ).toBe("Dee, Lee");
  expect(show(null, "x", place)).toBe("");
  expect(show(false, "hazmat", place)).toBe("No");
  expect(["customer.name", "appointmentStart", "truck.unitNumber"].map(label)).toEqual([
    "Customer",
    "Appointment start",
    "Truck",
  ]);
  expect(at({ stops: [{ facility: { city: "Memphis" } }] }, "stops.facility.city")).toEqual(["Memphis"]);
});

it("keeps a place's own time, and puts UTC in the reader's", () => {
  expect(when("2027-01-04T08:00:00-06:00", place)).toBe("Jan 4, 2027, 8:00 AM");
  expect(when("2027-01-04T08:00:00-06:00", place, "America/Chicago")).toBe("Jan 4, 2027, 8:00 AM CST");
  expect(when("2027-01-04T14:00:00.000Z", place)).toBe("Jan 4, 2027, 9:00 AM EST");
  expect(when("2027-01-04", place)).toBe("Jan 4, 2027");
});

it("puts nothing last, and numbers by size", () => {
  expect([10, null, 9].sort((a, b) => compare(a, b))).toEqual([9, 10, null]);
  expect([9, null, 10].sort((a, b) => compare(a, b, true))).toEqual([10, 9, null]);
  expect(["L-10", "L-9"].sort((a, b) => compare(a, b))).toEqual(["L-9", "L-10"]);
});

it("says how late in the unit a person would", () => {
  expect([1, 119, 120, 185, 3_062].map(lateBy)).toEqual([
    "1 min late",
    "119 min late",
    "2 hr late",
    "3 hr 5 min late",
    "51 hr late",
  ]);
});
