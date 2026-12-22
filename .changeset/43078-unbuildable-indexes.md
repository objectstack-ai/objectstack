---
"@objectstack/metadata-protocol": patch
"@objectstack/cli": patch
---

`os migrate` no longer lists an index as work on a server that can never build it, and a start on MySQL no longer reports an index that is in place as one it could not rebuild (#43078).

Clause-②: yes (widening)
Metadata-protocol: none

The two indexes are on `sys_setting` and `sys_notification_preference`. They need a functional key part, which MariaDB does not have and MySQL has since 8.0.13.

- **MariaDB, and MySQL before 8.0.13:** `os migrate plan` shows the two as not built, with the server's version as the reason, and `os migrate apply` does not ask for confirmation because of them. When nothing else is left, `--json` answers `in_sync_partial`. The entries in `schemaSyncIndexes` have the new `status` `unsupported`. The declared index stays, so rows with an empty `user_id` can still repeat; `os migrate duplicates` lists them.
- The ERROR line at a server start on MariaDB now gives that reason. Before, it said `Unknown column 'expression'`.
- **MySQL 8.0.13 and later:** a server that runs as a user without DDL rights no longer logs "could not rebuild" for these two at each start. The start reads the index and, when it is the right one, sends no DDL.

`@objectstack/metadata-protocol` exports `readRuntimeIndexObstacle`.
