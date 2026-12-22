---
name: month-end-close
description: "Close a month in the books: post what is missing, reconcile the bank, check the statements and close. Use for month end and bookkeeping reviews."
metadata:
  needs: "accounting.trialBalance,accounting.close,accounting.balanceSheet"
---

# Month-end close

1. `accounting.trialBalance` at the month's last day. `notPosted` counts records not in the books yet. `accounting.getBooks` says which and why: some only wait their turn, others need an account rule. `accounting.closeChecklist` lists what else stands in the way of closing.
2. Finish the month's sources: delivered loads not invoiced, expenses still waiting for review, driver statements not approved, bills not entered.
3. For each bank account, import the statement, match its lines and reconcile to the closing balance the bank gives. Don't force a difference into an adjustment: find it.
4. Compare the profit and loss and the balance sheet with the month before. Explain any line that moved a lot. Look for a negative balance where there shouldn't be one.
5. Give the person the figures and what is still open. Closing stops anyone changing that month, so wait for a yes, then `accounting.close` with `through` the month's last day.

You are preparing the books, not giving tax or audit advice. Say so when a question turns into that.
