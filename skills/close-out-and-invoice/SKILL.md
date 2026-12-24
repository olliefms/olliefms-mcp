---
name: close-out-and-invoice
description: "Close a delivered trip and bill its load: check times, papers and charges, then issue and send the invoice. Use when a load has delivered or for \"what can we invoice\"."
metadata:
  needs: "invoices.create|trips.complete,loads.get,loads.list,documents.list"
---

# Close out and invoice

1. **What is ready:** `attention.list` with `kind` `load_ready_to_invoice` lists the loads to bill. The kinds `load_papers_missing` and `load_rate_missing` list those held up, and by what.
2. **Times:** every delivery stop needs an actual arrival and departure (`trips.stops`). Close the trip with `trips.complete`.
3. **Papers:** `documents.list` with `loadId`. The customer's `requiredDocuments` have to be there. Open the proof of delivery (`documents.pageContent`) and check that it is this load, signed, with no shortage or damage noted.
4. **Charges:** read the load's `rateItems` and `billableExpenses`. Compare the dwell at each stop with the detention terms on the rate confirmation. Suggest detention, layover or lumper lines you can show evidence for; add them (`loads.update`) once agreed. In a `rateItems` update, give every line you want kept, with its `id`.
   Where `invoices.create` can't be used here, stop at this point and say who has to bill it: someone else in the office, or nobody in OllieFMS where the company has switched invoicing off.
5. **Invoice:** say the customer, the total and how it will be sent, and wait for a yes. Then `invoices.create` with `loadId`. An invoice number can't be used twice, and a customer with automatic sending is emailed at once. Several loads of one customer go on one invoice with `loadIds`.
6. **Send** with `invoices.send` if it wasn't sent already. A factored customer's invoices go out on a factoring schedule instead.

`documents-missing` names what is absent. `waiveDocuments` bills anyway and is recorded with its reason: only the person decides that.
