---
'@objectstack/verify': patch
---

feat(verify): `bootStack` runs on PostgreSQL, so an app can test two users acting at once

Clause-②: yes (widening)
Metadata-protocol: none

`bootStack(config, { databaseDriver: 'postgres', databaseUrl })` boots the app on a PostgreSQL server. The `sqlite-wasm` and `memory` engines run writers one after another, so a test for overselling was green on them whether the app was right or wrong. The boot creates a schema of its own, `os_verify_` and a random suffix, and drops it at `stop()` or when the boot fails. `databaseUrl` must name the host and an empty database: one that holds a table, view or sequence is refused with `RESOURCE_CONFLICT` (409), and no environment variable is read in its place. Managed datasources the app declares still run on in-memory stand-ins. The other engines, the default and the in-process handle do not change.
