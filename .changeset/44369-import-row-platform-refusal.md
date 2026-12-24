---
'@objectstack/core': patch
---

fix(core): an import row shows why the platform refused it

Clause-②: no
Metadata-protocol: none

A row with an unknown, retired, wrong-dimension or missing unit code answered "The database rejected this row (a value may be invalid or already in use)." on the real import, while the dry run and the create route named the field, the value and what to write instead. The row now carries that sentence. The same holds for every refusal that declares a 4xx status and a registered error code, and for a validation message that opens with a word such as "Update": it is shown as written and no longer cut at 300 characters. Text that comes from a database driver or a remote service stays hidden as before.
