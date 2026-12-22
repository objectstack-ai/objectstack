---
"@objectstack/metadata-protocol": patch
"@objectstack/cli": patch
---

`os migrate apply` now builds three unique indexes that only a server start built before (#42938).

Clause-②: yes (widening)
Metadata-protocol: none

The indexes are on `sys_setting`, `sys_notification_preference` and `sys_metadata_activation`. If you ran `os migrate apply` as the owner of the tables and the server as a user without DDL rights, you never got them: each start printed three ERROR lines, and a second tenant-level row for one setting was accepted.

- **What to do:** run `os migrate apply` once as the owner of the tables. It builds a missing index even when nothing else has changed, so a deploy script that got `in_sync` before can get `confirmation_required` if it runs without `--yes`. That happens once, except on MySQL before 8.0.13 and MariaDB before 10.3: they cannot build the index on `sys_metadata_activation`, which stays listed on every run.
- `os migrate plan` lists the indexes before they are built.
- If rows already collide, that index is refused, no row is changed, and the plan says how many rows are in the way. `os migrate duplicates` lists them.
- When nothing is left to apply but an index is refused or could not be read, `os migrate apply --json` answers `in_sync_partial`, not `in_sync`.
- With `--json`, `os migrate apply` adds `schemaSyncIndexes` (the indexes it listed) and `builtIndexes` (the names it built).
- A server start leaves an index on SQLite alone when it already has the right definition. Before, each start dropped and rebuilt the first two.

`@objectstack/metadata-protocol` exports `resolveIndexSeamForTable`, `readRuntimeIndexStanding` and the type `RuntimeIndexStanding`, and `collectRuntimeIndexPreflight` takes an optional `migrations` list.
