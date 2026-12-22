---
'@object-ui/app-shell': patch
---

fix(app-shell): editing or copying a permission set says in the reader's language why an unenforced record scope is refused

Clause-②: no
Metadata-protocol: none

A permission set that already uses "Own and reports", "Own department" or "Department and below" cannot be published on a deployment that does not enforce those record scopes. In Setup, changing only the name of such a set, or creating a new set from it, therefore failed with the server's raw validation message.

Both dialogs now say which set uses those scopes and what to change. A refused copy also keeps the findings the server names (`issues`) on the error that `clonePermissionSet` rejects with. A refusal for any other reason reads as before.
