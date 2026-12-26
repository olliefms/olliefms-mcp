---
name: driver-pay-plans
description: "Change what drivers are paid: give a raise, set up a pay plan, put drivers or a fleet on one, or move a company from paying by terminal to pay plans. Shows whose pay changes first."
metadata:
  needs: "payPlans.list,payPlans.preview"
---

# Driver pay plans

A pay plan is how a group of drivers is paid: rates, pay schedule, per diem and minimum pay. Each driver is on one: their own (`payPlanId`), else their fleet's, else the company's (`isDefault`). A rate set on the driver, or on a trip, wins over the plan's. A rate the plan leaves out isn't set, while the pay schedule, per diem and minimum pay it leaves out are the company's.

`drivers.pay` says how one driver is paid now, and where each part comes from. `drivers.list` with `payPlanId` has everyone a plan pays.

## Any change

1. Read `payPlans.list`. If it is empty with `archived` any too, the company still pays by terminal: see below.
2. Settle with the person who it is for, what changes and from when:
   - Rates count for trips dispatched from now on. One already dispatched keeps its own. But a minimum in miles that names no `ratePerMile` pays its missing miles at the driver's rate of today, on every statement not yet approved. The preview doesn't show that.
   - A pay schedule counts for statements started after it.
   - Per diem and minimum pay count for everything not yet on an approved statement, days gone by included, except that a driver new to per diem by a change of plan starts it that day. So the last period's statements are approved first, above all before a driver goes to a plan without per diem: their open days would not be paid.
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

## From terminals to pay plans

An administrator decides this, once, and it can't be taken back. The first `payPlans.create` does it too, so never make a plan just to try something.

1. An import from OllieFMS v2 has to be finished: it is refused afterwards.
2. `payPlans.preview` with `fromTerminals` true. `changed` is empty for everyone, for nobody's pay changes. If it isn't, stop and show the person.
3. Say what will be different: terminals with the same pay become one plan, the main terminal's is the company's, and moving a driver to another terminal no longer changes their pay.
4. When they say yes to that, `payPlans.moveFromTerminals`. Show the plans it made, for the person may want other names, and ask for a plan for each driver in `withoutTerminal`: they have no rates but their own.
   Drivers who aren't on the company's plan now have a `payPlanId` of their own. Until it is cleared, a plan given to their fleet doesn't reach them.

Pay is private. Tell a driver only about their own.
