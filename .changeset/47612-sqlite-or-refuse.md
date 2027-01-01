---
'@objectstack/service-datasource': patch
'@objectstack/plugin-dev': patch
'@objectstack/verify': patch
'@objectstack/cli': patch
'@objectstack/runtime': patch
'@objectstack/spec': patch
---

feat(service-datasource,plugin-dev,verify)!: development and verify run on SQLite only, and refuse when it cannot load

Clause-②: no (narrowing)
Metadata-protocol: none
Skills-docs: none — no published skill names `databaseDriver: 'memory'`, the third engine of the SQLite fallback, or the database `DevPlugin` assembles

Development used to have a third database behind the two builds of SQLite: an in-memory document store that treats filters, types and unwritten columns differently, so an app could pass there and fail on its real database. It is gone from `os dev`, from `DevPlugin` and from `@objectstack/verify`.

**BREAKING**

- **A development start where neither build of SQLite loads is refused.** Before, it ran on the document store with a warning. The refusal gives both load failures and the commands that repair them, `npm rebuild better-sqlite3` (`pnpm rebuild better-sqlite3`) or `npm install @objectstack/driver-sqlite-wasm`. `os db clean` and `DevPlugin` refuse the same way. A direct caller of `resolveSqliteDriver` gets it as `SqliteEngineUnavailableError`, exported by `@objectstack/service-datasource`; a boot throws the connection service's error with the same text. Native SQLite still comes first, with WASM SQLite behind it.
- **`bootStack(config, { databaseDriver: 'memory' })` of `@objectstack/verify` is refused** with `INVALID_REQUEST` (400), and the type no longer admits it.
  - FROM `bootStack(config, { databaseDriver: 'memory' })`
  - TO `bootStack(config)`
- **A managed datasource an app declares with `driver: 'memory'` runs on SQLite under verify**, as every other managed datasource already did. The declaration stays valid, and outside verify it still opens the in-memory driver.
- **`NATIVE_SQLITE_MEMORY_FALLBACK_WARNING` is no longer exported** by `@objectstack/service-datasource`, and `SqliteFallbackEngine` no longer has `'memory'`. FROM a check on `resolved.engine === 'memory'` TO a catch of `SqliteEngineUnavailableError`.

`DevPlugin` keeps its data in an in-memory SQLite database, empty at every start, and closes it when the stack stops. It now has a database under the `isolated` tenancy posture too, where the document store refused to be built and the stack ran without one. `@objectstack/plugin-dev` no longer installs `@objectstack/driver-memory`: an app that imports it has to declare it. The kernel service `driver.com.objectstack.driver.memory` is gone with it: the engine's default driver is the one to ask for. `DevPlugin` opens no database where the host mounts a `DefaultDatasourcePlugin`, before it, after it or in `extraPlugins`, and puts none in its place when that one cannot be opened: the boot is refused. It opens none either where a driver service is registered before it, other than an OData service or the `telemetry` store. A host whose driver is registered later turns DevPlugin's database off with `services: { driver: false }`.

<!-- adr-0087: not-required (no-migration-prescription) no authorable key or stored value changes, and `driver: 'memory'` in a datasource stays valid; what narrows is a test-harness option, one exported constant and one union member, which the compiler reports at the caller, and a development start with no loadable SQLite, which names its own repair -->
