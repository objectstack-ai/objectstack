---
'@objectstack/plugin-audit': patch
'@objectstack/objectql': patch
---

fix(audit): on MySQL the audit seal lock belongs to one database, not to every database on the server

Clause-②: yes (widening)
Metadata-protocol: none

A sealer pass and an `os migrate audit-key-material`, `audit-mail-bodies`, `audit-metadata-bodies` or `audit-side-copies` run with `--apply` take one lock, so that no pass seals a row a run rewrites. On MySQL that lock was a `GET_LOCK` name with no database in it, and MySQL lock names are server-wide: while one application's run held it, the sealer of another application on the same MySQL server skipped every pass, and a run there waited ten minutes and refused.

The MySQL lock name now carries a digest of the database's name (`objectstack:audit-seal:` and 32 hex digits). Two databases on one server seal and rewrite at the same time; a pass and a run on one database still exclude each other. The refusal prints the name of the lock it waited for. A MySQL datasource whose connection names no database can no longer take the lock, and the error says so. On Postgres nothing changes: an advisory lock belongs to one database already, and its key is the same.

**Upgrading on MySQL, this once.** A version before this change takes the old lock name, so a process of the old version and one of the new version do not exclude each other. That matters only while an `os migrate audit-* --apply` run is going: do not start one unless the CLI and every server that runs against the database are on one version, and let a run that has started finish before you change the version of a server or of the CLI. The schema-migration lock changed its MySQL name in the same way: there, do not let an old process start or run `os migrate apply` while a new one does. Going back to the older version is the same case, for both locks. Once every process on the database runs one version, nothing more is needed. Postgres, SQLite and Turso need nothing.

`tryDatabaseSessionLock` takes the option that does this, `perDatabase`, as `acquireDatabaseSessionLock` already did, and `databaseSessionLockMysqlName` is exported so an operator tool can compute a lock's name. A caller that passes nothing new sees no change. This is a widening of the published `DatabaseSessionLockRunOptions` type.
