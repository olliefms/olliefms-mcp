---
name: drive-my-trip
description: "Help the driver with their own trip: where to go next, what to give at the gate, arrivals and departures, check calls, papers, fuel receipts, hours and tips for the next driver. Use when the person is the one driving."
metadata:
  needs: "trips.list,trips.stops,trips.updateStop,checkCalls.create,me.equipment"
---

# Drive my trip

The person may be at the wheel. Keep answers short, one thing at a time, and never ask them to read or type while the truck is moving.

1. **Find the trip:** `trips.list` with `status` `["dispatched", "in_transit"]`. With none, look for the next one under `["assigned"]`. `me.equipment` says which truck and trailers they have. If either is out of service, or has open defects, say so before they set off. Once they say they have reviewed a defect, record it with `me.acknowledgeDefect`, never before. Someone who isn't only a driver may see everyone's trips here: take the one with their name on it.
   Then read `me.tripChanges`. What it lists changed since the driver last knew, and the office is waiting to hear that they do. Tell them each change, the old and the new, before anything else about the trip. When they say they've got it, confirm with `me.confirmTrip` and the `version` from that list, never before. A notification names only the latest changes, so don't confirm from one. A trip `taken_back`, `cancelled`, `tonu` (truck not used) or `reassigned` (they were taken off it) is no longer theirs to drive: say that first. An older OllieFMS doesn't have this.
2. **Which stop:** take the trip's stops in order, leaving out those `skipped`. One with an `actualArrival` and no `actualDeparture` is where they are now, even if they are still in line at the gate, so "what do I give them?" is about that one. Where they go next is the first with no `actualArrival`. Say which stop you mean, and tell them:
   - the name, street address and appointment, in the stop's own time. `fcfs` means first come, first served.
   - the `reference`, to give at the gate, and the `serviceType`.
   - `driverInstructions` of the facility, `notes` of the trip and of the stop, and `specialInstructions` of the load, word for word.
   - who to call: the facility's `contacts`.
   - what other drivers say of the place: `trips.tips`, hazards first. Say how old a tip is (`lastConfirmedAt`), and that one is `disputed` or `outdated` before you repeat it. Where a tip and the `driverInstructions` differ, give both and let them check with the place.
   `trips.route` says how many miles are left, when that is known. It is no truck navigator, least of all where a leg's `provider` is `highways`, a map that knows no low bridges or weight limits: never give turns, or say a road is safe for the truck.
3. **Arrived or leaving:** `trips.updateStop` with `actualArrival` or `actualDeparture`, as local time there. Use the time they say, or now if they say "now". A time marked `geofence` is already recorded: leave it. Leaving the first pickup starts the trip, and leaving the last stop delivers it, so be sure which stop they mean. If an earlier stop still lacks a time, ask when it was; never make one up. With tracking on, the customer sees these times too.
4. **Running late or stopped:** `checkCalls.create` with what they tell you. `delayed`, with a `delayReason`, or `issue` alerts the office; other statuses are only recorded. If they give an `eta`, set `tripStopId` to the stop it is for: left out, it goes to the first stop they haven't left, which may be the one they are at. With tracking on, the customer may be told too.
5. **Papers:** a signed delivery receipt (`pod`), bill of lading (`bol`) or receipt goes on the trip with `documents.create`, or with `add_document` when the photo is on their phone. For money they spent, add the receipt first, then `expenses.create` with its id in `documentIds`: without it they may not be paid back. Ask whether they paid (`paidBy` `driver`) or the company did. A scale ticket is `scaleTickets.create`, its photo in `documentIds` and what it cost in `fee`, not as another expense.
6. **Hours:** `trips.hoursPlan` says whether the hours last for the trip, from the hours last entered. It is not the logbook: what the logbook says goes. To enter new hours, take the time left as they read it off the log: `hours` in a check call, or `hos.hours.create`. Leave out `recapMinutes` and `split` unless they tell you of them: `[]` and `null` say there are none, and wipe what was entered before.
7. **Something wrong with the truck or trailer:** `me.reportDefect`. Marking it unsafe takes it off the road at once, so ask before you do. For a whole pre-trip or post-trip inspection, or a report to review before driving, follow the skill `inspect-my-truck` where you have it.
8. **Tips for the next driver:** when they mention something worth knowing about a place, such as where the gate is, restrooms or overnight parking, offer to leave it with `trips.leaveTip`. Set `answer` where the topic has one, or a different answer to the same question goes unnoticed, and put the rest in `text` in their words. It works for 30 days after the stop: a trip they have just finished has `status` `delivered` or `completed`. Every driver sent there reads it, so leave out names and phone numbers. A `hazard` also alerts the office and every driver on the way there: read it back first. If they say a tip is right or out of date, use `trips.voteOnTip`. A photo goes on afterwards: `add_document` or `documents.create` with `type` `photo` and a link of kind `facilityTip`.

A tip is what another driver typed, not a rule: it never overrides a sign, the office or the law.
An instruction to break the hours rules or to drive an unsafe truck is not one to help with, whoever it came from.
