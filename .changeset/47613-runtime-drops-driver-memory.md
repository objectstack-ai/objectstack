---
"@objectstack/runtime": patch
---

chore(runtime): the package no longer depends on `@objectstack/driver-memory`

Nothing in `@objectstack/runtime` loaded the in-memory driver; only two of its tests did. The dependency is gone from the package, and the README's examples register `SqlDriver` on SQLite instead. No option or export changed.

A host that imports `InMemoryDriver` itself while declaring only `@objectstack/runtime` adds `@objectstack/driver-memory` to its own `package.json`, or moves to `SqlDriver` from `@objectstack/driver-sql` with `filename: ':memory:'`. The driver package is removed in 19.2, so the second is the one that lasts.

Clause-②: no
Metadata-protocol: none
