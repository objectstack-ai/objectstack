---
'@objectstack/metadata-protocol': patch
'@objectstack/driver-sql': patch
---

fix(metadata-protocol): `os migrate` names the right index on MariaDB, and lists no index the server cannot build

Clause-②: no
Metadata-protocol: none

- On MariaDB 10.3 and later, `os migrate duplicates` now reports duplicate organization-wide settings and notification defaults under the index they block, `uniq_sys_setting_userless` and `uniq_sys_notification_preference_userless`, with its key and row scope. It named the declared index before, which those rows do not block. The rows and counts are the same.
- `os migrate plan` no longer lists the index on `sys_metadata_activation` as work on MySQL before 8.0.13 and MariaDB before 10.3, which cannot build it. It says so on the index's line, as it already does for the other two tables.
- On TiDB, the plan and the server log name TiDB as the reason an index is not built, instead of an old MySQL version.
- On MariaDB with `ANSI_QUOTES` in `sql_mode`, JSON columns are no longer listed as column type changes.
- Two index definitions that differ only inside a string literal no longer compare as equal. No index the platform ships has such a literal.
