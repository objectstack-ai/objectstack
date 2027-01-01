---
'@objectstack/driver-sql': patch
'@objectstack/driver-turso': patch
'@objectstack/objectql': patch
---

fix(driver-sql): on SQLite, a server started with `OS_SKIP_SCHEMA_SYNC=1` writes the activity timeline

Clause-②: yes
Metadata-protocol: none

- On SQLite the activity timeline (`sys_activity`) is one table per day behind a read-only view. A start that skips the schema sync did not look for those tables, so each new entry was refused with `cannot modify sys_activity because it is a view` and lost, until the hourly lifecycle sweep first ran. Changing or deleting an entry failed the same way. The start now finds the existing tables and writes to the newest one. It still creates and alters nothing; the lifecycle sweep creates the table of the current day, as before. When the tables or the view are missing, the start says so in the log and goes on.
- When the server was down for longer than the 14 days the timeline keeps, the sweep drops the table such a start wrote to. It now moves the new entries to the current table first.
- `SqlDriver` has a new method, `adoptRotationShards(objects)`, which the engine calls on such a start. It reads the SQLite catalog once per object that declares `lifecycle.storage`, and does nothing on PostgreSQL, MySQL and a remote Turso database.
