---
'@objectstack/cli': patch
---

fix(cli): the `os migrate` data commands and `os audit verify` name the declared default database they read and change, not a local file

A project can declare its default datasource by `host`, `port`, `database` and
`username`, with no `url`. All its objects are then in that server. `os migrate
blank-single-values --apply` and the commands like it rewrote records in that
server and printed the path of a local SQLite file as the database. They now
name the server, such as `db.internal:5432/crm`, in the `Database:` line and in
`database` under `--json`. Nothing else changes: each command reads and writes
the rows it did before.

The commands: `os audit verify`, and `os migrate` with `audit-key-material`,
`audit-mail-bodies`, `audit-metadata-bodies`, `audit-side-copies`,
`blank-multi-values`, `blank-single-values`, `files-to-references`,
`option-codes`, `owning-companies`, `recompute-base-quantities`,
`recompute-home-amounts`, `record-currency-codes`, `stored-expressions`,
`summary-nulls`, `text-scalars`, `unit-codes` and `value-shapes`.

The local file has a line of its own, `Local database file:`, where a
`datasourceMapping` rule keeps an object of the deployment in it, and in
`os migrate files-to-references`, whose column step works on it.

A default declared by `url` or by a SQLite `filename`, and a database named by
`--database-url` or `OS_DATABASE_URL`, answer as before.

Clause-②: no
Metadata-protocol: none
