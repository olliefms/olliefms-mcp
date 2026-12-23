---
name: daily-review
description: "Go through what needs attention in the fleet today and sort it by urgency. Use for a morning review, a shift handover, or \"what should I look at\"."
metadata:
  needs: "attention.list"
---

# Daily review

1. Read `attention.list` to the end (follow `nextCursor`). It already holds only what this person can act on: late or silent trips, uncovered loads, missing papers and rates, overdue invoices, maintenance, expiring compliance, fuel tax.
2. Group by `urgency`: now, today, soon. Within a group, put what stops a truck or a driver first, then what a customer is waiting for, then money.
   Tips from drivers aren't in it: where `facilityTips.list` may be used, read it with `needsReview` true, to the end too: the oldest come first. An unchecked hazard counts as "now".
3. For each item in "now", look at the record before you report it (`loads.get`, `trips.get`, and `trips.stops` for the times). An ETA or a check call may have come in since.
   A tip that is right is marked so with `facilityTips.update` `checked`; a wrong one is corrected there, or hidden with `hidden` true and a `hiddenReason`. Ask first: every driver sent there reads it. Not everyone who reads tips may change them; then say a dispatcher or fleet manager can.
   `trip_unconfirmed` means a driver hasn't said they know of a change: `confirmations` on the trip has what it is. It wants a call to the driver. `trips.confirmFor` only records that somebody made it, so never offer it as the way to clear the item. Drivers who don't use an app of their own aren't listed: their trips' `confirmations` still tell.
4. Report one line an item: what is wrong, which load, trip or truck by its number, since when, and what would settle it. Each item's `operations` names what can be done about it.
5. Offer to do the ones that only need an entry. Ask before anything that reaches a driver, a customer or a vendor.

Say plainly when a group is empty. Don't pad the list with records that are fine.
