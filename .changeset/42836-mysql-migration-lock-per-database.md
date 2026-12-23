---
'@objectstack/objectql': patch
---

fix(objectql): on MySQL the schema-migration lock belongs to one database, not to every database on the server

Clause-②: yes (widening)
Metadata-protocol: none

A server boot and `os migrate apply` take one lock before they change the schema, so that two of them never migrate one database at once. On MySQL that lock was a `GET_LOCK` name with no database in it, and MySQL lock names are server-wide: while one application migrated, another application on the same MySQL server waited 60 seconds and then refused to start with "another schema migration still held the migration lock".

The MySQL lock name now carries a digest of the database's name (`objectstack:schema-migrate:` and 32 hex digits, 59 characters, inside MySQL's 64). Two databases on one server migrate at the same time, and two boots on one database still wait for each other. The refusal prints the name of the lock it waited for, so it can be found in `performance_schema.metadata_locks`. On Postgres nothing changes: an advisory lock belongs to one database already, and its key is the same.

**Upgrading on MySQL, this once.** An earlier version still takes the old lock name, so an old and a new process do not wait for each other. Stop every process of the old version before you start the new one, or let one process do the migration (`os migrate apply`, or a job with `OS_MIGRATE_AND_EXIT=1`) while no other starts. After this upgrade a rolling restart is safe again, because every process on one database takes the same lock. Postgres and SQLite need nothing.

`acquireDatabaseSessionLock` gains the option that does this, `perDatabase`, and hands `refuse` the name the lock was asked for by. A caller that passes neither sees no change. This is a widening of the published `DatabaseSessionLockWait` type.
