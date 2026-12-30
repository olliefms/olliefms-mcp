---
name: daily-review
description: "Go through what needs attention in the fleet today and sort it by urgency. Use for a morning review, a shift handover, or \"what should I look at\"."
metadata:
  needs: "attention.list"
---

# Daily review

1. Read `attention.list` to the end (follow `nextCursor`). It already holds only what this person can act on: late or silent trips, tablets gone quiet, uncovered loads, missing papers and rates, overdue invoices, maintenance, expiring compliance, fuel tax, trips without miles, expenses to review.
2. Group by `urgency`: now, today, soon. Within a group, put what stops a truck or a driver first, then what a customer is waiting for, then money.
   Tips from drivers aren't in it: where `facilityTips.list` may be used, read it with `needsReview` true, to the end too: the oldest come first. An unchecked hazard counts as "now".
3. For each item in "now", look at the record before you report it (`loads.get`, `trips.get`, and `trips.stops` for the times). An ETA or a check call may have come in since.
   `trip_late` with `basis` `best_case` is certain: no driver could get there in time from where the truck was last known to be. Say by at least how much (`minutesLate`), and that a new appointment is what helps, or another truck that is near enough. A second driver only saves the rests, so offer one only where the driving alone would still make it. If a stop was made and not recorded, recording it settles it. An ETA on the stop that is on time doesn't: say that the two disagree, and have the driver asked where they are. A trip that is only likely to be late isn't listed, so don't say that every other trip is on time. For the trips under way with an appointment today or tomorrow (`trips.list`), read `trips.hoursPlan`, where it may be used: a `verdict` of `late` is worth reporting, as an estimate. `unknown` is not a yes. `rest_estimated` in its `warnings` means that it takes the time the truck stood parked for the driver's rest: that is part of the estimate, and nothing to ask about. With `miles_unknown`, `progress_estimated`, `truck_moved`, `busy_elsewhere`, `earlier_trip_unplanned` or `no_driver` in its `warnings`, don't call the trip late by it. Nor before the first stop is reached when the truck has sent no position in the last two hours: the plan then has it set off just now.
   On an item with `hoursEstimated`, a driver's hours were carried on since they were entered by what the truck did: call the lateness an estimate.
   A stop within its `arrivalGrace` (what the customer, load or stop allows after the appointment) isn't late and isn't listed. `minutesLate` counts from the appointment all the same. If the person says that a customer never minds, offer to set `arrivalGraceMinutes` on it (`customers.update`), and ask how long: it changes past on-time figures too.
   `trip_miles_missing`: ask for the miles named in `missingMiles`, or leave it to the person. Never guess them: fuel tax and bonuses go by them.
   `expense_to_review`: show what it is, with its receipt, and approve or reject it only as the person says.
   A tip that is right is marked so with `facilityTips.update` `checked`; a wrong one is corrected there, or hidden with `hidden` true and a `hiddenReason`. Ask first: every driver sent there reads it. Not everyone who reads tips may change them; then say a dispatcher or fleet manager can.
   `trip_unconfirmed` means a driver hasn't said they know of a change: `confirmations` on the trip has what it is. It wants a call to the driver. `trips.confirmFor` only records that somebody made it, so never offer it as the way to clear the item. Drivers who don't use an app of their own aren't listed: their trips' `confirmations` still tell.
   `tablet_silent` means a truck's tablet has stopped calling OllieFMS. Say when it was last heard (`tabletSeenAt`; null means never since it was paired), and its power, battery and what it hadn't sent yet, as far as they are given. That is how it last was, not how it is now, and why it went quiet isn't known: a closed app, no signal and a flat battery look the same.
   With a trip in `related`, the driver is the one to call: having them check its power and open the app is often enough. `checkCalls.create` only records what the driver said. The item goes when the tablet calls OllieFMS again. With no trip there, it can wait: the truck has none under way, or another of its tablets still calls and this one may be an old one. Look (`devices.list`, where it may be used) before you say which.
   If the app was removed, it has to be installed and set up again, by an owner or fleet manager in the OllieFMS app. `devices.revoke` is only for a tablet that is lost or replaced, when the person says so: it stops that tablet for good.
   Where the whole trip is silent, only `trip_silent` is listed, with the same facts about the tablet. If those are missing, the truck has no tablet or this person may not see it, so don't say that the tablet is fine.
4. Report one line an item: what is wrong, which load, trip or truck by its number, since when, and what would settle it. Each item's `operations` names what can be done about it. One that isn't available here is for a person to do in the OllieFMS app.
5. Offer to do the ones that only need an entry. Ask before anything that reaches a driver, a customer or a vendor.

Say plainly when a group is empty. Don't pad the list with records that are fine.
