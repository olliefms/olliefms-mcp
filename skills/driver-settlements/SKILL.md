---
name: driver-settlements
description: "Prepare driver pay for a period: draft the statements, check each one, and approve and record payment. Also record that a driver was already paid back for expenses. Use for payroll, settlements and pay questions."
metadata:
  needs: "settlements.run,settlements.get,settlements.approve,settlements.list"
---

# Driver settlements

1. Where `bonusAwards.review` may be used, read it first: a bonus approved after a statement waits for the next one. The skill `driver-bonuses` has how to go through them.
   `settlements.run` drafts a statement for every driver with something to settle, for the period that last ended. It answers what it made and whom it `skipped`, and why.
2. Read each draft (`settlements.get`):
   - A line whose `amount` is null can't be worked out yet: a rate or the miles are missing on that trip.
   - A trip cancelled after dispatch has no empty miles until somebody enters them, and the statement can't be approved before that. Ask what was really driven (0 for none) and enter it with `trips.correctPay`. Never offer the suggested number there: it is the whole planned run.
   - `incompleteTripIds` hold up approval: a rate or the miles are missing, sometimes only for per diem by the mile or a minimum in miles. Put them right as in step 3, or hold the trip.
   - When asked why a driver is paid what they are, the trip has the rates it was dispatched with. `drivers.pay`, where it may be used, has what they are paid from now on, and whether it comes from them, their pay plan or their terminal.
   - Compare miles, extra stops and detention with the trip. Its `loadedMilesSource` and `deadheadMilesSource` say whether a person `entered` the miles or they were `calculated` from the route. On a closed trip nothing points out an entered number that is far off, so compare it with `loaded` and `deadhead` under `suggestedMiles` yourself. Where the trip's `pay` has a `wagePercent`, its miles, percent, hours or flat amount pay that percent of the rates shown, because per diem is paid beside them. That is no mistake to correct. Compare the total with the driver's last few statements and explain a large difference.
   - `perDiem`, where it isn't null, is meal money for days away from home. `taxFree` is up to the tax office's limit. `overLimit` is wages, for payroll with the rest of the driver's pay: say so. `fromPay` is the part of `taxFree` that came out of the pay for the trips: an adjustment line takes it off and the per diem line adds it back, so the total is the same. `daysWaiting` come on a later statement, with the pay for their trip or once there is pay to take them from, and hold up nothing. These hold up approval:
     - `daysToReview`: read them with `drivers.daysAway.list`, and go through them with the person: what each was found as, and where it ended. `drivers.daysAway.correct` records what they say of them. Never confirm days by yourself to get a statement through. If nobody can say yet, offer to pay the rest now and hold the per diem over with `settlements.hold`: its own line when it is paid by the day, the trips when by the mile.
     - `homeMissing`: the driver's terminal needs a facility with coordinates, or the driver a home place of their own (`homeFacilityId` in `drivers.perDiem.put`), also with coordinates.
     - `termsIncomplete`: the amount or the first day is missing in the terms.
     - `tripsNotOver`: approve it tomorrow, or hold those trips.
   - `minimumPay`, where it isn't null, is a guarantee: a `minimum_pay` line adds the `topUp`, as wages, for what is `short` (dollars, or miles when `basis` is miles). Explain it, and also a `minimum_pay_credit` line, which can be there without `minimumPay`: it takes back what an earlier statement made up for the days of a trip paid now.
     - `needsReview` holds up approval. Show the person `daysWithoutTrip` and `daysToWork`, and ask on how many of the days they were to work the driver wasn't available. The list has ordinary days off in it, which don't count. Send their answer as `minimumPayDaysMissed` with `settlements.update` (0: available throughout). Then show the new `topUp`, for a day missed lowers it or, by some terms, takes it all away. Never work the days out yourself, since a driver without a trip can have been waiting for one.
     - `rateMissing` holds it up too: a missing mile needs a rate, `ratePerMile` in the minimum pay terms or the driver's own loaded rate. Ask which, and what.
     - `tripsToCome` are paid later, and by default give back what was made up for their days. If one only has to be completed, do that first.
   - Look at `skipped` deductions and what `carriedOut` moves to the next one.
3. Put right what is wrong at its source: the trip (`trips.correctPay` once it is closed), the expense, or a one-off `payAdjustments.create` with a note the driver will understand. `settlements.hold` keeps a line for next time.
   - A driver who already has the money for an expense, by bank transfer, check or cash, would be paid twice. See "Paid back already" below. Never call the expense paid by the company for it. Only where `driverReimbursements.record` may not be used, hold the line over with `settlements.hold`, and say that this has to be done again on every draft.
4. Show the person a table: driver, earnings, deductions, net. Point out the ones you doubt.
5. When they approve, `settlements.approve` with all four totals exactly as shown, and where `perDiem` isn't null its `taxFree` as `perDiemTaxFree`. `settlement-changed` means something moved since: read it again and show the new figures.
6. `settlements.pay` only records that money was sent. It doesn't send any.

## Paid back already

Where `driverReimbursements.record` may be used (an older OllieFMS doesn't have it):

1. `expenses.list` with `owedToDriver` true and `driverId`: approved, and on no approved statement. Find the ones the payment covered. One that isn't listed may be:
   - **Not reviewed yet** (`expenses.list` with `status` `submitted`): it has to be approved first, as the person decides. If the driver agreed to less than was approved, it is reviewed again at less, because each is paid back in full. Where you may not use `expenses.review`, an owner, fleet manager or dispatcher does it.
   - **On an approved statement** (`settlements.list`, `settlements.get`), so the driver gets it there too. If that isn't paid yet, say at once that it shouldn't be paid as it is. With their yes, `settlements.reopen` it, which takes that a later approved one is reopened and an open draft deleted first. Record this payment, read the statement again and approve it. If it is paid already, the driver has the money twice: tell the person. A deduction with `payAdjustments.create` takes it back, if they decide so.
   - **The driver's own cost** (`chargeTo` `driver`, usual for an owner-operator): nothing is owed for it.
   Also look in the draft and in `payAdjustments.list` for a deduction or an advance entered earlier for the same money. It has to go, or the driver loses that amount.
2. Ask what you don't know: the day, the method, the amount that was really paid, and a trace or check number for `reference`, which the driver sees. When `accounting.getBooks` shows that the company keeps its books here, ask whether to post it (`inBooks`), always out of the bank account the books' rules name: say so if the money came from elsewhere. `books-not-open` means there are none here; if you may not read them, ask the person. Left out, nothing is posted, and the books go on showing the expenses as owed. If the payment was entered there by hand, that entry is reversed first and `inBooks` sent as true, or the cost counts twice.
3. After their yes, `driverReimbursements.record` with that `amount`. If it is refused because the expenses come to something else, show the difference and look for the expense that is missing or too many. Never change the amount to make it fit.
4. One transfer for several drivers is one payment for each, with the same `reference`.

Open drafts drop these expenses at once, so read a draft again before it is approved. A payment isn't edited: `driverReimbursements.undo` with the reason, then record it again.

Pay is private. Give a driver's figures to nobody else, and don't put them in a note or a message about something else.
