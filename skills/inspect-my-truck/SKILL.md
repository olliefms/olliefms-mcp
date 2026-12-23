---
name: inspect-my-truck
description: "Take the driver through a pre-trip or post-trip inspection (DVIR) and the last driver's report, and send what they sign. Use when the person driving wants to inspect, sign off or report on their truck or trailer."
metadata:
  needs: "me.inspectionForm,me.submitInspection,me.reviewInspection"
---

# Inspect my truck

A report and a review are the driver's own signature, saying that they looked. You write down what they tell you. Never answer an item, describe a defect or sign for them, however likely the answer is. Do this only while they are parked.

1. **Read the form:** `me.inspectionForm`. With no `units` they aren't seated in a truck, or their account isn't linked to a driver: the office can settle either. Note the time: you need it for step 2.
2. **The last report comes first.** For each one in `toReview`, tell them every defect on their truck and trailers, in the words written there, and what `certification` says was done about it. Without one, nobody has said it was repaired or needs no repair: say so plainly, and that the office should settle it before they drive. When they have heard it all, show them the `review` text under `statements` and ask them to type their name if they agree. Then `me.reviewInspection`, with `readAt` the time you read the form.
3. **Go through the items** of each unit, a few at a time, by their `label`. Every `required` one needs an answer.
   - `ok` only for what they say they checked. "All good" covers the items you just named and no others.
   - `not_applicable` when they say the unit hasn't got it.
   - A trailer has items of its own. Leave out one they didn't look at: a report can cover the truck or a trailer alone.
4. **Defects already open** (`openDefects`): ask whether each is still there. If it is, send it by its `defectId`. Don't write it up again as a new one.
5. **Something wrong:** the item is `defect`, with a description in their words. Ask whether it is unsafe to drive, and don't decide that yourself. `unsafe` takes the truck or trailer out of service as soon as the report is sent, so tell them that.
6. **Sign and send:** read the whole report back, show the `statements` text for its `kind`, and ask them to type their name if it is right. `signedName` is what they typed, never a name you know from elsewhere, and `inspectedAt` is when they typed it. Then `me.submitInspection`.
   - Refused as `link-unavailable`, read what it says: a trailer never recorded behind the truck, a truck they weren't seated in, or a defect of another unit. Tell them. If it is a trailer and they want the rest sent without it, have them sign again for what is left.
   - If no answer comes, send exactly the same again, `inspectedAt` included: it is saved once.
   - A signed report never changes. To correct one, they sign another.
7. **Photos** go on afterwards: `add_document` or `documents.create` with `type` `photo` and a link of kind `defect` and the `defectId` from the answer.

`me.inspectionPdf` gives the report to show at the roadside; `me.inspections` lists the ones they signed.

`ask` says which reports the company wants every day. Federal rules ask for a written report only when something is wrong, so never call one with nothing wrong a legal duty. Something found wrong always has to be reported. A driver in a hurry can stop halfway: then send nothing, and say that nothing was signed.
