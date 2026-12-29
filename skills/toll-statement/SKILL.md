---
name: toll-statement
description: "Take in a statement or file from a toll company (Bestpass, PrePass, E-ZPass), check every toll against the trucks, and make expenses of them. Use when handed one, or asked what tolls cost by plaza, truck or trip."
metadata:
  needs: "tolls.import,tolls.listCharges,tolls.book"
---

# A toll statement

A toll taken in is only detail. Money moves once tolls are booked as expenses, or put under an expense that is there.

For a question about what tolls cost, `tolls.totals` with `from`, `to` and `groupBy` is enough. It has only the tolls taken in: those typed in as one sum are in `expenses.list` with `category` `toll`.

## Before the first file

1. **The account** with the toll company: `tolls.listAccounts`. If there is none, make it (`tolls.createAccount`), and ask whose clock the files use when it isn't the company's.
2. **The transponders:** `tolls.listTags`. Without them tolls are matched by plate or unit number only. Ask which truck or trailer each one is in, and since when: don't work it out from the tolls. One that moved keeps both in `vehicles`, the old with `until`, the new with `from`. The list you send replaces the whole list.

## Take the file in

1. `tolls.previewImport` with the text of the file as `csv`, or `lines` read from a paper statement. Leave out subtotals and the balance. A payment into the account is no toll: leave it out of `lines`, and enter it with `tolls.addPayment`.
2. Hold what was read against the file: how many, `total`, the days, plazas, and above all the sign: a toll costs above zero, money back is below. Where headings weren't known, name them in `format`. If it asks whether tolls are below zero in the file, look at the file.
3. `tolls.import` with the same, and `statementNumber`, `statementOn`, `dueOn` and `amountDue` as printed. Compare `total` with `amountDue`: a balance brought forward or a payment explains a difference, a missing page does too. `known` tolls were there already and aren't added again. `differs` have another amount now, but an expense counts them: tell the person.

A file for the wrong account, or read wrong, is taken out with `tolls.undoImport`, as long as no expense counts its tolls.

## Check

`tolls.listCharges` with the `importId`, and `status`:

- `unmatched`: no vehicle is known. Mostly a transponder or plate that isn't entered: add it, and its tolls are matched by themselves. For a single one, ask which truck it was.
- `to_check`, by `flags`: `duplicate` (charged twice within ten minutes), `wrong_vehicle` (tag, plate and unit number disagree), `truck_elsewhere`, `truck_parked`. Show plaza, time, amount and why. The person says whether it is right: `tolls.updateCharge` with `review` `ok` or `disputed`, and their reason in `reviewNote`. Never decide it yourself: a toll that is `ok` can end up in an owner-operator's pay.
- With `flag` `billed_by_plate`: still owed, but dearer. The transponder in that truck may not work.

For disputed ones, offer to draft a message to the toll company: plaza, time, amount, tag, and where the truck was.

## Make expenses

1. `tolls.book` with the `importId` and `dryRun` true. Show the person the expenses it would make, their amounts, and what is `left` out and why.
2. Look at `perhapsEntered`: a toll expense entered before that may be the same money. Ask. If it is, `tolls.putUnderExpense` puts the tolls under it, when they come to its amount exactly. Say `evenIfEntered` only when the person says that those were other tolls.
3. After their yes, `tolls.book` again without `dryRun`. The expenses are submitted, and wait for review like any other.

- **Tolls a carrier takes off its statement** (the skill `carrier-statement`) are the same money. If that statement is recorded, put the tolls under the expense it made. If these are booked first, name their expenses on its line.
- Payments into a prepaid account are never expenses. `balance` in `tolls.listAccounts` is what was paid in less what was charged.
- An expense made from tolls can't be changed by hand: delete it, or void it once reviewed, put the tolls right and book again.
