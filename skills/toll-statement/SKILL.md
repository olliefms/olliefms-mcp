---
name: toll-statement
description: "Take in a statement or file from a toll company (Bestpass, PrePass, E-ZPass), check every toll against the trucks, and make expenses of them. Use when handed one, or asked what tolls cost by plaza, truck or trip."
metadata:
  needs: "tolls.import,tolls.listCharges,tolls.book"
---

# A toll statement

A toll taken in is only detail. It counts as a cost once it is booked as an expense and that is approved. Putting tolls under an expense that is there only breaks it down.

For a question about what tolls cost, `tolls.totals` with `from`, `to` and `groupBy` is enough. The cost is `tolls` and `fees` together, disputed ones too. It has only the tolls taken in, not those typed in as one sum. Don't add `expenses.list` with `category` `toll` to it: that has the expenses made of these same tolls as well. One was typed in only if `tolls.listCharges` with its `expenseId` finds nothing.

## Before the first file

1. **The account** with the toll company: `tolls.listAccounts`. If there is none, make it (`tolls.createAccount`), and ask whose clock the files use when it isn't the company's.
2. **The transponders:** `tolls.listTags`. Without them tolls are matched by plate or unit number only. Ask which truck or trailer each one is in, and since when: don't work it out from the tolls. One that moved keeps both in `vehicles`, the old with `until`, the new with `from`. The list you send replaces the whole list.

## Take the file in

1. **Keep the statement,** if you have the file: `documents.create` or `add_document`, with type `other`. Its id goes in `documentId` below. Never link it to a driver's expense, for it shows other drivers' tolls.
2. `tolls.previewImport` with the text of the file as `csv`, or `lines` read from a paper statement.
   - Send a file as it is, never shortened or from memory. Split one that is too long between two days, never within one, with the headings on each part, and check that the parts add up to the whole.
   - In `lines` leave out subtotals and the balance. `occurredAt` has the offset of the plaza's own clock, such as `-05:00`, not `Z`; without a printed time give only `occurredOn`.
   - A payment into the account is no toll. In a `csv` it is found by itself (`payments`): don't enter it again. From a paper, leave it out of `lines` and enter it with `tolls.addPayment`.
3. Hold what was read against the file: how many, `total`, the days, plazas, and above all the sign: a toll costs above zero, money back is below. Where headings weren't known, name them in `format`. If it asks whether tolls are below zero in the file, look at the file.
4. `tolls.import` with the same, and `statementNumber`, `statementOn`, `dueOn` and `amountDue` as printed. Compare `total` with `amountDue`: a balance brought forward or a payment explains a difference, a missing page does too. `known` tolls were there already and aren't added again. `differs` have another amount now, but an expense counts them: tell the person.

A file for the wrong account, or read wrong, is taken out with `tolls.undoImport`, as long as no expense counts its tolls.

## Check

`tolls.listCharges` with the `accountId`, all pages of it (`nextCursor`), and `status`:

- `unmatched`: no vehicle is known. Mostly a transponder that isn't entered: add it, and its tolls are matched by themselves. After a plate, a unit number, a trip or who drove was put right, call `tolls.match` with the `accountId`. For a single one, ask which truck it was.
- `to_check`, by `flags`: `duplicate` (charged twice within ten minutes), `wrong_vehicle` (tag, plate and unit number disagree), `truck_elsewhere`, `truck_parked`. Show plaza, time, amount and why. The person says whether it is right: `tolls.updateCharge` with `review` `ok` or `disputed`, and their reason in `reviewNote`. If it was another truck, send its `truckId` instead: `ok` would book it to the one the tag names. Never decide it yourself: a toll that is `ok` can end up in an owner-operator's pay.
- With `flag` `billed_by_plate`: still owed, but dearer. The transponder in that truck may not work.

For disputed ones, offer to draft a message to the toll company: plaza, time, amount, tag, and where the truck was.

## Make expenses

1. `tolls.book` with the `accountId` and `dryRun` true. Not by `importId`: that leaves behind tolls of earlier files settled since, and money back that waited for a toll to come off (`credits`). Show the person the expenses it would make, their amounts, and what is `left` out and why.
2. Look at `perhapsEntered`: a toll expense entered before that may be the same money. Ask.
   - The same money: `tolls.putUnderExpense` with the `chargeIds` of every group in the dry run that names this expense, all in one call: one sum entered for a month can cover several trips, and an expense takes tolls only once. (An older OllieFMS gives no ids there: take them from `tolls.listCharges` with `status` `open`.) They have to come to its amount exactly, with none disputed or still to check, and the expense may have no tolls under it yet and not be paid by the driver. If the sums differ, look among those `left`, and for money back that belongs to another trip. Otherwise don't force it: leave the tolls, and tell the person by how much. While any are left like that, a call for the whole account is refused: book the others narrowed by `tripId`, or `truckId` and days, never with `evenIfEntered` to get past it. They may want the old expense deleted, or voided once reviewed, and the tolls booked instead.
   - Other tolls: `evenIfEntered`, only on the person's word. It holds for all that the call books, so settle those that are the same money first, and narrow it to that `tripId`, or `truckId` and days.
3. After their yes, `tolls.book` again, with the very same filters but without `dryRun`, and with that dry run's `amount` as `expectedAmount` (an older OllieFMS doesn't take it). It is refused if the tolls come to another amount by now: do the dry run again and show what is different. A narrowed call needs a dry run of its own. So does any call after a toll, transponder, plate or trip was changed, or tolls were put under an expense, even if the amount is the same: they may now be another driver's. The expenses are submitted, and wait for review like any other.

- **Tolls a carrier takes off its statement** (the skill `carrier-statement`) are the same money. Simplest is to record that statement first, and put the tolls under the expense it made. Expenses booked here first can be named on its line only once they are reviewed, and when they come to no more than the line.
- Payments into a prepaid account are never expenses. `balance` in `tolls.listAccounts` is what was paid in less what was charged.
- An expense made from tolls can't be changed by hand: delete it, or void it once reviewed, put the tolls right and book again.
