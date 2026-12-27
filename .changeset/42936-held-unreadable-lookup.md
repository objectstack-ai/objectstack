---
'@object-ui/fields': patch
---

fix(fields): a lookup or person field that holds a record the user cannot read no longer looks empty. The field reads "Restricted record" with a lock, as a list cell does, or names the record as unavailable when its read failed. The user can clear or replace the value, and a required field that was cleared fails its check.

Clause-②: no
Metadata-protocol: none
