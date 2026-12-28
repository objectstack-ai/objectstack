---
"@object-ui/core": patch
"@object-ui/app-shell": patch
"@object-ui/plugin-view": patch
---

fix(ui): Undo, Restore and Empty are not offered where the object's required permission refuses them

Clause-②: yes (widening)
Metadata-protocol: none

An object can ask for an extra system permission before its records are changed or deleted (`requiredPermissions`). A person who manages the recycle bin, or holds Modify All, but lacks that permission was still shown buttons that ended in "permission denied". Now the console reads the operations the server serves that person on the object:

- **Undo** on the message after a delete, and **Restore** on Setup's Recycle bin page, show only where a restore is served. The page's overview decides it per record, by the record's own object.
- **Empty** shows only where emptying is served.

Nothing changes for an object that asks for no extra permission, and the server's own checks are as they were.

`@object-ui/core` exports the one answer every delete host reads: `recycleBinRestoreOf`, and `canRestoreOwnDeletes` under it. `object-view` had a copy of its own and now reads this one. Nothing to migrate.
