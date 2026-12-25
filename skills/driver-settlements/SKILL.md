---
name: driver-settlements
description: "Prepare driver pay for a period: draft the statements, check each one, and approve and record payment. Use for payroll, settlements and pay questions."
metadata:
  needs: "settlements.run,settlements.get,settlements.approve,settlements.list"
---

# Driver settlements

1. `settlements.run` drafts a statement for every driver with something to settle, for the period that last ended. It answers what it made and whom it `skipped`, and why.
2. Read each draft (`settlements.get`):
   - A line whose `amount` is null can't be worked out yet: a rate or the miles are missing on that trip.
   - A trip cancelled after dispatch has no empty miles until somebody enters them, and the statement can't be approved before that. Ask what was really driven (0 for none) and enter it with `trips.correctPay`. Never offer the suggested number there: it is the whole planned run.
   - `incompleteTripIds` are trips that would count if they were closed.
   - Compare miles, extra stops and detention with the trip. Its `loadedMilesSource` and `deadheadMilesSource` say whether a person `entered` the miles or they were `calculated` from the route. On a closed trip nothing points out an entered number that is far off, so compare it with `loaded` and `deadhead` under `suggestedMiles` yourself. Compare the total with the driver's last few statements and explain a large difference.
   - `perDiem`, where it isn't null, is meal money for days away from home. `taxFree` is up to the tax office's limit. `overLimit` is wages, for payroll with the rest of the driver's pay: say so. These hold up approval:
     - `daysToReview`: read them with `drivers.daysAway.list`, and go through them with the person: what each was found as, and where it ended. `drivers.daysAway.correct` records what they say of them. Never confirm days by yourself to get a statement through.
     - `homeMissing`: the driver's terminal needs a facility with coordinates, or the driver a home place of their own in `drivers.perDiem.put`.
     - `termsIncomplete`: the amount or the first day is missing in the terms.
     - `tripsNotOver`: approve it tomorrow.
   - Look at `skipped` deductions and what `carriedOut` moves to the next one.
3. Put right what is wrong at its source: the trip (`trips.correctPay` once it is closed), the expense, or a one-off `payAdjustments.create` with a note the driver will understand. `settlements.hold` keeps a line for next time.
4. Show the person a table: driver, earnings, deductions, net. Point out the ones you doubt.
5. When they approve, `settlements.approve` with all four totals exactly as shown. `settlement-changed` means something moved since: read it again and show the new figures.
6. `settlements.pay` only records that money was sent. It doesn't send any.

Pay is private. Give a driver's figures to nobody else, and don't put them in a note or a message about something else.
