---
'@objectstack/plugin-sharing': patch
---

fix(plugin-sharing): a sharing rule saved through the `/data` door (the Setup sharing-rule form) is refused when its `user` recipient names no user the rule could share with

Clause-②: no (narrowing)
Metadata-protocol: none

<!-- adr-0087: not-required (no-migration-prescription) a rule whose user recipient resolves to no user was already inert and is refused by defineRule; existing rows are untouched and remain editable, so there is nothing for an upgrader to migrate -->

Who sees it: an administrator saving a sharing rule in Setup, or any caller of `POST`/`PATCH /api/v1/data/sys_sharing_rule`.

- **Before:** a rule whose `user` recipient named no user (or, on a multi-organization deployment, no member of the rule's organization) was stored. It granted no one access, and the form said it saved.
- **Now:** the insert, and an update that moves a rule onto such a recipient, answer `400 VALIDATION_FAILED` under `recipient_id`, with the sentence `POST /api/v1/sharing/rules` already answered for the same recipient. Nothing is stored. An id that does not exist and a user of another organization get the same answer.
- An update that keeps the stored recipient is not judged, so a rule whose user has since left can still be switched off or edited. System writes are not judged.
