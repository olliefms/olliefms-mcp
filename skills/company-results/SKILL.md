---
name: company-results
description: "Say how the company did over some days: trips, miles and on time (also by truck), revenue (also by customer) and spending, beside the days before. Use for \"how did we do\", a weekly or monthly summary, or idle trucks."
metadata:
  needs: "performance.get"
---

# How the company did

1. Settle the days. Left out, `performance.get` takes the last 28 whole days, up to yesterday. For a week, a month or a quarter send its first day as `from` and its last as `to`. For one that isn't over yet, send only `from`: it then ends yesterday, and a `to` after today is refused. Say that it isn't over, for it looks worse than a whole one.
2. Read `performance.get`. With many trucks the answer is long: ask for `fields` `["timeZone", "current", "previous"]` first, and for `trucks`, `customers` or `series` when they are wanted.
   - `previous` is the same number of days just before. That isn't last month: February's 28 days are put beside January 4 to 31. To compare calendar months, or with last year, read those days by themselves and use `current` of both.
   - `every` is how many days each part of `series` has, at most 100 parts. Only the first part can be shorter: don't call that one a slow week.
3. Work out from the totals, never from averages of the parts or the trucks:
   - on time: `onTime` out of `of`, pickups and deliveries apart. `of` counts arrivals at stops with a booked time. Where it is 0, none is on record: say that, not 0%. A stop within its grace is on time. Stops whose arrival and departure are the very same moment are left out, as many moved from v2 are. If the figure looks far too low, see which customers' stops are late: where the person says that their appointments are loose, offer an `arrivalGraceMinutes` for that customer (`customers.update`), which puts past days right too. It can also raise drivers' bonuses not decided yet: say so. Offer it for what is true, not to better the figure.
   - empty miles: `emptyMiles` out of loaded and empty together.
   - revenue a mile, if asked for: the revenue `total` by all miles. Trips and loads are counted each by its own day, and `loads` also has administrative loads and trucks ordered and not used, so call it an estimate, and don't say that so many loads were delivered.
4. Say what is missing beside the figure it touches: `loadsWithoutRevenue` loads have no revenue entered, and `tripsWithoutMiles` trips lack their miles. The true totals are likely higher. But with miles missing, revenue a mile looks better than it is, and the share of empty miles can be off either way. Offer to find them. `attention.list` has the trips of the last half year whose miles can still be entered (`trip_miles_missing`). It can have fewer than the count, or none: once an approved pay statement counts a trip, its miles stay as they are. Expenses still waiting for review aren't in the spending, and this answer doesn't count them: before you call lower spending good news, look for them (`expenses.list` with `status` `submitted`, where it may be used).
5. Report the few figures that matter, each with the change, and what moved most. A truck with no `trips` isn't always idle: a trip counts once it is delivered. Look at its `pickups` and `deliveries`, and at `trips.list`, before you call it idle. Then say so without blame, as the figures don't say why.

## What it can't say

- **Not profit.** Revenue is what the delivered loads bring in, invoiced or not. Spending is approved expenses only, and driver pay isn't in it. Never take one from the other and call it profit: for that, read `accounting.profitAndLoss`, where it may be used, with the same `from` and `to`. Give it as profit only for months closed in the books. Before that, driver pay and revenue not on a statement or invoice yet are missing from it, so the profit of last week would be wrong: say so. The two won't agree on revenue either, as the books go by invoices.
- **A group of figures that isn't there** (`work`, `revenue`, `spending`, `trucks`, `customers`) is one this person may not see, or one the company has switched off. It isn't zero.
- **`trucks` has no revenue or spending, `customers` no trips or on time**, and both are for the days asked for only. What a truck brings in is in `accounting.profitAndLoss` with `groupBy` `truck`, with the same care.
- **Not by driver, lane or fleet.** Don't judge a driver by the figures of a truck.
- `customers` has the ten with the most revenue, not all of them.

If it is refused as too much to add up, ask for fewer days, and don't send the same again.
