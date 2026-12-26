---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

feat(app-shell): the permission editors have a "delete their own" cell (`allowDeleteOwn`)

Clause-②: no
Metadata-protocol: none

A permission set may let people delete, by its id, a record they own. An administrator can now give that in the Console: Setup's permission-set table and Studio's permission matrix each have a column for it beside Delete.

- Ticking it also gives read, and the restore of what the person deleted themselves. Unticking it, or turning read off, takes both back.
- Under Delete or Modify All the cell is drawn ticked and closed, and a line under the table (in the matrix, the cell's own hint) says that Delete covers it. The stored key under it is kept.
- The all-objects row has no such cell, since a set may not carry the key there.
- On an installed app's set the cell is adjusted, marked and restored like any other, and the confirmation names both grants.
- The position page's "What it can do" table, a set's one-line summary, the permission preview and the package page's list of adjustments name the grant too.
