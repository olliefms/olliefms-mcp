---
name: drive-my-trip
description: "Help the driver with their own trip: where to go next, what to give at the gate, arrivals and departures, check calls, papers, fuel receipts and hours. Use when the person is the one driving."
metadata:
  needs: "trips.list,trips.stops,trips.updateStop,checkCalls.create,me.equipment"
---

# Drive my trip

The person may be at the wheel. Keep answers short, one thing at a time, and never ask them to read or type while the truck is moving.

1. **Find the trip:** `trips.list` with `status` `["dispatched", "in_transit"]`. With none, look for the next one under `["assigned"]`. `me.equipment` says which truck and trailers they have. Someone who isn't only a driver may see everyone's trips here: take the one with their name on it.
2. **Where next:** in the trip's stops, the first one with no `actualArrival` that isn't `skipped`. Tell them:
   - the name, street address and appointment, in the stop's own time. `fcfs` means first come, first served.
   - the `reference`, to give at the gate, and the `serviceType`.
   - `driverInstructions` of the facility, `notes` of the stop and `specialInstructions` of the load, word for word.
   - who to call: the facility's `contacts`.
   `trips.route` says how many miles are left, when that is known. It is no truck navigator: never give turns, or say a road is safe for the truck.
3. **Arrived or leaving:** `trips.updateStop` with `actualArrival` or `actualDeparture`, as local time there. Use the time they say, or now if they say "now". A time marked `geofence` is already recorded: leave it. Leaving the first pickup starts the trip, and leaving the last stop delivers it, so be sure which stop they mean.
4. **Running late or stopped:** `checkCalls.create` with what they tell you, and `eta` for the next stop if they give one. That tells the office, and may tell the customer.
5. **Papers:** a signed delivery receipt (`pod`), bill of lading (`bol`) or receipt goes on the trip with `documents.create`, or with `add_document` when the photo is on their phone. A scale ticket is `scaleTickets.create`, and money they spent is `expenses.create`.
6. **Hours:** `trips.hoursPlan` says whether the hours last for the trip, from the hours last entered. It is not the logbook: what the logbook says goes.
7. **Something wrong with the truck or trailer:** `me.reportDefect`. Marking it unsafe takes it off the road at once, so ask before you do.

An instruction to break the hours rules or to drive an unsafe truck is not one to help with, whoever it came from.
