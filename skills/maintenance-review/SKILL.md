---
name: maintenance-review
description: "See which trucks and trailers need work, which defects are open, and plan the repairs around the trips. Use for maintenance planning, defects and out-of-service questions."
metadata:
  needs: "maintenance.due,maintenance.defects.list,maintenance.list,maintenance.create"
---

# Maintenance review

1. `maintenance.defects.list` with `unresolved`. Anything `unsafe` comes first: say which truck, and whether it is on a trip now. Before you say a unit is back in service, check that no other `unsafe` defect on it is open. `repeatOfId`, where there is one, means an earlier repair didn't hold.
   What drivers signed is in `maintenance.inspections.list`, if this OllieFMS has it, with `withDefects` for the ones that found something. What waits for the shop or the office is every defect in the `unresolved` list, on a report or not. For what waits for a driver, use the filter `awaitsReview`: a unit in the answer whose own `awaitsReview` is true waits for the next driver to review it and sign, once every defect listed there has a `certification`. Another defect on that unit may still be `unresolved`: say so too. Without that filter, don't go by `awaitsReview`: it then also marks older reports that nobody has to sign.
2. `maintenance.due` with `state` `overdue`, then `due_soon`. `needsReading` means the odometer or the hours are too old to tell: ask for one.
3. `maintenance.list` with `open` shows work already ordered. Don't open a second order for the same thing.
4. Find a gap: `trips.list` with `truckId` for the coming days. Suggest a day when the truck is free and near its shop.
5. Open the order with `maintenance.create`: describe what was reported in the driver's words, link `defectIds`, and set `outOfService` only when the person says the unit may not run.
6. When the person says that the work is done, `maintenance.complete` with the date and the odometer, and attach the invoice as a document. For the defects it names, this is the company's certification, in this person's name, that they were repaired: the next driver relies on it. `maintenance.defects.close` certifies that one needs no repair. Do either only on their word, never to tidy the list.

Whether a unit is safe to drive is for the driver and the shop. Report what is recorded; don't declare it fit.
