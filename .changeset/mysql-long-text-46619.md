---
"@objectstack/cli": patch
"@objectstack/driver-sql": patch
"@objectstack/driver-turso": patch
"@objectstack/metadata-core": patch
"@objectstack/plugin-audit": patch
---

Clause-②: yes (widening) — a new `widen_text_to_longtext` drift op
Metadata-protocol: none

On MySQL, a metadata item larger than 64 KB can be saved, and a record with more than 64 KB of values keeps its activity entry.

`sys_metadata.metadata`, `sys_metadata_history.metadata` and `sys_activity.metadata` were `TEXT` columns there. The save was refused, and the activity entry was lost while the record itself was stored. They are `LONGTEXT` now. So is any text field of an app that declares a `maxLength` above 16383 characters, the most a MySQL `TEXT` column is sure to hold. A text field with no `maxLength` is still `TEXT`. PostgreSQL and SQLite do not change. A TypeScript migration from `os generate migration` asks for the same `LONGTEXT` column; the `--format sql` output is for PostgreSQL and does not change.

On an existing MySQL database, run `os migrate apply`. `os migrate plan` lists the columns as `widen_text_to_longtext`, and `os dev` widens them when it starts. No stored value changes. MySQL rewrites each table and holds back writes to it until that is done, so choose a quiet moment if `sys_activity` is large. Activity entries that were already lost are not restored.
