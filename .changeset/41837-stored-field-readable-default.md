---
'@objectstack/core': patch
---

fix(core): a stored permission set's field row that omits `readable` now reads the field, as the spec default says

Clause-②: no
Metadata-protocol: none

`FieldPermissionSchema` defaults `readable` to `true`, but a permission set saved through the metadata door reaches the field-level-security merge as its author wrote it, unparsed. A row such as `fields: { 'deal.amount': { editable: false } }` therefore voted no read, and on a caller with no other read on that field the column was hidden on every data read and reported `readable: false` in the `fields` slot of `/auth/me/permissions`. A code-declared set that went through the schema parse was not affected.

The one vote every field merge reads (`fieldPermissionVote`) now reads an omitted bit as the schema's own default, taken from `FieldPermissionSchema` itself (`readable: true`, `editable: false`), and a spelled bit only when it is `true`. A stored row that spells `readable: false` still hides the field; a row that omits `editable` still grants no edit. Nothing an author can write changes.
