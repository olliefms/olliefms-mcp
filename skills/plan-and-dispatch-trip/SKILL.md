---
name: plan-and-dispatch-trip
description: "Put a load on a truck and driver: choose who can do it legally and on time, build the trip, and dispatch it. Use for covering a load, assigning a driver, or dispatching."
metadata:
  needs: "trips.create,trips.list,trips.dispatch,loads.get,drivers.list,trucks.list"
---

# Plan and dispatch a trip

1. **Read the load** (`loads.get`). A stop that already has a `trip` is covered. A first stop with no time yet stops a dispatch: get it scheduled first.
2. **Who is free:** `trips.list` with `status` `["assigned", "dispatched", "in_transit"]` over the load's days shows who is busy and where they end up. `positions.latest` shows where trucks are now.
3. **Can they do it:** `hos.plan` with the driver, the miles and the stops says whether the hours are there. It is a plan, not the logbook; say so when it is close.
4. **Create the trip** with `trips.create`: `truckId`, `driverId` and `stops` as `[{"loadStopId": "…"}]` in driving order. Leave the driver out to take whoever is seated in the truck, and `trailerIds` to take what is hooked to it. Check what the answer picked.
   - Fuel, relay and other stops that aren't the customer's take `kind` and `facilityId`.
   - `loadedMiles` and `deadheadMiles` are what the driver is paid on. `suggestedMiles` appears a little after the trip is saved; offer it, don't enter it unasked. From the server's own map (a leg's `provider` in `trips.route` is `highways`) it is usually close on long runs, but can be over a tenth out, is rougher across town, and ignores hazmat routing: say so, since pay depends on it.
   - `notes` are read by the driver, `internalNotes` only by the office.
5. **Dispatch** with `trips.dispatch` once the person agrees: it tells the driver. Repeat any `warnings` it answers.
   - `compliance-expired` means a licence, medical card, inspection, registration or permit ran out. That has to be renewed, not worked around.
   - `on-another-trip` names something still out on another trip.

`trips.undispatch` takes a dispatch back until the first stop is reached.
