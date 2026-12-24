---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol)!: an app's own form is the one every read answers, beside a stored form of the name that belongs to no app

Clause-②: yes (narrowing)
Metadata-protocol: none
Skills-docs: none (no skill under `skills/**` says which form a read answers beside a stored one)

<!-- adr-0087: not-required (no-migration-prescription) no schema key, accepted value or metadata type changes, and no stored row is rewritten: what changes is which of two existing bodies a read answers -->

An installed app ships a `form`, and the environment also stores a form of that name that is bound to no package. The app's own form is the one in force, as it already is for an app, a page, a dataset, a book and a mapping (ADR-0131 D6). Now every metadata read answers it: the read naming the app, the read naming no app, the read the runtime executes from, the layered read and the list. It does not matter whether the app came in the booted artifact or was installed on the running server, and a restart changes nothing. When no installed app ships the form any more, the stored form is the environment's own again.

**BREAKING** for a caller that reads such a form by naming an app that does not ship it:

- FROM `GET /api/v1/meta/form/NAME?package=OTHER_APP` answering `200` with the stored form, on a server with an environment, TO `409 RESOURCE_CONFLICT`, as a server without an environment already answers. The fix is to name the app that ships the form, or no app.
- After an app that ships the form is uninstalled on the running server, a read naming an app that does not ship it can answer `409 RESOURCE_CONFLICT` (another app still ships the form) or `404 RESOURCE_NOT_FOUND` (none does), where it answered `200` with another app's form or the stored one.

A disabled app's form still answers `404`.

Public form addresses follow one rule (ADR-0159 D6): a stored body of the name that withdraws a form closes its public address, whichever body the metadata reads answer. These stored bodies do:

- a form that keeps its link with a switch off, whatever package it is bound to;
- a form that stands in place of the app's own (bound to no package, or to the app itself) and would not itself answer at the app's address: it has no public link, its link has no switch on or names another address, its `expiresAt` has passed or is no date, it names no `object`, or its object takes no anonymous submission on the deployment's tenancy posture.

Both `GET /api/v1/forms/SLUG` and the submission to it then answer `404 FORM_NOT_FOUND`. A withdrawal closes the name in every app: where two apps open one form name at two addresses, a stored form that opens only one of them closes both. A form under another name is a different form and closes nothing. To open the app's form, delete the stored one: `DELETE /api/v1/meta/form/NAME`, with `?package=PACKAGE` where it is bound to a package.

After the upgrade, open each public form address you rely on once. An address that answers `404` is closed by a stored form of the same name: delete that stored form, and the app's form answers again.

The rule is read by the two doors alone, through the protocol's `getMetaItemsPerPackage`: asked for `form` with no `packageId`, it also lists the stored forms that close a name. Asked with a `packageId`, it lists that package's items alone, as before.
