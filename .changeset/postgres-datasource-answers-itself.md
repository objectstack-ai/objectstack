---
'@objectstack/spec': minor
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/driver-sql': patch
'@objectstack/cli': patch
---

fix(service-datasource,runtime)!: a postgres datasource answers for its whole connection

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill shows a postgres datasource without a user or relies on a `PG*` variable)

**BREAKING** A `postgres` datasource, whether declared in code or created in Setup, no longer takes a connection value from the environment of the server process (`PGUSER`, `PGPASSWORD`, `PGHOST`, `PGSSLMODE` and the other `PG*` variables, or a password file). What it leaves out is the documented default: host `localhost`, port 5432, the user's name as the database, no TLS. This holds for a connection test, a start, a refresh and the creation of a missing database.

- **No user.** The datasource is refused by name. FROM `config: { host: 'db.internal', database: 'app' }` TO `config: { host: 'db.internal', database: 'app', username: 'app' }`, or write the user in the URL: `postgresql://app@db.internal/app`.
- **No password.** The connection fails when the database asks for one, and the message says to bind a secret: the password field in Setup, or `OS_DATASOURCE_<NAME>_PASSWORD` for a datasource defined in code. A database that asks for none connects as before.
- **A default database the project declares** (`datasourceMapping` with `default: true`). A server that starts today only because `PGPASSWORD` is set stops starting. The message at that start names the datasource and what to set: `OS_DATASOURCE_<NAME>_PASSWORD` with `OS_DATASOURCE_ENV_CREDENTIALS=on` (the default of `os serve`, `os start` and `os dev`), or `OS_DATABASE_URL`. An `external.credentialsRef` on this one datasource is not read, because the secrets are stored in the database it opens: leave it out.

A database the operator names (`OS_DATABASE_URL`, `--database`) is unchanged and reads the `PG*` variables as before.

Also: a datasource with a URL and no bound secret now creates its database when the server answers that it does not exist, as one with a secret or with discrete fields does.

For hosts that compose their own boot:

- `DatasourceConnectionSpec.serverAddress` (`@objectstack/service-datasource`) says that a connection is the server's own address. A host that calls the driver factory itself for such an address sets it; without it the connection is an authored datasource's.
- `DefaultDatasourcePlugin` takes `declared`, and `createStandaloneStack` takes `databaseUrlDeclared`: the name of the declared datasource a URL was resolved from. A host that sets neither boots as before.
- In `SqlDriver`'s `connection` for `pg`, `options`, `application_name`, `client_encoding`, `replication` and `binary` given as `null` mean none. Left out, they are read as before.

<!-- adr-0087: registered postgres-datasource-answers-for-its-connection -->
