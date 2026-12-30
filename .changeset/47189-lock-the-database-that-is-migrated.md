---
'@objectstack/objectql': patch
'@objectstack/runtime': patch
'@objectstack/service-datasource': patch
'@objectstack/cli': patch
---

fix(cli,objectql,runtime): two migrations at once wait for each other on the database the project declares

Two `os migrate apply` runs, or two servers that start together, take turns on
one PostgreSQL or MySQL database. That turn was taken on the database the boot
opened first. Where the project declares its default datasource by host and port,
that is a local SQLite file, so nobody waited for anybody: one `os migrate apply`
stopped on `relation … already exists`, and on a fresh database both servers
stopped.

- `os migrate apply` now takes its turn on every database it can change, in one
  fixed order, and lets go of all of them when one stays busy.
- A server that starts takes it on every database its objects are in, and creates
  the tables of the declared default datasource inside its turn.
- `acquireSchemaMigrationLock` accepts `also`, the other databases of a run.
  `connectDeclared` accepts `syncObjects: false`, which leaves the tables to the
  caller. Both are optional, and calls without them do what they did.

**`OS_SKIP_SCHEMA_SYNC=1` now also holds for a declared default datasource.** The
server created its tables there although the flag says that it creates none.
Measured on an empty PostgreSQL 16 database: before, 101 tables and a running
server; now, no table, and the server stops, as it always did for a database
named in `OS_DATABASE_URL`. If you set this flag, run `os migrate apply` before
you start the new version.

Clause-②: yes (widening)
Metadata-protocol: none
