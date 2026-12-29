---
name: company-results
description: "Say how the company did over some days: trips, miles, on time, revenue and spending, by truck and customer, beside the days before. Use for \"how did we do\", a weekly or monthly summary, or idle trucks."
metadata:
  needs: "performance.get"
---

# How the company did

1. Settle the days. Left out, `performance.get` takes the last 28 whole days, up to yesterday. For a week, a month or a quarter send its first day as `from` and its last as `to`. A period that isn't over yet looks worse than a whole one, so say so when you give one.
2. Read `performance.get`. With many trucks the answer is long: ask for `fields` `["timeZone", "current", "previous"]` first, and for `trucks`, `customers` or `series` when they are wanted.
   - `previous` is the same number of days just before. That isn't last month: February's 28 days are put beside January 4 to 31. To compare calendar months, or with last year, read those days by themselves and use `current` of both.
   - `every` is how many days each part of `series` has, at most 100 parts. Only the first part can be shorter: don't call that one a slow week.
3. Work out from the totals, never from averages of the parts or the trucks:
   - on time: `onTime` out of `of`, pickups and deliveries apart. Where `of` is 0, nothing had a booked time: say that, not 0%.
   - empty miles: `emptyMiles` out of loaded and empty together.
   - revenue a mile, if asked for: the revenue `total` by all miles. Trips and loads are counted each by its own day, so it is an estimate. For a proper one read `accounting.profitAndLoss`.
4. Say what is missing beside the figure it touches: `loadsWithoutRevenue` loads have no revenue entered, and `tripsWithoutMiles` trips lack their miles. The true figures are likely higher. Offer to find them, for they can be put right at once.
5. Report the few figures that matter, each with the change, and what moved most. Name trucks with no trips, but not as a fault: the figures don't say why, such as a repair or a driver on leave. A trip still under way isn't in them.

## What it can't say

- **Not profit.** Revenue is what the delivered loads bring in, invoiced or not. Spending is approved expenses only, and driver pay isn't in it. Never take one from the other and call it profit: for that, read `accounting.profitAndLoss`, where it may be used. The two won't agree on revenue either, as the books go by invoices.
- **A group of figures that isn't there** (`work`, `revenue`, `spending`, `trucks`, `customers`) is one this person may not see, or one the company has switched off. It isn't zero.
- **Not by driver, lane or fleet.** Don't judge a driver by the figures of a truck.
- `customers` has the ten with the most revenue, not all of them.

If it is refused as too much to add up, ask for fewer days, and don't send the same again.
