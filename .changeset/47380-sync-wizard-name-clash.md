---
'@object-ui/app-shell': patch
'@object-ui/i18n': patch
---

fix(studio): the sync wizard marks a column name that is already taken, at the column

Clause-②: no
Metadata-protocol: none

In "Sync external data", a column named like a system field (更新时间, Owner) was refused only after "Create and start syncing", with a long English message. Step 2 now says it beside the column, in the console's language, and goes on once the name is changed. Two columns given one name are both marked the same way.
