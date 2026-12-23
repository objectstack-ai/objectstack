---
'@objectstack/metadata-protocol': patch
'@objectstack/cli': patch
---

fix(metadata-protocol): MariaDB refuses a second organization-wide row for one setting or notification preference

Clause-②: yes (widening)
Metadata-protocol: none

On MariaDB nothing stopped two `sys_setting` rows for one organization-wide or platform-wide setting, or two `sys_notification_preference` rows for one default that applies to every user, and which of the two applied was unspecified. The declared unique index does not cover rows with an empty `user_id`, and MariaDB cannot build the tighter index the other databases use.

MariaDB 10.3 and later now get a second unique index on each table, over the rows with no `user_id`: `uniq_sys_setting_userless` and `uniq_sys_notification_preference_userless`. The declared index stays as it is. They are built after schema sync, by a serving boot or by `os migrate apply`, and `os migrate plan` lists them under those names.

A database that already holds such duplicates keeps every row. The index is then not built, and the server log says how many rows collide and gives a query that lists them; `os migrate duplicates` lists them too. Delete the rows that should not apply, then run `os migrate apply` or restart.

MySQL before 8.0.13 and MariaDB before 10.3 can build neither form and still report that at startup.

New export from `@objectstack/metadata-protocol`: `readRuntimeIndexForm(exec, table, client)` answers the index a server gets on a table when it is not the one the preflight describes, and `undefined` otherwise. `os migrate plan` reads it.
