---
name: driver-pay-plans
description: "Change what drivers are paid: a raise, a weekly guarantee or minimum, per diem, or separate pay for a group such as one dedicated account. Use it instead of setting pay on a terminal."
metadata:
  needs: "payPlans.list,payPlans.preview"
---

# Driver pay plans

**Pay is no longer set on terminals.** If you learned to do it that way, that has changed:

- A **terminal** is a place: where drivers are based.
- A **fleet** is a group of drivers, trucks and trailers that run together, such as those on one customer's dedicated work.
- A **pay plan** is how a group of drivers is paid: rates, pay schedule, per diem and minimum pay.

So to pay a group its own way, give it a fleet with a pay plan. Never add or change a terminal for that.

Each driver is on one plan: their own (`payPlanId`), else their fleet's, else the company's (`isDefault`). A rate set on the driver, or on a trip, wins over the plan's. A rate the plan leaves out isn't set, while the pay schedule, per diem and minimum pay it leaves out are the company's.

`drivers.pay` says how one driver is paid now, and where each part comes from. `drivers.list` with `payPlanId` has everyone a plan pays.

## Any change

1. Read `payPlans.list`. If it is empty with `archived` any too, the company still pays by terminal. New rates, a pay schedule or per diem for everybody based at one can still be set there. A minimum can't. For that, or other pay for some of them, suggest pay plans and see "From terminals to pay plans" below. If the person doesn't want to move, a driver can have rates and terms of their own (`drivers.update` with `payRates`, `drivers.perDiem.put`, `drivers.minimumPay.put`).
2. Settle with the person who it is for, what changes and from when:
   - Rates count for trips dispatched from now on. One already dispatched keeps its own. But a minimum in miles that names no `ratePerMile` pays its missing miles at the driver's rate of today, on every statement not yet approved. The preview doesn't show that.
   - A pay schedule counts for statements started after it.
   - Per diem and minimum pay count for everything not yet on an approved statement, days gone by included, except that a driver new to per diem by a change of plan starts it that day. So the last period's statements are approved first, above all before a driver goes to a plan without per diem: their open days would not be paid.
   - Bonuses not decided yet go by the fleet, plan and pay schedule of now. Before a driver leaves a fleet or plan that a bonus program names, or a pay schedule changes, have the bonuses up to then approved (`bonusAwards.review`), or they are lost or counted anew. The period under way can't be approved yet, so the change is best made just after one ends: otherwise the bonus for it is lost or cut, and the person should know.
3. Try it with `payPlans.preview`, which saves nothing. It takes one change at a time: `driverIds` or a `fleetId` with a `payPlanId`, or a `planId` with its new terms. To move one driver to another fleet, try `driverIds` with that fleet's `payPlanId` (null where it has none): `fleetId` would change the whole fleet.
   For a fleet or the company's plan, read `drivers.list` too: whoever has a `payPlanId` of their own stays on that, and the preview only counts them in `unchanged`. Name them to the person. To have them follow the fleet or the company, theirs is cleared as well.
4. Show the person a table of every driver whose `changed` isn't empty: what they have before and after, in dollars. Point out anyone who would earn less or lose a rate, and anyone the person didn't mention. Drivers should hear of lower pay before it starts, and in many states in writing.
5. When they agree, make that very change:
   - a raise, another pay schedule or the company's plan: `payPlans.update`
   - drivers or a fleet on another plan: `drivers.update` or `fleets.update` with `payPlanId`. null goes back to the fleet's or the company's.
   - per diem or minimum pay: `payPlans.perDiem.put` or `payPlans.minimumPay.put`. Both replace the terms, so read them first.
6. Read `drivers.pay` of one of them again, and say what it is now.

A rate by the mile is in dollars: 55 cents is 0.55. One driver's own rate is `drivers.update` with `payRates`, not a plan of their own.

## A new plan

`payPlans.create`, with `copyFrom` when it is like another one: everything not given comes along, per diem and minimum pay included. Leave `isDefault` out: then nobody is on it until they are put on it, and it can be read back to the person first. A plan no longer used is archived, once its drivers and fleets are on another.

## A group with its own pay: an example

The drivers on one dedicated account are to be guaranteed $1,750 a week, with a safety bonus on top. The company has pay plans.

1. Read `drivers.pay` of each: the plan they are on, and which rates or terms are their own. Those win over any plan.
2. `payPlans.create` with a name such as "Dedicated", `isDefault` left out, and `copyFrom` the plan they are on, so that the rest stays as it is. Check that its `paySchedule`, or the company's where it has none, is weekly. If they are on different plans, ask which to start from: the others' rates, per diem or minimum change with it.
3. Settle when the guarantee begins. It counts for pay periods that begin on `startsOn` or later. Left out, that is today, but where the plan it was copied from or the company has a minimum already, it is that one's day, and the new amount then counts on every statement not yet approved. To cover the period under way, send its first day, at most 35 days back.
4. Read `payPlans.minimumPay.get` of the new plan, then `payPlans.minimumPay.put`: `basis` pay, `amount` 1750, `per` week, and every field of `own` that is to stay. Nobody is on the plan yet. By default a bonus is paid on top of it (`countsBonuses` false).
5. `payPlans.preview` with their `driverIds` and the new `payPlanId`. Show the person:
   - each driver before and after, and anyone whose minimum doesn't become 1750. A company driver with minimum terms of their own keeps those until they are taken away (`drivers.minimumPay.delete`), if the person wants that. An owner-operator has one only by terms of their own.
   - who would leave another fleet. A bonus program for that fleet, or for the plan they leave, no longer counts them (`bonusPrograms.list`), not even for weeks gone by that nobody has approved: those come first.
   - that the last period's statements are best approved first: what is on none yet is paid by the new plan.
6. When they agree, `fleets.create` with the new `payPlanId`, then `fleets.addMembers`. Give a fleet they already have the plan (`fleets.update`) only if nobody else is in it: it would change the others' pay too.
7. Whoever has a `payPlanId` of their own isn't reached by the fleet's: once they are in the fleet, clear it with `drivers.update`, `payPlanId` null. After a move from terminals that is most of those who weren't at the main one.
8. Read `drivers.pay` of each again. `chosenBy` is `fleet`, and `minimumPay` is as in the preview.
9. The bonus is a program with the fleet in `fleetIds`, and `period` `pay_period` to pay it by the week: see the skill `driver-bonuses`.

## From terminals to pay plans

An administrator decides this, once, and it can't be taken back. The first `payPlans.create` does it too, so never make a plan just to try something.

1. An import from OllieFMS v2 has to be finished: it is refused afterwards.
2. `payPlans.preview` with `fromTerminals` true. `changed` is empty for everyone, for nobody's pay changes. If it isn't, stop and show the person.
3. Say what will be different: terminals with the same pay become one plan, the main terminal's is the company's, and moving a driver to another terminal no longer changes their pay.
4. When they say yes to that, `payPlans.moveFromTerminals`. Show the plans it made, for the person may want other names, and ask for a plan for each driver in `withoutTerminal`: they have no rates but their own.
   Drivers who aren't on the company's plan now have a `payPlanId` of their own. Until it is cleared, a plan given to their fleet doesn't reach them.

Pay is private. Tell a driver only about their own.
