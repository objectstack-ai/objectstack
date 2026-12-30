---
"@objectstack/plugin-hono-server": patch
"@objectstack/verify": patch
"@object-ui/core": patch
---

An administrator who may not use a field is no longer offered it as an empty box

Clause-②: no
Metadata-protocol: none

A person who may open Setup or Studio, and who lacks the capability a field asks for (`requiredPermissions`), was offered that field as an empty input on every record form, and as an empty column and line elsewhere. A save of it was refused. `GET /api/v1/auth/me/permissions` now answers `{ "readable": false, "editable": false }` for such a field, and for every field computed from it, so forms, lists and record pages leave them out, as they do for any member. The verdict is the one that masks the served object definition. Anyone who is not served the whole definition is told no new field name, and a field row of a permission set no longer reads as open where the field's own capability closes it. A holder of the capability, and an app without the security plugin, are answered as before.

In `@objectstack/verify` and `@object-ui/core` only a source comment about this answer is corrected.
