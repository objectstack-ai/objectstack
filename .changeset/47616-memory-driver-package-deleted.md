---
"@objectstack/service-datasource": patch
"@objectstack/service-analytics": patch
"@objectstack/service-package": patch
"@objectstack/driver-sql": patch
"@objectstack/trigger-schedule": patch
"@objectstack/cli": patch
"@objectstack/spec": patch
---

chore(drivers)!: the in-memory driver package is deleted

Clause-②: yes (narrowing)
Metadata-protocol: none
<!-- adr-0087: not-required (already-registered datasource-mongodb-and-memory-drivers-refused) the refusal of a memory datasource carries the migration; this change deletes the package nothing opens any more -->

**BREAKING** `@objectstack/driver-memory` is no longer part of ObjectStack. 19.1 is the last version that carries it, and no later version is published. `@objectstack/cli` and `@objectstack/service-datasource` no longer install it.

| FROM | TO |
| --- | --- |
| `new InMemoryDriver()` from `@objectstack/driver-memory` | `new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })` from `@objectstack/driver-sql` |
| `InMemoryDriver` with `persistence: 'file'` | `SqlDriver` on a database file: `connection: { filename: 'path/to/app.db' }` |
| `InMemoryDriver` with `persistence: 'local'` (browser `localStorage`) | no replacement |
| `InMemoryDriver` with `persistence: 'auto'` | on a server, `SqlDriver` on a database file; in a browser, no replacement |
| `InMemoryDriver` with a custom `persistence: { adapter }`, `FileSystemPersistenceAdapter`, `LocalStoragePersistenceAdapter` | no replacement for an adapter; `SqlDriver` keeps its data in the database file |
| `InMemoryDriver` with `initialData` | write the records with `create` after `syncSchema`; `SqlDriver` takes no `initialData` |
| `MemoryAnalyticsService`, `InMemoryStrategy` | `AnalyticsService` from `@objectstack/service-analytics`, over the SQL driver |
| `@objectstack/driver-memory` in a `package.json` | delete the line; on 19.1 it stays installable |
| code that reads the error code `MEMORY_MULTI_TENANT_UNSUPPORTED` | delete the branch: nothing raises it, and `ErrorCode` no longer accepts it |

Two things differ when a host or a test builds the SQL driver itself. A table has to exist before the first write, so call `syncSchema(object, schema)` for each object first (a booted app does this for you). And the driver holds a connection, so call `disconnect()` when you are done.

Data an `InMemoryDriver` saved to a file or to `localStorage` is not read by the SQL driver. Nothing deletes it.

Two messages about a datasource config stop naming the in-memory driver as a choice: `memory` on a SQLite datasource, and `filename` on a memory one. Both point to SQLite.
