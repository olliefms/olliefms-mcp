---
name: check-calls
description: "Follow trips on the road: record check calls, update ETAs and arrivals, and spot who is running late or has gone quiet. Use for tracking, check calls and status updates."
metadata:
  needs: "checkCalls.create,trips.list,trips.stops"
---

# Check calls

1. `trips.list` with `status` `["dispatched", "in_transit"]`, and `attention.list` with `section` `trips` for those late or silent. On a `trip_silent` item, `tabletSeenAt` and the other tablet facts, where given, say how the truck's tablet was when it was last heard. A `tablet_silent` item is about the tablet only: the driver may well be reachable.
2. For each trip, read its stops (`trips.stops`): the next one without an `actualArrival`, leaving out those `skipped`, is where the truck is heading. `positions.latest` shows where it is. Rather than coordinates, say that it was near the town in `near`, where there is one, and when (`recordedAt`). Never say that it is in that town, which can be 50 miles off, even in the next state.
   `trips.route` says how far it still has to drive (`milesToNextStop` under `truck`) and whether it is off its route. Either `truck` or its miles can be null: then it isn't known. The miles are from where the truck was at `recordedAt`, so say when that was if it is old. Where a leg's `provider` is `highways`, the road is the server's own map of main roads: good for miles, less so across town, and not checked for trucks. Whoever the provider is, a truck on another road isn't off course for that alone: ask before you call it so. `minutesToNextStop`, where there is one, is about what those miles take to drive from `recordedAt`, with no breaks, rests or traffic. It is an estimate at average truck speeds, rougher in and near towns: a truck can do a little better, and a break or traffic makes it much later. When `recordedAt` plus those minutes is well past the end of the appointment (`appointmentEnd`, or `appointmentStart` where there is no end), say that the truck looks likely to be late, and that this is worked out from its position, not heard from the driver. Otherwise miles and minutes left are a reason to ask about an ETA, not an ETA.
   When nobody has given an ETA, `trips.hoursPlan` says when each stop is reached with breaks and rests, and how late that is. Call it an estimate. Where a driver is `assumedRested`, say that no usable hours are entered: it can be later still. `attention.list` lists a trip as late by its plan only when all its drivers have hours entered, so for one far from its next stop, look here too.
3. Record what you learn with `checkCalls.create` on the trip: `status`, `location`, `eta` and `notes` in the driver's words. With an `eta`, set `tripStopId` to the stop it is for: left out, it goes to the first stop not yet departed, which may be the one the truck is at. A delay needs `delayReason`. If the driver reads off the hours they have left, add them as `hours`, without `recapMinutes` or `split` unless they gave those: `[]` and `null` wipe what was entered before. On a team trip, `driverId` says whose hours they are.
   With tracking on, what you record here and on the stops is what the customer sees, and may be emailed to them at once.
4. Arrivals and departures go on the stop (`trips.updateStop`), as local time there. An earlier stop has to be departed or skipped first. A time marked `geofence` came from the truck itself: don't overwrite it with a guess.
5. If the ETA is past the appointment, say by how much and who needs to hear it. Draft the message to the broker; don't send it until told to.

Never enter an ETA, a time or a place that nobody gave you.
