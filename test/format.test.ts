import { expect, it } from "vitest";
import { at, compare, label, show, when } from "../views/format.js";

const place = { locale: "en-US", timeZone: "America/New_York" };

it("reads values as a person would", () => {
  expect(show(1234.5, "totalAmount", place)).toBe("1,234.50");
  expect(show(1234.5, "loadedMiles", place)).toBe("1,234.5");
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
  expect(when("2027-01-04T08:00:00-06:00", place)).toBe("Jan 4, 8:00 AM");
  expect(when("2027-01-04T14:00:00.000Z", place)).toBe("Jan 4, 9:00 AM EST");
  expect(when("2027-01-04", place)).toBe("Jan 4, 2027");
});

it("puts nothing last, and numbers by size", () => {
  expect([10, null, 9].sort(compare)).toEqual([9, 10, null]);
  expect(["L-10", "L-9"].sort(compare)).toEqual(["L-9", "L-10"]);
});
