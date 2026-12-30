---
'@objectstack/cli': patch
---

fix(cli): `os migrate plan`, `os migrate apply`, `os dev` and `os start` name the declared default datasource, not a local file

A project can declare its default datasource by `host`, `port`, `database` and
`username`, with no `url`. All its objects are then in that server, and only the
package registry's table, `sys_packages`, is in the local SQLite file. The four
commands named the file, and `os migrate apply --allow-destructive` dropped
columns in PostgreSQL under that name. They now name the server's host and
database, and the local file beside it with what it holds. Nothing moves: every
table stays in the database it was in.

For a reader of `os migrate plan --json` and `os migrate apply --json`, on this
setup only:

- `database` holds the server, such as `db.internal:5432/crm`, where it held the
  path of the local file;
- `databaseSource` is `{ "kind": "config-datasource", "datasource": NAME }`,
  where it was `{ "kind": "default" }`;
- one more entry of `composition.notes` names the local file.

The question `os migrate apply` asks before it writes names the database, or
databases, the listed changes go to. The notice `os start` prints in production
no longer calls the local file the database, and says which database
`OS_DATABASE_URL` has to name, or, under a rule for `objectPattern: '*'`, that
the rule has to become `default: true` first; the Console's deployment notice no longer says
that the business data is that file.

A default declared by `url` or by a SQLite `filename`, and a database named by
`--database`, `--database-url` or `OS_DATABASE_URL`, answer as before.

Clause-②: no
Metadata-protocol: none
