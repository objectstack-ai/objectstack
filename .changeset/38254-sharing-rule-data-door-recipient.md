---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule saved through the `/data` door (the Setup sharing-rule form) is refused when its `user` recipient names no user the rule could share with

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a rule whose user recipient resolves to no user was already inert and is refused by defineRule; existing rows are untouched and remain editable, so there is nothing for an upgrader to migrate -->

Who sees it: an administrator saving a sharing rule in Setup, and any non-system write of `sys_sharing_rule` through the engine: `POST`/`PATCH /api/v1/data/sys_sharing_rule`, an import, a batch insert, a predicate update, or a user-context automation.

- **Before:** a rule whose `user` recipient named no user (or, on a multi-organization deployment, no member of the rule's organization) was stored. It granted no one access, and the form said it saved.
- **Now:** the insert, and an update that moves a rule onto such a recipient, answer `400 VALIDATION_FAILED` with one `fields` entry under `recipient_id`, with the sentence `POST /api/v1/sharing/rules` already answered for the same recipient. Nothing is stored. An id that does not exist and a user of another organization get the same answer. The write is judged in the organization it leaves the rule in: an `organization_id` the write supplies, else the stored rule's, else the caller's active organization (the Setup form posts none).
- An update that keeps the stored recipient is not judged, so a rule whose user has since left can still be switched off or edited. System writes are not judged.

**BREAKING** for a caller that writes a `sys_sharing_rule` row outside the system context naming a `user` recipient id that does not exist or, on a multi-organization deployment, a user outside the rule's organization: it answered 2xx and stored a rule that granted nothing; it answers 400 `VALIDATION_FAILED` and stores nothing.
The fix for a caller: send the id of an existing user, on a multi-organization deployment a member of the rule's organization.
