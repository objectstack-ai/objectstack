---
'@objectstack/driver-sql': patch
---

fix(driver-sql): a row can be created in an imported PostgreSQL, MySQL or SQLite table whose key is a uuid or a number the database makes

Clause-②: no
Metadata-protocol: none

A row written to a writable external table without an `id` was given the platform's own id, a short text. A PostgreSQL `uuid`, `serial` or identity key, a MySQL `AUTO_INCREMENT` key and a SQLite `INTEGER PRIMARY KEY` each refuse it, so no row could be created there. SQL Server and Oracle were fixed earlier (#42787); these three now follow the same rule.

- **A uuid key gets a uuid.** On PostgreSQL, a domain over `uuid` included.
- **A key the database makes is left to it.** The create answers the number the row really has. On MySQL a batch into such a table goes one row per statement, inside one transaction, because MySQL answers one generated key per statement.
- **An upsert without an `id` follows the same rule.** Matched on another field, it merges into the stored row and keeps that row's key. With nothing to match on, it inserts, and a number the database hands out twice is refused instead of overwriting the row that has it.

A text key keeps the platform's id, and so does every table the platform makes: neither is written differently, and the platform's own tables are not looked up. For an external table, the driver reads the key column's type from the database's catalog once, the first time a row arrives without an `id`.

Upsert on SQL Server and Oracle is refused for every table, whatever its key, as before.
