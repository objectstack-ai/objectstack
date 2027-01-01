---
'@objectstack/skills': patch
---

docs(skills): `objectstack-platform` wires its examples to SQLite `:memory:` through `@objectstack/driver-sql`

Clause-②: no
Metadata-protocol: none
Skills-docs: updated here

Text only. Nothing an author can write changes, and no check is added.

- `references/operations.md` § Driver Selection Guide lists `@objectstack/driver-sql`, `@objectstack/driver-sqlite-wasm` and `@objectstack/driver-turso`, and no other driver. One sentence says that 19.2 removes MongoDB and the in-memory driver, and what to use: PostgreSQL or MySQL, or SQLite `:memory:` for a temporary database. The serverless row names `driver-sql` alone.
- § Wiring a driver yourself no longer repeats the link to Programmatic Bootstrap that § Testing pattern carries.
- `references/operations.md` § Testing pattern, `references/bootstrap.md` § Programmatic Bootstrap and `references/plugin-development.md` § Using Plugins build the driver as `new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true })`.
- § Testing pattern adds two facts of that driver: boot creates one table per registered object, and an object registered later needs `syncObjectSchema(name)` on the `objectql` service before a write; `kernel.shutdown()` leaves the driver's pool open, and `await driver.disconnect()` closes it.
- `references/bootstrap.md`: the starter `package.json` lists no driver package, as the CLI brings `@objectstack/driver-sql`; the boot tree no longer says which database a boot opens.
- `references/plugin-development.md` § A third answer no longer points to `examples/embed-objectql`.
