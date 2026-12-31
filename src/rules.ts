import type { Operation, Risk, Schema } from "./operations.js";

// What an operation's last word says it does. Anything here reaches people outside, moves money, changes who has
// access, or takes something away, so a host should ask before each one. A record that only grows, such as a check
// call or a note, is a plain change.
const LASTING =
  /^(delete|remove|void|cancel|archive|revoke|disable|enable|suspend|disconnect|clear(?!BankItems)|purge|pay|refund|send|submit|file|fund|close(?!Checklist)|approve|reconcile|signOut|setRoles|setScopes|setPassword|issueLink|rotateSecret|ping|test)/i;
const LASTING_IDS = new Set([
  // Issuing takes a number for good.
  "invoices.create",
  "accounting.openBooks",
  "accounting.createExport",
  "compliance.certificates.request",
  "customers.createStatement",
  "idp.users.create",
  // Who hears about a load, a customer or the company, from then on.
  "brand.update",
  "tracking.contactCreate",
  "tracking.customerUpdate",
  "tracking.linkCreate",
  "tracking.linkUpdate",
  "tracking.update",
  "tracking.webhookUpdate",
  // A tablet's way in, and what every tablet, or a truck's, may see and send.
  "devices.createPairingCode",
  "devices.enrol",
  // How the app looks to everybody in the company. A theme takes the place of the last one, whose files are gone.
  "brand.themeSet",
  "settings.chrome.update",
  // Which day the whole company's work falls on, past work included.
  "settings.timeZone.put",
  // What the whole company can do, and what it is still reminded of.
  "settings.features.update",
  "settings.truckTablets.update",
  "trucks.updateTabletSettings",
  // A driver's word that they know of a change. It can't be taken back, and nobody asks them again.
  "me.confirmTrip",
  "trips.confirmFor",
  // A driver's signature, and the carrier's certification on the reports that name the defect.
  "me.reviewInspection",
  "maintenance.complete",
  // What a driver is paid tax-free for, and the record the tax office asks for.
  "drivers.daysAway.correct",
  // What every driver is paid, and with acceptTaxRisk the company's word that it takes that risk.
  "settings.perDiem.put",
  "terminals.perDiem.put",
  "drivers.perDiem.put",
  "payPlans.perDiem.put",
  "settings.minimumPay.put",
  "drivers.minimumPay.put",
  "payPlans.minimumPay.put",
  // What a whole group is paid. The company's first plan also ends paying by terminal, for good.
  "payPlans.create",
  "payPlans.update",
  "payPlans.moveFromTerminals",
  // The same by another way, with payPlanId, or the pay settings a terminal shares with its plan.
  "fleets.update",
  "terminals.update",
  // A promise to drivers, and what is paid on it.
  "bonusPrograms.create",
  "bonusPrograms.update",
  "bonusAwards.decide",
  "bonusAwards.undo",
  "bonusAwards.keep",
  // A payment, approved expenses and what a load still owes, all at once.
  "carrierStatements.record",
  // Whether a driver is still owed money: the next statement leaves it out, or pays it.
  "driverReimbursements.record",
  "driverReimbursements.undo",
  // Takes a carrier's permits and insurance from every truck on it, or shows drivers the pay in it.
  "leases.update",
  // All of a company's records at once. It can't be undone.
  "v2Import.import",
  "webhooks.retryDelivery",
  "webhooks.update",
  "instance.tenants.create",
  "instance.tenants.inviteOwner",
  "modules.connect",
  "tracking.linkSend",
  "tracking.linkRevoke",
  "tracking.webhookDelete",
  "tracking.loadWebhookDelete",
  "tracking.contactArchive",
  "trips.correctPay",
  "users.deleteCredential",
  "webhooks.adminDisable",
]);
// These use DELETE to put something back.
const RESTORES = /^(reinstate|reopen|undispatch|resume|unsuppress)$/;
// These ask a question with a POST.
const ASKS = new Set([
  "accounting.previewBankImport",
  "bonusPrograms.preview",
  "carrierStatements.preview",
  "tolls.previewImport",
  "hos.plan",
  "payments.match",
  "payPlans.preview",
]);

export function riskOf(id: string, method: string): Risk {
  if (method === "get" || ASKS.has(id)) return "read";
  const verb = id.split(".").pop() ?? id;
  if (RESTORES.test(verb)) return "change";
  return method === "delete" || LASTING.test(verb) || LASTING_IDS.has(id) ? "lasting" : "change";
}

// A tenant's own keys and passwords. What an agent reads or writes stays in its conversation, and often on
// somebody else's computer, so a secret does not belong there.
const SECRET_IDS = new Set([
  // The code is as good as the tablet's secret, to whoever types it in first.
  "devices.createPairingCode",
  "devices.enrol",
  "devices.rotateSecret",
  "idp.clients.create",
  "idp.clients.rotateSecret",
  "idp.users.issueLink",
  "idp.users.setPassword",
  // Its link makes whoever opens it first the owner of a company.
  "instance.tenants.inviteOwner",
  "modules.settings.put",
  "tracking.webhookCreate",
  "tracking.webhookRotate",
  "webhooks.create",
  "webhooks.rotateSecret",
]);
const takesSecret = (input: Schema) =>
  Object.keys(input.properties ?? {}).some((name) => /^(password|secret|clientSecret)$/.test(name));
// A newer server may hand out a kind of secret not listed above. Its own words say so.
const givesSecret = (operation: Operation) =>
  operation.risk !== "read" &&
  (operation.answerFields.some((name) => /^(secret|clientSecret|password)$/.test(name)) ||
    /holds a secret|response is a secret|shown in this response only/i.test(operation.description));

/** Why an operation is not offered at all, or null when it is. */
export function forbiddenHere(operation: Operation, options: { credentials: boolean }): string | null {
  const { id } = operation;
  if (id.startsWith("push.")) return "It is for a browser's own push notifications.";
  // The server refuses it from anyone else, whatever they may do.
  if (/^For a truck device\./.test(operation.description)) return "It is for the tablet in a truck.";
  // The whole company in a few files. A link to one would let whoever holds it take everything, and reading is often
  // let through unasked. Nor is it asked for at sign-in (sign-in.ts).
  if (id.startsWith("export."))
    return "It is everything the company has on record, which should not pass through an agent. An owner can get it themselves in the OllieFMS app, under Settings, Export data, or on the page it shows when the account is closed.";
  // The first step to deleting a whole company, and what holds it off. Reopening one does too (aboutDeletion).
  if (/^instance\.tenants\.\w*deletion$/i.test(id))
    return "Whether and when a company's records are deleted is for the server's operator to settle, without an agent.";
  // It writes into the company's own history which member of staff looked, and why: a person's word.
  if (id === "instance.tenants.supportLook")
    return "A look at how a company is set up is recorded for that company with the name of the person who took it, so a member of the server's staff does it themselves.";
  // Whoever sets this decides who gets in as almost anyone in the company, and an agent may be talked into it.
  if (/^idp\.companySignIn\.(?!get$)/.test(id))
    return "Where a company's people sign in is for an administrator to settle, without an agent: whoever runs that sign-in server can sign in as almost any of them. The administrator does it themselves; the steps are at https://github.com/olliefms/olliefms-server/blob/main/docs/operations/company-sign-in.md. idp.companySignIn.get says how it is set now.";
  // Hashes of every piece, and the pieces: a program's work.
  if (id === "v2Import.start" || id === "v2Import.sendPart")
    return "The export is sent by the program that made it, olliefms-v2-export. The skill move-from-v2 has the steps.";
  // Where this server keeps its links to files (files.ts).
  if (id.startsWith("agentLinks.")) return "This server uses it for the links to files it hands out.";
  if (id === "system.actions") return "It describes this API to programs.";
  // A person can be made without a password, and sent a link to choose one from the app. With a
  // sign-in server of the company's own they need neither (SOMEBODYS_WORD in tools.ts).
  if (id === "idp.users.create" && !options.credentials) {
    delete operation.input.properties?.password;
    return null;
  }
  // Left out, the server takes it that the driver saw every repair certified up to the moment they signed.
  if (id === "me.reviewInspection" && operation.input.properties?.readAt)
    operation.input.required = [...(operation.input.required ?? []), "readAt"];
  if (!options.credentials && (SECRET_IDS.has(id) || takesSecret(operation.input) || givesSecret(operation)))
    return "It takes or gives out a password or a secret, which should not pass through an agent's conversation. Do it in the OllieFMS app.";
  return null;
}
