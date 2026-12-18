---
'@objectstack/metadata-protocol': patch
---

fix(metadata-protocol): MySQL 8.0.13+ now builds the NULL-safe row-identity indexes of `sys_setting` and `sys_notification_preference`, and a boot logs no ERROR for them

Clause-②: no
Metadata-protocol: none

On MySQL these two boot migrations sent the SQLite/PostgreSQL statements (`DROP INDEX IF EXISTS`, `CREATE UNIQUE INDEX IF NOT EXISTS`, bare `COALESCE` key parts, an unquoted `key`). MySQL refused each one with `ER_PARSE_ERROR`, and the migration read that as "this server has no functional key parts". So every MySQL boot logged six `DATABASE_ERROR` lines and two `ERROR` lines saying the server was older than 8.0.13, even on 8.0.46. Meanwhile neither table had its one-row-per-key guarantee: two tenant-scope settings rows, or two admin-global notification defaults, could exist for the same key in one organization.

On MySQL 8.0.13 and later both indexes are now built with MySQL's own statement: one functional key part over the SHA-256 digest of the same NULL-safe key parts. This is the spelling the permission-set grant guard already uses on MySQL. Before each drop the migration checks the catalog, so a healthy boot sends nothing the server refuses. An index that already has the right definition is left as it is. The hash-shadow column the driver's previous key used is dropped once nothing indexes it.

A MySQL database that already holds duplicates is refused, as on SQLite and PostgreSQL. No row is deleted, the previous index stays, and the `ERROR` line gives the duplicate count plus a row query that MySQL can run. MySQL before 8.0.13 and MariaDB have no functional key parts, so they keep the previous index. Their line now gives that as the cause, says MySQL 8.0.13+ builds the index, and still prints the MySQL duplicate query.

Upgrade: nothing to do. The next boot on MySQL 8.0.13+ builds both indexes. If it reports duplicates, resolve them with the printed query or `os migrate duplicates`, then restart.
