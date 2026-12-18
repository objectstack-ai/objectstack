---
'@objectstack/core': patch
---

fix(core): a stored permission set's field row that omits `readable` now reads the field, as the spec default says

Clause-②: no
Metadata-protocol: none

`FieldPermissionSchema` defaults `readable` to `true`, but a permission set saved through the metadata door reaches the field-level-security merge as its author wrote it, unparsed. A row such as `fields: { 'deal.amount': { editable: false } }` therefore voted no read, and on a caller with no other read on that field the column was hidden on every data read and reported `readable: false` in the `fields` slot of `/auth/me/permissions`. A code-declared set that went through the schema parse was not affected.

The rows this reaches: a stored field row that is an object with only `FieldPermissionSchema` keys, which the schema accepts, and that omits `readable` (or `editable`). The one vote every field merge reads (`fieldPermissionVote`) now reads such a row as the schema parses it, so an omitted bit takes the schema's own default, taken from `FieldPermissionSchema` itself (`readable: true`, `editable: false`). Rows the schema does not accept keep the previous reading: each bit votes only when it is spelled `true`. A stored row that spells `readable: false` still hides the field; a row that omits `editable` still grants no edit. Nothing an author can write changes.
