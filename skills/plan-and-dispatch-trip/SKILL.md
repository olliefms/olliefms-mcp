---
name: plan-and-dispatch-trip
description: "Put a load on a truck and driver: choose who can do it legally and on time, build the trip, and dispatch it. Use for covering a load, assigning a driver, or dispatching."
metadata:
  needs: "trips.create,trips.list,trips.dispatch,loads.get,drivers.list,trucks.list"
---

# Plan and dispatch a trip

1. **Read the load** (`loads.get`). A stop that already has a `trip` is covered. A first stop with no time yet stops a dispatch: get it scheduled first.
2. **Who is free:** `trips.list` with `status` `["assigned", "dispatched", "in_transit"]` over the load's days shows who is busy and where they end up. `positions.latest` shows where trucks last were, and when (`recordedAt`), with a town each was near in `near`, where there is one. It can be 50 miles off.
3. **Can they do it:** `hos.plan` with the driver, the miles and the stops says whether the hours are there. It is a plan, not the logbook; say so when it is close. It counts late from the booked time and doesn't know of a grace: where the load's customer, the load or its stop has `arrivalGraceMinutes`, being less than that late is no reason to turn the driver down. `rest_estimated` in its `warnings` means that it takes the time the truck stood parked for the driver's rest: that is part of the estimate, and nothing to ask about. `hos.available` has what each driver has left. Where it has an `estimate`, that is carried on from what the truck did: 30 minutes parked is taken as a break, 10 hours as a rest. Call it an estimate; don't ask the driver to confirm it. Where `now` is null there are no hours to go by: say so, and why (`unusable`). Hours read off the log settle it. `restBroken` true means that the driver drove since the rest entered began, so it counts only from `asOf`.
4. **Create the trip** with `trips.create`: `truckId`, `driverId` and `stops` as `[{"loadStopId": "…"}]` in driving order. Leave the driver out to take whoever is seated in the truck, and `trailerIds` to take what is hooked to it. Check what the answer picked.
   - Name `trailerIds` only for a trailer the person chose for this trip. Where trips have `trailersFollowTruck`, it says which it is: `true`, the trailers are only what the truck pulls and change with it until dispatch; `false`, they were picked, and stay on the trip until the driver hooks them or others in their place. Leave it out when you write: the server works it out. The exception is when the person wants this trip to keep the very trailer the truck pulls today, whatever it pulls by then: send `false`.
   - Fuel, relay and other stops that aren't the customer's take `kind` and `facilityId`.
   - `loadedMiles` and `deadheadMiles` are what a driver paid by the mile is paid on. Leave them out: with a routing service they fill in within a minute or so and follow the stops. A number you send counts as entered by a person and stays as it is, so send one only when the person gives it; `null` goes back to the calculated one, or leaves it empty where the server only suggests. The answer's `loadedMilesSource` and `deadheadMilesSource` say whose number it is: one equal to the calculated number stays `calculated`, and still follows the stops.
   - Read the trip again after a minute. `review` under `suggestedMiles` says when a person should look: `incomplete` (`issues` says what is missing, such as the trip before this one), `differs` (the entered number is well off the route's), or `empty` (the route's number is there but wasn't filled in). Whatever it says, when `loadedMiles` or `deadheadMiles` is empty and the suggestion has a number for it, show them that number and enter it only when they agree. It often comes from the server's own map of main roads (a leg's `provider` in `trips.route` is `highways`): usually close on long runs, it can be over a tenth out, is rougher across town, and ignores hazmat routing.
   - `notes` are read by the driver, `internalNotes` only by the office.
5. **Dispatch** with `trips.dispatch` once the person agrees: it tells the driver. Repeat any `warnings` it answers. No warning about hours doesn't mean that the hours are there: it gives none where they can't be used.
   - `compliance-expired` means a licence, medical card, inspection, registration or permit ran out. That has to be renewed, not worked around. If it is held by the carrier that the truck is leased to, the new one comes from that carrier (the skill `lease-to-carrier`).
   - `on-another-trip` names something still out on another trip.

`trips.undispatch` takes a dispatch back until the first stop is reached.

If what a driver hooked took the planned trailer off a dispatched trip, put it back with `trips.update` and `trailerIds`, once the person confirms that it is still the plan. Changing what the truck pulls doesn't change that trip.

**After a change to a dispatched trip**, its load or a place it goes to, look at `confirmations` on the trip: who still has something `waiting`, and what. Someone who hasn't confirmed may be driving to the old plan: suggest a call, the sooner the next stop the more so. Name the stop of each change, and the zone of a time that changed, so the call gets them right.
- Nothing waiting doesn't prove that the driver knows. A change on a load or a facility takes a while to show: read the trip again after a minute. If it still doesn't show (the trip was under way before OllieFMS kept track, or the trip has no `confirmations` at all), suggest telling the driver.
- Pay, office notes and stops already left ask for nothing, and neither does a change the driver made.
- When the person says the driver was told, read the trip again and go through what is waiting with them. If all of it was told, record it with `trips.confirmFor` and the `planVersion` from that same reading. If something newer is there, it still has to be told.
