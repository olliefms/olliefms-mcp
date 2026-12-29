---
name: collect-receivables
description: "Work through overdue invoices: who owes what, how old it is, what was promised, and the next step with each customer. Use for collections, aging and short pays."
metadata:
  needs: "receivables.aging,invoices.list,invoices.addCollectionNote"
---

# Collect receivables

1. `receivables.aging` shows each customer by age. Start with the oldest money, then the largest.
2. For each customer, `customers.account` gives the open invoices, credit not yet applied and how fast they usually pay. Someone a few days past their usual pace is not the same as someone who has stopped paying.
3. Read earlier calls (`invoices.collectionNotes`) before suggesting another. A broken promise changes the tone.
4. Look for our own causes first: an invoice that failed to arrive (`invoices.deliveries`), a missing paper, a payment recorded but not applied (`payments.list` with `unapplied`).
   For a carrier the company is leased to, what is owed usually comes with its next statement: see the skill `carrier-statement`.
5. Draft a short message for each: invoice numbers, their own load numbers, amounts, days overdue, and one clear ask. Show it before it goes anywhere.
6. Record what was said with `invoices.addCollectionNote`, with `promisedOn` and `followUpOn` so it comes back by itself.

`customers.createStatement` with `send` emails the customer a statement: ask first. Writing an amount off is the person's decision.
