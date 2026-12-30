---
'@objectstack/cli': patch
---

fix(cli): the commands over the platform's own tables connect the default datasource the project declares, and no longer stop on "Datasource … is not registered"

A project can declare its default database in the config: a datasource, and a
`datasourceMapping` rule with `default: true` for it. On such a project these
commands ended with exit 1 before they read anything, whether the datasource
was declared by `host` and `port`, by `url` or by a SQLite `filename`:

- `os plugin trust add`, `list` and `revoke`, `os storage orphans`,
  `os secret orphans`, `os secret rewrap` and `os user set-password`;
- `os migrate` with `account-issuer`, `activity-changed-fields`,
  `comment-parent-pair`, `comment-participants`, `comment-reactions`,
  `list-preferences`, `meta --stored`, `packageless-overlays`, `protocol`,
  `record-depth`, `recorded-by`, `resume`, `security-catalog-overlays`,
  `stored-forms`, `stored-references` and `stored-references bind`.

They now connect that datasource, and read and write the database the rows are
in. `os db orphans`, which answered that there was nothing to clean without
reading that database, reads it too.

If the declared default does not connect, the command stops with the error that
`os serve` gives, and names `OS_DATABASE_URL` as the way round. Another declared
datasource is opened only where a rule keeps a platform table in it, and one
that is down is a warning.

Not repaired here: the `--apply` runs that change stored metadata in one
transaction (`meta --stored`, `protocol`, `packageless-overlays`,
`security-catalog-overlays`, `recorded-by`) are still refused on a declared
default datasource, and the stored rows stay as they are. Where it is declared
by `host` and `port`, set `OS_DATABASE_URL` to that same database for the run.

19.0.0 has the same fault. There `OS_DATABASE_URL` does not get round it,
because the rule of the config wins over the variable in that release.

Clause-②: no
Metadata-protocol: none
