---
'@objectstack/spec': minor
'@objectstack/service-datasource': minor
'@objectstack/runtime': minor
'@objectstack/cli': minor
'@objectstack/verify': minor
---

feat(datasource)!: a MongoDB database, and an in-memory datasource, are refused

Clause-②: yes (narrowing)
Metadata-protocol: narrowed
Skills-docs: none — the published skills are updated for this removal on their own card (#47621)

<!-- adr-0087: registered datasource-mongodb-and-memory-drivers-refused -->

**BREAKING** ObjectStack no longer opens MongoDB, and no longer opens the in-memory (mingo) driver as a datasource. Nothing is opened in place of either one, and the data in MongoDB is not touched.

| FROM | TO |
| --- | --- |
| `OS_DATABASE_URL=mongodb://…` or `mongodb+srv://…` | `OS_DATABASE_URL=postgres://…` or `mysql://…`, after moving the data |
| `OS_DATABASE_DRIVER=mongodb`, `--database-driver mongodb` | `postgres` or `mysql`, or leave it out and let the URL decide |
| the `databaseDriver: 'mongodb'` option of the standalone stack | `'postgres'` or `'mysql'`, or leave it out |
| a datasource with `driver: 'mongodb'`, managed or external | the same datasource on `driver: 'postgres'` or `driver: 'mysql'`, after moving the data |
| a datasource with `driver: 'memory'` | `driver: 'sqlite'` with `config: { filename: ':memory:' }` |

To move the data first, follow https://objectstack.ai/docs/deployment/move-from-mongodb

- The URL, the variable and the flag get one refusal. It names PostgreSQL and MySQL and links the page above. It shows no address and no credentials.
- A datasource **declared in code** that an object is bound to stops the start, as any declared datasource that cannot be opened does. A managed one that nothing is bound to never stops it: with `autoConnect: true` the refusal is reported and the server starts, and without it the datasource is not opened at all. An external one (`schemaMode: 'external'` or `'validate-only'`) is opened with or without `autoConnect`, so the refusal stops the start when `external.validation.onMismatch` is `'fail'`, the default. With `'warn'` or `'ignore'`, and nothing bound to it, the refusal is reported and the server starts.
- A datasource **stored from Setup** never stops the start. It is still listed, with its credentials withheld. It can be edited, switched off, moved to another driver and deleted.
- Setup no longer offers either driver. Setup and the `/api/v1/datasources` API refuse to create a datasource on one, to move one onto one, and to test a connection on one. One saved through the metadata API is stored and not opened: its connection gives the same refusal.
- `objectstack verify` no longer runs a datasource on either driver on an in-memory stand-in. It refuses it as `objectstack start` does. This is also the rule in this release for `driver: 'memory'`, which the note on development and verify running on SQLite only still describes as running on a stand-in under verify and opening outside it. `objectstack db clean` refuses a URL of either one in the same words. The messages of `os db clean` name the database without its credentials.
- Removed from `@objectstack/service-datasource`: `missingMongodbDriverMessage`, `MONGODB_DRIVER_PACKAGE`, `MONGODB_DRIVER_INSTALL_COMMAND`, `POOL_UNREAD_KEYS_BY_DRIVER`, `unreadPoolKeys` and `unreadPoolKeysMessage`. They described the driver that is no longer opened, and nothing replaces them.
