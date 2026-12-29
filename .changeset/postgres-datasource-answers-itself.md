---
'@objectstack/spec': minor
'@objectstack/service-datasource': patch
'@objectstack/runtime': patch
'@objectstack/driver-sql': patch
'@objectstack/cli': patch
'@objectstack/verify': patch
---

fix(service-datasource,runtime)!: a postgres datasource answers for its whole connection

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill shows a postgres datasource without a user or relies on a `PG*` variable)

**BREAKING** A `postgres` datasource, whether declared in code or created in Setup, no longer takes a connection value from the environment of the server process (`PGUSER`, `PGPASSWORD`, `PGHOST`, `PGSSLMODE` and the other `PG*` variables, or a password file). What it leaves out is the default: host `localhost`, port 5432, no TLS, and, as PostgreSQL itself does, the user's name as the database. This holds for a connection test, a start, a refresh and the creation of a missing database.

- **No user.** The datasource is refused by name. FROM `config: { host: 'db.internal', database: 'app' }` TO `config: { host: 'db.internal', database: 'app', username: 'app' }`, or write the user in the URL: `postgresql://app@db.internal/app`.
- **No password.** The connection fails when the database asks for one, and the message says to bind a secret: the password field in Setup, or `OS_DATASOURCE_<NAME>_PASSWORD` for a datasource defined in code. A database that asks for none connects as before.
- **TLS.** A datasource that left TLS to the server process goes on connecting, but without TLS: nothing fails unless the database insists on it. Look for `PGSSLMODE` on the server before the upgrade. FROM `PGSSLMODE=require` (or `verify-full`) TO `config.ssl: true`, or `?sslmode=verify-full` in the URL. FROM `PGSSLMODE=no-verify` TO `ssl: { enabled: true, rejectUnauthorized: false }` beside `config`, or `?sslmode=no-verify` in the URL. For a default database the project declares, write it in the URL: only its URL is read.
- **A default database the project declares** (`datasourceMapping` with `default: true`). A server that starts today only because `PGPASSWORD` is set stops starting. The message at that start names the datasource and what to set: `OS_DATASOURCE_<NAME>_PASSWORD` with `OS_DATASOURCE_ENV_CREDENTIALS=on` (the default of `os serve`, `os start` and `os dev`), or `OS_DATABASE_URL`. An `external.credentialsRef` on this one datasource is not read, because the secrets are stored in the database it opens: leave it out.

A database the operator names (`OS_DATABASE_URL`, `--database`) is unchanged and reads the `PG*` variables as before. So is a host's own `standalone.databaseUrl`.

Also: a datasource with a URL and no bound secret now creates its database when the server answers that it does not exist, as one with a secret or with discrete fields does.

For hosts that compose their own boot:

- `DatasourceConnectionSpec.serverAddress` (`@objectstack/service-datasource`) says that a connection is the server's own address. A host that calls the driver factory itself for such an address sets it; without it the connection is an authored datasource's.
- `DefaultDatasourcePlugin` takes `declared`, and `createStandaloneStack` takes `databaseUrlDeclared`: the name of the declared datasource a URL was resolved from. `databaseUrlFromProject: true` without a name counts as declared too. A host that sets none of them boots as before.
- `@objectstack/verify` opens the test database a caller names (`BootOptions.databaseUrl`) as before.
- In `SqlDriver`'s `connection` for `pg`, `options`, `application_name`, `client_encoding`, `replication` and `binary` given as `null` mean none, in a `connection` without a `connectionString`. Left out, they are read as before.

<!-- adr-0087: registered postgres-datasource-answers-for-its-connection -->
