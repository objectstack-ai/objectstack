---
'@objectstack/plugin-security': minor
'@objectstack/spec': patch
'@objectstack/runtime': patch
'@objectstack/metadata-protocol': patch
---

feat(security): refuse an adjustment of an app's permission set that leaves it above the agent ceiling while an AI service account holds it

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: updated here — the Setup door's published contract (`set-adjustment-door.zod.ts`, generated into `content/docs/references/security/set-adjustment-door.mdx`) lists the refusal; no `skills/**` page teaches adjusting an app's permission set that an AI service account holds, and `content/docs/ai/agents.mdx` (the agent ceiling clears View All, Modify All and the other elevated permissions from whatever sets an account is given) stays true

A save of a `permission_extension` item (the adjustment of an installed app's permission set, which Setup → Permission sets writes; a draft save, an active save, a restore) is now refused with `400 VALIDATION_FAILED` when the app's set, composed with the item's cells, carries anything above the ADR-0151 D3 agent ceiling (View All, Modify All, View All Fields, transfer, restore, purge, a system permission or an admin scope) and at least one AI service account holds the app's set, directly or through a position. It is the refusal a `permission` save of such a set already answers: one `fields[]` entry (`invalid_value`) per breaching item at its path (`objects.OBJECT.KEY`, `systemPermissions`, `adminScope`), the holding accounts in `constraint.accounts`, a message that names the accounts and the items and says to set the object's `readScope` to `'org'` with View All off, and a localized `userMessage` when the write door states the caller's locales. The Setup door (`PUT /security/permission-sets/:name/adjustment`) now states them: it hands the save the request's locale, then the workspace's, so its refusal's `userMessage` reads in the administrator's language. It asks the refusal before anything else a save does: on a save and on a `?dryRun=true` alike, before it asks for `confirmWidening` (a confirmation does not lift it) and before it installs the app's paired `.custom` package, so a dry run answers the refusal the save would, and a refused first adjustment installs no pair.

Until now such an adjustment was accepted, and the read-time clamp then cleared the breaching items for the account in silence.

`ObjectStackProtocolImplementation#writePermissionSetAdjustment` (`@objectstack/metadata-protocol`) takes an optional `judgeOnly` and answers it `published: 'judged'`, a new member of `PermissionSetAdjustmentWriteOutcome['published']`. Migration: a caller that switches over `published` exhaustively adds the `'judged'` case; a caller that never passes `judgeOnly` never receives it. A protocol that does not answer a judge-only ask with `'judged'` is treated as not supporting it: the Setup door answers `503 SERVICE_UNAVAILABLE` and goes no further, asking no confirmation and installing no pair.

Still accepted: the same adjustment of a set only people hold; an adjustment that leaves the set within the ceiling (an object's `readScope` cell set to `'org'`, its `viewAllRecords` cell `false`); restoring every cell to the app's, which deletes the row. The set is judged as composed, so a breaching cell the app ships is refused too until the adjustment turns it off. Permission-set changes a package upgrade brings do not pass through this door and stay on the read-time clamp. A set people and AI service accounts hold alike is refused the same way: give the people a separate set, or remove the account's assignment, then save.

<!-- adr-0087: not-required (already-registered permission-agent-held-ceiling-save-refused) the unreleased entry is extended in this diff to name the permission_extension door beside the permission door -->
