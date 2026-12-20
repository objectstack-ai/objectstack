---
'@objectstack/driver-sql': patch
'@objectstack/cli': patch
'@objectstack/driver-turso': patch
---

feat(driver-sql): `os migrate plan` lists MySQL and MariaDB tables that still compare text loosely, with the statement that converts each

Clause-②: yes (widening)
Metadata-protocol: none

`@objectstack/driver-sql` publishes two additions, and an author writes nothing new: the barrel now exports `detectTextCollationDriftEntries`, so the CLI reads `sys_packages` through the same reader the driver uses for object tables, and the exported `DriftOp` union gains the report-only member `convert_text_collation`.

On MySQL and MariaDB, tables created before exact text comparison shipped keep a collation that ignores case, accents and trailing spaces, while tables created since compare text exactly. `os migrate plan` now lists each such table as a `convert_text_collation` change, together with the one `ALTER TABLE` statement that converts it. That covers the object tables and the package registry's `sys_packages`. An artifact-pinned boot lists the same tables as "schema change not applied" and still starts.

ObjectStack never runs that statement: not at boot and not through `os migrate apply`, which reports the change as not applied. To convert a table, take a backup and run the shown statement against the database yourself. The stored values and the indexes stay as they are, and a later plan no longer lists the table. A table with a foreign key on one of its text columns is listed as BLOCKED and names the key: drop the key, convert both tables, then add it back. The steps are in the ObjectQL query syntax page, under "Converting an existing MySQL or MariaDB table".

Not changed: PostgreSQL, SQLite and Turso report nothing new. A MySQL-family database that is not `utf8mb4`, or a server that does not have the exact collation, reports nothing either, because tables created there keep the default too. New `sys_packages` tables are still created at the database default.
