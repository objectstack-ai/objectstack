---
'@objectstack/spec': minor
'@objectstack/driver-sql': patch
---

fix(spec,driver-sql)!: a datasource port is a whole number from 1 to 65535, and a failed connection attempt is reported like any other

Clause-②: no (narrowing)
Metadata-protocol: narrowed
Skills-docs: none (no published skill names a port outside the range)

**BREAKING** `config.port` of a `postgres`, `mysql`, `mongodb`, `mssql` or `oracle` datasource is refused outside 1 to 65535 by `os validate`, `os build` and every create or edit of a datasource. A connection test answers `ok: false` with the same message.

FROM `config: { host: 'db.internal', port: 0, database: 'app' }` TO `config: { host: 'db.internal', port: 5432, database: 'app' }`: write the port the database listens on, or leave `port` out for the driver's default.

A stored datasource is not rewritten and does not stop a start: it is listed, opened, corrected and deleted as before. One stored with `port: 0` keeps connecting to the driver's default port, and is refused at its next save until the port is corrected or taken out.

In `@objectstack/driver-sql`:

- for PostgreSQL, CockroachDB and Redshift, the port a connection really uses is held to the same range, whether it comes from `port` or from the connection URL, and the refusal names the setting;
- for the same databases, a connection attempt that fails is reported by that attempt, whatever the cause;
- the name of a database the driver creates is quoted as one identifier, so a name with a space, a quote or an escaped character in the URL creates the database the client then connects to. A connection that names no database is refused before a connection opens.

<!-- adr-0087: registered datasource-config-port-range-refused -->
