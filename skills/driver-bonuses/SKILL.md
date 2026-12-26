---
name: driver-bonuses
description: "Set up driver bonuses, try the rules on past months, and go through the bonuses that wait for the office. Use for safety, performance, fuel, referral, anniversary and sign-on bonuses."
metadata:
  needs: "bonusPrograms.list,bonusAwards.review"
---

# Driver bonuses

A program says who can earn what, for which period. OllieFMS works out what it comes to, and pays nothing until the office approves it.

## Approving what waits

Do this before the pay statements are approved, so that a bonus isn't left for the next one.

1. Read `bonusAwards.review`. It looks back 3 months, 2 quarters, a year, or 100 days for events: after a missed review, or for a program that began earlier, give `from` (at most 800 days back). With many drivers the answer is too long, so ask for `fields` `["programId", "programName", "driverId", "driverName", "key", "from", "to", "status", "result.amount", "result.waiting", "award"]`, then for the whole `result` one `programId` at a time.
   Drivers who earned nothing aren't on it: `bonusPrograms.results` has them, and why, with `on` a day of the period that ended (left out, it is the one under way).
2. Show the person a table: driver, program, period, amount, and what it was for. By `status`:
   - `to_review`: worked out, theirs to approve or decline.
   - `waiting`: `waiting` in its `result` says what is missing, such as a trip not closed, a safety record without a finding or a month's measure. Have it filled in at its source. Only if it can't be, offer to pay an amount the person names, with a reason.
   - `changed`: a record changed after it was decided. Say what it came to then (`computed` in its `award`) and comes to now (`amount` in its `result`; without a `result`, what it was for is gone and it comes to nothing, while an `amount` of null only means that something is missing). They can let the decision stand (`bonusAwards.keep`) or take it back (`bonusAwards.undo`) and decide again. While an approved statement pays it, it can't be taken back: if that one isn't paid yet, `settlements.reopen` comes first. Otherwise keep it, and put a difference right with `payAdjustments.create`, a deduction only when the person says yes to exactly that. An undo tells the driver nothing, though the approval did: say so, so that somebody tells them.
3. Send what they decided with `bonusAwards.decide`, `seen` being the very amount you showed (null where none could be worked out). Declining, or paying another amount, needs a `reason` in their words: the driver reads it. An approval tells the driver at once.
4. `bonus-changed` means that a record changed since: read the list again and show the new amount before you send it.

A late stop or late paperwork the driver couldn't help is left out with `trips.excuseForBonus`, when the person says why. The driver reads that too.

## Setting one up

1. Ask what it is for, who is in it, how long a period is, and what it pays. `musts` have to be met for anything to be paid. Each of the `extras` pays by itself, at the best step reached. For a group, such as the drivers on one customer's work, name their fleet in `fleetIds`: a bonus can't be for a terminal. If they have no fleet yet, make one (`fleets.create`, `fleets.addMembers`). Unless `classifications` in `who` says otherwise, only company drivers are in it, even when `driverIds`, `fleetIds` or `payPlanIds` name others: they are left out without a word. null there means any.
2. Try it with `bonusPrograms.preview`, where it may be used, on the last few months. Show who would have earned what and the total. If it is too long, ask for `fields` `["total", "waiting", "periods.from", "periods.total", "periods.items.driverName", "periods.items.result.amount"]`. `waiting` counts bonuses left out because something is missing, so the real cost can be higher. It takes no notice of `startsOn`: a real sign-on or referral bonus is only for drivers hired that day or later, so check it against the hire dates of those it was promised to. Nothing is saved.
3. Read the rules back in plain words, with an example in dollars, and the first day. Rates by the mile are in dollars: 2 cents is 0.02.
4. When they agree, `bonusPrograms.create`. Drivers see it, `description` included, once it has begun, so it is a promise.
5. To change one, read `bonusPrograms.get` first and send all of the rules, from `next` where there are some waiting there, with the change: what is left out goes back to its default, the musts and the most it pays included. New rules count from the next period, for events from tomorrow, and before a program has begun from its first day. Drivers don't see them until then, so the office has to tell them. The length of the period never changes.

## Safety records

Accidents, roadside inspections, violations and complaints are `safetyRecords.create`. The `finding` is the company's judgement and can earn the driver a bonus or cost them one: leave it out until the person says it. Until there is one, the bonus waits. An accident counts against a driver only once it was found preventable. Never help to make a bonus depend on not reporting an injury, an accident or a defect: that can be against federal rules.

Pay is private. Tell a driver only about their own bonuses.
