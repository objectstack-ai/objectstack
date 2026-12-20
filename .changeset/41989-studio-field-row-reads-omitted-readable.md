---
'@object-ui/app-shell': patch
---

fix(app-shell): a stored field rule that omits `readable` is drawn the way the server reads it

Clause-②: no
Metadata-protocol: none

A permission set's field rule saved without `readable` (for example `{ editable: false }`) grants read on the server, which applies the `FieldPermissionSchema` default to it. Studio's Access matrix drew such a rule with Read unchecked, and a click on the row wrote it back still without `readable`. Setup's permission-set editor and the permission-set preview read every rule as readable unless it spelled `readable: false`, so a rule the schema refuses (an undeclared key such as `hidden`, a bit that is not a boolean) was shown as readable although the server reads it as granting nothing.

All three now read a field rule with one shared reader that mirrors the server: a rule the schema accepts takes the schema default for a bit it omits, and a rule the schema refuses counts a bit only when it is spelled `true`. Every rule the matrix writes now carries both `readable` and `editable`. What the server grants is unchanged.
