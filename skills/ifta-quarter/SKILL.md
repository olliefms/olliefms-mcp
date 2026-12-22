---
name: ifta-quarter
description: "Prepare a quarter's IFTA fuel tax return: check miles and fuel for gaps, then produce the figures to file. Use for fuel tax, IFTA and mileage audits."
metadata:
  needs: "ifta.returns.get,ifta.distance,ifta.returns.file"
---

# IFTA quarter

1. `ifta.returns.get` for the quarter (such as `2026-Q4`) gives the draft and its problems. While `recomputing` is set the miles are still being worked out: come back later.
2. **Miles:** in `ifta.distance`, `coverage` and `estimatedMiles` show where GPS is thin. For a truck with gaps, `ifta.truckDays` names the days. Fill them with trip sheets from the driver's own records (`ifta.tripSheets.create`), never from a guess: these are audit records.
3. **Fuel:** `expenses.list` with `category` `fuel` over the quarter. Each purchase needs its state, gallons and fuel type, and a receipt. Fuel without them earns no credit.
4. **Sense check:** miles per gallon for each truck. A figure far from its usual one means missing miles or missing fuel.
5. Give the person the return (`ifta.returns.pdf` or `ifta.returns.csv`) and a list of what is still uncertain. They file it with their base state. OllieFMS doesn't.
6. Once they have, `ifta.returns.file` records the date, the confirmation number and the amount.
