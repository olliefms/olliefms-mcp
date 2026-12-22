---
name: maintenance-review
description: "See which trucks and trailers need work, which defects are open, and plan the repairs around the trips. Use for maintenance planning, defects and out-of-service questions."
metadata:
  needs: "maintenance.due,maintenance.defects.list,maintenance.list,maintenance.create"
---

# Maintenance review

1. `maintenance.defects.list` with `unresolved`. Anything `unsafe` comes first: say which truck, and whether it is on a trip now.
2. `maintenance.due` with `state` `overdue`, then `due_soon`. `needsReading` means the odometer or the hours are too old to tell: ask for one.
3. `maintenance.list` with `open` shows work already ordered. Don't open a second order for the same thing.
4. Find a gap: `trips.list` with `truckId` for the coming days. Suggest a day when the truck is free and near its shop.
5. Open the order with `maintenance.create`: describe what was reported in the driver's words, link `defectIds`, and set `outOfService` only when the person says the unit may not run.
6. When the work is done, `maintenance.complete` with the date and the odometer, and attach the invoice as a document.

Whether a unit is safe to drive is for the driver and the shop. Report what is recorded; don't declare it fit.
