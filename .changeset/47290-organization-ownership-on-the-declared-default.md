---
'@objectstack/cli': patch
---

fix(cli): `os migrate organization-ownership` runs on the default datasource the project declares

The command read and wrote the database the boot opens first. Where the project
declares its default datasource in the config, the records are not reached that
way:

- Declared by `host` and `port`, the command read the local SQLite file. It
  ended with `plan_refused` (`not-an-objectstack-database`), or planned that file
  if an earlier setup had left tables in it.
- Declared by `url` or by a SQLite `filename`, the plan was right and `--apply`
  ended with `apply_failed`: the datasource was not registered.

The plan, `--apply` and the marker that lets the server start now all go to the
declared database, and the output names it. If it does not connect, the command
exits 1 and writes nothing; the local file is not used in its place. If a
`datasourceMapping` rule keeps one of the ceremony's tables in another database
than a default declared by `host` and `port`, the command refuses and names the
table.

On every setup it also refuses when `sys_migration`, `sys_metadata` or
`sys_organization` is kept in another database than the one it works on. Before,
such a run failed at the first write to that table.

With a database named by `--database-url` or `OS_DATABASE_URL`, or with no
datasource declared, the command works on the same database as before. `--apply`
now also prints which one, and the question about the backup names it.

Clause-②: no
Metadata-protocol: none
