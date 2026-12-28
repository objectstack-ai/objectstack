---
'@objectstack/plugin-security': patch
---

fix(plugin-security): the access explanation answers what the edit answers for an external member with a row rule

Clause-②: no
Metadata-protocol: none

On an object whose records have an owner and whose `sharingModel` is `public_read_write`, an external member who holds a row rule (`operation: 'select'`) may edit the records the rule matches, also those they do not own. `/api/v1/security/explain`, asked about such an edit with a record id, answered `record.visible: false`, so a page that shows Edit by that answer hid it.

It now answers `true`, as the edit does. No access changes: what an external member can read, edit or delete is the same as before, and so is every other answer about an edit or a delete.
