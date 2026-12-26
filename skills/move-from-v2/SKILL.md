---
name: move-from-v2
description: "Move a company's records from OllieFMS v2 (the older `ollie` server) into this OllieFMS. Use when asked how to migrate, import or bring over loads, trips, drivers, pay and papers from v2, or to do it."
metadata:
  needs: "loads.create|v2Import.get"
---

# Move from OllieFMS v2

The records are sent by a program, `olliefms-v2-export`, run on a computer that can read v2's data folder. It isn't done through these tools, and never by entering records one by one. You can run it if you have a command line there. Otherwise go through the steps with whoever does.

The import needs the permission `company:import`. Only owners hold it, and a program that a person signs in with isn't given it, so yours most likely isn't either, even when that person is an owner. A service account made for the move has it instead (step 2).

## Before

- The company here has to be empty: no loads, customers, drivers, facilities or the like. Accounts for people may exist, and help: a v2 person is matched to one by email address. Built-in accounting must not have been opened, and there must be no pay plans (`payPlans.list`): v2's pay goes on terminals, and is moved to pay plans after the import. Don't clear records away to make room: tell the owner.
- v2 is only read, and stays as it was. A trial run saves nothing here, so rehearse while v2 is in use.
- The four choices in step 4 are the owner's. Say so at the start: they take the most time.

## Steps

1. **Export.** For a rehearsal, copy v2's data folder and export the copy. If v2 has to be stopped for it, ask the owner when, and start it again right after. With Node 24:

   ```sh
   git clone https://github.com/olliefms/olliefms-server && cd olliefms-server/packages/v2-export && npm ci
   npm start -- --db <v2 data>/lancedb --files <v2 data>/blobs --copy-files --out ~/v2-export
   ```

   The folder holds all of the company's records and files, so keep it private.
2. **An owner makes the service account.** You can't do this for them. In the OllieFMS app: Settings, Integrations, Add integration. Name it "Move from v2", and give it `company:import` and nothing else. The app shows an ID and a secret, once. If `company:import` isn't in the list, they sign out and in once. If the page says that integrations are managed by an identity provider, the account is made there: the guide below says how. If the app refuses, whoever runs the server can make it there: `olliefms idp service-account create --name "Move from v2" --scope company:import --allow-privileged`.

   Whoever has that secret can replace the company's records. Ask the owner to set it as `OLLIEFMS_CLIENT_SECRET`, and the ID as `OLLIEFMS_CLIENT_ID`, where the program runs. Don't ask for it in the conversation, or repeat it.

   If you are the one who runs the program, have them put both in a file that only they can read, such as `~/.olliefms-move` (two lines, `OLLIEFMS_CLIENT_ID=...` and `OLLIEFMS_CLIENT_SECRET=...`, then `chmod 600`). Load it in the same command as each `npm start` below, and never print it: `set -a; . ~/.olliefms-move; set +a; npm start -- ...`.
3. **Send it and try it,** from the same folder. The address is this OllieFMS's own, with no path:

   ```sh
   npm start -- send ~/v2-export --to https://<this OllieFMS> --report v2-report.txt
   ```

   After a break, run it again: it goes on where it stopped. It ends with a trial run and prints its id. Nothing is imported yet.
4. **Go through the report with the owner.** Compare the counts with v2, and show them everything under "Look at these" and what was imported "not as v2 had them", such as a paper that a driver can now open. Show them the trips still to be paid that come out at another amount here, and why: those are checked again before a statement is approved. They decide:
   - **Which old driver pay is still owed.** v2 often holds years of trips never marked as paid. `--pay-from` takes a date, `all` or `none`: from that day on, unsettled pay is still to be paid, and what is older counts as settled. It goes by the day a trip ended or an expense was made, that day included: paid through Friday means Saturday's date. Say what is at stake, how many and how much, and never choose it yourself: a wrong one pays drivers twice, or not at all.
   - **Loads never marked as billed.** They will ask to be invoiced here. Those that were billed get marked in v2 first.
   - **Customers spelled several ways.** `--customer-map <file>` joins them: a CSV of `name in v2,name to use`.
   - **Files that won't come across,** such as Word files. Where one is the only copy, save it as a PDF and upload it to v2.

   `--terms-days <n>` sets payment terms for the imported invoices, 0 when left out. Change v2 or the options, export again (into a new folder) if v2 changed, and send again, until the owner is content.
5. **The real move.** Ask the pay question again, and whether loads were billed since: a date from a rehearsal is out of date once drivers were paid. When the owner says that it is time, and everybody who uses v2 knows, stop v2 for good, export once more into a new folder, send with the choices they made, and show them that last report. Import only when the owner says yes to it. Nobody should work in OllieFMS while it runs:

   ```sh
   npm start -- import --to https://<this OllieFMS> --trial <trial id> --report v2-report.txt
   ```

   It imports exactly what that trial run showed, or nothing. Nobody is notified. It can't be undone, only replaced by another import (`--replace`) while nothing was added here since. Never use `--discard-changes` without the owner's word: it gives up what people changed here in the meantime.

   It runs on the server, for up to 30 minutes, even if this command is cut off. Then run the same command again. "A run is under way" means wait. "Records were imported since that trial run" means that it worked: don't send, try or replace anything, and look at the records instead.
6. **After it.** Check a few invoices, statements and trips against v2 before anybody starts working here: after the first new record, the import can't be replaced any more. Have the owner check each terminal's pay rules, which were set to pay as v2 did and hold for new trips too. Open the accounting books, or move to pay plans (`payPlans.moveFromTerminals`), only after all that. Then `npm start -- discard --to https://<this OllieFMS>` deletes the export from the server; the imported papers stay. Have the owner delete the service account and the file with its secret. Once they are sure, the export folders, any copy of v2's data, the reports and the customer list go too. Keep v2's own data. Nobody's password came across: the report lists the people who still need an account. Each driver's record has to be linked to their account before they see their trips.

`read_guide` has a chapter on this for programs that make the calls themselves. The whole guide, with every option, what to check afterwards and what each refusal means: https://github.com/olliefms/olliefms-server/blob/main/docs/operations/v2-migration.md

If you were signed in as that service account, `v2Import.get` shows what has arrived and the runs, and `v2Import.getReport` a run's report. A long one doesn't fit: read the file that `--report` wrote.

When the program stops with a 404:

- "is --to an OllieFMS server?": the address is wrong.
- "the server said no (404)" from `send`: this OllieFMS is too old for this, as it is when `company:import` doesn't exist in step 2. Whoever runs it has to upgrade it.
- The same from `import`: that trial run or its export is gone. Send again.
