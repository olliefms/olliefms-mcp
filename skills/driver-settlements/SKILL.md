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
   - `incompleteTripIds` are trips that would count if they were closed.
   - Compare miles, extra stops and detention with the trip. Its `loadedMilesSource` and `deadheadMilesSource` say whether a person `entered` the miles or they were `calculated` from the route, and `review` under `suggestedMiles` whether someone should look at them. Compare the total with the driver's last few statements and explain a large difference.
   - Look at `skipped` deductions and what `carriedOut` moves to the next one.
3. Put right what is wrong at its source: the trip (`trips.correctPay` once it is closed), the expense, or a one-off `payAdjustments.create` with a note the driver will understand. `settlements.hold` keeps a line for next time.
4. Show the person a table: driver, earnings, deductions, net. Point out the ones you doubt.
5. When they approve, `settlements.approve` with all four totals exactly as shown. `settlement-changed` means something moved since: read it again and show the new figures.
6. `settlements.pay` only records that money was sent. It doesn't send any.

Pay is private. Give a driver's figures to nobody else, and don't put them in a note or a message about something else.
