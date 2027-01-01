---
'@objectstack/plugin-sharing': patch
'@objectstack/spec': patch
---

fix(plugin-sharing): deleting a business unit that is still somebody's primary unit says so

Clause-②: no
Metadata-protocol: none

- Deleting such a unit was refused with `403 PERMISSION_DENIED` and a sentence about a field of `sys_user` that cannot be edited. It is still refused, now with `409 DELETE_RESTRICTED` (`dependentObject: 'sys_user'`), in the reader's language: how many people have it as their primary unit, and that they have to be moved first or the unit switched off.
- The answer gives the number only to a caller who can read every one of those people, and up to five names where the caller can read the names too.
- A system delete is judged as before.
- `@objectstack/spec`: the operation messages have three new keys, which a translation can override: `errors.unit_delete_primary_people`, `errors.unit_delete_primary_people_named` and `errors.unit_delete_primary_people_opaque`.
