---
'@objectstack/runtime': patch
'@objectstack/cli': patch
---

fix(runtime,cli)!: the database a command names is the one it works on, also when the project declares a default datasource

Clause-②: yes (narrowing)
Metadata-protocol: none

On a project whose `datasourceMapping` has a `default: true` rule, `--database`, `--database-url`, `OS_DATABASE_URL`, `DATABASE_URL` and `TURSO_DATABASE_URL` decided which database a command named in its output, while the tables, the records and `os migrate apply --allow-destructive` went to the declared datasource. They now go to the database the command names. This is what the drivers guide already said. `os dev --fresh` likewise keeps its objects in its temporary database.

- **Only the default is replaced.** An object placed by its own `datasource`, or by a rule with `namespace`, `package` or `objectPattern`, stays in that datasource.
- **The boot says which database it took**: one warning that names the declared datasource it replaced.
- **A command stops before it writes** when the mapping places every object by name in other databases (`objectPattern: '*'`), because the named database would hold none of them.
- `createStandaloneStack` takes a new optional `databaseUrlFromProject: true`, for a host that passes on a URL it resolved from the project itself. Without it a `databaseUrl` is an operator's choice.

**BREAKING** for a deployment that sets a database URL **and** declares a default datasource. Its records are in the declared datasource today, and after the upgrade the same command opens the database the URL names, which can look empty. Nothing is moved or deleted.

FROM: `OS_DATABASE_URL=postgres://db/other os start` with `datasourceMapping: [{ default: true, datasource: 'main' }]` works on `main`.
TO: the same command works on `other`.

Before you upgrade, decide which database is the right one:

- To stay on the declared datasource, name that datasource's own database in the URL; the default rule then stays as it is, and the datasource connects from its own declaration. If its declared `url` has no password, the password in the named URL is not used: set `OS_DATASOURCE_<NAME>_PASSWORD` as well, and for the `os migrate` commands also `OS_DATASOURCE_ENV_CREDENTIALS=on`. For `os serve` in production with a config that brings its own plugins this is the way, because that boot is refused without `OS_DATABASE_URL`. Everywhere else you can also name no database: unset `OS_DATABASE_URL`, `DATABASE_URL` and `TURSO_DATABASE_URL` (look in `.env` files too, and some hosts set `DATABASE_URL` themselves), and drop `--database`, `--database-url`, `--fresh` and a host's `databaseUrl`.
- To move to the database the URL names, remove the `default: true` rule, and copy the records first if you need them there.
- With a rule `objectPattern: '*'` and a URL that names another database, the command now stops. Name the declared database in the URL, or remove the URL or the rule.

<!-- adr-0087: not-required (no-migration-prescription) no schema key, accepted value or stored row changes: `datasourceMapping` is authored and read as before, and what moves is which database an operator's own URL selects; which of the two databases is the right one is the operator's decision, and no metadata migration can make it -->
