---
name: plan-and-dispatch-trip
description: "Put a load on a truck and driver: choose who can do it legally and on time, build the trip, and dispatch it. Use for covering a load, assigning a driver, or dispatching."
metadata:
  needs: "trips.create,trips.list,trips.dispatch,loads.get,drivers.list,trucks.list"
---

# Plan and dispatch a trip

1. **Read the load** (`loads.get`). A stop that already has a `trip` is covered. A first stop with no time yet stops a dispatch: get it scheduled first.
2. **Who is free:** `trips.list` with `status` `["assigned", "dispatched", "in_transit"]` over the load's days shows who is busy and where they end up. `positions.latest` shows where trucks last were, and when (`recordedAt`), with a town each was near in `near`, where there is one. It can be 50 miles off.
3. **Can they do it:** `hos.plan` with the driver, the miles and the stops says whether the hours are there. It is a plan, not the logbook; say so when it is close. With `rest_estimated` in its `warnings`, it counts on a rest that nobody has confirmed: say so, and have the driver asked. `hos.available` has what each driver has left. Where `unusable` is `may_have_rested`, it isn't known whether they rested while the truck stood: have them asked before you count on them. Once a person has said that the driver was off duty, or on duty, for the whole of the `parked` time under `estimate` and of every earlier one in `rests`, its `ifOffDuty` or `ifOnDuty` goes to `hos.hours.create` whole, with the `driverId`. Where `to` is null the truck still stands there, and `ifOffDuty` says that the driver is off duty even now. If it was partly one and partly the other, they are back on duty, or `parked` is null, enter the hours left as they read them off the log.
4. **Create the trip** with `trips.create`: `truckId`, `driverId` and `stops` as `[{"loadStopId": "…"}]` in driving order. Leave the driver out to take whoever is seated in the truck, and `trailerIds` to take what is hooked to it. Check what the answer picked.
   - Name `trailerIds` only for a trailer the person chose for this trip. Where trips have `trailersFollowTruck`, it says which it is: `true`, the trailers are only what the truck pulls and change with it until dispatch; `false`, they were picked, and stay on the trip until the driver hooks them or others in their place. Leave it out when you write: the server works it out. The exception is when the person wants this trip to keep the very trailer the truck pulls today, whatever it pulls by then: send `false`.
   - Fuel, relay and other stops that aren't the customer's take `kind` and `facilityId`.
   - `loadedMiles` and `deadheadMiles` are what a driver paid by the mile is paid on. Leave them out: with a routing service they fill in within a minute or so and follow the stops. A number you send counts as entered by a person and stays as it is, so send one only when the person gives it; `null` goes back to the calculated one, or leaves it empty where the server only suggests. The answer's `loadedMilesSource` and `deadheadMilesSource` say whose number it is: one equal to the calculated number stays `calculated`, and still follows the stops.
   - Read the trip again after a minute. `review` under `suggestedMiles` says when a person should look: `incomplete` (`issues` says what is missing, such as the trip before this one), `differs` (the entered number is well off the route's), or `empty` (the route's number is there but wasn't filled in). Whatever it says, when `loadedMiles` or `deadheadMiles` is empty and the suggestion has a number for it, show them that number and enter it only when they agree. It often comes from the server's own map of main roads (a leg's `provider` in `trips.route` is `highways`): usually close on long runs, it can be over a tenth out, is rougher across town, and ignores hazmat routing.
   - `notes` are read by the driver, `internalNotes` only by the office.
5. **Dispatch** with `trips.dispatch` once the person agrees: it tells the driver. Repeat any `warnings` it answers. No warning about hours doesn't mean that the hours are there: it gives none where they can't be used, and doesn't say when they count on a rest nobody confirmed.
   - `compliance-expired` means a licence, medical card, inspection, registration or permit ran out. That has to be renewed, not worked around.
   - `on-another-trip` names something still out on another trip.

`trips.undispatch` takes a dispatch back until the first stop is reached.

If what a driver hooked took the planned trailer off a dispatched trip, put it back with `trips.update` and `trailerIds`, once the person confirms that it is still the plan. Changing what the truck pulls doesn't change that trip.

**After a change to a dispatched trip**, its load or a place it goes to, look at `confirmations` on the trip: who still has something `waiting`, and what. Someone who hasn't confirmed may be driving to the old plan: suggest a call, the sooner the next stop the more so. Name the stop of each change, and the zone of a time that changed, so the call gets them right.
- Nothing waiting doesn't prove that the driver knows. A change on a load or a facility takes a while to show: read the trip again after a minute. If it still doesn't show (the trip was under way before OllieFMS kept track, or the trip has no `confirmations` at all), suggest telling the driver.
- Pay, office notes and stops already left ask for nothing, and neither does a change the driver made.
- When the person says the driver was told, read the trip again and go through what is waiting with them. If all of it was told, record it with `trips.confirmFor` and the `planVersion` from that same reading. If something newer is there, it still has to be told.
