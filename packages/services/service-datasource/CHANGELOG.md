# @objectstack/service-external-datasource

## 19.2.0

### Minor Changes

- 92555c9: fix(service-datasource)!: a datasource saved through the metadata API is refused for a file it may not open, as in Setup
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — no published skill says which file a datasource may name
  
  <!-- adr-0087: not-required (already-registered datasource-file-place-refused) the rule on the file a datasource names is the one that entry describes, in the same words; this asks it at one more door, which the entry now names, and a stored datasource reads as blocked for its file before and after -->
  
  **BREAKING** `PUT /api/v1/meta/datasource/:name` answers `400 DATASOURCE_ADMIN_ERROR` for a datasource whose `config` names a file it may not open, with the setting in `issues[].path` and what to write in `issues[].message`. Nothing is stored, and a draft is refused too. Before, the answer was 200 and the datasource never connected. `POST /api/v1/datasources` already refused the same datasource with the same message.
  
  It concerns `config.filename` of `sqlite` and `sqlite-wasm`, a `file:` `config.url` of `turso` and `config.persistence.path` of `memory`:
  
  - a SQLite `filename` that begins with `file:`, or a turso `url` that has `file:` twice: write the path itself;
  - the platform's own database, a database the project declares, a file beside one of them, or an environment file: name another file.
  
  Every path that connects today is saved as before. A datasource already stored with such a file is still loaded, listed and repaired, and a save that leaves its file as it is, to rename it or switch it off, is accepted.
- 00da482: feat(datasource)!: a MongoDB database, and an in-memory datasource, are refused
  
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

### Patch Changes

- 9970ce6: fix: small corrections to approvals, external imports and data pulls
  
  Clause-②: no
  Metadata-protocol: none
  
  - An out-of-office delegate named by email who is away too: a new request now
    goes on to their own delegate, as it does when the delegate is named by user id.
  - Importing an Oracle table keeps the decimal places of a `NUMBER(*,s)` column.
  - A data pull that stopped part-way now says that the next run starts from the
    beginning where no position is held.
  - The published descriptions now say: a pull that reads from the start
    a source that gives no next-page marker is recorded `degraded`; which connector connections are refused because
    of their provider; that `connectorAuthFetch` must honor the `redirect` mode and
    the timeout `signal`; and that a resubmit that was cut off holds its request
    for ten minutes.
- a207024: fix(datasource): a column of several bits is imported as text, and the SQL driver reads, filters and writes it as its digits
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  **BREAKING** for an external table with a column of several bits: for an import of it, and on MySQL for a text field already bound to one by hand.
  
  - **The import.** FROM: every `bit` column became a yes/no field, so `bit(8)` with `00000101` read as `true`. TO: a column of one bit is still yes/no. A wider one, and PostgreSQL's `bit varying`, becomes a text field, and its value reads `00000101`.
  - **The driver.** It reports the width of such a column: `bit(8)`, where it said `bit`. A text field over it reads, filters, searches, sorts into groups and is written as its digits, on MySQL and on PostgreSQL. FROM, on MySQL: such a field, bound by hand, read raw bytes, a filter by the decimal number (`5`) found the row, and a write took a number. TO: it reads `00000101`, a filter by `00000101` finds the row and one by `5` does not, and a write takes the digits. So change such filters and writes to the digits. On PostgreSQL "contains" and "starts with" answered an error before. A write that is not exactly as many 0s and 1s as a `bit(n)` has is refused with the field's name, and so is `x05`, which PostgreSQL itself would read. A `bit varying` also takes fewer digits, and an empty text.
  - **"Contains" and the other text filters on PostgreSQL** work on every external column that is not text, such as `uuid`. Before, they answered an error, and so did a search of the object.
  - **The check of a binding.** A yes/no field over a column of several bits is now reported as lossy. It does not stop a start or a write. Two bindings that were refused are now lossy too: a yes/no field over `bit varying`, and a JSON field over `bit(8)`. `canonicalizeSqlType` answers a new class, `bits`, for these columns.
  
  An object imported before keeps its yes/no field and its answers, also when its table is imported again; the import's `review` then names the field. To read the digits, change that field's type to `text`.
  
  <!-- adr-0087: not-required (no-migration-prescription) a yes/no field over such a column stays valid and answers as before; whether a field has one depends on the width of a column in the external database, which no rewrite of the metadata can read -->
- a207024: fix(datasource): an import `rename` of a column the table does not have is refused
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  **BREAKING** for an import call whose `rename` names a column the remote table does not have. FROM: the entry was ignored without a word, and the object was saved. TO: `400 column_not_found` with the names that are not there, as for an unknown `includeColumns`, and nothing is saved. Correct the name, or take the entry out.
  
  The text of the MCP tool `import_object` says this, and says what happens to the first object when a table is imported again under a new name.
  
  <!-- adr-0087: not-required (no-migration-prescription) `rename` is an argument of one import call and is stored in no metadata, so there is nothing to migrate -->
- 99aab2b: fix(setup): five Setup screens say it in words instead of system strings
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Audit log.** The details of an entry name the tenant, the person and the record. Their ids are no longer printed; a button beside each name copies the id. What you may not read, or what is gone, reads "record unavailable", and its id can still be copied. Where the browser does not copy it, as on a page served over plain `http`, the id is shown to be selected.
  - **Background jobs.** The job that keeps sharing with business units up to date has a name in all 11 languages. The list showed `sharing_unit_row_upkeep`.
  - **Data sources.** Test connection answered the driver's own words, such as `timeout expired`. A timeout, a refused connection, an unknown host, a refused sign-in and a missing database are now each a sentence in your language, with the host and port and what to check. Where the address in the settings cannot be read, the sentence names no address. Any other failure keeps the driver's text behind "Connection test failed", with passwords taken out.
  - **Disabling a package.** The list of positions and permission sets that stop working shows a stored name only where two items of one kind share a label.
  - **Public forms.** With no public form yet, the page links to the forms in App Studio. Someone who cannot open App Studio is told to ask an administrator who can.
  - For hosts: `testConnection` of the `datasource-admin` and `external-datasource` services takes an optional last argument, `{ locale }`. With it a failure's `error` is that sentence; without it, the driver's text as before. The admin list's `statusReason` and the server log keep the driver's text.
  - `@object-ui/i18n` gains `publicFormsSetup.emptyBodyNoStudio`, `publicFormsSetup.emptyAction`, and `console.system.auditLog.idNotCopied`.
- ef83862: fix: a wrong MySQL password, the libSQL banner, two edits of one datasource and a stop during an audit seal say what happened
  
  Clause-②: no
  Metadata-protocol: none
  
  - **MySQL sign-in without TLS:** the refusal now also says that the password may be wrong. MySQL gives a wrong password the same answer as a missing TLS connection, and the text named TLS only.
  - **Start banner on a remote libSQL database:** it names the driver in use, `TursoDriver(libsql)`. It said `SqlDriver(better-sqlite3)`.
  - **Two edits of one datasource at the same time:** `PATCH /datasources/:name` answers the later one `409 RESOURCE_CONFLICT` and asks to load the datasource again. It was `400 DATASOURCE_ADMIN_ERROR`, in some cases with "Duplicate record refused on 'Metadata History'". Nothing was saved for that edit before either.
  - **Stopping a server during an audit seal:** the cluster service closes after the plugins that use it have stopped, so the seal in progress keeps its lock and no longer logs `AuditSealer: sealing 'sys_audit_log' FAILED`.
- f211048: fix(service-datasource): the refusal for an unreachable main database no longer offers a setting that does not start the server
  
  Clause-②: no
  Metadata-protocol: none
  
  With `OS_DATABASE_URL` at a server that does not answer, `os start` refused and named `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` as the way to start anyway. With that setting it printed `DEGRADED BOOT: … starting anyway` and then stopped at the auth plugin, which reads the main database while it starts.
  
  - The refusal for the main database now says what to check instead: that the database server is running and can be reached, and that the address, the database name and the credentials are right.
  - With the setting, the banner for the main database no longer says "starting anyway". It says that `os start` and `os serve` stop without that database, and that a failure to read it reported afterwards has this cause.
  
  The setting works as before: a server still starts with it when a datasource other than the main database is down, and so does an embedded host whose plugins read nothing from the main database.
- 1241145: An app whose own default datasource cannot be connected no longer writes its records into the main database.
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  BREAKING for what used to be accepted: while the connect of the datasource that a package names as its `defaultDatasource` has failed, or the host's connect policy refuses it, every read and write of the package's objects now answers `503 ERR_DATASOURCE_UNAVAILABLE`, as for an object bound to that datasource by name. Before, the main database took them, without a word, and the app showed none of those records once its own database was back.
  
  - The server still starts. The package's tables are not created in the main database, and its seed records are refused and logged. They load at the next start that reaches the datasource.
  - The same `503` covers the moment in which an edit in Setup replaces the connection of a datasource. Before, a package's objects went to the main database in that moment, and mapped objects got a plain error. When the new connection fails, the previous one stays in use, as before.
  - A datasource that connects gets the tables of the packages that name it as their default. Before, neither one declared with `autoConnect: true` nor one created in Setup got them, and the objects answered "no such table". The seed records of an app now load after the datasources made in Setup have been tried.
  - A `defaultDatasource` that no datasource has, or that nothing connects, keeps the objects in the main database as before. One warning in the server log now names the package, the datasource and the objects.
  - A package whose default datasource is the main database answers as before. So do the platform's own packages when the datasource they name failed to connect or was refused by the policy: they stay in the main database. While an edit replaces the connection of that datasource, they get the same `503`.
  
  **If the datasource of one of your apps was ever down while the server ran**, look for records left behind. Nothing moves them. The tables to look at carry the names of the objects of that package that have no `datasource` of their own and no mapping rule. Open each of them in the main database: an empty or missing table means that nothing was left. For one that holds rows, compare its `id` values with the same table in the app's own database. A row whose `id` is only in the main database was written while the other was down; `created_at` gives the time. Copy those rows over yourself, and only then empty the table in the main database. Seed records can be in both, with different ids: compare them by the key the seed names.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: the same defaultDatasource stays valid, and what narrows is the answer while that datasource is not connected, which depends on the deployment and no rewrite of the source can settle. -->
- 0dba0fb: feat(service-datasource,plugin-dev,verify)!: development and verify run on SQLite only, and refuse when it cannot load
  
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
- 558c373: chore(drivers)!: the MongoDB driver package is deleted
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  <!-- adr-0087: not-required (already-registered datasource-mongodb-and-memory-drivers-refused) the refusal of a MongoDB datasource carries the migration; this change deletes the package nothing opens any more -->
  
  **BREAKING** `@objectstack/driver-mongodb` is no longer part of ObjectStack. 19.1 is the last version that carries it, and no later version is published. `@objectstack/cli` and `@objectstack/runtime` no longer install it, and `@objectstack/service-datasource` no longer lists it as an optional peer.
  
  | FROM | TO |
  | --- | --- |
  | an app that runs on MongoDB | PostgreSQL or MySQL, after moving the data: https://objectstack.ai/docs/deployment/move-from-mongodb |
  | `import { MongoDBDriver } from '@objectstack/driver-mongodb'` in a host | `SqlDriver` from `@objectstack/driver-sql` |
  | `@objectstack/driver-mongodb` in a `package.json` | delete the line; on 19.1 it stays installable |
  | code that reads the error code `MONGODB_MULTI_TENANT_UNSUPPORTED` | delete the branch: nothing raises it, and `ErrorCode` no longer accepts it |
  
  Your data in MongoDB is not touched.
  
  The messages of `os db clean` name the database without its credentials.
  
  A `memory` datasource that names a file is now answered like every other one on that driver, with the refusal that names SQLite. It used to be able to meet the rule about the files a datasource may open first.
- 449258f: fix(datasource): no message or description still advises MongoDB or the in-memory driver
  
  Clause-②: no
  Metadata-protocol: none
  
  MongoDB and the in-memory driver were removed in 19.2. Some texts still spoke as if both could be used.
  
  - **A start with a datasource on one of them** now says that the driver is no longer supported and what to use, also when its stored credential cannot be read. Before, it blamed the credential. This is the answer of the built-in driver factory; a host that supplies its own factory for one of these drivers still connects, and is told the same only when the stored credential cannot be read. Such a start now also stops when objects are routed to the datasource by a `datasourceMapping` rule, as it already did without a credential. When the server is started anyway with `OS_ALLOW_DRIVER_CONNECT_FAILURE`, the warning says that the objects fail until the datasource is pointed at a supported database, and no longer "until it is reachable".
  - **A MongoDB datasource that binds a secret and names no user** is refused as before. The message now says to move the data or to remove the binding; it used to say to add a username.
  - **The refusals of a condition, a grouping or a read scope through a related record** name only the SQL drivers as the ones that serve it.
  - The published descriptions of filters, queries, batches and discovery, and two lint explanations, no longer name the two drivers.
  
  What metadata is accepted and refused does not change.
- ee53bc9: chore(drivers)!: the in-memory driver package is deleted
  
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
- 1a724e2: An app whose own default datasource is switched off or deleted in Setup no longer writes its records into the main database.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  BREAKING for what used to be accepted, for a datasource made in Setup:
  
  - **Switched off.** Every read and write of what is placed on it now answers `503 ERR_DATASOURCE_UNAVAILABLE`, and the sentence says that the datasource is switched off. This covers the objects of a package that names it as its `defaultDatasource`, which the main database took before without a word, and objects bound by name or by a `datasourceMapping` rule, which got a plain error. It holds after a restart, on every server of a cluster, and for a package installed later. Switch the datasource on again to bring the objects back. A datasource created switched off behaves the same.
  - **Deleted.** `DELETE /api/v1/datasources/:name` is now refused (`400`, `details.reason: 'objects_bound'`, with the objects in `details.objects`) also when the objects are there because their package names the datasource as its `defaultDatasource`, or because a mapping rule places them. Before, only objects that name the datasource themselves were counted, and one saved since the last start was missed. The sentence names the package. To delete the datasource, uninstall the package, or change the rule or the objects that name it. When only the platform's own packages hold it, switch it off first.
  - The platform's own packages keep answering from the main database while the datasource they name is switched off. A datasource declared in code with `active: false`, and a `defaultDatasource` that no datasource has, keep the package in the main database as before.
  
  **If the default datasource of one of your apps was ever switched off or deleted while the server ran**, look for records left behind in the main database, in the tables that carry the names of the objects of that package. Nothing moves them.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: the same defaultDatasource stays valid, and what narrows is the answer while an administrator has that datasource switched off, and a delete that would leave its objects without their database. -->
- 0790d3a: A datasource that holds objects can no longer be deleted through the metadata API.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  BREAKING for what used to be accepted: `DELETE /api/v1/meta/datasource/:name` on a stored datasource that holds objects now answers `400 DATASOURCE_ADMIN_ERROR` with the sentence of `DELETE /api/v1/datasources/:name`, and changes nothing. The sentence gives the number of objects and the package; this door does not list the objects. The objects are those that name it, those a `datasourceMapping` rule places there, and those of a package that names it as its `defaultDatasource`. Before, the delete succeeded, and the next records of such a package went into the main database. Undoing the publish that created the datasource keeps it while an object that stays is on it: the undo reports it under `failed` with the same code and sentence. When the objects cannot be read, the answer is `503 SERVICE_UNAVAILABLE`. To delete it, first uninstall the package, or change the rule or the objects that name it.
  
  - A datasource that holds nothing is deleted as before. So are an unpublished draft, a stored row beside a datasource of the same name that your code declares, and a stored row when another package stores a datasource of that name too. A package author's own kernel refuses nothing.
  - Undoing a publish asks again about an item that something else held, once the rest of the publish is taken back. So a permission set that only a position of the same publish held is now removed by the undo too; before, it stayed and was reported under `failed`.
  - `GET /api/v1/datasources/:name` lists what holds the datasource in `boundObjects` and `boundPackages`, and the `details` of the refusal of `DELETE /api/v1/datasources/:name` name the packages in `packages`.
  - The delete dialog in Setup lists these objects and names the packages whose default datasource it is, with what to do. Before, it listed only the objects that name the datasource themselves.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: what narrows is a delete that would leave stored objects without their database, which depends on the deployment and no rewrite of the source can settle. -->
- d74f4a1: fix(service-datasource)!: a SQLite datasource saved through the metadata API is refused when its file cannot be opened or created, as in Setup
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill says what a save answers for a file the disk refuses
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no value is refused for what it says: the same path is accepted on a server whose disk can hold the file. A stored datasource loads and lists as before, and a save that keeps the file of a published one is accepted, so there is nothing at rest for a migration to rewrite. -->
  
  **BREAKING** `PUT /api/v1/meta/datasource/:name` answers `400 DATASOURCE_ADMIN_ERROR` for a `sqlite` or `sqlite-wasm` datasource whose `config.filename` is a path the server can neither open nor create: for a file that is not there yet, a path under a regular file, in a directory the server may not write or on a read-only disk, or a symbolic link into a directory that does not exist. The setting is in `issues[].path`, and nothing is stored. Before, the answer was 200 and only the datasource's status said that it could not be opened. `POST /api/v1/datasources` already refused the same datasource, and both answer with the same message.
  
  A refusal of a datasource file does not say why, as the header of `datasource-file-place.ts` states: both doors answer that the server cannot open or create the file the setting names, in one sentence for every cause, and the cause is in the server log.
  
  Writes through the metadata save are asked the same, among them a draft, a restored version, the copy of a package and the import of an editable package. Such an import is refused as a whole. Its answer now names the setting here, and quotes the first issue of any other refusal that only counted its issues. The issues of a fault of the server are no longer copied onto the import's error.
  
  **The way out.** Name a path the server can open or create, or make its directory writable, and save or import again.
  
  A file that exists, and a path where the file can still be created, are saved as before, and the save creates nothing to find out. A published datasource whose file cannot be opened at the moment is still loaded and listed, and a save that leaves its path as it is written, to give it another label or to switch it off, is accepted. A datasource that exists only as a draft has no such exemption.
- c4407f0: Uninstalling a package no longer takes away a datasource that objects of other packages are on.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  BREAKING for what used to be accepted: uninstalling a package that brought a datasource, stored with it or declared by an installed marketplace package, is refused, before anything is removed, while objects of another package, or objects of no package, are on that datasource. The answer is `400 DATASOURCE_ADMIN_ERROR`, as when the datasource itself is deleted, and names the datasource, the first ten objects and their packages. Before, the uninstall succeeded: the next records of a package that names the datasource as its `defaultDatasource` went into the main database, and the records of an object that names the datasource itself could no longer be reached. When it cannot be read which datasources go with the package, or which objects are on them, the answer is `503 SERVICE_UNAVAILABLE` and nothing is removed. To uninstall the package, first uninstall the packages named, or change the rule or the objects that name the datasource.
  
  - The objects of the package being uninstalled do not count, nor those of the other packages that the same uninstall removes. A package whose datasources hold only its own objects is uninstalled as before, and so is one whose datasource another package stores under the same name.
  - A pre-uninstall guard (`registerUninstallGuard`) now gets `leaving`, the packages that one uninstall removes together, when the door knows them.
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata an author writes changes: what narrows is an uninstall that would leave stored objects without their database, which depends on the deployment and no rewrite of the source can settle. -->
- edbb3a9: A datasource created in Setup whose host does not answer no longer keeps the server from starting
  
  Clause-②: no
  Metadata-protocol: none
  
  At every start the server connected the datasources created in Setup one after the other and waited
  for each. A host that accepts a connection and never answers takes about ten seconds to give up, so
  three of them passed the 30-second limit of a start and the server exited.
  
  Their connects now run beside the start, eight at a time, and nothing waits for them. Until a connect
  has a result:
  
  - queries against the datasource's objects answer `503 ERR_DATASOURCE_UNAVAILABLE`, saying that the
    server is still connecting to it;
  - the Datasources page shows `unvalidated`, and a Test says the same;
  - the boot check of external objects leaves the datasource out and runs once it has connected. A
    mismatch found then is logged as an error; it cannot refuse a start that is over.
  
  An edit or a delete made meanwhile takes effect at once, and a stop of the server does not wait.
  
  The start still waits for a Setup-created datasource that holds the app's own data: one that an object
  of a code package is bound to, one that a package names as its `defaultDatasource`, or the one named
  `telemetry`. Datasources declared in code connect as before.
  
  Also fixed: changing the connection settings of an external datasource in Setup made its imported
  objects answer `500` until the next restart.
  
  Creating a managed datasource in Setup, or changing its connection settings there, now also creates the
  tables of the objects that a `datasourceMapping` rule routes to it. A change also creates those of a
  package that names it as its `defaultDatasource`; creating the datasource does not. Before, only
  objects bound by `object.datasource` got their tables.
- ef16051: fix(objectql): a package created in Studio or through `POST /packages` uses the `defaultDatasource` it names
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  Its objects were served by the main database whatever the key said, also after a restart. They are now in the named datasource, at once and after a restart, and the delete guard of that datasource counts them.
  
  No record moves by itself. A package that already has records in the main database stays there: the `/packages` answers carry the new `defaultDatasourceNotFollowed` (`datasource`, `objects`, `message`) to a deployment administrator, and the server log says the same. To change that, stop every server process, move the records to the named datasource, remove them from the main database and start again. An install that names another datasource, or none, over a package whose records are in the one it has keeps that one and says so.
  
  A package without records in the main database changes at the next start: its tables are created in the named datasource, and while that datasource cannot be reached its objects answer `503 ERR_DATASOURCE_UNAVAILABLE`, as those of a package from code do. Leave `defaultDatasource` out of the package to keep it in the main database.
  
  While the server could not read yet where the records of such a package are, its objects answer the same `503`, and nothing is read from or written to either database. It asks again on a later request, without a restart.
- Updated dependencies [9970ce6]
- Updated dependencies [91be287]
- Updated dependencies [c72659f]
- Updated dependencies [7063689]
- Updated dependencies [521c92f]
- Updated dependencies [713bbf4]
- Updated dependencies [437cdfb]
- Updated dependencies [41da329]
- Updated dependencies [3aeb26d]
- Updated dependencies [0c0078b]
- Updated dependencies [c3d6cf3]
- Updated dependencies [4faf763]
- Updated dependencies [5e90653]
- Updated dependencies [6441abf]
- Updated dependencies [a207024]
- Updated dependencies [fd5087b]
- Updated dependencies [ff646b0]
- Updated dependencies [3e1cec3]
- Updated dependencies [8296b7c]
- Updated dependencies [2a8516c]
- Updated dependencies [1e512c5]
- Updated dependencies [b7206da]
- Updated dependencies [05f40d8]
- Updated dependencies [11ce6fe]
- Updated dependencies [3a9ac08]
- Updated dependencies [8296b7c]
- Updated dependencies [3259a5d]
- Updated dependencies [3ff5279]
- Updated dependencies [3422820]
- Updated dependencies [5c636b4]
- Updated dependencies [749572f]
- Updated dependencies [7ec34dd]
- Updated dependencies [15ebac5]
- Updated dependencies [24b68c3]
- Updated dependencies [63a5c22]
- Updated dependencies [1bfadf1]
- Updated dependencies [f6cb7d3]
- Updated dependencies [b860a6a]
- Updated dependencies [4955acc]
- Updated dependencies [d960e5f]
- Updated dependencies [556bb39]
- Updated dependencies [bad4860]
- Updated dependencies [fef6f8c]
- Updated dependencies [224fb08]
- Updated dependencies [4f30195]
- Updated dependencies [9c6edae]
- Updated dependencies [e1bcb2f]
- Updated dependencies [92555c9]
- Updated dependencies [d60ed85]
- Updated dependencies [cf4d623]
- Updated dependencies [ff843bd]
- Updated dependencies [aeebc97]
- Updated dependencies [dac45cc]
- Updated dependencies [479b934]
- Updated dependencies [14cb1d3]
- Updated dependencies [8048c27]
- Updated dependencies [ef83862]
- Updated dependencies [2a37b2e]
- Updated dependencies [5b2dc44]
- Updated dependencies [e1792a8]
- Updated dependencies [1998006]
- Updated dependencies [27aab87]
- Updated dependencies [cfbcd7e]
- Updated dependencies [48a77b4]
- Updated dependencies [b81fad2]
- Updated dependencies [5fe871a]
- Updated dependencies [27538f2]
- Updated dependencies [69e679e]
- Updated dependencies [b860a6a]
- Updated dependencies [1241145]
- Updated dependencies [c661630]
- Updated dependencies [dbe23c6]
- Updated dependencies [c9bb544]
- Updated dependencies [8a95139]
- Updated dependencies [fa9bcef]
- Updated dependencies [0dba0fb]
- Updated dependencies [0c0f484]
- Updated dependencies [00da482]
- Updated dependencies [558c373]
- Updated dependencies [449258f]
- Updated dependencies [ee53bc9]
- Updated dependencies [774578e]
- Updated dependencies [8033542]
- Updated dependencies [c1ec880]
- Updated dependencies [9e695fb]
- Updated dependencies [941f36d]
- Updated dependencies [65d1718]
- Updated dependencies [4d92e6c]
- Updated dependencies [9b6167a]
- Updated dependencies [c221ed3]
- Updated dependencies [86249f2]
- Updated dependencies [8a3c733]
- Updated dependencies [fc92fa5]
- Updated dependencies [dd4fc98]
- Updated dependencies [0fca788]
- Updated dependencies [67b6eda]
- Updated dependencies [5c4bd90]
- Updated dependencies [f20ca08]
- Updated dependencies [107b94e]
- Updated dependencies [6636b26]
- Updated dependencies [290a8ea]
- Updated dependencies [ecadc4a]
- Updated dependencies [30a1b49]
- Updated dependencies [fd8c895]
- Updated dependencies [d55cdd7]
- Updated dependencies [62958b6]
- Updated dependencies [9e0e9a0]
- Updated dependencies [7548772]
- Updated dependencies [61fe86a]
- Updated dependencies [0fb167f]
- Updated dependencies [efafe9f]
- Updated dependencies [43bc4f3]
- Updated dependencies [ce435a5]
- Updated dependencies [df901f7]
- Updated dependencies [60618ea]
- Updated dependencies [5b4ba4c]
- Updated dependencies [fcb5470]
- Updated dependencies [b3a08cb]
- Updated dependencies [b105abe]
- Updated dependencies [79bb73a]
- Updated dependencies [2ef3cdd]
- Updated dependencies [d612182]
- Updated dependencies [4c276df]
- Updated dependencies [60458d9]
- Updated dependencies [fdbb6d1]
- Updated dependencies [c69b5c7]
- Updated dependencies [b7ad9a0]
- Updated dependencies [5d9cac5]
- Updated dependencies [1d26d97]
- Updated dependencies [a3f0ded]
- Updated dependencies [a4a7071]
- Updated dependencies [62daa73]
- Updated dependencies [14ccb4f]
- Updated dependencies [d399068]
- Updated dependencies [2c590e0]
- Updated dependencies [76050a4]
- Updated dependencies [7919127]
- Updated dependencies [9aff31d]
- Updated dependencies [524c8da]
- Updated dependencies [81a66a5]
- Updated dependencies [170b083]
- Updated dependencies [62bc743]
- Updated dependencies [dd23f16]
- Updated dependencies [6e73814]
- Updated dependencies [45bc6f2]
- Updated dependencies [84ec9ce]
- Updated dependencies [ef16051]
- Updated dependencies [0bdd8e4]
  - @objectstack/spec@19.2.0
  - @objectstack/core@19.2.0
  - @objectstack/types@19.2.0
  - @objectstack/metadata-core@19.2.0
  - @objectstack/driver-sql@19.2.0
  - @objectstack/driver-turso@19.2.0
  - @objectstack/driver-sqlite-wasm@19.2.0

## 19.1.0

### Minor Changes

- 82e1377: feat(objectql,service-datasource)!: a create in an external table brings the key that nobody else makes
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none (no published skill teaches `required` on an `id`; `content/docs/data-modeling/external-datasources.mdx` carries the rule and is updated here)
  
  An external table can be keyed by a value only its users know, such as an order number. A create without one was stored with an id the platform made up, so a wrong order number stood in the customer's table. `required: true` on the field `id` said that the key is needed, and nothing held it.
  
  - An import now asks the database who makes the key of a new row. Where nobody does, it saves the field `id` with `required: true`: a number key that the database does not fill, and a text key with a name of its own such as `order_no`. A uuid key, a key the database makes, and a text key that is itself called `id` stay as they were.
  - An object imported before keeps what it says, also when its table is imported again. The page "External datasources" says how to ask for the key there.
  - A key that is already taken is refused with `field: "id"`, the object's field, where the answer named the remote column `order_no`. The same holds for every column that `external.columnMap` gives another name. MySQL names only the index, so there the answer still has no `field`.
  - An introspection of a SQL datasource says who makes a new key, as `newKeyMaker` on each table with a key of one column: `database`, `uuid` or `none`.
  - The MCP tool `import_object` no longer promises a review entry for a key that is already called `id`.
  - An edit form keeps the key locked whenever it is not a create form, by the same test the form itself uses.
  
  **BREAKING** for objects imported from now on, and for an external object that already declares `required: true` on `id`: a create without a key is refused with the field named.
  
  - FROM: `POST /api/v1/data/erp_orders { "title": "New" }` answers 201 and stores a made-up key, or fails in the database.
  - TO: it answers `400 VALIDATION_FAILED` with `required` on the field `id`, before anything reaches the database. Send the key: `{ "id": "SO-1003", "title": "New" }`. `null` and an empty text count as none.
  - A file import makes no id for such a row and reports the same reason on it, in a dry run too. Bring the key in the file.
  - Where the platform's own id is the right key, remove `required` from `id`.
  
  An update is not asked for the key. The `id` of an object the platform stores is not affected, whatever it declares.
  
  <!-- adr-0087: registered external-id-required-held-on-create -->
- 35d0ed2: fix(service-datasource)!: a datasource never opens the platform's own database or an environment file, and an installed package's file stays in the data directory
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — no published skill names a file for a stored or an installed datasource
  
  <!-- adr-0087: registered datasource-file-place-refused -->
  
  **BREAKING** for a datasource created in Setup or over the API, and for one an installed package declares, when it names a file: `config.filename` of `sqlite` and `sqlite-wasm`, a `file:` `config.url` of `turso`, `config.persistence.path` of `memory`.
  
  - **Neither opens a file the server keeps for itself**: the platform's own database, a database the project declares in its configuration, the files kept beside each (SQLite's own and `<name>.telemetry.<ext>`), and the environment files `.env` and `.env.*`. A `memory` datasource writes only to a new file or to one it wrote before.
  - **An installed package names its file by a relative path inside the server's data directory**, and the file name does not begin with a dot.
  
  A file is named by its path: a SQLite `filename` that begins with `file:` is refused, and so is a second `file:` in a turso `url`. The path is judged where it leads, links and `..` included. Test connection and Save refuse another file and name the setting. A datasource already stored, or declared by a package already installed, is left unconnected: the start goes on, and the datasource list and one `warn` line give the reason. Nothing stored is changed and no file is moved.
  
  What the project the server runs declares in its own configuration is accepted as before, at any path.
  
  FROM `config: { filename: '/srv/data/my_app.db' }` in a package TO `config: { filename: '.objectstack/data/my_app.db' }`, and move the file there. To keep the file where it is, declare the datasource in the project's configuration instead.
  
  `DatasourceAdminServicePlugin` and `DatasourceConnectionService` take an optional `dataDirectory`, for a host that keeps the platform's data elsewhere than `.objectstack/data` under the working directory. `os serve` passes it.
- f71b2f0: Clause-②: yes (widening) — a new `allowPublicKeyRetrieval` key on a mysql datasource's `config`
  Metadata-protocol: added
  
  The refusal of a MySQL 8 user over a connection without TLS now says what to write and where.
  
  A new user on MySQL 8 signs in with `caching_sha2_password`, which needs TLS. Without it the server did not start, and the message named options of the database client that a connection URL or a datasource does not show. The message now names TLS first: `?ssl={"rejectUnauthorized":true}` in the connection URL, or `ssl: true` in the datasource's `config`.
  
  On a network you trust you can sign in without TLS: `?allowPublicKeyRetrieval=true` in the URL, as before, or the new key `allowPublicKeyRetrieval: true` in a mysql datasource's `config`, which was refused as unknown until now. It is in the connection form in every language. It stays off unless you set it, because anyone on the network path can then read the password. `false` in `config` also turns off the same option in the datasource's `url`.
  
  The Drivers page has a section on this, with the certificate a MySQL server makes for itself.

### Patch Changes

- 3240c8a: feat(studio): create a sync of an external table in three steps, and run it from the object
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  Skills-docs: none — a screen over items the skills already teach
  
  **New object → Sync external data** takes one table of a connected database to a read-only object that is copied on a schedule. The person picks the table, checks the key, the column that says when a record changed and the fields, and says how often and who may see the records. The wizard then publishes four items in the package: the external object, the synced object, the mapping and the job, and starts the first copy. First version: databases only.
  
  - A table with no column that says when a record changed can still be synced where a column never changes (a number or a date): each run then reads the whole table, and the wizard says so.
  - What cannot work is said before it is created: a table with nothing to go by, a name that is taken, a deployment that runs nothing on a schedule, a host that turned syncs off (its reason, and no start) and a person without `setup.write`. When anything is refused, the drafts the wizard wrote are taken back.
  - **Not in this version:** a deployment with several organizations (`isolated`), where the first step says so; and a package that holds other unpublished changes, which the publish would take along: publish or discard them first.
  - A synced object has a **Sync** tab: the last run, the ones before it, why one failed, how many records were skipped because their change time is empty, whether deleted records were looked for, and **Sync now**.
  - A record of a synced object says in one line that it is copied from another system and read-only here. The badge on the object's pages has its own wording for `managedBy: 'synced'`.
  
  The draft of a remote table (`POST /api/v1/datasources/:name/object-draft` and `…/external/tables/:remote/draft`) now says three more things beside the object, all optional in `ObjectDraft`: `primaryKey`, the key as field names; `digits`, what a numeric column declares (`NUMERIC(12,2)` is `precision: 12, scale: 2`, a whole number `scale: 0`); and `lowest`, a number no value of a 16- or 32-bit integer column is below. The drafted object itself, its source, `os datasource introspect` and the import are unchanged. `IntrospectedColumn` gains the optional `numericPrecision` and `numericScale`, which the SQL drivers fill in for PostgreSQL, MySQL and SQL Server; SQLite and Oracle carry the digits in `type`.
- f4c6c63: refactor(service-datasource): an internal helper of the datasource door is renamed for what it does
  
  Clause-②: no
  Metadata-protocol: none
  
  The Setup datasource door's internal helper that builds what it registers after a save, at each position the save dropped, was called `withoutPositions`. Since a dropped position keeps the served form (a URL with its password stripped stays, only a withheld slot goes), the helper replaces as often as it removes. It is now `withServedFormAt`, and its doc comment and the door's comment say so. The helper is not exported from the package, and behaviour is unchanged.
- 5d5271b: fix(runtime, cli): a project's declared default datasource reads its password from `OS_DATASOURCE_<NAME>_PASSWORD`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  A project whose `datasourceMapping` default rule names a declared `mysql` or `postgres` datasource with a credential-free URL could not boot: `os dev`, `os start` and `os serve` opened it as `default`, a name no password variable is read for, and MySQL answered `Access denied … (using password: NO)`. Every other datasource declared in code already read its variable. Now this one does too: a default datasource named `crm_primary` reads `OS_DATASOURCE_CRM_PRIMARY_PASSWORD` at connect.
  
  - The rules of the variable are unchanged. The name is derived from the datasource name, a declared credential wins, and the variable is read only while `OS_DATASOURCE_ENV_CREDENTIALS` is `on`, which `os serve`, `os start` and `os dev` set unless you do.
  - `OS_DATABASE_URL` and `--database` still win over the declared default, and a database named that way never reads the variable.
  - When the database refuses the login, the error names the variable to set.
  - One-shot commands such as `os migrate plan` leave the switch off. With `OS_DATASOURCE_ENV_CREDENTIALS=on` in the environment or `.env`, they now read the variable for the default datasource, and `os migrate plan` / `apply` for every declared managed datasource they connect. Without it, their error names the switch.
  
  For hosts that embed the runtime: `createStandaloneStack` takes an optional `databaseUrlDatasource`, `DefaultDatasourcePlugin` an optional `credentialDatasource`, and `DatasourceConnectionService.connect()` an optional `credentialDatasource` beside `asDefault`. A host that passes none of them connects exactly as before.
- bb80438: fix(spec,rest,metadata-protocol,service-datasource,service-settings)!: five doors refuse a mistake they answered 200 to
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable metadata key or stored row changes; what narrows is what five request doors accept, and each request refused now was answered without doing what it asked, so there is no rewritten form to prescribe -->
  
  **BREAKING** accept-set narrowing of five request doors. Each of these requests answered 200 and did something other than what it said. No switch restores the old behaviour.
  
  - **`GET` and `POST /api/v1/security/explain`**: a key the request does not have, and an empty `recordId`, answer `400 VALIDATION_FAILED`. They were dropped, so `{ "operations": ["update"] }` was answered about `read`. Fix: send `object`, `operation`, `recordId`, `recordIds`, `userId` only, and leave `recordId` out to ask about the object.
  - **`PATCH /api/v1/datasources/:name`**: another `name`, `origin` or `external.credentialsRef` than the datasource holds answers `400 DATASOURCE_ADMIN_ERROR` with `details.reason: 'not_editable'`. Nothing was changed before either. Sending back the stored value is still accepted. Fix: leave the key out; to replace a credential, send `secret`.
  - **Analytics queries and dataset selections**: a `timezone` that is no IANA time zone answers `400 VALIDATION_FAILED`. It was read as UTC. Fix: correct the name, or leave `timezone` out to use the workspace's.
  - **`PUT /api/settings/:namespace`**: a blank string on a `select`, `radio` or `multiselect` setting answers `400 SETTINGS_VALIDATION` (`invalid_option`) unless the setting offers a blank option. The blank was stored and became the value in effect. Fix: send `null` to clear the setting. A blank already stored is read as before, but a save of the setting its visibility depends on judges it: with a blank `auth.mfa_required` stored, turning email sign-in on is refused until `mfa_required` is cleared.
  - **`PUT /api/v1/security/permission-sets/:name/adjustment`**: a grant added on an object nothing defines answers `422 INVALID_METADATA`, as an ordinary permission-set save does, on a dry run too. Fix: correct the object's name. A grant the stored adjustment already carries is kept.
  
  Also, the `409` for switching a queue, sharing rule or assignment rule that two packages declare no longer says to address it by its package, which that door refuses. It says to rename one of them, or to disable a package that declares it.
- f7e1074: fix(service-datasource)!: refuse to draft or import an external table when `includeColumns` names a column it does not have
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which draft and import requests are accepted; the list of columns is an option of the request and is not stored, so no migration can tell an object that lacks a column by mistake from one that lacks it on purpose -->
  
  An unknown name in `includeColumns` was ignored. The import answered `201` and saved an object without that column, or an object with no fields at all when every name was unknown.
  
  **BREAKING** for a caller of `POST /api/v1/datasources/:name/external/tables/:remote/draft` or `/import` (and `POST /api/v1/datasources/:name/object-draft`, or `generateObjectDraft` and `importObject` in process) that sends such a name. FROM: `2xx`, with the unknown names left out. TO: `400` with the reason `column_not_found` and the unknown names in `details.columns`, and nothing is saved. The code is `EXTERNAL_DATASOURCE_ERROR` for a draft and `EXTERNAL_IMPORT_ERROR` for an import. Fix: send only names the remote table has, in the same upper and lower case. A request without `includeColumns`, or with known names only, is answered as before.
- 2d64897: fix(service-datasource): list an external table whose name contains a dot under its real name, and refuse to import it
  
  Clause-②: yes
  Metadata-protocol: none
  
  A remote table whose own name contains a dot (created as `"erp.lines"`) was listed as table `lines` of schema `erp`. Importing it saved an object bound to that other table, which failed on every read, or read the other table where one exists. It is now listed, and saved in the catalog, under its real name and schema, and a draft or an import of it answers `400` with the reason `table_name_dotted`. No binding can name such a table yet. To import it, rename it in the remote database. An object already imported from such a table is not changed: correct its `external` binding, or remove it.
  
  An introspected table of `@objectstack/driver-sql` carries the new optional key `ownName` when its own name contains a dot, and only then. All other tables are listed, drafted and imported as before, including `schema.table` names.
- 2d64897: fix(service-datasource)!: importing a table by its schema never takes a same-named table of another schema
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which table name the draft and import requests take, and which imported object passes the boot check against its remote table; the columns of the right table are in the remote database, which a migration does not read, so none can write them -->
  
  Where two schemas of an external database hold a table with the same name, a draft or an import of `Sales.Customers` could take the columns and the binding of `dbo.Customers`, with no error: the first table listed won. A name that states a schema, in the name or as `remoteSchema`, now takes the table of that schema or answers that it is not found. On PostgreSQL, MySQL and Oracle this also holds for a schema the connection does not list, which used to answer with the listed table of the same name.
  
  **BREAKING** for two cases, both only where two schemas of the external database hold a table of one name:
  
  - **A draft or an import by the bare name.** It took the first table listed. It is now refused with `400` and the reason `table_name_ambiguous`, and the message lists the names to choose from. FROM a request for `Customers` TO a request for `dbo.Customers`, or for `Customers` with `remoteSchema: 'dbo'`. A bare name that fits one table works as before. In the Console's datasource page the sync dialog sends the bare name only, so import such a table from the Tables tab in Studio.
  - **An object imported from SQL Server with `remoteSchema`, as the Studio Tables tab does, where its table was not the first one listed.** It was saved with the right binding and the columns of the other table, and passed validation against that other table. Validation now compares it with its own table and reports `missing_column` for each column that table does not have. With the defaults (`checkOnBoot: true`, `onMismatch: 'fail'`) the server then does not start. Before the upgrade, look for such objects: imported from SQL Server, with a table name that another schema also holds, and with fields that are not columns of their own table. If there may be one, set `external.validation.onMismatch: 'warn'` on its datasource before the upgrade, because a datasource saved in Setup cannot be changed there while the server is down. Correct the object after the upgrade, since an import by the earlier version reads the wrong columns again. Then set `onMismatch` back.
  
  To correct an imported object, do one of these. An import over it under the same name is refused with `409 DESTRUCTIVE_CHANGE`, because it drops the fields the table does not have.
  
  - Import the table under a new object name, move what uses the old object to the new one, and delete the old one.
  - Draft the table, and save that definition over the object with `PUT /api/v1/meta/object/NAME?force=true`. This replaces its fields, changes made by hand included.
  
  On SQL Server, validation compares a bound object with the table of its own schema, so a correctly bound object no longer fails against the other table. Where that schema lists no such table, the comparison is by name, as before: views are not listed, so an object bound to a view that has the name of a table in another schema keeps passing.
  
  An object that was imported as `Sales.Customers` and saved with `external.remoteSchema: 'dbo'` agrees with the table it is bound to, so validation does not report it. Check the objects you imported from SQL Server by a qualified name: if `external.remoteSchema` is not the schema you asked for, correct the object in one of the two ways above.
  
  An introspected table of `@objectstack/driver-sql` carries the new optional key `ownSchema` on PostgreSQL, MySQL and Oracle.
- 1cab5c0: fix(service-datasource): an imported object carries the label its draft shows
  
  Clause-②: no
  Metadata-protocol: none
  
  Importing a datasource table into a package with a namespace labelled the new object from its prefixed name, so the table `customers` read "Showcase Custom Customers" on menus and pages, while the draft of the same table read "Customers". The import now keeps the draft's label. When the caller sends its own object `name`, the label comes from that name without the package prefix: `wh_vip_customers` in the namespace `wh` reads "Vip Customers".
  
  An object imported before this keeps the label it has.
- fbb8a3d: fix(service-datasource)!: importing an external table never changes what an existing object reads
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no authorable key, accepted metadata value or public export is removed and no stored row is converted; what narrows is which import requests are accepted; an object an earlier import pointed at another table agrees with that table, so nothing stored tells it from one that was meant, and no migration can find it -->
  
  An import names its object after the remote table, without the schema, and saved it over whatever held that name. Importing `Sales.Customers` after `dbo.Customers` answered "created" twice and left one object, which read the second table. The same went for one table name on two datasources, for two tables whose names give one object name (`OrderLines` and `order_lines`), and for a table over an ordinary object of the platform, whose records could then not be read.
  
  **BREAKING**: an import whose object name is held by an object that does not read the imported table is refused with `400 EXTERNAL_IMPORT_ERROR` and the new `details.reason` `object_name_taken`. The message names the table and datasource the object reads, or says that it is not an external object, and nothing is saved. This holds for `POST /api/v1/datasources/:name/external/tables/:remote/import`, for the Studio Tables tab and "Sync objects", and for the MCP tool `import_object`.
  
  - To import the table beside the object: FROM `{ "remoteSchema": "Sales" }` TO `{ "remoteSchema": "Sales", "name": "sales_customers" }`.
  - To point the object at the other table on purpose, save its definition with `PUT /api/v1/meta/object/NAME`.
  
  Importing the same table again is accepted as before, with its schema stated or left out, when the object's binding tells which listed table it reads. An import states the schema wherever the listing does, so what follows mostly concerns bindings written by hand or shipped in a package. Three kinds of binding do not tell it, and an import over them, which was accepted, is now refused:
  
  - **It names no schema, and several schemas have the table.** The refusal carries `details.tableUnresolved: true`. FROM an object bound with `external: { remoteName: 'Customers' }`, on a datasource that lists `dbo.Customers` and `Sales.Customers`, imported again with `{ "remoteSchema": "dbo" }`. TO the same import, after the object's definition is saved once through `PUT /api/v1/meta/object/NAME` with `external: { remoteSchema: 'dbo', remoteName: 'Customers' }`.
  - **It states a schema in both `remoteName` and `remoteSchema`**, for example `external: { remoteSchema: 'OldErp', remoteName: 'dbo.Customers' }`. The refusal and the fix are the same: save the binding once with one `remoteSchema` and a bare `remoteName`, if the object reads that table.
  - **Its table is no longer listed.** The object is taken to read another table: import under another `name`, or save its definition.
  
  An object that an earlier import already pointed at another table is not changed, and validation does not report it. If you imported same-named tables, compare `datasource` and `external` of the object with the table you meant.
- 343e5e2: fix(metadata-protocol)!: an external object that states no organization scope is refused at the save, not at the next boot
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/objectstack-data/rules/datasources.md` already teaches the three declarations and that the boot refuses an object stating none
  
  Under the `isolated` and `group` tenancy postures the boot refuses, by name, an external object that states no organization scope (ADR-0015 §10). The metadata doors did not ask: importing a remote table, saving such an object or publishing its draft answered success, every read of the object answered no rows, and the server refused its next start.
  
  **BREAKING** Where the posture in force is `isolated` or `group`, these now refuse such an object with `external-object-organization-scope-undeclared`:
  
  - an active save, a publish (one item or a package) and a restore of a stored version: 422 `INVALID_METADATA`;
  - `POST /api/v1/datasources/:name/external/tables/:remote/import` (400 `EXTERNAL_IMPORT_ERROR`) and the MCP `import_object` tool (422 `INVALID_METADATA`).
  
  Fix: declare one of three on the object: its own `organization_id` field, when the remote rows carry the organization (map a column of another name with `external.columnMap: { <remote column>: 'organization_id' }`); `tenancy: { enabled: false }`, when every organization shares it; or `systemFields: { tenant: false }`, the same opt-out. `tenancy.tenantField` naming another column is refused too, as the boot refuses it.
  
  An import states it with `organizationScope`, over REST, with the MCP tool and in Studio's import dialogs.
  
  A draft is still saved without a declaration; its publish is what is refused. The `single` posture owes no declaration and is unchanged.
  
  An import that the authoring rules refuse now says each finding and its remedy in the error message, where it named only the rule and the path.
  
  <!-- adr-0087: not-required (already-registered external-object-organization-scope-declared) that entry names the same surface, the same three declarations and the same boot refusal; this change makes the save doors refuse what the boot already refuses, and asks for no other rewrite -->
- 3dcc5fc: feat(service-datasource): importing a remote table can state whose rows it holds, over the API, the MCP tool and in Studio
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Under the `isolated` and `group` tenancy postures every external object states its organization scope (ADR-0015 §10), and the server refuses to start with one that states none. An import had no way to say it, so an administrator who imported a table in Studio had to save the object again as metadata.
  
  - **`organizationScope` on the import.** `ImportObjectOpts` (`@objectstack/spec/contracts`), `POST /api/v1/datasources/:name/external/tables/:remote/import` and the MCP `import_object` tool take one new optional key. `'shared'`: every organization reads the same rows; the object is saved with `tenancy: { enabled: false }`. `{ column }`: the remote column that holds each row's organization id; it is imported as the object's `organization_id` field, so a member reads only their own organization's rows.
  - **A shared import of a table that has its own organization column now says so.** The import saves what was stated and names that column in its `review`. A listed remote table (`RemoteTable`) carries it as the new optional `organizationColumn`, and Studio names those tables when "Shared" is picked, before anything is imported.
  - **Refused, never dropped.** A column that is not among the imported ones, a `rename` that gives that column another name, and a value that is neither form answer 400 `EXTERNAL_IMPORT_ERROR`, and nothing is saved.
  - **Studio asks.** Where the deployment keeps its organizations apart, the import dialog, "Import selected" and "Sync objects" ask whose data it is, with nothing preselected, and import once it is answered. Under the `single` posture nothing is asked and the request is unchanged.
  
  An import that leaves the key out saves the same definition as before. Where the server refuses it for stating no organization scope, the refusal names the key.
- f34e5d5: feat(service-datasource)!: an import stores the digits its columns declare
  
  Clause-②: yes (narrowing)
  Metadata-protocol: none
  Skills-docs: none — no published skill teaches what an import stores; `content/docs/data-modeling/external-datasources.mdx` carries the rule and is updated here
  
  **BREAKING** Importing an external table now stores each number column's declared digits on the field: `numeric(12,2)` becomes `precision: 12, scale: 2`, and an integer column gets `scale: 0`. A write into a writable imported table with more digits than that is refused instead of silently rounded by the source. Before, PostgreSQL and MySQL stored 19.995 as 20 and the write answered as saved.
  
  Who meets it: a flow, form, integration or sync that writes a computed amount, such as a price times a rate, into a table imported **with writes allowed**. It begins to fail after the table is **next imported**; an object that is not imported again stays as it is, and a read-only one takes no writes, so nothing begins to fail there. The answer is `400 VALIDATION_FAILED` with `max_scale` ("Amount must have at most 2 decimal places (got 3)") or `max_precision` ("Amount must have at most 12 digits in total, counting 2 decimal places (got 13)"), and nothing is stored.
  
  Fix: round where the value is computed, to the places the column keeps.
  
  - FROM `amount: { dialect: 'cel', source: 'price * 0.15' }`
  - TO `amount: { dialect: 'cel', source: 'round(price * 0.15 * 100.0) / 100.0' }`, or `round(price * 0.15)` for a whole-number column
  
  What else to know:
  
  - The import that brings the limits says so: its `review` names every field that takes fewer digits than before. Studio shows these notes in the import window and in the results of "Import selected".
  - Whole-number columns take whole numbers only. This includes a bare `numeric` on MySQL, which MySQL itself stores as `decimal(10,0)`.
  - SQLite does not round, so there a write is refused that SQLite would have kept, and older rows can hold longer values. They still open, and editing another field in a form still saves, because a form sends only what changed. A write that sends the long value back is refused until it is rounded, even unchanged: an integration that sends whole records, or a form saved with nothing changed.
  - Every import changes how its numbers are shown, a read-only one too. Lists show the declared places: 12.3 reads 12.30, and a longer value kept by SQLite reads rounded (4.5 in a whole-number column reads 5). A whole-number column loses its thousands separators, 1,234,567 reads 1234567, unless the field sets `useGrouping: true`, which the next import resets.
  - A column whose digits a field cannot declare, a negative scale or one above 100, still gets no limit. The draft's and the import's `review` now say so. On Oracle, a `NUMBER` with a negative scale is read as a whole-number column instead: its field takes whole numbers only, Oracle may still round them to tens or hundreds, and no note is made.
  - An imported whole-number column can now be the `watermark.field` of a pull, which needs a field with `scale: 0`.
  - A drafted definition (`os datasource introspect`, Studio's generated source) is as before: it reports the digits beside the fields and does not write them, apart from the note above.
  
  <!-- adr-0087: registered imported-columns-keep-their-declared-digits -->
- 12ae40f: fix(service-datasource): a table or column named in Chinese imports under a readable name, with its own name as the label
  
  Clause-②: yes (widening) — a new public subpath `@objectstack/types/slug-han`; nothing is refused
  Metadata-protocol: none
  
  - **Importing an external table (`@objectstack/service-datasource`).** A column named in Chinese used to become the field `_`, then `__2`, `__3`, with labels made from those, and a table named in Chinese became the object `_`. Each is now named by its pinyin, the way Studio names a field from a Chinese label: `客户名称` → `kehu_mingcheng`, `客户ID` → `kehu_id` (it was `id`). The label is the remote name itself wherever the field name cannot carry it. A column with nothing to spell (Cyrillic, Japanese kana, bare symbols) is named by its place in the table, `column_7`, and such a table `table_` plus eight characters derived from its name; the draft's review asks for a better name. Names made only of Latin letters and digits are unchanged.
  - **Importing the same table again** keeps the names an object already gives its columns, `_`, `__2` and `usd` included, and the object's own name. Every stored field keeps reading the column it read: the fields take the remote columns' names as labels, and only a column added since is named by the new rule, also when it is spelled like a stored field. A field name a caller gave with `rename` is kept the same way. A table named partly in Chinese refreshes the object it was imported as: `客户Orders`, stored as `crm_orders`, stays `crm_orders`.
  - **The sync wizard (`@object-ui/app-shell`)** proposes an identifier for a table named in Chinese instead of leaving it empty. It now spells every table name by the shared `slugify`, so some Latin names are proposed differently too: `2024_orders` as `n_2024_orders` (it was `orders`), `Café` as `cafe` (it was `caf_`), `order__items` as `order_items`, and a name is cut at 64 characters. The proposal can be edited as before, and a sync already made is not touched.
  - **New entry `@objectstack/types/slug-han`:** `slugify`, `romanizeHan`, `needsRomanizer`, `SLUG_MAX_LENGTH` and the type `PinyinFn`, the one name-to-identifier rule the server and the Console share. It has no dependency: the caller passes in `pinyin-pro`'s `pinyin`. `@object-ui/react` exports the same functions as before.
- 19f5913: fix(app-shell): a menu entry whose `url` names its own app is marked while its page is open
  
  Clause-②: no
  Metadata-protocol: none
  
  A `url` entry such as `/apps/setup/system/settings/auth` opens `/apps/com.objectstack.setup/system/settings/auth`, the app's one address. The menu compared the two as text, so the entry was never the current page: its row was not marked, a closed group that holds it stayed closed, and in an app with areas its area was not chosen. Every such entry of Setup was affected.
  
  - The sidebar, the `nav:menu` block and the lookup that names a list page in Setup after its entry now read such an entry on the app's own address. Its link goes there directly, without a redirect. An entry that points into another app is unchanged.
  - Of two entries that open one path with different queries, the one whose query the page carries is marked.
  - An entry that opens the app's root is marked on that address only, not on every page of the app that no other entry opens.
  - The Datasources entry of Setup now names the page it opens, `/apps/setup/metadata/datasource`. The old address still redirects there.
  
  No app has to change.
- 874b620: fix(service-datasource): an imported external table whose key is not named `id` can be opened, edited and written
  
  Clause-②: no
  Metadata-protocol: none
  
  An import of a table keyed by, say, `order_no` answered 201 with nothing to review, and then no record of it worked: every row listed `id: null`, a read of one answered 400, an edit 403 and a create 503. Measured on SQLite, PostgreSQL 16 and MySQL 8.0, for a text, number, generated and uuid key.
  
  - A key of one column is now saved as the field `id`, through `external.columnMap`, and keeps the column's own name as its label. The `review` says so. This holds for every way to import or draft a table: Studio, the REST routes, the MCP tool `import_object` and `os datasource introspect`. A draft's `primaryKey` then reads `['id']`.
  - Nothing is mapped by guess. For a key of several columns, a table with no key, or a table where another column is `id` already, the `review` names the table, the reason and what to do.
  - Your own `rename` always wins. A script that imports such a table and reads the field `order_no` can keep it with `rename: { order_no: 'order_no' }`.
  - An object imported earlier keeps its fields. The `review` of a repeated import says how to repair it, and so does the page "External datasources".
  - What stays: a record created without a key on a text key column, `order_no` included, is stored with a value the platform makes. Send the `id` on a create where the key means something, as an order number does. A number key that the database does not fill needs one too. Without it the create is refused or fails on PostgreSQL and MySQL, and nothing is stored. SQLite takes text in any column but an `INTEGER PRIMARY KEY`, so there a `bigint`, `numeric` or `date` key is stored with the platform's text as well.
  - The sync wizard names the synced object's field as before (`order_no`). OData datasources are unchanged: their driver already answers the entity key as `id`.
- 9a56ad3: fix(driver-sql,service-datasource): an external datasource and a connection test never create a database
  
  Clause-②: no
  Metadata-protocol: none
  
  On PostgreSQL and MySQL, connecting to a database that does not exist created it, whoever owned the database. A mistyped name in **Test connection**, or in a saved datasource with `schemaMode: 'external'`, made an empty database on that server and answered that all was well.
  
  - **`schemaMode: 'external'` and `'validate-only'`** create no database, at a save or at a boot. The connect fails with the server's own answer, such as `database "analitycs" does not exist`.
  - **Test connection** (`POST /api/v1/datasources/test`) creates no database for any draft, a `managed` one included. When the database does not exist it now answers `ok: false` with the server's answer, where it answered `ok: true`. This holds for a new `managed` datasource too: its test fails until the datasource is saved, and saving it creates the database as before. A script that tests before it creates has to expect that answer.
  - **A `managed` datasource** is unchanged. With host and `database` given as fields, it creates a missing database when it is saved or booted. With a `url` it does so only in some combinations of settings, so create the database first.
  
  An external datasource whose database exists keeps connecting, also when the platform once created that database. If one stops connecting after the update, its database is no longer on the server: correct the `database` name, or create the database on the server.
- 8773344: fix(spec,service-datasource)!: a datasource's `ssl.ca`, `ssl.cert` and `ssl.key` take PEM text, and a file path is refused by name
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none (no published skill describes the three keys)
  
  **BREAKING** A PostgreSQL, MySQL or SQL Server connection with TLS on is refused while `ssl.ca`, `ssl.cert` or `ssl.key` of its datasource holds a text that is not PEM, such as a file path. The message names the key and says to paste the content of the file; it never repeats the value.
  
  FROM `ssl: { enabled: true, ca: '/etc/ssl/db-ca.pem' }` TO `ssl: { enabled: true, ca: '-----BEGIN CERTIFICATE-----\n…\n-----END CERTIFICATE-----' }`: paste the content of the file, with its line breaks.
  
  The descriptions said a file path works, and it never did: nothing reads the file. What a path did until now, and what changes:
  
  - In `cert` or `key` the connection failed, with an error that named no setting. It still fails, and now says what to write.
  - In `ca` with `rejectUnauthorized: true` the server's certificate could not be verified. The same.
  - In `ca` with `rejectUnauthorized: false` the database client ignored the value and the connection **opened**. After the upgrade it is refused. Paste the certificate's content into `ca`, or delete `ca`: without it the connection opens as it did before.
  
  The refusal comes when the server connects. A datasource declared in code stops the server from starting until the key is corrected when objects are bound to it, a `datasourceMapping` rule routes objects to it, it has `validation.onMismatch: 'fail'`, or it is the primary one; `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` starts the server without that datasource. One created in Setup fails alone, with a warning, and the server runs.
  
  A PostgreSQL `config.url` that sets TLS itself (`?sslmode=`, `?ssl=`, `?sslrootcert=`, `?sslnegotiation=direct`) replaces the `ssl` block, as before. The keys beside it are not used and not judged, and the connection is unchanged. A url whose own setting cannot be read, such as an `sslrootcert` that names no file, did not connect before either; there the keys are judged first.
  
  An object stored in `config.ssl`, which a save has long refused, is judged the same way when it connects. With `ssl.enabled: false` the three keys are not read and not judged. Saving a datasource is not refused.
  
  <!-- adr-0087: registered datasource-ssl-pem-text-only -->
- 39f8cd5: fix(cli,objectql,runtime): two migrations at once wait for each other on the database the project declares
  
  Two `os migrate apply` runs, or two servers that start together, take turns on
  one PostgreSQL or MySQL database. That turn was taken on the database the boot
  opened first. Where the project declares its default datasource by host and port,
  that is a local SQLite file, so nobody waited for anybody: one `os migrate apply`
  stopped on `relation … already exists`, and on a fresh database both servers
  stopped.
  
  - `os migrate apply` now takes its turn on every database it can change, in one
    fixed order, and lets go of all of them when one stays busy.
  - A server that starts takes it on every database its objects are in, and creates
    the tables of the declared default datasource inside its turn.
  - `acquireSchemaMigrationLock` accepts `also`, the other databases of a run.
    `connectDeclared` accepts `syncObjects: false`, which leaves the tables to the
    caller. Both are optional, and calls without them do what they did.
  
  **`OS_SKIP_SCHEMA_SYNC=1` now also holds for a declared default datasource.** The
  server created its tables there although the flag says that it creates none.
  Measured on an empty PostgreSQL 16 database: before, 101 tables and a running
  server; now, no table, and the server stops, as it always did for a database
  named in `OS_DATABASE_URL`. If you set this flag, run `os migrate apply` before
  you start the new version.
  
  Clause-②: yes (widening)
  Metadata-protocol: none
- 2a93707: fix(datasource): a SQL Server, Oracle or remote Turso datasource that cannot be reached shows "error", not "connected"
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Connecting to these three asked the server nothing, so a wrong password or an address where nothing answers was recorded as connected. Connecting now asks the server one question, and a failure is reported as a PostgreSQL failure is: `status: error` with the reason in `statusReason`, when the datasource is created and after a restart. At boot the same rule applies as for PostgreSQL: a datasource that objects depend on stops the boot, unless `OS_ALLOW_DRIVER_CONNECT_FAILURE` is set, and any other one is left unconnected with a warning.
  
  Before you upgrade, note what this changes for a SQL Server, Oracle or remote Turso database that is down while the server starts: the server used to start anyway, and the objects worked once the database came back. Now the start stops as described, and a datasource left unconnected stays so until a restart or until it is saved again in Setup.
  
  A failed Test of a connected datasource now sets its status to `error`, and a Test that passes sets it back. The connection pool stays in place either way, and a datasource the host's policy refused keeps showing `blocked`. After a failed connect, `remote-tables` and the other schema reads name the cause. The health check on Oracle asks `SELECT 1 FROM DUAL`, which versions before 23ai can answer.
  
  `DatasourceConnectionService` gains `recordTest` and `listReportedStates`, and `ExternalDatasourceServiceConfig` an optional `recordTest`.
- c12fbdd: fix(spec)!: a datasource address and its options follow one credential rule on every driver
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered datasource-config-address-login-positions-refused -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`. A datasource's login secret lives in the bound secret and its certificates in the datasource-level `ssl` block. The rule now covers the positions of the connection address and of the mongodb options it did not name yet.
  
  - **Refused, mysql**: an `ssl` query parameter of `config.url` whose TLS options object holds a private key (`key`). A profile name (`?ssl=Amazon%20RDS`), a boolean and an object without key material stay accepted and are served as written.
  - **Refused, every driver**: an address no database client can read because a `/`, `?` or `#` stands as it is in its password (`mysql://user:pa/ss@host/db`): what follows the `:` is not a port number and an `@` stands further on. In `config.url` and in turso's `syncUrl`. postgres already refused it; mysql, mongodb and turso now do. A readable address is not affected, whatever its path or query holds.
  - **Hidden on read, still writable**: secrets that have no slot. In a mysql `ssl` parameter the `passphrase` and `pfx` of its TLS options object; the rest of the object (`ca`, `cert`, `rejectUnauthorized`) is served. In mongodb `config.options`: `pfx`, the secrets of every `autoEncryption.kmsProviders` entry (named providers such as `aws:one` and the `accessToken` of `azure` and `gcp` included), `autoEncryption.proxyOptions.proxyPassword`, and `tlsCertificateKeyFilePassword` of each `autoEncryption.tlsOptions` provider. `pfx` as a mongodb query parameter. A save that returns the datasource as it was served keeps them. An edit of the address keeps what the address shows and drops the withheld parameter or member itself, so write it again.
  - **mongodb option names in any letter case.** The client reads the name directly under `config.options` in any letter case, so both sides of the rule do too: `Auth.password` is refused like `auth.password`, and a withheld option is named as the author spelled it. A name below the option (`password`, `kmsProviders`, `aws`) is read as documented. An edit that writes a stored option in another letter case replaces it, and the answer names the stored one in `droppedWithheldKeys`.
  - **Hidden on read, stored rows**: `password` and `authToken` with every driver, also the one a driver's own contract does not list; the `key`, `passphrase` and `pfx` of an object a mysql, postgres or mssql row holds in `config.ssl`, which is a switch today; and the login of a stored address that no client can read. The command line prints such an address without its login too.
  - **An edit in Setup stores what was entered.** A new value written at a position the read withholds is the value stored; before, the row kept its old one while the connection used the new one until the next restart. For a stored address that no client can read, saving the address as it is shown with the password in the secret field replaces it, where the host shown is certain to be the one that was meant; with a second `@` further on, for example, the stored address stays until another one is written.
  
  **What to do instead.** Move the private key and its certificates to `ssl: { enabled: true, rejectUnauthorized, ca, cert, key }` next to `driver`, as PEM text, in a datasource defined in code: a datasource made in Setup has no field for a client private key, as is the case for `ssl.key` today. The block has no slot for a passphrase, so write the key without one. Leave the password out of the address and enter it in the secret field of the connection form in Setup → Datasources, or reference it with `external.credentialsRef`; a datasource defined in code reads it from the environment variable derived from its name (`OS_DATASOURCE_WAREHOUSE_PASSWORD` for `warehouse`). A reserved character in a user name is percent-encoded (`/` is `%2F`).
  
  A row stored in the database keeps connecting as it did. A project or a built artifact that declares one of the two refused addresses is refused when it is built and when it is started, and the message names the position and where the value belongs instead. `OS_DATABASE_URL` does not pass through these doors.
- ed0c118: fix(spec,driver-sql)!: a datasource port is a whole number from 1 to 65535, and a failed connection attempt is reported like any other
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none (no published skill names a port outside the range)
  
  **BREAKING** `config.port` of a `postgres`, `mysql`, `mongodb`, `mssql` or `oracle` datasource is refused outside 1 to 65535 by `os validate`, `os build` and every create or edit of a datasource. A connection test answers `ok: false` with the same message.
  
  FROM `config: { host: 'db.internal', port: 0, database: 'app' }` TO `config: { host: 'db.internal', port: 5432, database: 'app' }`: write the port the database listens on, or leave `port` out for the driver's default.
  
  Also **BREAKING**: with a bound secret, an option of the `pg` client itself (`keepAlive`, `keepAliveInitialDelayMillis`, `connectionTimeoutMillis`, `binary`, `enableChannelBinding`, `scramMaxIterations`, `pipeline`) is no longer read from a PostgreSQL `config.url`. A stored datasource has no replacement for it. A host that relies on one builds the `SqlDriver` itself and sets it in the driver's `connection` object, where it is read as before.
  
  A stored datasource is not rewritten and does not stop a start: it is listed, opened, corrected and deleted as before. One stored with `port: 0` still opens the default port on PostgreSQL, MySQL and SQL Server, as before, and like any other is refused at its next save until the port is corrected or taken out.
  
  In `@objectstack/driver-sql`:
  
  - for PostgreSQL, CockroachDB and Redshift, the port a connection really uses is held to the same range, whether it comes from `port`, the connection URL or `PGPORT`, and the refusal names the setting;
  - for the same databases, a connection attempt that fails is reported by that attempt, whatever the cause;
  - for the same databases, a connection setting of the wrong kind is refused by name before a connection opens: `ssl` is `true`, `false` or an object of TLS options (in a URL write `sslmode=verify-full` or `sslmode=disable`), a user, database, application name or `options` is text, and a password is text, a number or a function;
  - the name of a database the driver creates is quoted as one identifier, so a name with a space, a quote or an escaped character in the URL creates the database the client then connects to. An empty name is refused, not created.
  
  In `@objectstack/service-datasource`: a PostgreSQL datasource with a URL and a bound secret takes from the URL's query the connection parameters (`sslmode`, `application_name`, `options` and the like), as one without a secret does.
  
  <!-- adr-0087: registered datasource-config-port-range-refused -->
- 7d991ab: fix(service-datasource): a generated object draft writes every name it reads as an escaped literal
  
  Clause-②: no
  Metadata-protocol: none
  
  The `*.object.ts` that `os datasource introspect` and the object-draft doors generate now holds every value taken from the remote database, or from the caller, as data: a schema, table, column or type name is an escaped string literal, a field key that is not a plain identifier is quoted, and a name shown in a comment stays on that comment's line. Control characters, line and paragraph separators, bidirectional controls and lone surrogates are written as `\uXXXX`. Whatever characters a table's name holds, the draft is one object and its `remoteName` is the table's own name.
  
  A draft of a table with ordinary names is byte for byte what it was. Nothing an author can write changes, and no draft already committed needs regenerating.
- cdaafd2: fix(spec)!: every driver's connection address is held to the same credential rule
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered datasource-config-mysql-url-query-credential-refused -->
  
  **BREAKING** accept-set narrowing, shipped as `minor`. The login secret of a datasource is bound, never written into its connection address. The postgres and turso contracts already refuse it in the address's query string; the mysql contract now does too.
  
  - **Refused at every authoring door** (`POST` / `PATCH /api/v1/datasources`, the metadata save, `os validate`, `os build`): `?password=`, `?password1=` and `?passwordSha1=` in a mysql datasource's `config.url`. Every other parameter, such as `?charset=`, stays legal.
  - **Refused in a connector URL** (`providerConfig`, `auth`): `?password1=` and `?passwordSha1=`, because the connector list includes the datasource names.
  - **Hidden on read, still writable**: secrets a client reads from the address that the datasource's one secret slot does not hold. mysql `password2` and `password3`; mongodb `proxyPassword`, `tlsCertificateKeyFilePassword`, `key`, `passphrase`, and an `authMechanismProperties` list that holds `AWS_SESSION_TOKEN`, hidden whole. The names are hidden in every driver's address, not per driver. A save that returns the address as it was served keeps them; whoever edits the address writes them again. `@objectstack/spec/data` exports the list as `HIDDEN_URL_QUERY_PARAM_NAMES`.
  - **The environment credential** (`@objectstack/runtime`): an address with a refused parameter counts as bringing its own login, so the environment credential is not read for it. A parameter that is only hidden on read does not count.
  
  **What to do instead.** Remove the parameter from the address and enter the password in the secret field of the connection form in Setup → Datasources, or reference it with `external.credentialsRef`. A datasource defined in code reads it from the environment variable derived from its name (`OS_DATASOURCE_WAREHOUSE_PASSWORD` for `warehouse`). A connector names its secret with `auth.credentialRef`.
  
  A stored row keeps connecting, and a save that does not touch the address keeps it. `OS_DATABASE_URL` does not pass through these doors.
- 08128a2: fix(service-datasource,runtime)!: a postgres datasource answers for its whole connection
  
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
- d338539: feat: a save on a remote Turso database is told apart from a lost one, and is not stored twice under one key
  
  Clause-②: yes
  Metadata-protocol: none
  
  With `shortTransactions: true` (off by default), a save now stores a row of the new platform object `sys_write_receipt` in its own transaction.
  
  - When the answer to `COMMIT` is lost, the driver asks that row. The save is answered as stored, and the work that waits for the commit runs, or as 409 `ERR_TRANSACTION_ENDED` with nothing stored. `ERR_TRANSACTION_OUTCOME_UNKNOWN` is left for a database that cannot be asked for 15 seconds.
  - `IDataDriver.beginShortTransaction?()` takes a `receipt`: one save is stored per `receipt.id`. A second one with the same content throws, as a rule before it runs, with the records of the first (`SaveAlreadyStoredError` in `@objectstack/driver-turso`; the contract's types are `SaveReceipt` and `StoredSaveRecord`); other content is refused with 422 `ERR_IDEMPOTENCY_KEY_REUSED`.
  - `sys_write_receipt` holds hashes, ids and actions, no field values. It has no API, and rows are deleted after 7 days. Every database gets the table with its next schema sync, empty unless short transactions are on. While they are on and it is missing, the driver does not declare `shortTransactions` and logs an error.
  - The new `@objectstack/core` exports `receiptOfSave`, `saveReceiptFor` and `storedSaveRecordsOf` are for the platform's own batch doors, like `saveUnitOf`.
- 83101be: feat(driver-turso): the host is told how long each short transaction waited for the database, held its write lock, and how it ended
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `new TursoDriver({ …, shortTransactions: true, onShortTransaction: (reading) => … })` calls back once per short transaction with `waitedMs`, `heldMs`, `requests` and `outcome`, and no data of the save. Host code sets it; the `config` of a datasource does not take the key.
- Updated dependencies [4c6923d]
- Updated dependencies [11a513d]
- Updated dependencies [815d00e]
- Updated dependencies [b08059b]
- Updated dependencies [3342d36]
- Updated dependencies [815d00e]
- Updated dependencies [f2a3ef3]
- Updated dependencies [101585b]
- Updated dependencies [c584bcc]
- Updated dependencies [a173a3c]
- Updated dependencies [3240c8a]
- Updated dependencies [1180845]
- Updated dependencies [a26d685]
- Updated dependencies [53fc00b]
- Updated dependencies [e46c261]
- Updated dependencies [f281490]
- Updated dependencies [70e4759]
- Updated dependencies [90e9e2b]
- Updated dependencies [259b4e6]
- Updated dependencies [4848a6c]
- Updated dependencies [7461a1b]
- Updated dependencies [d5966cd]
- Updated dependencies [5556b4c]
- Updated dependencies [f21e44d]
- Updated dependencies [31b4f79]
- Updated dependencies [c75e85c]
- Updated dependencies [66e3236]
- Updated dependencies [2477b84]
- Updated dependencies [d156225]
- Updated dependencies [a6e397f]
- Updated dependencies [d64c775]
- Updated dependencies [1d6694e]
- Updated dependencies [49ebb32]
- Updated dependencies [0c7959c]
- Updated dependencies [c26b3c6]
- Updated dependencies [f18a1b8]
- Updated dependencies [79606e5]
- Updated dependencies [7b8072c]
- Updated dependencies [2bc14ef]
- Updated dependencies [e4e6a8b]
- Updated dependencies [aba2bd7]
- Updated dependencies [26ecc96]
- Updated dependencies [547ad54]
- Updated dependencies [3625b39]
- Updated dependencies [259b4e6]
- Updated dependencies [3c36c35]
- Updated dependencies [2cf6526]
- Updated dependencies [c668f87]
- Updated dependencies [be76641]
- Updated dependencies [4907260]
- Updated dependencies [e4a88c2]
- Updated dependencies [97ca42c]
- Updated dependencies [65a3ada]
- Updated dependencies [ccce3f1]
- Updated dependencies [2a74566]
- Updated dependencies [f93438b]
- Updated dependencies [f93438b]
- Updated dependencies [ccce3f1]
- Updated dependencies [bf2ce07]
- Updated dependencies [b781b5a]
- Updated dependencies [3595d65]
- Updated dependencies [0a47c5a]
- Updated dependencies [8863221]
- Updated dependencies [4f02fdf]
- Updated dependencies [62c7d13]
- Updated dependencies [1a53139]
- Updated dependencies [95aea0d]
- Updated dependencies [1645420]
- Updated dependencies [e616fe4]
- Updated dependencies [9fd2f02]
- Updated dependencies [db8ee02]
- Updated dependencies [a844a80]
- Updated dependencies [7b46174]
- Updated dependencies [0a131f8]
- Updated dependencies [7e91033]
- Updated dependencies [c8142d6]
- Updated dependencies [35b28d6]
- Updated dependencies [942e6de]
- Updated dependencies [adff987]
- Updated dependencies [f4df3a1]
- Updated dependencies [adff987]
- Updated dependencies [c8dbaa8]
- Updated dependencies [49eff8a]
- Updated dependencies [d4ff527]
- Updated dependencies [83b3d03]
- Updated dependencies [ba75be8]
- Updated dependencies [c828771]
- Updated dependencies [52311bb]
- Updated dependencies [a17f8bd]
- Updated dependencies [465d011]
- Updated dependencies [6ad334a]
- Updated dependencies [9dadb5b]
- Updated dependencies [5762ff4]
- Updated dependencies [63c1d06]
- Updated dependencies [4871475]
- Updated dependencies [ba0b78a]
- Updated dependencies [e4763ed]
- Updated dependencies [e3095d5]
- Updated dependencies [0214814]
- Updated dependencies [d1e10d1]
- Updated dependencies [1ae9f34]
- Updated dependencies [7d8a50a]
- Updated dependencies [df9fddd]
- Updated dependencies [1555f9c]
- Updated dependencies [142f598]
- Updated dependencies [bb7c9d5]
- Updated dependencies [b943379]
- Updated dependencies [3660fd5]
- Updated dependencies [e351710]
- Updated dependencies [95b6441]
- Updated dependencies [2aabcde]
- Updated dependencies [c579b87]
- Updated dependencies [8d116fc]
- Updated dependencies [877dec7]
- Updated dependencies [160e342]
- Updated dependencies [b2ba440]
- Updated dependencies [cd1ebf5]
- Updated dependencies [db1cb3f]
- Updated dependencies [0dce3b2]
- Updated dependencies [ce61bd0]
- Updated dependencies [473dc1c]
- Updated dependencies [9cec8fd]
- Updated dependencies [896a77f]
- Updated dependencies [b6832cf]
- Updated dependencies [b3f4664]
- Updated dependencies [d656f97]
- Updated dependencies [b9c24da]
- Updated dependencies [17268d4]
- Updated dependencies [a22d4ee]
- Updated dependencies [103c54b]
- Updated dependencies [83697e6]
- Updated dependencies [ead82c3]
- Updated dependencies [590963f]
- Updated dependencies [b2c2d2a]
- Updated dependencies [0302b6c]
- Updated dependencies [bd0b854]
- Updated dependencies [5c30fb5]
- Updated dependencies [2f0afd3]
- Updated dependencies [752363f]
- Updated dependencies [baf4e8c]
- Updated dependencies [2616903]
- Updated dependencies [65705a2]
- Updated dependencies [6cb499d]
- Updated dependencies [bdda6cc]
- Updated dependencies [e7d8393]
- Updated dependencies [b6a9040]
- Updated dependencies [3918944]
- Updated dependencies [0fb3ab7]
- Updated dependencies [e2cda71]
- Updated dependencies [e01dbc4]
- Updated dependencies [6ac6bc0]
- Updated dependencies [3e3199c]
- Updated dependencies [2b031ff]
- Updated dependencies [5edf1d2]
- Updated dependencies [a2a26ab]
- Updated dependencies [7bce322]
- Updated dependencies [1be6a09]
- Updated dependencies [4d8be2c]
- Updated dependencies [1fd9f3a]
- Updated dependencies [ffe79a2]
- Updated dependencies [43d8b41]
- Updated dependencies [a509018]
- Updated dependencies [da58113]
- Updated dependencies [7a1efc8]
- Updated dependencies [b9e6c45]
- Updated dependencies [f24b710]
- Updated dependencies [1e528d0]
- Updated dependencies [a1a6ef7]
- Updated dependencies [29f54dd]
- Updated dependencies [05a5cfc]
- Updated dependencies [f28aecc]
- Updated dependencies [8c1b17e]
- Updated dependencies [ea8651b]
- Updated dependencies [a8e3037]
- Updated dependencies [6ec77ca]
- Updated dependencies [f6406c8]
- Updated dependencies [5cebb41]
- Updated dependencies [c979ba5]
- Updated dependencies [da53019]
- Updated dependencies [0aaa3a4]
- Updated dependencies [0d1ff1d]
- Updated dependencies [9c40ffc]
- Updated dependencies [88ea89f]
- Updated dependencies [171530a]
- Updated dependencies [5ea6c4c]
- Updated dependencies [94650e7]
- Updated dependencies [d6991bd]
- Updated dependencies [b03a7df]
- Updated dependencies [e4697e9]
- Updated dependencies [4d00ac5]
- Updated dependencies [577b3b0]
- Updated dependencies [5092b5b]
- Updated dependencies [2b81ead]
- Updated dependencies [63c5587]
- Updated dependencies [d9fd5a4]
- Updated dependencies [2db81e2]
- Updated dependencies [7949539]
- Updated dependencies [3b060da]
- Updated dependencies [7a981f7]
- Updated dependencies [3e477bd]
- Updated dependencies [509c0a0]
- Updated dependencies [c37597b]
- Updated dependencies [fe1c39d]
- Updated dependencies [099fb6a]
- Updated dependencies [6231c90]
- Updated dependencies [67aaba9]
- Updated dependencies [161d77f]
- Updated dependencies [98b8f4f]
- Updated dependencies [6231c90]
- Updated dependencies [842cb5c]
- Updated dependencies [0a746e1]
- Updated dependencies [7b32597]
- Updated dependencies [f157d8d]
- Updated dependencies [71b10e5]
- Updated dependencies [70e3c41]
- Updated dependencies [bd997fc]
- Updated dependencies [585275d]
- Updated dependencies [e7b5f35]
- Updated dependencies [7df350d]
- Updated dependencies [8ad74a9]
- Updated dependencies [78608f8]
- Updated dependencies [5cfa297]
- Updated dependencies [c4ade50]
- Updated dependencies [1e587b6]
- Updated dependencies [2441a7a]
- Updated dependencies [2441a7a]
- Updated dependencies [9e0685d]
- Updated dependencies [7501e72]
- Updated dependencies [808b276]
- Updated dependencies [b376cc8]
- Updated dependencies [394c4bb]
- Updated dependencies [11cb717]
- Updated dependencies [03104b0]
- Updated dependencies [55c682d]
- Updated dependencies [c36375a]
- Updated dependencies [b08b869]
- Updated dependencies [f5a9bd6]
- Updated dependencies [f2883d1]
- Updated dependencies [dd3c79a]
- Updated dependencies [d5665c3]
- Updated dependencies [103b16a]
- Updated dependencies [5ba042d]
- Updated dependencies [bd6539f]
- Updated dependencies [f0f255d]
- Updated dependencies [6b56f3e]
- Updated dependencies [de3050b]
- Updated dependencies [7097146]
- Updated dependencies [c245405]
- Updated dependencies [5042ee7]
- Updated dependencies [e684348]
- Updated dependencies [595f07b]
- Updated dependencies [4ada480]
- Updated dependencies [76a5e67]
- Updated dependencies [c592db6]
- Updated dependencies [092fcd5]
- Updated dependencies [8e29d2d]
- Updated dependencies [f15fe5b]
- Updated dependencies [15a0e9e]
- Updated dependencies [945a6b7]
- Updated dependencies [746a64b]
- Updated dependencies [d7f7290]
- Updated dependencies [7658dc8]
- Updated dependencies [cc8a0d8]
- Updated dependencies [660744d]
- Updated dependencies [4bfc1f4]
- Updated dependencies [a77f7aa]
- Updated dependencies [d571c42]
- Updated dependencies [2849019]
- Updated dependencies [cb8da87]
- Updated dependencies [4a9b07e]
- Updated dependencies [d802299]
- Updated dependencies [c1e90ad]
- Updated dependencies [287ecd6]
- Updated dependencies [da69403]
- Updated dependencies [37fee99]
- Updated dependencies [4c89bcd]
- Updated dependencies [4502342]
- Updated dependencies [91337af]
- Updated dependencies [5db01f4]
- Updated dependencies [c356c04]
- Updated dependencies [a186d68]
- Updated dependencies [3903b28]
- Updated dependencies [9b3088c]
- Updated dependencies [d343cb9]
- Updated dependencies [6415a0f]
- Updated dependencies [496d06a]
- Updated dependencies [52555a2]
- Updated dependencies [cf5c08e]
- Updated dependencies [d6c2382]
- Updated dependencies [f9cc2a8]
- Updated dependencies [e5aabf5]
- Updated dependencies [b535805]
- Updated dependencies [641bbc0]
- Updated dependencies [7206756]
- Updated dependencies [4354e26]
- Updated dependencies [9ba1bc0]
- Updated dependencies [a03b7e8]
- Updated dependencies [8f5b22f]
- Updated dependencies [86e3be6]
- Updated dependencies [a24493b]
- Updated dependencies [0dcfc43]
- Updated dependencies [7f47c10]
- Updated dependencies [e2c2a52]
- Updated dependencies [fea154e]
- Updated dependencies [ae2251f]
- Updated dependencies [55f0059]
- Updated dependencies [8674aba]
- Updated dependencies [c4b4e28]
- Updated dependencies [94f9b12]
- Updated dependencies [8627dfd]
- Updated dependencies [45eece5]
- Updated dependencies [e32ed74]
- Updated dependencies [d4f6018]
- Updated dependencies [05fd5b7]
- Updated dependencies [eee52ca]
- Updated dependencies [e1f47ae]
- Updated dependencies [0bddcb5]
- Updated dependencies [66abe4e]
- Updated dependencies [dc975f3]
- Updated dependencies [77af6ee]
- Updated dependencies [e0cb389]
- Updated dependencies [afd853c]
- Updated dependencies [deffbf0]
- Updated dependencies [863ee04]
- Updated dependencies [b7c549c]
- Updated dependencies [0d137ee]
- Updated dependencies [3970890]
- Updated dependencies [5e79c27]
- Updated dependencies [3e5f0cd]
- Updated dependencies [ca6ec40]
- Updated dependencies [a783a25]
- Updated dependencies [1f1b2db]
- Updated dependencies [72f96be]
- Updated dependencies [f4c32f6]
- Updated dependencies [e356b87]
- Updated dependencies [4d758c9]
- Updated dependencies [cae9d21]
- Updated dependencies [bc20a7d]
- Updated dependencies [87ca4a4]
- Updated dependencies [b31aa29]
- Updated dependencies [bb80438]
- Updated dependencies [84f3cac]
- Updated dependencies [f727a7c]
- Updated dependencies [9ee3eeb]
- Updated dependencies [7e1a1d0]
- Updated dependencies [dd19ff0]
- Updated dependencies [2b3c8a3]
- Updated dependencies [64d8a89]
- Updated dependencies [2d64897]
- Updated dependencies [58eb9f9]
- Updated dependencies [016bb1a]
- Updated dependencies [395e6f6]
- Updated dependencies [208f4e7]
- Updated dependencies [feee648]
- Updated dependencies [32e0eac]
- Updated dependencies [6d8238a]
- Updated dependencies [ac4e11f]
- Updated dependencies [3c63b09]
- Updated dependencies [b689d34]
- Updated dependencies [8bd5d5f]
- Updated dependencies [aef95d2]
- Updated dependencies [c22b8cb]
- Updated dependencies [1a44249]
- Updated dependencies [0302694]
- Updated dependencies [87a283c]
- Updated dependencies [41a3b70]
- Updated dependencies [c11aad6]
- Updated dependencies [5214dbd]
- Updated dependencies [50296b7]
- Updated dependencies [70f63bc]
- Updated dependencies [03e7db2]
- Updated dependencies [2d64897]
- Updated dependencies [fc720fa]
- Updated dependencies [32e225c]
- Updated dependencies [4b8ffc9]
- Updated dependencies [d0d5baf]
- Updated dependencies [b1824e5]
- Updated dependencies [463ca7e]
- Updated dependencies [4bf052c]
- Updated dependencies [eab5d15]
- Updated dependencies [dd9d238]
- Updated dependencies [0307d66]
- Updated dependencies [44a1375]
- Updated dependencies [db673d7]
- Updated dependencies [f95471f]
- Updated dependencies [5ee600a]
- Updated dependencies [e5cc244]
- Updated dependencies [29916c0]
- Updated dependencies [8c5666a]
- Updated dependencies [cc0f275]
- Updated dependencies [31f5b10]
- Updated dependencies [4b342a9]
- Updated dependencies [1488b8e]
- Updated dependencies [e09b596]
- Updated dependencies [5ad29d4]
- Updated dependencies [1f93687]
- Updated dependencies [1da04d6]
- Updated dependencies [648304f]
- Updated dependencies [1115352]
- Updated dependencies [d4e6807]
- Updated dependencies [f0f18a8]
- Updated dependencies [3894020]
- Updated dependencies [4972935]
- Updated dependencies [e4f4935]
- Updated dependencies [9d3f04e]
- Updated dependencies [885d761]
- Updated dependencies [b7b0bb0]
- Updated dependencies [5216d15]
- Updated dependencies [7c19ac3]
- Updated dependencies [b85dbe4]
- Updated dependencies [11090b8]
- Updated dependencies [80c88bc]
- Updated dependencies [5113048]
- Updated dependencies [38a9327]
- Updated dependencies [c043a79]
- Updated dependencies [e7946ec]
- Updated dependencies [0bd7f02]
- Updated dependencies [cfa291a]
- Updated dependencies [693f29e]
- Updated dependencies [f5eb61f]
- Updated dependencies [7ecd1bd]
- Updated dependencies [e30cff2]
- Updated dependencies [21b4e54]
- Updated dependencies [5d83780]
- Updated dependencies [f220baa]
- Updated dependencies [7e8d62c]
- Updated dependencies [84c9001]
- Updated dependencies [46a5cbc]
- Updated dependencies [af74c0e]
- Updated dependencies [69ee0df]
- Updated dependencies [87ff483]
- Updated dependencies [502e36c]
- Updated dependencies [40cd543]
- Updated dependencies [35e4404]
- Updated dependencies [d5e607e]
- Updated dependencies [e079194]
- Updated dependencies [6ff326c]
- Updated dependencies [d59b415]
- Updated dependencies [0855a71]
- Updated dependencies [8188bbf]
- Updated dependencies [92147f5]
- Updated dependencies [a22879d]
- Updated dependencies [9453dfe]
- Updated dependencies [0498a31]
- Updated dependencies [f6b59e6]
- Updated dependencies [a7cd740]
- Updated dependencies [9427c0e]
- Updated dependencies [d7d4a4d]
- Updated dependencies [54e88d4]
- Updated dependencies [e3af294]
- Updated dependencies [90bd287]
- Updated dependencies [4b34e1a]
- Updated dependencies [110d6b7]
- Updated dependencies [8a6c80b]
- Updated dependencies [73c5566]
- Updated dependencies [c5256a7]
- Updated dependencies [f423573]
- Updated dependencies [75061c3]
- Updated dependencies [58f6fcc]
- Updated dependencies [1294586]
- Updated dependencies [dcc057b]
- Updated dependencies [06e1f91]
- Updated dependencies [6b0150c]
- Updated dependencies [f9ee636]
- Updated dependencies [7d2e3cd]
- Updated dependencies [f464cd4]
- Updated dependencies [12031a3]
- Updated dependencies [167191e]
- Updated dependencies [aa697c6]
- Updated dependencies [06b61b0]
- Updated dependencies [088cf57]
- Updated dependencies [481226f]
- Updated dependencies [bca2629]
- Updated dependencies [2a41584]
- Updated dependencies [e14e2ff]
- Updated dependencies [0f8e0ca]
- Updated dependencies [aecc79e]
- Updated dependencies [4ab4b00]
- Updated dependencies [166fd66]
- Updated dependencies [08b775b]
- Updated dependencies [94840c9]
- Updated dependencies [c040c39]
- Updated dependencies [ffb6be5]
- Updated dependencies [cb0254f]
- Updated dependencies [7d3594d]
- Updated dependencies [791d80c]
- Updated dependencies [23be5a2]
- Updated dependencies [5c8aa9c]
- Updated dependencies [183c84f]
- Updated dependencies [9357e4a]
- Updated dependencies [5793467]
- Updated dependencies [9ed97b4]
- Updated dependencies [e1f7c94]
- Updated dependencies [ed1a11b]
- Updated dependencies [8d14ae9]
- Updated dependencies [ee03ff8]
- Updated dependencies [9890078]
- Updated dependencies [fe1dc02]
- Updated dependencies [6c6b627]
- Updated dependencies [e21a7a8]
- Updated dependencies [56e3840]
- Updated dependencies [d13c413]
- Updated dependencies [3a7166e]
- Updated dependencies [01dca60]
- Updated dependencies [266e3dd]
- Updated dependencies [6b79e2c]
- Updated dependencies [f70d090]
- Updated dependencies [f0b1db5]
- Updated dependencies [c8334ee]
- Updated dependencies [3dcc5fc]
- Updated dependencies [b00e06f]
- Updated dependencies [dcd610b]
- Updated dependencies [78bdff6]
- Updated dependencies [960b871]
- Updated dependencies [77b9c1c]
- Updated dependencies [51016a3]
- Updated dependencies [3c29e75]
- Updated dependencies [1f8ae50]
- Updated dependencies [de56ea8]
- Updated dependencies [94b3081]
- Updated dependencies [fbdf1f0]
- Updated dependencies [ad231d5]
- Updated dependencies [84f7bb5]
- Updated dependencies [aa74450]
- Updated dependencies [fb7fd0c]
- Updated dependencies [6c463cc]
- Updated dependencies [3f21ce3]
- Updated dependencies [74b8d2c]
- Updated dependencies [636929d]
- Updated dependencies [f530f22]
- Updated dependencies [14a5c9d]
- Updated dependencies [ce992d8]
- Updated dependencies [c23098c]
- Updated dependencies [4c6936e]
- Updated dependencies [1c690f9]
- Updated dependencies [7fa69ef]
- Updated dependencies [fc2ef30]
- Updated dependencies [7808e32]
- Updated dependencies [346fb90]
- Updated dependencies [1b80e58]
- Updated dependencies [fc0f669]
- Updated dependencies [e6e5da5]
- Updated dependencies [1325e14]
- Updated dependencies [8f83b2e]
- Updated dependencies [9aac550]
- Updated dependencies [3da872c]
- Updated dependencies [f7490c0]
- Updated dependencies [c4df167]
- Updated dependencies [295d24c]
- Updated dependencies [34b135b]
- Updated dependencies [aea20fe]
- Updated dependencies [aea20fe]
- Updated dependencies [9e9f40b]
- Updated dependencies [e3edde2]
- Updated dependencies [8e75fe2]
- Updated dependencies [6f8921c]
- Updated dependencies [ee008ba]
- Updated dependencies [08eb3a3]
- Updated dependencies [6fc662d]
- Updated dependencies [24eb2d4]
- Updated dependencies [fe94a60]
- Updated dependencies [2481f9e]
- Updated dependencies [5379f01]
- Updated dependencies [493297b]
- Updated dependencies [7a55063]
- Updated dependencies [f2bc30a]
- Updated dependencies [f2bc30a]
- Updated dependencies [7e4b0e5]
- Updated dependencies [96b832f]
- Updated dependencies [c24313a]
- Updated dependencies [33c3a35]
- Updated dependencies [fc8da51]
- Updated dependencies [17c7dd1]
- Updated dependencies [b4b3fb8]
- Updated dependencies [adc8bc4]
- Updated dependencies [e0ee078]
- Updated dependencies [82b545b]
- Updated dependencies [6434c8a]
- Updated dependencies [2ccfb14]
- Updated dependencies [f82b0ec]
- Updated dependencies [0b5944f]
- Updated dependencies [5810116]
- Updated dependencies [4b5af49]
- Updated dependencies [727fbf1]
- Updated dependencies [d0f2958]
- Updated dependencies [f34e5d5]
- Updated dependencies [993031a]
- Updated dependencies [84366d7]
- Updated dependencies [93afcf2]
- Updated dependencies [9d3cc77]
- Updated dependencies [ef43bf2]
- Updated dependencies [81f6e74]
- Updated dependencies [a19eb90]
- Updated dependencies [6d64f5b]
- Updated dependencies [5e8adf4]
- Updated dependencies [0b65c35]
- Updated dependencies [0ebaa5e]
- Updated dependencies [89140d4]
- Updated dependencies [63a5c35]
- Updated dependencies [9822696]
- Updated dependencies [12ae40f]
- Updated dependencies [b689ef7]
- Updated dependencies [4ed816a]
- Updated dependencies [1ad747f]
- Updated dependencies [82fc3ba]
- Updated dependencies [17b8548]
- Updated dependencies [1d0dab4]
- Updated dependencies [65d8358]
- Updated dependencies [11a7f80]
- Updated dependencies [8d9aaa0]
- Updated dependencies [dba742f]
- Updated dependencies [30fc2db]
- Updated dependencies [3416b8f]
- Updated dependencies [6022bc6]
- Updated dependencies [7e4bd05]
- Updated dependencies [c02db7d]
- Updated dependencies [9a9b120]
- Updated dependencies [5f2f43f]
- Updated dependencies [eff7a8b]
- Updated dependencies [be37e8f]
- Updated dependencies [0286028]
- Updated dependencies [017c5ab]
- Updated dependencies [5155646]
- Updated dependencies [e2e1167]
- Updated dependencies [62d626a]
- Updated dependencies [8132f83]
- Updated dependencies [3ebd94c]
- Updated dependencies [1db8920]
- Updated dependencies [f5ef024]
- Updated dependencies [6998c85]
- Updated dependencies [8b5c059]
- Updated dependencies [ca97532]
- Updated dependencies [fbe3d10]
- Updated dependencies [728082e]
- Updated dependencies [a55f8a1]
- Updated dependencies [db556c6]
- Updated dependencies [09b7bec]
- Updated dependencies [783bb9d]
- Updated dependencies [a64ee51]
- Updated dependencies [0dd18f3]
- Updated dependencies [0089770]
- Updated dependencies [596e851]
- Updated dependencies [0538da3]
- Updated dependencies [8b483f5]
- Updated dependencies [be3fde5]
- Updated dependencies [8b513a1]
- Updated dependencies [f8bd78b]
- Updated dependencies [4c00cd9]
- Updated dependencies [6ba064b]
- Updated dependencies [bca8268]
- Updated dependencies [9a8401c]
- Updated dependencies [40f2a2a]
- Updated dependencies [103cf20]
- Updated dependencies [bead039]
- Updated dependencies [682dc96]
- Updated dependencies [21c4f11]
- Updated dependencies [e8dfa72]
- Updated dependencies [80916f0]
- Updated dependencies [51afa61]
- Updated dependencies [23b7133]
- Updated dependencies [50e46f7]
- Updated dependencies [a1bb004]
- Updated dependencies [ba2c714]
- Updated dependencies [8b5b150]
- Updated dependencies [fae8e88]
- Updated dependencies [b8bbaad]
- Updated dependencies [6968906]
- Updated dependencies [40f2df3]
- Updated dependencies [ac6e4c5]
- Updated dependencies [397ffff]
- Updated dependencies [d291abc]
- Updated dependencies [e50ebd3]
- Updated dependencies [60bb6ad]
- Updated dependencies [69fcd26]
- Updated dependencies [2b9d152]
- Updated dependencies [26b7542]
- Updated dependencies [1567efd]
- Updated dependencies [6cd6786]
- Updated dependencies [9929aad]
- Updated dependencies [62fad27]
- Updated dependencies [68385c9]
- Updated dependencies [96bdc0c]
- Updated dependencies [358e113]
- Updated dependencies [84030e7]
- Updated dependencies [150a8f1]
- Updated dependencies [0dd1b6e]
- Updated dependencies [8b80a1f]
- Updated dependencies [01d6eef]
- Updated dependencies [3f4a682]
- Updated dependencies [c0c9ffe]
- Updated dependencies [fdec6a7]
- Updated dependencies [c9f75cc]
- Updated dependencies [1c5f574]
- Updated dependencies [3213bdd]
- Updated dependencies [5aae6e3]
- Updated dependencies [17c9d0d]
- Updated dependencies [c85cbd1]
- Updated dependencies [b156524]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [70ac84f]
- Updated dependencies [ac1c9a3]
- Updated dependencies [3c63447]
- Updated dependencies [8a31f1f]
- Updated dependencies [66ee374]
- Updated dependencies [afc34f6]
- Updated dependencies [dca9a4d]
- Updated dependencies [ab7c0ab]
- Updated dependencies [905e47a]
- Updated dependencies [3191edd]
- Updated dependencies [e435502]
- Updated dependencies [ecc9b4f]
- Updated dependencies [3d2061e]
- Updated dependencies [f8dbcfd]
- Updated dependencies [c487260]
- Updated dependencies [1b16b05]
- Updated dependencies [c941e11]
- Updated dependencies [663dbca]
- Updated dependencies [1dfc827]
- Updated dependencies [82e1377]
- Updated dependencies [874b620]
- Updated dependencies [fc5b48b]
- Updated dependencies [49b8efb]
- Updated dependencies [9a56ad3]
- Updated dependencies [fa213c7]
- Updated dependencies [4169105]
- Updated dependencies [49a9053]
- Updated dependencies [a0ee361]
- Updated dependencies [4836c07]
- Updated dependencies [a4144c0]
- Updated dependencies [4953aac]
- Updated dependencies [1a34dfc]
- Updated dependencies [19ceb3b]
- Updated dependencies [12e6b15]
- Updated dependencies [524d99e]
- Updated dependencies [7f32622]
- Updated dependencies [db66fab]
- Updated dependencies [cac5fed]
- Updated dependencies [c79f946]
- Updated dependencies [6e13de7]
- Updated dependencies [de8761b]
- Updated dependencies [f02985c]
- Updated dependencies [00645bb]
- Updated dependencies [8773344]
- Updated dependencies [e4cf0a2]
- Updated dependencies [c34b261]
- Updated dependencies [407c63b]
- Updated dependencies [ffabac8]
- Updated dependencies [c7c6991]
- Updated dependencies [7b65262]
- Updated dependencies [0429a0e]
- Updated dependencies [b30fce9]
- Updated dependencies [1b8a074]
- Updated dependencies [3be042f]
- Updated dependencies [2d46d62]
- Updated dependencies [b850354]
- Updated dependencies [7fc83e3]
- Updated dependencies [2cdd524]
- Updated dependencies [40cbb80]
- Updated dependencies [cd65755]
- Updated dependencies [b7eda01]
- Updated dependencies [3b82bec]
- Updated dependencies [3bc66f3]
- Updated dependencies [8d9724f]
- Updated dependencies [8e79fa6]
- Updated dependencies [36e21e0]
- Updated dependencies [84f4919]
- Updated dependencies [dab0d32]
- Updated dependencies [137d960]
- Updated dependencies [51a5194]
- Updated dependencies [96a4e1c]
- Updated dependencies [1ea2643]
- Updated dependencies [7bebda0]
- Updated dependencies [5b98d88]
- Updated dependencies [71a3880]
- Updated dependencies [d9dbc5c]
- Updated dependencies [8b34a70]
- Updated dependencies [e1418c1]
- Updated dependencies [f90de7a]
- Updated dependencies [e2e9bd3]
- Updated dependencies [04a9123]
- Updated dependencies [d312da9]
- Updated dependencies [fef7709]
- Updated dependencies [df72c1b]
- Updated dependencies [7ba7692]
- Updated dependencies [26ffcb1]
- Updated dependencies [d0ecc3b]
- Updated dependencies [1061c61]
- Updated dependencies [74ad094]
- Updated dependencies [dcbc9a6]
- Updated dependencies [89dffad]
- Updated dependencies [7591791]
- Updated dependencies [11a2fd0]
- Updated dependencies [3775622]
- Updated dependencies [3306328]
- Updated dependencies [c0a96ed]
- Updated dependencies [e5cd574]
- Updated dependencies [a775911]
- Updated dependencies [0b23774]
- Updated dependencies [0b23774]
- Updated dependencies [6563856]
- Updated dependencies [3bebc0f]
- Updated dependencies [3357a24]
- Updated dependencies [8f637fe]
- Updated dependencies [a214433]
- Updated dependencies [c087a03]
- Updated dependencies [2a93707]
- Updated dependencies [c12fbdd]
- Updated dependencies [35d0ed2]
- Updated dependencies [ed0c118]
- Updated dependencies [617d557]
- Updated dependencies [8654050]
- Updated dependencies [9f0cd25]
- Updated dependencies [a26f3ff]
- Updated dependencies [83f3f17]
- Updated dependencies [b9bcc37]
- Updated dependencies [3d8ac4f]
- Updated dependencies [f0c3a97]
- Updated dependencies [058ab49]
- Updated dependencies [2f44e88]
- Updated dependencies [4799bcc]
- Updated dependencies [0e91235]
- Updated dependencies [bbc8b00]
- Updated dependencies [e5cd574]
- Updated dependencies [a9cdefb]
- Updated dependencies [bc14365]
- Updated dependencies [cda8802]
- Updated dependencies [90bbb78]
- Updated dependencies [6a318a2]
- Updated dependencies [4b50c2e]
- Updated dependencies [daf50bb]
- Updated dependencies [67f673c]
- Updated dependencies [640d5f9]
- Updated dependencies [1c01a6f]
- Updated dependencies [c21e757]
- Updated dependencies [73cc7be]
- Updated dependencies [27342ed]
- Updated dependencies [b26f06f]
- Updated dependencies [f981e0e]
- Updated dependencies [13d304a]
- Updated dependencies [3af3191]
- Updated dependencies [b3ed5a8]
- Updated dependencies [a325173]
- Updated dependencies [a325173]
- Updated dependencies [e15f44a]
- Updated dependencies [58cd18d]
- Updated dependencies [e7eedf7]
- Updated dependencies [33e8b13]
- Updated dependencies [ebb175a]
- Updated dependencies [c8e7724]
- Updated dependencies [f740ce0]
- Updated dependencies [f71b2f0]
- Updated dependencies [cdaafd2]
- Updated dependencies [37eb8d3]
- Updated dependencies [27bd956]
- Updated dependencies [a8c5383]
- Updated dependencies [acf6297]
- Updated dependencies [ce32b01]
- Updated dependencies [72c9d11]
- Updated dependencies [c8f29ed]
- Updated dependencies [a85c9ff]
- Updated dependencies [3924fdf]
- Updated dependencies [90a72b3]
- Updated dependencies [43e8d62]
- Updated dependencies [68d2158]
- Updated dependencies [38391a9]
- Updated dependencies [c46cae2]
- Updated dependencies [ca6b61b]
- Updated dependencies [9e5e5c4]
- Updated dependencies [cf17558]
- Updated dependencies [46015a9]
- Updated dependencies [3965282]
- Updated dependencies [8774649]
- Updated dependencies [53a5e3e]
- Updated dependencies [27a0c43]
- Updated dependencies [08128a2]
- Updated dependencies [4d4fe1c]
- Updated dependencies [9f96835]
- Updated dependencies [6f97086]
- Updated dependencies [93c070a]
- Updated dependencies [d338539]
- Updated dependencies [fee01fb]
- Updated dependencies [c06d999]
- Updated dependencies [df50f34]
- Updated dependencies [89315ce]
- Updated dependencies [f6708fb]
- Updated dependencies [1ce16e4]
- Updated dependencies [0021454]
- Updated dependencies [9247715]
- Updated dependencies [1cc1eb5]
- Updated dependencies [274f3a2]
- Updated dependencies [3ab18c8]
- Updated dependencies [15428bd]
- Updated dependencies [f19fe6d]
- Updated dependencies [d5a63a5]
- Updated dependencies [09cf707]
- Updated dependencies [c2eeb93]
- Updated dependencies [06b8015]
- Updated dependencies [012a02a]
- Updated dependencies [b0396a2]
- Updated dependencies [a0b32aa]
- Updated dependencies [101f479]
- Updated dependencies [83101be]
- Updated dependencies [e28c864]
- Updated dependencies [0186f13]
- Updated dependencies [fc32f68]
- Updated dependencies [8f0048d]
- Updated dependencies [2a60d89]
- Updated dependencies [fe2471e]
- Updated dependencies [5b83b84]
- Updated dependencies [9fa80d8]
- Updated dependencies [e7945d2]
- Updated dependencies [742f100]
- Updated dependencies [7ba9931]
- Updated dependencies [15428bd]
- Updated dependencies [5ba727d]
- Updated dependencies [63e4a8c]
- Updated dependencies [9d40a85]
- Updated dependencies [3c2a8e2]
- Updated dependencies [3298f62]
- Updated dependencies [e756916]
- Updated dependencies [f6708fb]
- Updated dependencies [8b4251f]
- Updated dependencies [4edaa5a]
- Updated dependencies [e21975f]
- Updated dependencies [ee0802f]
- Updated dependencies [112a0d3]
  - @objectstack/spec@19.1.0
  - @objectstack/core@19.1.0
  - @objectstack/driver-sql@19.1.0
  - @objectstack/metadata-core@19.1.0
  - @objectstack/driver-turso@19.1.0
  - @objectstack/driver-memory@19.1.0
  - @objectstack/types@19.1.0
  - @objectstack/driver-sqlite-wasm@19.1.0
  - @objectstack/driver-mongodb@19.1.0

## 19.0.0

### Minor Changes

- 79d7153: fix(service-datasource): a datasource created in Setup is saved through the kernel save, into a named package, and a create naming none is refused `422 WRITABLE_PACKAGE_REQUIRED`
  
  Clause-②: yes (narrowing) — narrowed: a Setup datasource create naming no package is refused, and an edit of a datasource whose stored config or pool the schema refuses is refused until it sends the block corrected; widened in the same change: the `@objectstack/spec/kernel` exports `getMetadataTypeCarryForwardRetirement` and `MetadataCarryForwardRetirement`
  Metadata-protocol: narrowed
  Skills-docs: updated here — content/docs/data-modeling/external-datasources.mdx (a datasource created in Setup is saved into the writable package the request names; skills/** teach no Setup datasource create)
  
  <!-- adr-0087: registered setup-datasource-create-names-package -->
  
  **BREAKING** accept-set narrowing (ADR-0070 D1; ruling record 7408558495).
  
  - **Before:** `POST /api/v1/datasources` (the Setup "Datasources" create) inserted its row straight into the metadata table, bound to no package, so it was the one create door the kernel's package-less create judgment never saw.
  - **Now:** the door's create, edit (`PATCH /api/v1/datasources/{name}`) and credential migration (`POST /api/v1/datasources/{name}/migrate-credential`) are saved through the kernel save, and every judge of that save answers them. A create names its package with `package` in the request body; naming none answers `422 WRITABLE_PACKAGE_REQUIRED` in this door's words, the writable packages on `error.details.writablePackages`, nothing stored and the secret sealed for the request removed again. An empty or non-string `package` answers `400 VALIDATION_ERROR`. An edit and a migration are saved in the package the row is stored in. No new exemption: the reference to the secret the door has just sealed is stated to the save by server code only (never by any HTTP or MCP door), and passes the own-reference rule only when it is the body's reference and no other stored datasource row holds it. A host with no metadata save answers `503 SERVICE_UNAVAILABLE` instead of writing the row itself.
  - **Imports land with their datasource.** An object imported from a datasource added in Setup is saved in the package that datasource is stored in; from a package-less one it still lands loose.
  - **Console:** the Setup datasource editor shows the refusal in the server's words with one button per writable package, and picking one sends the create again into that package.
  - **Not touched:** the door's delete (`DELETE /api/v1/datasources/{name}`) still removes the row directly.
  
  ## FROM → TO
  
  | FROM | TO |
  |:---|:---|
  | `POST /api/v1/datasources` `{ "name": "wh", "driver": "postgres", … }` | `POST /api/v1/datasources` `{ "name": "wh", "driver": "postgres", …, "package": "my_pkg" }` |
  | `PATCH /api/v1/datasources/{name}` `{ "active": false }` on a datasource whose stored `config` or `pool` the schema refuses for anything but an inline credential (answered `400 DATASOURCE_ADMIN_ERROR`, naming the key) | `PATCH /api/v1/datasources/{name}` `{ "active": false, "config": { …the stored config without the key the refusal names } }` |
  
  One-line fix: name the writable package the new datasource belongs to; on the second arm, send the corrected `config` (or `pool`) with the edit. An edit of an existing datasource is saved in place on the body a read serves: the credentials a row stored before inline credentials were refused still holds in `config` are carried forward by the save, so its `label` and `active: false` edits keep saving, and a row whose stored config or pool the schema now refuses for any other reason is refused until the edit sends it corrected.
  
  - **A bound reference retires the inline credential, on every door.** A datasource save whose body binds `external.credentialsRef` no longer carries the driver's inline credential slot (`config.password`; turso's `config.authToken`) forward from the stored row: the row is written without it, and the save names each dropped position on its answer (`advisories`, rule `withheld-key-dropped`; the admin door's update answer as `droppedWithheldKeys`). With a reference bound the connect path never reads that slot. The credential migration (`POST /api/v1/datasources/{name}/migrate-credential`) therefore leaves the reference and no inline password at rest, after a restart too. Former alias spellings and a URL-embedded password are still carried forward, and the migration still reports them as `remaining`.

### Patch Changes

- 58b513a: **Shipped in 19.0.0-next.2**, whose CHANGELOG missed this entry; listed here one prerelease late.
  
  feat(spec)!: an action's `locations` say what it acts on, not the part of the page it sits in
  
  **BREAKING** (19.0.0): `ACTION_LOCATIONS` is `list`, `record`, `record_page`, `record_row`, `record_related`, `record_section`. The four words that named a part of a page are retired: `list_toolbar`, `list_item`, `record_header` and `record_more`. `record` is new: the action acts on one record, so it is drawn on the record page's header and in each list row's menu. Which actions are buttons and in what order stays the object's `actionLayout`.
  
  Clause-②: yes (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37895
  
  <!-- adr-0087: registered action-locations-acted-on -->
  
  A replacement with a registered conversion, so `yes (narrowing)` as on main's precedents (`.changeset/pre/37086-define-metadata-form-rename.md`, `.changeset/pre/37304-knowledge-source-governed-type.md`). Narrowed: the four retired words are refused wherever a location is read. Widened in the same change: the four newly accepted values `list`, `record`, `record_page` and `record_row` at the same positions; the new `@object-ui/types` export `actionFoldedIntoMenu`; and eight new `@object-ui/i18n` Studio keys for the location labels (en, zh), which replace the eight keys of the retired words.
  
  FROM → TO (each action is drawn in exactly the places it was drawn before):
  
  - `locations: ['list_toolbar']` → `locations: ['list']`.
  - `locations: ['list_item']` → `locations: ['record_row']`.
  - `locations: ['record_header']` or `['record_more']` → `locations: ['record_page']`.
  - `record_header` or `record_more` beside `list_item` → `locations: ['record']`.
  - `locations: ['record_more']` without `record_header` (the action lived only in the record header's ⋯ menu) → `locations: ['record_page'], component: 'action:menu'`. The fold is the action's `component`, the key that already sends an action into an action bar's overflow menu.
  - A component's single `location` (`record:quick_actions`, `action:group`, `action:bar`): `list_toolbar` → `list`, `list_item` → `record_row`, `record_header` → `record_page`.
  
  An old word is refused at authoring with the word to write instead. `os migrate meta --from 18 --write` rewrites sources (ADR-0087 conversion `action-locations-acted-on`, retired from the load path from day one, as every protocol-19 entry). Stored items (`applyConversionsToStoredItem`, `os migrate meta --stored`) and built artifacts replay the same conversion. It leaves a TODO, and changes nothing, where no lossless rewrite exists: a `record_more`-only action also on `list_toolbar` that does not already carry `component: 'action:menu'` (the list toolbar folds `action:menu` too); an action at `record_header` with an authored `component: 'action:menu'` (the record page header folded it into its ⋯ menu while a `record:quick_actions` bar at `record_header` drew it as a button, and `record_page` has one state for both); a component whose `location` is `record_more`; and an `action:group` at `record_header` with a `record_more`-only member. A site left as stored keeps its old word, which a protocol-19 runtime matches to no surface: that action or block is drawn nowhere until it is rewritten by hand. The protocol-19 upgrade guide carries the same step as the semantic entry `action-locations-page-parts-retired`.
  
  Also in this change:
  
  - `@object-ui/types`: `actionRendersAt` reads `record` as covering `record_page` and `record_row`. The new `actionFoldedIntoMenu(action)` answers whether an action is folded into the ⋯ (`component: 'action:menu'`). `arrangedHeaderActions` pins and unpins through `component` and no longer writes locations.
  - `@object-ui/components`: the record `page:header` routes every folded action to its ⋯ menu, and every other `record_page` action takes the inline budget, as `record_header` actions did.
  - `@object-ui/plugin-detail`: `record:quick_actions` defaults to `record_page` and leaves folded actions out at that location, as it left out `record_more`-only ones. The related list reads `record` as a row action.
  - `@object-ui/core`, `@objectstack/runtime`: the record-scoped checks (`isRecordScopedAction`, `requiresRecord`) accept `record`.
  - `@objectstack/lint`: the record-page header, related-list and action-layout rules read the new words.
  - Studio: the action inspector, the `record:quick_actions` location dropdown and the action preview offer `record` and draw the fold as "record_page · ⋯".
  - `@objectstack/platform-objects`, the examples and every other package: declarations and prose rewritten to the new words. The packages listed as `patch` change comments, test fixtures or authoring copy, except three that ship rewritten words: `@objectstack/plugin-approvals` and `@objectstack/service-datasource` (their declared actions' `locations`) and `@object-ui/layout` (a location literal it passes at runtime).
  
  Not moved: #37895 (the `skills/**` teaching of the new words; Blocked-by this change).
- 9609c13: feat(spec)!: retire the `ask_ai` action type — the shell's 「问 AI」 entry is the one way into the assistant
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: follow-up #37857
  
  <!-- adr-0087: registered action-type-ask-ai-removed, ui-action-type-ask-ai-retired -->
  
  **BREAKING** enum value removal on `ActionType` (`@objectstack/spec/ui`), ADR-0160 D7 as its seventh amendment rules. `ask_ai` was published only on the 19 prerelease line (`19.0.0-next.0`) and in no stable release; it leaves before 19.0.0 with no compatibility shim. A button per page is a second entry to the assistant, and the shell's 「问 AI」 entry in the page header already opens on the record in view. The accepted cost: a list row has no ask-AI action of its own.
  
  | FROM | TO |
  |:--|:--|
  | `{ name: 'ask_about_case', type: 'ask_ai', locations: ['record_page'] }` | nothing: delete the action and every reference to it; the shell's 「问 AI」 entry opens on the record |
  | `{ type: 'action:button', properties: { actionType: 'ask_ai' } }` | nothing: delete the row |
  
  The one-line fix: delete each `ask_ai` action and every name that points at it (a page header's `actions`, a list view's `rowActions` / `bulkActions`, a related list's `actions`, a quick-actions list, a record alert's `actionName`, an app navigation entry). `os migrate meta --from 18` lists the edits; `--write` deletes an `ask_ai` action that nothing in the stack names and every inline row and container member that spells it, and leaves a named one, with its references, for you to delete by hand.
  
  - **`@objectstack/spec`**: every slot that takes an action type refuses `ask_ai` with one prescription: a declared or inline action's `type`, an `action:button` / `action:icon` row's `actionType`, an `action:group` / `action:menu` member's `type`, and a dashboard header action's `actionType`. The D2 conversion `action-type-ask-ai-removed` (retired from the load path) deletes, over sources, only what nothing names and, at rest (stored rows, built artifacts), every `ask_ai` action, row and member. The D3 entry `ui-action-type-ask-ai-retired` names what is done by hand. `applyConversionsToStoredItem` now answers `undefined` when the chain leaves no item of a row, which a stored `action` row of this type is; `ConversionContext` gains `atRest`. `ActionSchema`'s ask_ai refinements and the dashboard's record-less refusal leave with the type.
  - **`@objectstack/metadata-protocol`**, **`@objectstack/metadata`**, **`@objectstack/core`**, **`@objectstack/service-datasource`**: a stored row the seam yields no item of is registered and served as nothing. The database loader still finds it by name, so `DELETE /api/v1/meta/action/<name>` removes it, and `migrateStoredMetadata` lists it `skipped` with that instruction instead of re-saving it.
  - **`@objectstack/runtime`**: the action-execution branches for `ask_ai` are gone.
  - **`@object-ui/core`**: `ActionRunner.setAssistantFocusHandler`, `ActionRunner.drawsAction`, `ActionRunner.bulkRefusal`, `isAskAiAction` and the `AssistantFocus` / `AssistantFocusHandler` types are removed; `ActionEngine` no longer filters undrawn actions or refuses a bulk run of one.
  - **`@object-ui/react`**: `<ActionProvider onAskAi>` and `useDrawsAction()` are removed.
  - **`@object-ui/components`**, **`@object-ui/plugin-grid`**, **`@object-ui/plugin-detail`**: the renderers drop their drawn-action gates.
  - **`@object-ui/app-shell`**: `setChatFocus` and its `follow` option are removed; the conversation's record pin is set from the composer chip only. `useAskAiHandler`, `AiSurfaceState.focusServed` and the catalog `focus` lookup behind them leave with the type. This also closes #37827, the record page that dropped the shell's ask-AI handler: there is no handler left to drop.
  
  Correction to two prerelease notes already published in `19.0.0-next.0` (`.changeset/pre/37142-ask-ai-action-type.md` and the `setChatFocus` line of `.changeset/pre/36999-conversation-focus.md`): the `ask_ai` action type and the `setChatFocus` setter they announce do not ship in 19.0.0. The in-composer record pin from #36999 stays.
- eb8895f: Setup entries contributed by capability packages name the new group ids; the Approvals Inbox leaves Setup
  
  Clause-②: no
  Metadata-protocol: none
  
  Setup's navigation was regrouped into ten groups (#39050). The entries these packages contribute now name the new group ids directly, so a boot carrying them draws no `nav_contribution_group_renamed` notice. Where a retired group was split, each entry names the group the regrouping put it in:
  
  - **Access & Sharing:** Position Holders and Permission Set Assignment (`@objectstack/plugin-security`, formerly in People & Organization) after Positions and Permissions, then Sharing Rules and Record Shares (`@objectstack/plugin-sharing`).
  - **Apps & AI:** Browse Marketplace (`@objectstack/cloud-connection`) right after Installed Apps; Knowledge and Knowledge Sync Status (`@objectstack/service-knowledge`) before AI Model Service; Connect an AI Assistant (`@objectstack/mcp`) last.
  - **Routing & Approvals:** Requests, Action History and Delegations (`@objectstack/plugin-approvals`), then Assignment Rules, Queues and Queue Members (`@objectstack/plugin-sharing`). Moving these three does not change who sees them. Each already carries the `manage_platform_settings` gate that Routing & Approvals requires, so a Setup user without that permission was not shown them before and is not shown them now.
  - **Audit & Data:** the Audit Log (`@objectstack/plugin-audit`) first.
  - **Company Settings:** Branding (`@objectstack/service-settings`) first.
  - **Notifications:** Notification Templates first and Notification Preferences after the email and SMS channels (`@objectstack/service-messaging`).
  - **Login & Security:** SSO Providers and SCIM Credentials (`@objectstack/plugin-auth`), when wired.
  - **Integrations & Developer:** Datasources (`@objectstack/service-datasource`), Cloud Connection (`@objectstack/cloud-connection`), Webhooks and HTTP Deliveries (`@objectstack/plugin-webhooks`), Slack (`@objectstack/service-messaging`).
  
  Connect an AI Assistant keeps its Setup audience: it sat in a group gated on `manage_platform_settings`, and Apps & AI carries no gate, so the entry now carries that gate itself. A Setup user without `manage_platform_settings` still does not see it; everyone keeps the Account app's entry.
  
  The Approvals Inbox entry (`nav_approvals_inbox`) is no longer in Setup. It opened the caller's own approval inbox, the page the personal app's inbox opens; Setup keeps the administrator's entries (Requests, Action History, Delegations). A request opened from Requests is its record page, where the decision is taken. The inbox's own address is unchanged.
  
  No action needed: nothing an app author writes changes.
- c9a2c40: fix(spec,metadata-protocol,service-datasource): a datasource save that changes the driver no longer stores the old driver's credential
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an admin who edits a datasource that still holds an inline credential from before the write door refused one (a legacy `config.password`, or a password inside a URL), and re-points it at another driver, in Setup or through `PUT /api/v1/meta/datasource/...`.
  
  - **Before:** a read withholds that credential, and the save puts back whatever the read withheld. With a new driver the save stored the old driver's credential on the new driver's `config`, while the Setup door built the live pool without it. The row and the pool disagreed, and the next restart connected the new driver with a credential meant for the old one.
  - **Now:** when the driver changes (a legacy spelling of the same driver, such as `postgresql` for `postgres`, is no change), the save drops every withheld `config` position of the stored row and names each drop on its answer (`withheld-key-dropped`), a URL sent back exactly as the read served it included. A URL sent back as served is stored as served, without the old password; a withheld slot such as `config.password` is stored without the key. The Setup door relays the drop as `droppedWithheldKeys`, and its live registry entry holds the same `config` as the stored row. An edit that keeps the driver keeps the stored credential, as before.
  - `MetadataCarryForwardRetirement` (from `@objectstack/spec/kernel`) takes an optional second argument, the stored body the save replaces. Existing retirements that take one argument keep working.
- 7017e4e: fix(data): weekly data sweep, run 2
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Working-calendar exception dates (`@objectstack/objectql`).** An exception create the write hooks cannot read for (a write that runs in no organization outside `single`, or a record naming an organization other than the one the write runs in, the shape of a seed load that pins no organization in an install with several) is now refused on `calendar` with its own reason: the date's organization could not be determined, so name it on the record and write it under that organization. It used to get the calendar-of-its-own-organization sentence, which sent authors to check the calendar. The foreign-calendar and missing-calendar refusals keep their one shared reason, word for word. Still `400 VALIDATION_FAILED`, field code `invalid_value`.
  - **Datasource and connector saves (`@objectstack/metadata-protocol`).** The `withheld-key-dropped` advisory's message no longer says nothing at runtime read the dropped value or that the row holds nothing there: after a datasource changes driver the old driver's credential was read at runtime, and the row may hold what the author sent at that position (a new URL). The rule id, path and severity are unchanged.
  - **Standard unit names (`@objectstack/platform-objects`).** Each translated `messages.standardUnit<CODE>` name records the digest of the English base it was translated from. When `STANDARD_UNIT_NAMES` in `@objectstack/spec` changes a name, the translated bundles serve the new English name for it until that locale is re-translated, instead of the old translation with no flag, the same rule the other hand-authored bundle sections follow.
  - **Datasource save registration (`@objectstack/service-datasource`).** A code comment now says what the registered datasource holds at each position a save dropped. No behaviour change.
  - **Kanban swimlanes (`@object-ui/plugin-kanban`).** A swimlane field value stored as an empty text now sits in the `Uncategorized` row with the records that have no value, as the column lanes already put them in one lane. Before, those records got a row of their own and were also counted, unmarked, in `Uncategorized`'s whole count, so on a board holding a window of its query that count read too high (objectstack#38261).
  - **Unit catalog read (`@object-ui/fields`).** The quantity display's read of the organization's units and decimal places keeps a refusal (`401` / `403`) for the session, but reads again after any other failure, which used to leave every code without its label or decimal places until a reload. A table past one page (2000 rows) is read page after page, where it used to stop at the first page in silence (objectstack#37472).
- e090bdd: fix: the remaining first-party create paths say they are creates (createOnly), so a name the package already holds is refused instead of saved over
  
  Clause-②: no
  Metadata-protocol: none
  
  Who sees it: an administrator copying a permission set or a flow, adding a datasource in Setup, or an author creating a view, a shared view, a report, a dashboard from the design mode's Add menu item, a hook, an action, or an app from the bare Create app page.
  
  - **Before:** these creates sent only the first-write pin (`If-None-Match: *` / `parentVersion: null`), which checks one lifecycle only. The two clone doors and the new datasource checked for a published row of the name, so a pending draft of that name in the landing package let the copy or datasource be published beside it, where the draft's later publish replaced it. The console creates checked for a pending draft, so over an item the package held published they wrote the new body as its draft, and the creates that publish at once (shared view, report, design-mode dashboard) then replaced the live item.
  - **Now:** each of them also sends `createOnly: true`. The server refuses the save `409 METADATA_CONFLICT` and writes nothing when the package holds the name published or as a pending draft. The clone doors answer their own name-taken refusal, the datasource door its "Datasource 'X' already exists." refusal, and the console creates the Studio taken-name sentence, which names the identifier once and the holder's label when it has one. The bare Create app page says "An application with the identifier “X” already exists." Edits through the same helpers (share at once, public forms, in-place saves, a listed hook or action) still save over their item as before.
- 0401f07: fix(service-datasource): the Setup datasource door decides "same driver" the way the metadata save does
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Who sees it: an admin who edits a datasource in Setup (the `PATCH /datasources/:name` edit door).
  
  - **Respelled driver.** An edit that only respells the driver (`postgres` to `postgresql`) is the same driver: the pool, the row and the registry entry keep the stored password.
  - **Driver change.** Every credential the old driver withheld is dropped from the row, the registry entry and the pool, and each drop is named in `droppedWithheldKeys`, whether or not the edit sends `config`. An edit that keeps the driver keeps every stored credential, as before.
  - A driver change that omits `config` on a row holding a legacy inline credential the new driver refuses, which used to answer `400`, now succeeds and names the dropped credential.
- Updated dependencies [2fa5aec]
- Updated dependencies [18cba2c]
- Updated dependencies [1a55571]
- Updated dependencies [b645624]
- Updated dependencies [c7478b3]
- Updated dependencies [0296d97]
- Updated dependencies [8236d9b]
- Updated dependencies [1d28405]
- Updated dependencies [b02484e]
- Updated dependencies [7a3f86c]
- Updated dependencies [9abc732]
- Updated dependencies [80ff391]
- Updated dependencies [52a2398]
- Updated dependencies [b503291]
- Updated dependencies [f38a3ca]
- Updated dependencies [1cbcf46]
- Updated dependencies [1c05546]
- Updated dependencies [38f702c]
- Updated dependencies [42b4d09]
- Updated dependencies [22e1089]
- Updated dependencies [4ffe9d3]
- Updated dependencies [e606bab]
- Updated dependencies [9670e99]
- Updated dependencies [8455490]
- Updated dependencies [c2a3e61]
- Updated dependencies [b38e133]
- Updated dependencies [34f7078]
- Updated dependencies [895dd43]
- Updated dependencies [f796089]
- Updated dependencies [8f49499]
- Updated dependencies [b68f9ae]
- Updated dependencies [2e9e1ac]
- Updated dependencies [8e46424]
- Updated dependencies [f4dbcc2]
- Updated dependencies [9c29d73]
- Updated dependencies [4d5cfa9]
- Updated dependencies [0739dee]
- Updated dependencies [0b539b6]
- Updated dependencies [bb76b8c]
- Updated dependencies [89364b4]
- Updated dependencies [dfc6bbf]
- Updated dependencies [97b9d1e]
- Updated dependencies [0f29688]
- Updated dependencies [24cc61f]
- Updated dependencies [5ecf937]
- Updated dependencies [2df9691]
- Updated dependencies [f19e6c6]
- Updated dependencies [feb9b79]
- Updated dependencies [b7d2474]
- Updated dependencies [50f85e9]
- Updated dependencies [4b1eb0e]
- Updated dependencies [c0716ed]
- Updated dependencies [7bd5d28]
- Updated dependencies [cf4d9b2]
- Updated dependencies [8856afc]
- Updated dependencies [d9bc148]
- Updated dependencies [9062756]
- Updated dependencies [c42a045]
- Updated dependencies [d33183a]
- Updated dependencies [d578952]
- Updated dependencies [65b67be]
- Updated dependencies [1caee8c]
- Updated dependencies [cdb327f]
- Updated dependencies [6ffa816]
- Updated dependencies [09ba0c7]
- Updated dependencies [b863d2b]
- Updated dependencies [e75a528]
- Updated dependencies [5dd856f]
- Updated dependencies [5dd856f]
- Updated dependencies [be2df75]
- Updated dependencies [61722e9]
- Updated dependencies [c0484c8]
- Updated dependencies [8384d18]
- Updated dependencies [f6902e9]
- Updated dependencies [df81f4c]
- Updated dependencies [ed906d5]
- Updated dependencies [e6fa510]
- Updated dependencies [99ece3c]
- Updated dependencies [3cfa5bc]
- Updated dependencies [bfd1049]
- Updated dependencies [2495486]
- Updated dependencies [16a96ac]
- Updated dependencies [f4de1de]
- Updated dependencies [53c9575]
- Updated dependencies [7411f9b]
- Updated dependencies [e114324]
- Updated dependencies [f71d488]
- Updated dependencies [f44758b]
- Updated dependencies [f7b172f]
- Updated dependencies [a0b01fa]
- Updated dependencies [5d2ce34]
- Updated dependencies [ab04434]
- Updated dependencies [59392ed]
- Updated dependencies [74a15cb]
- Updated dependencies [c99156e]
- Updated dependencies [c8e9bec]
- Updated dependencies [7ee7a61]
- Updated dependencies [9b6db73]
- Updated dependencies [7c122ff]
- Updated dependencies [f98f18c]
- Updated dependencies [401eb44]
- Updated dependencies [29f1280]
- Updated dependencies [eb7ad70]
- Updated dependencies [de25d58]
- Updated dependencies [fe19096]
- Updated dependencies [4fb7169]
- Updated dependencies [d953558]
- Updated dependencies [af566c2]
- Updated dependencies [81f2ff8]
- Updated dependencies [cedc094]
- Updated dependencies [bb1c55d]
- Updated dependencies [d7c257e]
- Updated dependencies [40e22f1]
- Updated dependencies [5dbcc02]
- Updated dependencies [bc9ace2]
- Updated dependencies [d6be99d]
- Updated dependencies [88ae2f9]
- Updated dependencies [1e49699]
- Updated dependencies [0a1b69c]
- Updated dependencies [2e07e61]
- Updated dependencies [643fe3b]
- Updated dependencies [0a3dd40]
- Updated dependencies [6b51822]
- Updated dependencies [f3c9d42]
- Updated dependencies [8df7bf2]
- Updated dependencies [170ca48]
- Updated dependencies [d33bf5a]
- Updated dependencies [850bcec]
- Updated dependencies [ad3d04f]
- Updated dependencies [236c804]
- Updated dependencies [c261a7c]
- Updated dependencies [58570d8]
- Updated dependencies [f548bdc]
- Updated dependencies [e72f2aa]
- Updated dependencies [907b378]
- Updated dependencies [521b4f6]
- Updated dependencies [f2a990b]
- Updated dependencies [a23164e]
- Updated dependencies [8c5a81e]
- Updated dependencies [81c68b3]
- Updated dependencies [6db1dc2]
- Updated dependencies [78437e2]
- Updated dependencies [751e839]
- Updated dependencies [ed4d322]
- Updated dependencies [eb683b8]
- Updated dependencies [c06dac7]
- Updated dependencies [0628e08]
- Updated dependencies [b7fe94a]
- Updated dependencies [0b2118f]
- Updated dependencies [81eae2b]
- Updated dependencies [ad65d82]
- Updated dependencies [cb5a975]
- Updated dependencies [92e0475]
- Updated dependencies [d12ac84]
- Updated dependencies [9a82465]
- Updated dependencies [ad92dfd]
- Updated dependencies [b572420]
- Updated dependencies [bb89b2d]
- Updated dependencies [8da2b7e]
- Updated dependencies [abf1eeb]
- Updated dependencies [ec545de]
- Updated dependencies [7c9b22b]
- Updated dependencies [9742142]
- Updated dependencies [f3a8a13]
- Updated dependencies [543585d]
- Updated dependencies [70194ff]
- Updated dependencies [0002eaf]
- Updated dependencies [7a5ae65]
- Updated dependencies [70d07fd]
- Updated dependencies [73f2cf4]
- Updated dependencies [60e79ed]
- Updated dependencies [561fe12]
- Updated dependencies [595844b]
- Updated dependencies [f722411]
- Updated dependencies [28588d0]
- Updated dependencies [3b58921]
- Updated dependencies [c45dd80]
- Updated dependencies [48c5484]
- Updated dependencies [cb2d6aa]
- Updated dependencies [d463c46]
- Updated dependencies [7501d0c]
- Updated dependencies [58b513a]
- Updated dependencies [acf3b33]
- Updated dependencies [45ef94e]
- Updated dependencies [573a376]
- Updated dependencies [cbc06ff]
- Updated dependencies [8f141a2]
- Updated dependencies [d24e4ab]
- Updated dependencies [f66340a]
- Updated dependencies [fed637c]
- Updated dependencies [4997cae]
- Updated dependencies [7e1b2b9]
- Updated dependencies [37c9ccb]
- Updated dependencies [7a7ab47]
- Updated dependencies [c23e556]
- Updated dependencies [08f4bad]
- Updated dependencies [c3a4a30]
- Updated dependencies [89ce4fb]
- Updated dependencies [70f454a]
- Updated dependencies [8644ce7]
- Updated dependencies [8aecf6d]
- Updated dependencies [b4c99b8]
- Updated dependencies [8ddadc1]
- Updated dependencies [a03bc4e]
- Updated dependencies [a56e1da]
- Updated dependencies [27ee984]
- Updated dependencies [1f1cd21]
- Updated dependencies [b1c41e5]
- Updated dependencies [ea1b70a]
- Updated dependencies [10321fa]
- Updated dependencies [021524c]
- Updated dependencies [129e637]
- Updated dependencies [13f5466]
- Updated dependencies [ff6f976]
- Updated dependencies [00aa574]
- Updated dependencies [d95d34f]
- Updated dependencies [76eea0f]
- Updated dependencies [84b1e0c]
- Updated dependencies [151e812]
- Updated dependencies [6210a08]
- Updated dependencies [81c1ae9]
- Updated dependencies [51b67f1]
- Updated dependencies [66452df]
- Updated dependencies [4f9a3f8]
- Updated dependencies [1cda7ea]
- Updated dependencies [9c57bd2]
- Updated dependencies [43ae80e]
- Updated dependencies [5078f2f]
- Updated dependencies [01967c3]
- Updated dependencies [5078f2f]
- Updated dependencies [8b1841f]
- Updated dependencies [012f0a1]
- Updated dependencies [dedc16c]
- Updated dependencies [227e952]
- Updated dependencies [422df61]
- Updated dependencies [06c1f54]
- Updated dependencies [489d9fe]
- Updated dependencies [c349576]
- Updated dependencies [c063734]
- Updated dependencies [0439a04]
- Updated dependencies [5bf7242]
- Updated dependencies [f92d271]
- Updated dependencies [adb65d1]
- Updated dependencies [adb65d1]
- Updated dependencies [3d4f423]
- Updated dependencies [d7f299c]
- Updated dependencies [f9fda2a]
- Updated dependencies [91138ec]
- Updated dependencies [9981f27]
- Updated dependencies [87af66e]
- Updated dependencies [3801775]
- Updated dependencies [40570d6]
- Updated dependencies [3c617a2]
- Updated dependencies [f42afe7]
- Updated dependencies [49c8e0f]
- Updated dependencies [2a6f26a]
- Updated dependencies [ddd5941]
- Updated dependencies [b7dee0e]
- Updated dependencies [68250f6]
- Updated dependencies [fd462c5]
- Updated dependencies [d15e439]
- Updated dependencies [6831e04]
- Updated dependencies [efaafe3]
- Updated dependencies [875ae40]
- Updated dependencies [1de73c0]
- Updated dependencies [da50177]
- Updated dependencies [fe0473d]
- Updated dependencies [7e9c50c]
- Updated dependencies [6f82fd0]
- Updated dependencies [5cf9941]
- Updated dependencies [204356a]
- Updated dependencies [59571b2]
- Updated dependencies [e845656]
- Updated dependencies [c94191d]
- Updated dependencies [ebac615]
- Updated dependencies [49ad529]
- Updated dependencies [d58bf7a]
- Updated dependencies [dbe0716]
- Updated dependencies [3550665]
- Updated dependencies [98b17fe]
- Updated dependencies [148c6eb]
- Updated dependencies [c3c04a2]
- Updated dependencies [7291c6f]
- Updated dependencies [bebc2cf]
- Updated dependencies [8d60333]
- Updated dependencies [db46566]
- Updated dependencies [0a71cde]
- Updated dependencies [66452df]
- Updated dependencies [c279520]
- Updated dependencies [c279520]
- Updated dependencies [038ccf5]
- Updated dependencies [e0b0471]
- Updated dependencies [2776e88]
- Updated dependencies [4925039]
- Updated dependencies [4ebe9a1]
- Updated dependencies [c3da753]
- Updated dependencies [191235b]
- Updated dependencies [9a65a48]
- Updated dependencies [9b99640]
- Updated dependencies [712df42]
- Updated dependencies [33a0d4f]
- Updated dependencies [083e040]
- Updated dependencies [579b857]
- Updated dependencies [50b4bf8]
- Updated dependencies [6b7b305]
- Updated dependencies [91875c7]
- Updated dependencies [520cf3f]
- Updated dependencies [1bc265f]
- Updated dependencies [39fafc0]
- Updated dependencies [ee2ffca]
- Updated dependencies [b1490f2]
- Updated dependencies [44ccf94]
- Updated dependencies [1dbf19a]
- Updated dependencies [7d6742a]
- Updated dependencies [14badad]
- Updated dependencies [f4d6bc5]
- Updated dependencies [3e87d7b]
- Updated dependencies [8071f35]
- Updated dependencies [f07d63a]
- Updated dependencies [709a087]
- Updated dependencies [fd9ac00]
- Updated dependencies [54dc93a]
- Updated dependencies [3c53b85]
- Updated dependencies [56c9cae]
- Updated dependencies [5df10ec]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [440574f]
- Updated dependencies [7b68db9]
- Updated dependencies [c826e8a]
- Updated dependencies [8fbae19]
- Updated dependencies [d2caaec]
- Updated dependencies [319b06f]
- Updated dependencies [b620c4b]
- Updated dependencies [7870900]
- Updated dependencies [98099ea]
- Updated dependencies [3ffa92d]
- Updated dependencies [0b87f12]
- Updated dependencies [2db5c6c]
- Updated dependencies [9609c13]
- Updated dependencies [cd10d6a]
- Updated dependencies [da08375]
- Updated dependencies [b316afa]
- Updated dependencies [8b47659]
- Updated dependencies [86ce7a3]
- Updated dependencies [d769237]
- Updated dependencies [49c09ed]
- Updated dependencies [fea0712]
- Updated dependencies [9cbb41b]
- Updated dependencies [08a1a89]
- Updated dependencies [8db60b1]
- Updated dependencies [f9c6f92]
- Updated dependencies [a145e24]
- Updated dependencies [d59478f]
- Updated dependencies [adcaae4]
- Updated dependencies [6e2a8f2]
- Updated dependencies [a7f7f3f]
- Updated dependencies [34daac1]
- Updated dependencies [03f39cc]
- Updated dependencies [898b056]
- Updated dependencies [d085e6c]
- Updated dependencies [bd46e3d]
- Updated dependencies [9da8804]
- Updated dependencies [cf4d9b2]
- Updated dependencies [216524a]
- Updated dependencies [c665d05]
- Updated dependencies [d95948d]
- Updated dependencies [d994002]
- Updated dependencies [7971d24]
- Updated dependencies [a549983]
- Updated dependencies [61cde6d]
- Updated dependencies [ba2d960]
- Updated dependencies [e78d743]
- Updated dependencies [945334e]
- Updated dependencies [4fd11b9]
- Updated dependencies [6c5a317]
- Updated dependencies [b29b77a]
- Updated dependencies [f5f77c8]
- Updated dependencies [f4d02e6]
- Updated dependencies [f19ee34]
- Updated dependencies [91fc398]
- Updated dependencies [c1fb1fe]
- Updated dependencies [a5fe764]
- Updated dependencies [d042837]
- Updated dependencies [af457fe]
- Updated dependencies [c35318c]
- Updated dependencies [1dccbb1]
- Updated dependencies [babd67f]
- Updated dependencies [62eecbc]
- Updated dependencies [b993a58]
- Updated dependencies [e542b7b]
- Updated dependencies [a5e71ae]
- Updated dependencies [0d68ce2]
- Updated dependencies [2d6102c]
- Updated dependencies [4b57756]
- Updated dependencies [0346b57]
- Updated dependencies [f13adae]
- Updated dependencies [e6b424b]
- Updated dependencies [8338d07]
- Updated dependencies [58695bb]
- Updated dependencies [94b3463]
- Updated dependencies [5704d13]
- Updated dependencies [d316627]
- Updated dependencies [f576dee]
- Updated dependencies [643519b]
- Updated dependencies [9e0ca91]
- Updated dependencies [3872243]
- Updated dependencies [147f389]
- Updated dependencies [d7d4605]
- Updated dependencies [c8b1dbb]
- Updated dependencies [f950e92]
- Updated dependencies [fc198b2]
- Updated dependencies [44d0f88]
- Updated dependencies [1095535]
- Updated dependencies [dbf6d27]
- Updated dependencies [951cd61]
- Updated dependencies [c69722e]
- Updated dependencies [51a31e0]
- Updated dependencies [aca32d2]
- Updated dependencies [7f72b49]
- Updated dependencies [a294369]
- Updated dependencies [3af1b4b]
- Updated dependencies [301a378]
- Updated dependencies [b9292dd]
- Updated dependencies [d78a817]
- Updated dependencies [4374517]
- Updated dependencies [fb32a1c]
- Updated dependencies [84d209d]
- Updated dependencies [fc7534a]
- Updated dependencies [77d1564]
- Updated dependencies [1a3eb7f]
- Updated dependencies [f28c39f]
- Updated dependencies [7341b89]
- Updated dependencies [1fe9c62]
- Updated dependencies [93e0354]
- Updated dependencies [3dfffef]
- Updated dependencies [cef9a80]
- Updated dependencies [f7c791f]
- Updated dependencies [0c45d66]
- Updated dependencies [c19307a]
- Updated dependencies [b706ec6]
- Updated dependencies [b706ec6]
- Updated dependencies [1f95c61]
- Updated dependencies [1e0063f]
- Updated dependencies [1536c07]
- Updated dependencies [08255e0]
- Updated dependencies [93a189f]
- Updated dependencies [69061e8]
- Updated dependencies [1a66d75]
- Updated dependencies [2b06762]
- Updated dependencies [f32b7d6]
- Updated dependencies [724b369]
- Updated dependencies [c9ea363]
- Updated dependencies [8c023b2]
- Updated dependencies [d07ece7]
- Updated dependencies [c99c8a5]
- Updated dependencies [ad4984f]
- Updated dependencies [21779c2]
- Updated dependencies [5c00c57]
- Updated dependencies [f00ab66]
- Updated dependencies [eb947b6]
- Updated dependencies [bb2c500]
- Updated dependencies [5c2a41a]
- Updated dependencies [79d7153]
- Updated dependencies [726956e]
- Updated dependencies [526d87e]
- Updated dependencies [8f241d4]
- Updated dependencies [d6508b1]
- Updated dependencies [3c0e8b4]
- Updated dependencies [5f55f96]
- Updated dependencies [54e71e9]
- Updated dependencies [3e83ef2]
- Updated dependencies [42bf4c9]
- Updated dependencies [c8bfac1]
- Updated dependencies [011532e]
- Updated dependencies [259cc46]
- Updated dependencies [ec3df88]
- Updated dependencies [14de0ff]
- Updated dependencies [6e07cd8]
- Updated dependencies [458575c]
- Updated dependencies [fcdb79d]
- Updated dependencies [3adf532]
- Updated dependencies [d99b3da]
- Updated dependencies [8fdb82a]
- Updated dependencies [2475dac]
- Updated dependencies [b88d069]
- Updated dependencies [ef4e8c5]
- Updated dependencies [c9a2c40]
- Updated dependencies [2affdcd]
- Updated dependencies [28d9947]
- Updated dependencies [8b98deb]
- Updated dependencies [40bc109]
- Updated dependencies [d1e41c0]
- Updated dependencies [aa37e2d]
- Updated dependencies [2f640d9]
- Updated dependencies [b9be251]
- Updated dependencies [ec852d7]
- Updated dependencies [ac67006]
- Updated dependencies [478d982]
- Updated dependencies [91734b2]
- Updated dependencies [c385d91]
- Updated dependencies [e5d395d]
- Updated dependencies [860fa47]
- Updated dependencies [01503f8]
- Updated dependencies [95469b0]
- Updated dependencies [eb7cce2]
- Updated dependencies [5d570e0]
- Updated dependencies [784e769]
- Updated dependencies [1602a49]
- Updated dependencies [c0847eb]
- Updated dependencies [cf323ff]
- Updated dependencies [af29db1]
- Updated dependencies [40b59f0]
- Updated dependencies [03e32b3]
- Updated dependencies [33a4274]
- Updated dependencies [b82e007]
- Updated dependencies [04a5aaf]
- Updated dependencies [5c80f89]
- Updated dependencies [00347b5]
- Updated dependencies [2c9ddde]
- Updated dependencies [b5b76c3]
- Updated dependencies [92fef93]
- Updated dependencies [7692477]
- Updated dependencies [1fa1195]
- Updated dependencies [bc3a0ac]
- Updated dependencies [a071255]
- Updated dependencies [01e2725]
- Updated dependencies [a5e49ac]
- Updated dependencies [5d8d69d]
- Updated dependencies [702b0cf]
- Updated dependencies [66c854d]
- Updated dependencies [4a1e898]
- Updated dependencies [793e077]
- Updated dependencies [98a4b0c]
- Updated dependencies [372ce7c]
- Updated dependencies [c059e60]
- Updated dependencies [398a798]
- Updated dependencies [57357ab]
- Updated dependencies [69dd4b0]
- Updated dependencies [fd06b7a]
- Updated dependencies [69dd4b0]
- Updated dependencies [babd660]
- Updated dependencies [df8a1b8]
- Updated dependencies [75925e1]
- Updated dependencies [7d50dc8]
- Updated dependencies [db9e34a]
- Updated dependencies [595e9cb]
- Updated dependencies [20d025f]
- Updated dependencies [64b278e]
- Updated dependencies [695b9db]
- Updated dependencies [dabe860]
- Updated dependencies [5a0bb8d]
- Updated dependencies [ecd4b2b]
- Updated dependencies [d5be690]
- Updated dependencies [6f32107]
- Updated dependencies [d280de9]
- Updated dependencies [f9dd033]
- Updated dependencies [6296909]
- Updated dependencies [660e7cd]
  - @objectstack/spec@19.0.0
  - @objectstack/driver-mongodb@19.0.0
  - @objectstack/types@19.0.0
  - @objectstack/core@19.0.0
  - @objectstack/driver-sql@19.0.0
  - @objectstack/driver-turso@19.0.0
  - @objectstack/metadata-core@19.0.0
  - @objectstack/driver-sqlite-wasm@19.0.0
  - @objectstack/driver-memory@19.0.0

## 18.6.0

### Patch Changes

- Updated dependencies [e53e02e]
- Updated dependencies [1f923d7]
- Updated dependencies [64c4285]
- Updated dependencies [b1efa37]
- Updated dependencies [84e6bbb]
- Updated dependencies [69783b7]
- Updated dependencies [bb17350]
- Updated dependencies [a061708]
- Updated dependencies [c59198f]
- Updated dependencies [fb3d1ff]
- Updated dependencies [2068e03]
- Updated dependencies [5c7e448]
- Updated dependencies [de3538c]
- Updated dependencies [5326028]
- Updated dependencies [f7b2d02]
- Updated dependencies [54f8e16]
- Updated dependencies [bb3c163]
- Updated dependencies [479d1e4]
- Updated dependencies [d635555]
- Updated dependencies [0ac112f]
- Updated dependencies [c934631]
- Updated dependencies [63e47fe]
- Updated dependencies [69949ae]
- Updated dependencies [b005638]
- Updated dependencies [e5c2d76]
- Updated dependencies [db3bbd3]
- Updated dependencies [9f32c0f]
- Updated dependencies [109a903]
- Updated dependencies [2539ad9]
- Updated dependencies [98a4449]
- Updated dependencies [fdfccbf]
- Updated dependencies [fa1fb6f]
- Updated dependencies [d10f652]
- Updated dependencies [ba03d5e]
- Updated dependencies [3e49033]
- Updated dependencies [6091b64]
- Updated dependencies [374bad3]
- Updated dependencies [61ded62]
- Updated dependencies [75ab117]
- Updated dependencies [071323e]
- Updated dependencies [41ff7c3]
- Updated dependencies [aab8b31]
- Updated dependencies [e0670b9]
- Updated dependencies [50d655f]
- Updated dependencies [3a08833]
- Updated dependencies [0e2e4f5]
- Updated dependencies [d5e6b20]
- Updated dependencies [bef80d3]
- Updated dependencies [e0670b9]
- Updated dependencies [9e6fee1]
- Updated dependencies [52ec26f]
- Updated dependencies [c2cabce]
- Updated dependencies [6fb3d0c]
- Updated dependencies [2c296cf]
- Updated dependencies [fa9d695]
- Updated dependencies [d9c4b62]
- Updated dependencies [8c6ddc5]
- Updated dependencies [1bf90a0]
- Updated dependencies [27c0b20]
- Updated dependencies [842637a]
- Updated dependencies [227ae36]
- Updated dependencies [1177058]
- Updated dependencies [22bf910]
- Updated dependencies [371e5f1]
- Updated dependencies [11e0441]
- Updated dependencies [f23c71e]
- Updated dependencies [4240719]
- Updated dependencies [6302c2c]
- Updated dependencies [7b3e955]
- Updated dependencies [066177b]
- Updated dependencies [ddab49d]
- Updated dependencies [1538596]
- Updated dependencies [21d84a8]
- Updated dependencies [4fb8790]
- Updated dependencies [a1082f3]
- Updated dependencies [f02f4f6]
- Updated dependencies [62d9d0d]
- Updated dependencies [e61af97]
- Updated dependencies [758bbe7]
- Updated dependencies [99bd220]
- Updated dependencies [13057ce]
- Updated dependencies [a8aa6ab]
- Updated dependencies [9cf74ae]
- Updated dependencies [6c1f9b3]
- Updated dependencies [b633afe]
- Updated dependencies [aa0fde3]
- Updated dependencies [743308b]
- Updated dependencies [bb169c3]
- Updated dependencies [2487242]
- Updated dependencies [3a78b89]
- Updated dependencies [92a5cac]
- Updated dependencies [d4b2a75]
- Updated dependencies [ad9b74b]
- Updated dependencies [23c42c4]
- Updated dependencies [e2a4c66]
- Updated dependencies [c37e47a]
- Updated dependencies [a6c2b83]
- Updated dependencies [1354d2a]
- Updated dependencies [a2bb7d5]
  - @objectstack/spec@18.6.0
  - @objectstack/core@18.6.0
  - @objectstack/driver-sql@18.6.0
  - @objectstack/driver-turso@18.6.0
  - @objectstack/driver-memory@18.6.0
  - @objectstack/metadata-core@18.6.0
  - @objectstack/types@18.6.0
  - @objectstack/driver-mongodb@18.6.0
  - @objectstack/driver-sqlite-wasm@18.6.0

## 18.5.0

### Patch Changes

- Updated dependencies [f229dfd]
- Updated dependencies [0b89b33]
- Updated dependencies [322ded7]
- Updated dependencies [f4cafd5]
- Updated dependencies [c747cf0]
- Updated dependencies [c747cf0]
- Updated dependencies [30e364e]
- Updated dependencies [605d712]
- Updated dependencies [05b56ef]
- Updated dependencies [f31f784]
- Updated dependencies [7ffbb1a]
- Updated dependencies [89d7bef]
- Updated dependencies [51ceb43]
- Updated dependencies [d635599]
- Updated dependencies [548f8ff]
- Updated dependencies [16e3486]
- Updated dependencies [8c88db6]
- Updated dependencies [834d5f5]
- Updated dependencies [d38ceba]
- Updated dependencies [6538ba4]
- Updated dependencies [9673030]
- Updated dependencies [84c66d3]
- Updated dependencies [a1604ce]
- Updated dependencies [6c5d31f]
- Updated dependencies [b462444]
- Updated dependencies [61ed314]
- Updated dependencies [40c73a8]
- Updated dependencies [2c98485]
- Updated dependencies [9317833]
- Updated dependencies [01d206d]
- Updated dependencies [01d206d]
- Updated dependencies [1f8ce6e]
- Updated dependencies [c312b26]
- Updated dependencies [6e28797]
- Updated dependencies [5b2ec82]
- Updated dependencies [3e19223]
- Updated dependencies [1b878e7]
- Updated dependencies [6482c08]
- Updated dependencies [6222ecb]
- Updated dependencies [728be58]
- Updated dependencies [1fd5d8a]
- Updated dependencies [26b5994]
- Updated dependencies [0ba30eb]
- Updated dependencies [27d042f]
- Updated dependencies [4dbcbdd]
- Updated dependencies [633d8c4]
- Updated dependencies [09da8c7]
- Updated dependencies [53f5a4c]
- Updated dependencies [bc50d11]
- Updated dependencies [0be91f0]
- Updated dependencies [df9fe94]
- Updated dependencies [8f9eb3d]
- Updated dependencies [1da43fe]
- Updated dependencies [6ff3eee]
- Updated dependencies [8b53cc8]
- Updated dependencies [67725f1]
- Updated dependencies [b392ff7]
- Updated dependencies [489ef5f]
- Updated dependencies [ee627c6]
- Updated dependencies [53b3544]
- Updated dependencies [b070e1c]
- Updated dependencies [3cbf1f2]
- Updated dependencies [89defde]
- Updated dependencies [06e53a7]
- Updated dependencies [f64c0f9]
- Updated dependencies [dd291b8]
- Updated dependencies [c94a4da]
- Updated dependencies [e997113]
- Updated dependencies [615c67f]
- Updated dependencies [67274ac]
  - @objectstack/spec@18.5.0
  - @objectstack/driver-mongodb@18.5.0
  - @objectstack/core@18.5.0
  - @objectstack/metadata-core@18.5.0
  - @objectstack/types@18.5.0
  - @objectstack/driver-sql@18.5.0
  - @objectstack/driver-memory@18.5.0
  - @objectstack/driver-sqlite-wasm@18.5.0
  - @objectstack/driver-turso@18.5.0

## 18.4.0

### Minor Changes

- 4dde0ae: fix(spec)!: a SQLite datasource's `config.filename` must name a database: `''` and a name that starts with `:` without being exactly `:memory:` are refused by the stack parse and the metadata save door, not only by the datasource admin doors
  
  Clause-②: no (narrowing) — `SqliteConfigSchema.filename` and `SqliteWasmConfigSchema.filename` refuse `''` and any `:`-prefixed value other than exactly `:memory:`, so `defineStack` / `os validate` / `os build` and `PUT /api/v1/meta/datasource/NAME` refuse a `sqlite` / `sqlite-wasm` datasource they accepted before. Nothing is widened.
  Metadata-protocol: narrowed
  Skills-docs: none — `skills/**` teaches no SQLite `filename` value, and `content/docs/**` teaches only `:memory:` and file paths, which stay accepted. The prescription ships in the refusal text, the FROM → TO below and the upgrade-guide entry.
  
  <!-- adr-0087: registered sqlite-filename-names-no-database-refused -->
  
  **BREAKING** accept-set narrowing on `SqliteConfigSchema.filename` and `SqliteWasmConfigSchema.filename` (`@objectstack/spec`), and so at every door that judges a datasource against the spec: `defineStack`, `os validate`, `os build` and `PUT /api/v1/meta/datasource/NAME`.
  
  - **Before.** Both schemas typed `filename` as any placeholder-free string. `:memory:/srv/data/parts.db` (the New datasource dialog's prefilled `:memory:` with a path typed after it) and `''` parsed. Every layer reads a name that starts with `:` as fileless, so no file was ever opened: a `sqlite` datasource opened it as a relative path whose directory does not exist and every statement failed, and a `sqlite-wasm` one opened a throwaway in-memory database whose writes were gone at the next connect. The datasource admin doors (Test connection, create, update) already refused both; a datasource declared in a stack or saved through the metadata door was stored anyway, and the admin door's update would not take it back.
  - **Now.** The parse answers one issue at `filename` (`config.filename` on a datasource, `datasources.N.config.filename` in a stack) that names the value, says why and prescribes the fix: `'…' is neither ':memory:' nor a file path. A name that starts with ':' is not read as a file, so this datasource would store nothing: use exactly ':memory:' …`, or `'' is empty and names no database file. …`. `defineStack` raises it as `STACK_SCHEMA_INVALID` (422); the metadata door answers `422 INVALID_METADATA`.
  - **Unchanged.** Exactly `:memory:`, an absent `filename` (still defaulting to `:memory:`), and relative, absolute, Windows-drive and `file:` paths parse as before. Whether a path can be opened or created is still judged only at runtime, by the datasource admin doors; the schema cannot touch the file system.
  - **`@objectstack/service-datasource`.** The admin doors give the same answers as before, word for word. The two arms the string alone decides now come from the driver-contract parse they already run, so `sqlite-database-filename.ts` keeps only its filesystem arm: one definition, in the spec.
  - **`@objectstack/spec`.** The upgrade-guide entry `sqlite-filename-names-no-database-refused` (a semantic migration: no automatic rewrite, because whether the author meant an ephemeral database or the path typed after the prefix is a judgement about the datasource).
  
  **FROM → TO.** `config: { filename: ':memory:/srv/data/parts.db' }` → `filename: '/srv/data/parts.db'` to keep the data in that file, or `filename: ':memory:'` for an ephemeral database; `filename: ''` → `':memory:'` or a file path.
- 8c75f83: feat(spec, driver-sql, service-datasource): SQL Server as a federation-only dialect — an `external` datasource over Microsoft SQL Server reads live, and with the double opt-in writes live
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  Skills-docs: generated only — `skills/objectstack-data/references/_index.md` gains the `driver/mssql.zod.ts` row (`gen:skill-refs`); no hand-written skill text enumerates a datasource driver-id roster or teaches per-dialect federation behaviour. `content/docs/data-modeling/external-datasources.mdx` gains the SQL Server section (§8, after Oracle's) (config shape, federation-only scope, schema-qualified tables, the 2017 floor), and `content/docs/references/data/driver-mssql.mdx` is generated.
  
  - **`@objectstack/spec`**: the driver vocabulary gains `mssql` (aliases `sqlserver`, `tedious`), a second `federationOnly` row after `oracle`, with `hasLocalDefault: false`: no boot host offers it, and a `managed` datasource declaring it is refused at parse, at `schemaMode`, by the same refusal as `oracle`. `FEDERATION_ONLY_DRIVER_IDS` and `isFederationOnlyDriver()` now answer both drivers, and `DatabaseSelectionDriverId` excludes both. The boot-host selection tables are now built without the federation-only rows, so the withdrawal holds by the column rather than by each row's empty `aliases`. `MssqlConfigSchema` is the closed config: `host`, `port` (1433), `instanceName`, `database`, `username`, `ssl`; an inline password, a connection URL and `autoMigrate` are refused with the reason. Its `ssl` docblock documents a self-signed server as the datasource-level `ssl: { enabled: true, rejectUnauthorized: false }`, because a block without `enabled: true` turns encryption off. `type-compat`'s `SqlDialect` gains `'mssql'`, and `DIALECT_ALIASES.mssql` maps SQL Server's types (`nvarchar`/`nchar`/`ntext`/`xml` → text, `bit` → boolean, `datetime2`/`datetimeoffset`/`smalldatetime` → datetime, `uniqueidentifier` → uuid, `money`/`decimal`/`numeric` → decimal, `timestamp`/`rowversion` → binary). Oracle's exact-to-lossy demotion and SQL Server's added lossy pairing are now one table, `DIALECT_LOSSY_RULES` (`demoteExact` / `addLossy`, only ever toward `'lossy'`): on `mssql`, a text column backs a `json`, `tags` or `multiselect` field as `'lossy'`, because SQL Server keeps JSON in `nvarchar(max)`; Oracle's answers are unchanged. ADR-0015 §4.6 lists the dialect, and §5.1's federation-only arm names both drivers.
  - **`@objectstack/driver-sql`**: `dialectName` reads `'mssql'` for knex's `mssql` client, so nothing falls to `'unknown'`. Text predicates keep the #6518 contract on SQL Server's case-insensitive default collations (a `Latin1_General_100_BIN2` comparison, `TRANSLATE` for the ASCII fold, `[` escaped); a `bit` aggregand is cast for SUM/AVG/MIN/MAX; writes use `INSERT … OUTPUT inserted.*` through a temp table, so a table with triggers accepts them; a `uniqueidentifier` reads back in the canonical lower-case form (tedious `lowerCaseGuids`, unless the host sets it), so a GUID written as a string reads back as that string and filters by it in either case; an unsorted page of a federated table is ordered by its own single-column primary key, read from the catalog; `limit: 0` compiles to `TOP (0)`; JSON fields read back from `nvarchar`; introspection lists every user table as `schema.table` (`dbo.Orders`) with its primary key, foreign keys, unique columns and indexes. Managed DDL is refused as federation-only (`SQL_DIALECT_EMISSION_UNSUPPORTED`, through the same `'federation-only'` reason and message renderer as Oracle), and `$contains` / `$empty` on a multi-value field is refused rather than approximated.
  - **`@objectstack/service-datasource`**: the datasource driver factory builds an `mssql` datasource on `SqlDriver` with the `tedious` connection (`server`, `port`, `database`, `user`, the bound secret as password, `encrypt` / `trustServerCertificate` / `instanceName` from the config and the datasource `ssl` block), and reports `@@VERSION`. The `ssl` block's resolution moves, unchanged, to its own leaf module (`datasource-ssl-option.ts`).
  
  Nothing existing changes for the other drivers.
- 3aa0b42: feat(spec,driver-sql,service-datasource): Oracle Database as a federation dialect: read live, write behind both opt-ins, never managed
  
  Clause-②: yes (widening)
  Metadata-protocol: added
  
  - **`@objectstack/spec`**: a datasource may name `driver: 'oracle'` (alias `oracledb`), with `OracleConfigSchema` as its `config` contract: `connectString`, or `host` / `port` (default 1521) / `serviceName`, and `username`. `password` (the credential is the bound secret), `url`, and the TLS keys are refused by name with the spelling that works. The row is federation-only (`FEDERATION_ONLY_DRIVER_IDS`, `isFederationOnlyDriver`) with no local default. It is never a boot selection, and a `managed` oracle datasource, including the default mode, is refused at `defineStack` with the scope and the fix named. A datasource `ssl` block that asks for TLS is refused on oracle too, because Thin mode takes TLS from a `tcps://` connect string and would drop the block. A private certificate authority is reached through a PEM wallet the connect string names (`?wallet_location=DIR`, or `MY_WALLET_DIRECTORY` in a descriptor). Two published types narrow with no runtime change: `resolveDatabaseDriverId()` now returns `DatabaseSelectionDriverId | undefined` and `DATABASE_DRIVER_SELECTION_IDS` is `readonly DatabaseSelectionDriverId[]` (new types `DatabaseSelectionDriverId` and `FederationOnlyDriverId`), because no selection spelling resolves to a federation-only id. A consumer that asks `DATABASE_DRIVER_SELECTION_IDS.includes(id)` with a wider `BuiltinDriverId` widens the list first: `(DATABASE_DRIVER_SELECTION_IDS as readonly string[]).includes(id)`. The type-compatibility matrix gains `'oracle'` (`DIALECT_ALIASES.oracle`, `NUMBER(p,s)` / `RAW(16)` parameterised), and ADR-0015 §4.6 lists it. On oracle, `isCompatible` answers `'lossy'` for every field over a `RAW(16)` uuid column, `lookup` included, because the driver cannot yet filter or write it by its UUID string.
  - **`@objectstack/driver-sql`**: `client: 'oracledb'` speaks Oracle over node-oracledb in Thin mode, with no Oracle Client libraries. `oracledb` is an optional peer. Minimum Oracle 12c Release 1. Paging uses `OFFSET … ROWS FETCH NEXT … ROWS ONLY`. Identifiers are quoted as the catalog folds them (UPPER). `LIKE` gets a bound `ESCAPE`, and the `$icontains` fold is ASCII-only. A NUMBER(1) flag reads as a boolean. Datetime and date comparands and writes bind as instants on a UTC session, and DATE / TIMESTAMP reads are repaired from Thin's local-clock decode. RAW(16) reads as a UUID string. `$empty` on a text column is its NULL row. Catalog introspection covers the current schema: ALL_TABLES, ALL_TAB_COLUMNS, and PK/unique/FK from ALL_CONSTRAINTS. Refusals: every DDL operation (`UnsupportedDialectEmissionError`, reason `federation-only`); a `''` equality or range comparand (`INVALID_FILTER`, because Oracle stores `''` as NULL and would answer IS NULL); JSON-array membership (`INVALID_FILTER`); and upsert (`NOT_IMPLEMENTED`, 501, because no MERGE is emitted).
  - **`@objectstack/service-datasource`**: the shared driver factory builds the oracle arm. It composes `host:port/serviceName` or passes `connectString` verbatim, and the password is the bound secret. A missing `oracledb` package is answered with that package's install.
  
  Held to the shared conformance case-sets over a live Oracle 23ai (`OS_TEST_ORACLE_URL`, declared skip without it, `OS_EXPECT_LIVE_ORACLE=1` to require it). The Oracle section of the external-datasources guide states the minimum version, the config shape, and each refusal.

### Patch Changes

- 9ed2ee1: refactor(metadata-core): the customization pair of a package is looked up through the App that carries it
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `@objectstack/metadata-core` exports `pairOf(base)`, `isPairOf(pairId, base)` and `appOf(packageId)`: the pair of a package is `customizationPackageId(appOf(base))` (ADR-0146 D3, with the customization unit being the App per ruling record 6691022506). `appOf` is the identity today, so every package is still its own App for customization and every answer is the one `customizationPackageId` / `isCustomizationPairOf` gave before: the same pair ids, the same refusals, the same served overrides, write gates, list and layered reads, uninstall refusal, flow precedence remedy and datasource import landing.
  
  The served `/meta` reads and writes, the ensure-customization door and the package routes answer exactly as before. Code that asks "which pair customizes this package?" should call `pairOf` / `isPairOf` instead of the spec id rule directly; the parse direction (`customizationBasePackageId`, `isCustomizationPackage`) is unchanged.
- 769adff: feat(metadata-protocol, metadata-core)!: the ensure door creates no customization pair for a kernel package, and every pair question carries the installed manifests
  
  Clause-②: yes (narrowing) — both arms. Narrowing: `POST /api/v1/packages/:id/ensure-customization` (and the protocol's `ensureCustomizationPackage`) answers a kernel base, a package of scope `system` or `cloud`, with `409 RESOURCE_CONFLICT` and a sentence saying kernel objects are not customizable in this version, where it created `<id>.custom`; `POST /api/v1/automation/:name/clone` of a flow a kernel package ships, with no `package` named, answers that `409` where it answered `200` with the copy in `<id>.custom`; and the exported `pairOf`, `isPairOf` and `appOf` (`@objectstack/metadata-core`), `isServedOverrideRowOf` and the `installed` member of `OverrideWriteClosure` (`@objectstack/metadata-protocol`), and `resolveFlowPrecedence` / `describeFlowContender` (`@objectstack/service-automation`) take the installed-manifest lookup as a required argument. Widening: five new exports, `installedManifestsOf`, `InstalledManifestLookup`, `AppLookupManifest` and `InstalledPackageSource` (`@objectstack/metadata-core`) and `kernelPackageScope` (`@objectstack/metadata-protocol`), and one new `noticeCode` value on the permission-set clone answer, `PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE`, for a copy of a kernel-shipped set that now lands environment-wide.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) no key of any schema is added, removed or re-shaped and no stored row is read differently, converted or dropped: the narrowing is one runtime refusal at one door, for one kind of base, whose remedy is that no pair exists to create; the existing pairs and the overrides in them stay served exactly as before. The retyped exports are runtime functions with no metadata surface, and the compiler names every caller that has not passed the new argument, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  **BREAKING** for a caller that ensures the customization pair of a kernel package — a platform package of scope `system` (users, organizations, security, settings and the rest of the platform suite) or `cloud` — and for a TypeScript importer of the pair helpers named above.
  
  - **Why (ruling records 6691022506 and 6691217245 on ADR-0146 D3).** The customization unit is the App, and the kernel is not an App a customer owns: it ships with the runtime, at the runtime's version (installing it whole is the goal ruling 6691022506 records, not yet what every `serve` tier does). In this version no kernel object is customizable, so the door creates no pair for one. Which kernel objects a later version opens (a whitelist) is that version's decision.
  - **What the door answers.** `409 RESOURCE_CONFLICT`, the status and code the door already answers when a base's state rules the pair out (a writable base, no namespace, a version that is not SemVer). Nothing is created or written. Every other base is answered exactly as before.
  - **A kernel pair that already exists stays.** An earlier version of the door may have created `<kernel id>.custom` on a deployment. It stays installed, the overrides inside it stay served by every read of the kernel item's name, and a further save into it is still admitted. Only the ensure call is refused.
  - **A copy of a platform permission set.** `POST /api/v1/security/permission-sets/:name/clone` with no `package` named landed the copy of a kernel-shipped set (`member_default` and the platform's other sets) in `<kernel id>.custom`. It now saves the copy environment-wide, as it already does for a set authored in the environment, with the notice code `PERMISSION_SET_CLONE_ENVIRONMENT_WIDE_KERNEL_SOURCE` and a sentence naming the kernel package and `package`. A Console that does not know the new code shows that sentence as sent. Naming a writable package with `package` still lands the copy there. The flow clone door answers a kernel-shipped flow with the ensure door's sentence.
  - **The closes stay shut on a kernel item.** A package-less write, or a write naming the kernel package, onto an item a kernel package ships is still refused `403 NOT_OVERRIDABLE` exactly where it was refused before (ADR-0146 D11). The sentence no longer names the pair as the fix, since there is none to ensure: it says kernel objects are not customizable in this version. A later version's kernel whitelist is what opens such an item.
  - **The lookup.** Which pair customizes a package is asked through the installed manifests of the registry the caller serves (`installedManifestsOf(registry)`). Today the answer is unchanged for every package: `appOf` is still the identity. The argument is threaded through every site now so that resolving a module to its App is one change in `appOf`.
  - **`os validate`'s customization-namespace advisory** now skips a package that is itself a pair through `isCustomizationPackage`, the one spelling of that question. An id ending in `.custom` that no base derives (`a.custom.custom`, a bare `.custom`) is now judged like any other package.
  - **Who moves, and the fix.** A script or client that ensured a kernel package's pair drops that call: the kernel item is served as it ships, and an existing pair keeps serving what it holds. A vendor package that declares `scope: 'system'` or `'cloud'` in its own manifest is read as kernel here, as `isWritablePackage` already reads it; its remedy is to drop the scope, which belongs to the platform's own packages. A TypeScript importer of the helpers passes `installedManifestsOf(engine.registry)`, or `installedManifestsOf(undefined)` where it holds no registry.
- 5cdaddb: fix(service-datasource)!: a datasource update whose new configuration fails to connect stores none of it, and a whitespace-only `secret` is refused like an empty one
  
  Clause-②: yes (narrowing) — `PATCH /api/v1/datasources/:name` and `POST /api/v1/datasources` refuse one more body that used to answer 200 / 201: a `secret` whose value is whitespace only (`"   "`, a tab and a newline), now `400 DATASOURCE_ADMIN_ERROR` with the empty-secret answer. The widening half: the `reregisterPool` member of the exported `DatasourceAdminServiceConfig` may now answer `{ previousPoolKept: boolean }` (still optional; a seam that answers nothing reads as before).
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: secret is the doors' own credential channel, split off the body before the datasource draft is judged. A blank value seals nothing usable, so there is nothing at rest for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the datasource admin doors (`@objectstack/service-datasource`): a whitespace-only `secret` is refused.
  
  - **Before.** A `PATCH` whose new configuration failed to connect (a wrong password, a blank `secret`, a changed `config` that does not reach the database) answered `200` with `status: "error"` and a reason saying the previous pool was kept and the new configuration was NOT in force. It had already stored the new record, repointed `external.credentialsRef` at a new `sys_secret` row and removed the working one, so the next restart connected the configuration that failed. A whitespace-only `secret` passed the empty-secret guard and reached this path.
  - **Now.** The update rebuilds the pool before it stores anything. When the previous pool is kept, nothing of the patch is stored: the record, its `credentialsRef` and every other key of the patch stay as they were, and the `sys_secret` row sealed for the patch is removed again. The answer is unchanged (`200`, `status: "error"`, "the new configuration is NOT in force"), and now true: a restart connects the configuration that was serving. A configuration that connects is stored and in force, and the replaced secret is retired, as before. A whitespace-only `secret` is refused before anything is written, by the same guard and with the same message as the empty string; a value with whitespace around other characters is still sealed as sent.
  - **Who moves.** The console sends `secret` only when the field holds a value. A script or SDK call that sends a whitespace-only `secret` gets the 400. A host that wires its own `reregisterPool` seam keeps today's behaviour until it answers `{ previousPoolKept: true }` for a rebuild that kept the previous pool.
  
  **The remedy.** To keep the stored credential, leave `secret` out of the request (or send `null`). To replace it, send the new credential.
- 22f0d65: fix(service-datasource)!: Test connection and Save refuse a SQLite filename that is neither `:memory:` nor a usable file path, where Test connection used to pass it
  
  Clause-②: yes (narrowing) — `POST /api/v1/datasources/test`, `POST /api/v1/datasources` and a `PATCH /api/v1/datasources/:name` that touches `config` or `driver` refuse a `sqlite` / `sqlite-wasm` `config.filename` that is empty, starts with `:` without being exactly `:memory:`, or names a path that can be neither opened nor created. The test answered `ok: true` for the first two and the save stored all three; both now answer with the value and the reason (`result.ok: false` from the test, `400 DATASOURCE_ADMIN_ERROR` from the save), the envelope every invalid `config` already gets.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: SqliteConfigSchema still types filename as a string, and the build and meta doors judge it as before. A stored row keeps loading at boot as it did; only a write through the admin doors that touches its config is judged, so there is nothing at rest for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the datasource admin doors (`@objectstack/service-datasource`): a SQLite filename that names no usable database is refused by Test connection and by Save (#30331).
  
  - **Before.** The New datasource dialog's `:memory:` with a typed path after it (`:memory:/srv/data/parts.db`) tested green. Every layer reads a name that starts with `:` as fileless, so the probe's missing-file check skipped it. Saved, a `sqlite` datasource then opened it as a relative path under the server's working directory whose directory does not exist, so every query failed while the health check answered `false` (which the probe did not read as a failure); a `sqlite-wasm` one opened an ephemeral in-memory database, so writes succeeded and were gone at the next restart. An empty filename tested green too, and a path under a regular file or in a directory the server may not write could be saved.
  - **Now.** Test connection answers `ok: false` and Save answers `400 DATASOURCE_ADMIN_ERROR`, under `Invalid configuration for driver '…'`, with a `config.filename:` line that names the value and why: not `:memory:` and not a file path, empty, or the operating system's reason the file cannot be opened or created.
  - **Unchanged.** Exactly `:memory:` tests green and saves. An existing database file tests green and saves. A creatable path that does not exist yet is still refused by the test (which never creates it, #27512) and accepted by Save, which creates it on connect. `turso` names its target as a url and is not judged here.
  
  **The remedy.** Use exactly `:memory:` for an ephemeral database, or the path of a database file with nothing in front of it.
- 94cef75: fix(service-datasource): Test connection answers `ok: false` when the driver connects but its own health check answers `false` (#30407)
  
  Clause-②: no — a served answer comes to match the driver's own health answer; no accept set changes.
  Metadata-protocol: none
  
  The datasource probe awaited the handle's `ping` (the driver's `checkHealth()`) and dropped its boolean, so a connect that only warned and then reported itself unhealthy answered Test connection `ok: true`. The probe now reads that answer: a literal `false` answers `ok: false` with a sentence saying the driver connected but its health check reported the database as unhealthy. A connect or ping that throws keeps answering the thrown message, and a handle whose `ping` answers nothing keeps answering `ok: true`.
- ae5bd5b: fix(service-datasource): the refusal to delete a datasource that objects still use names its reason and the objects in `error.details`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - `DELETE /api/v1/datasources/:name` on a runtime datasource that objects are still bound to keeps answering `400` `DATASOURCE_ADMIN_ERROR` with the same English message, and now also carries `error.details`: `{ reason: 'objects_bound', count, objects }`. `reason` tells this refusal apart from every other 400 of the datasource admin routes, `count` is the number in the message, and `objects` lists the bound objects' names, sorted, so a client can name them in its own language without reading object metadata. The names come from the same read as the count, so the two cannot disagree.
  - `DatasourceAdminServiceConfig.countBoundObjectsDiagnosed` may now return `objects` (the names it counted); the shipped plugin wiring does. A host whose read reports only a number keeps working, and its refusal carries `count` without `objects`.
  - Every other 400 of these routes answers exactly as before, with no `details`. The degraded-read refusal (`503` `SERVICE_UNAVAILABLE`) is unchanged.
- 135c2fb: fix(service-datasource)!: an object imported from a package's external datasource is saved into that package, or into its customization package
  
  Clause-②: yes (narrowing) — `POST /api/v1/datasources/:name/external/tables/:remote/import` (and the MCP `import_object` tool) now saves the object into the package that declares the datasource, or into that package's customization package `<base>.custom` when the package is read-only, and names it in that package's namespace. An explicit `name` in the read-only base's own namespace (`showcase_orders` over the showcase's `showcase_external`) is now refused with ADR-0028's message naming the pair-prefixed name (`showcase_custom_orders`); under a walled tenancy posture (`group`, `isolated`) an import that needs a customization package that does not exist yet is refused, naming the platform operator and the ensure door. `ExternalDatasourceServiceConfig` gains the optional `resolveImportLanding`, `persistObject` an optional third `packageId` argument, and the package exports the `ImportLanding` type.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: the imported object's definition keeps its shape, and the import request and its answer keep theirs. What moves is which package the import door saves the object into and therefore which namespace its name carries; rows already stored are not rewritten, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the external-datasource import door (`@objectstack/service-datasource`), ruling B on where an imported object lives (ruling record 6660988968).
  
  - **Where an import lands.** The datasource's owning package decides. A datasource no package declares (added in Setup) keeps today's answer: a package-less row, environment metadata that no package export carries (ADR-0146 D11). A datasource declared by a writable package saves the object into that package. A datasource declared by a read-only installed package (a booted code package or a marketplace install) saves it into that package's customization package `<base>.custom`, which the import obtains from the ensure door first (ADR-0146 D2/D3), so `os package export` and `GET /api/v1/packages/<base>.custom/export` carry it.
  - **The name it gets.** The save door judges the name against the package written into, so an import over a read-only package's datasource is named in the pair's namespace: the showcase's `customers` table imports as `showcase_custom_customers`, where it imported as `showcase_customers`. The draft door (`…/tables/:remote/draft`, the `*.object.ts` an author commits into the package's own source) still names it in the datasource package's namespace.
  - **Walled postures.** Under `group` and `isolated` the platform operator alone creates a customization package. The import never creates it: it saves into one that already exists, and while none does it is refused (`400 EXTERNAL_IMPORT_ERROR`) with a message naming the platform operator and `POST /api/v1/packages/<base>/ensure-customization`. It is never saved package-less instead.
  - **Objects imported before this release** stay where they are, package-less and under their old names. Importing the same table again makes a second object under the new name in the customization package; delete the old one once nothing points at it.
- 898145b: fix(service-datasource): an object drafted or imported from an external datasource table gives each field a readable label
  
  Clause-②: no
  Metadata-protocol: none
  
  Every field of a generated object draft (`generateObjectDraft`, `importObject`, `os datasource introspect`) now carries a `label`, derived from the field's name by the same snake_case to Title Case step that already labels the object: a table with columns `part_no` and `part_name` yields fields labelled `Part No` and `Part Name`, so the record form of a synced object no longer shows raw column names. The label follows the name the field is saved under (after `rename` and the numbering of a taken name), a lookup keeps the label of the column it replaces, and the rendered `*.object.ts` source carries the same label. The object's own label is unchanged. Objects imported before this release keep their stored fields; re-import or edit the labels to change them.
- c35fed1: fix(service-datasource): the datasource driver catalog serves its words in the requester's language, so the New datasource dialog reads in one language
  
  Clause-②: no
  Metadata-protocol: none
  
  `GET /api/v1/datasources/drivers` now serves each driver's label and description, and each connection field's `title` and `description` (Filename, Auto-migrate schema, Host, Port, …), in the language the request names: the top `Accept-Language` tag, else `?locale=`. The code is read through the platform locale table (`platformLocaleTagOf`, shortened one subtag at a time), so `zh-TW` and `zh-HK` get Traditional Chinese, `zh`, `zh-CN` and `zh-SG` Simplified, `pt` Brazilian Portuguese and `fr-CA` French. Every language on the table is translated for every offered driver: Simplified and Traditional Chinese, Spanish, Arabic, French, Brazilian Portuguese, Russian, German, Japanese and Korean. English requests, codes the table does not name, and product names (SQLite, PostgreSQL, MySQL / MariaDB, MongoDB) are served the English text, never a key. `DRIVER_CATALOG` stays the English catalog, and the new `driverCatalogFor(locale)` in the package source builds the localized one; ids, icons, types and defaults are unchanged in every language.
- ce965cf: feat(service-datasource): the Studio connection form offers Oracle and SQL Server, federation only
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  `GET /api/v1/datasources/drivers` now lists `oracle` (Oracle Database) and `mssql` (SQL Server). Each entry's connection fields are projected from the driver's config contract in `@objectstack/spec`, like every other entry, and its words are served in every language on the platform locale table.
  
  Both drivers serve federation only (ADR-0015 §4.6), so their entries carry a new key, `federationOnly: true`, read from the spec's `FEDERATION_ONLY_DRIVER_IDS`. The key is absent on every other entry; a client that does not read it sees two more entries and nothing else changed.
  
  The New datasource dialog reads that key from the catalog: for Oracle and SQL Server its Schema mode select offers External and Validate only, never Managed (the spec refuses a managed datasource naming either), and one sentence under it says why. A Managed choice made on another driver moves to External when one of them is chosen. As with PostgreSQL and MySQL, the database client (`oracledb`, `tedious`) is an optional install next to the server. A SQL Server datasource whose `tedious` is missing is now refused with the install of `tedious` as its remedy, like the other clients; it used to be told to rebuild the workspace.
- 9e1f1f9: fix(cluster): a Redis outage no longer crashes replicas, is logged once, and caches re-read on reconnect
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Every API addition below is a new export or an optional member (a widening). The one new default is the bounded command time on the redis driver. Multi-replica deployments on the `redis` cluster driver only. The single-node default (the in-process `memory` driver, no declared replicas) behaves exactly as before: it never loses a connection, so none of the paths below runs on it.
  
  - **No crash on a dead lock (`@objectstack/service-job`).** `CronJobAdapter` leader-elects every scheduled fire on the cluster lock. When the lock store was unreachable, `acquire` rejected inside a timer callback, the rejection went unhandled, and every replica exited at its next tick. A failed `acquire` now skips that fire (no node can prove it alone runs it) and the next tick asks again; a failed `release` after the fire ran is absorbed (the lease expires on its TTL). The adapter logs ONE warning per lock outage — not one per tick — and one info line when the lock answers again. No process-wide `unhandledRejection` handler is added.
  - **The driver watches its connections (`@objectstack/service-cluster-redis`).** Every ioredis client the driver holds (the command connection and the pub/sub subscriber) now has an `error` listener, so ioredis no longer prints `[ioredis] Unhandled error event` with a stack per reconnect attempt. The driver logs one warning when the store becomes unreachable (naming `host:port`, never the URL or a password) and one info line when it returns. New option: `driverOptions.logger` (`{ warn, info? }`, default `console`).
  - **Bounded commands.** `createRedisClient()` now sets `commandTimeout: REDIS_COMMAND_TIMEOUT_MS` (2000 ms; exported). A black-holed Redis (a socket that accepts and never answers) used to hold a caller about 30 s — a sign-in counting through the shared cache included, since the cache derives its connection with `client.duplicate()`, which inherits the bound. Every command the driver and the shared cache issue is O(1); a caller that needs longer passes its own `options.commandTimeout`, or its own client through `driverOptions.client`.
  - **`cluster.resync` (`@objectstack/service-cluster`).** Cross-node cache hints ride at-most-once pub/sub, so a hint published during an outage was lost and a peer kept serving what it had cached until restart. When the driver's connection returns after an outage it now emits ONE local `cluster.resync` event (never published to peers). New exports: `onClusterResync(cluster, handler)` to subscribe (a no-op on the memory driver), `readClusterDriverHealth(cluster)` (a passive reading of the driver's connection state, type `ClusterDriverLivenessHealth`: `{ driver, nodeId, state: 'unknown' | 'up' | 'down', since, outages, lastError? }`, `undefined` on the memory driver; the active store probe `/ready` uses is `probeClusterDriverHealth()`), and `ClusterDriverLiveness` / `offerClusterDriverLiveness` for driver authors, plus `CLUSTER_RESYNC_EVENT`, `describeConnectionError` and `redactCredentials`.
  - **The caches re-read on it.** `MetadataClusterBridgePlugin` calls each attached lane's resync seam: `MetadataManager.resyncClusterPubSub()` (`@objectstack/metadata`: drops every list cache and the endpoint index, so the next `list()` re-reads the loaders; registry entries are kept), `DatasourceAdminService.resyncDatasourceMutationPubSub()` (`@objectstack/service-datasource`: re-converges every stored datasource and every held pool from this replica's own read), and `AutomationEngine.resyncConnectorCredentialPubSub()` (`@objectstack/service-automation`: the connector reconcile a peer's signal runs; the connector-credential door gains an optional `resyncFromCluster()`). `AuthzClusterBridgePlugin` advances the engine's write epoch (reason `remote`), retiring cached grants. The `metadata.mutated` registry lane has no resync yet; it still converges per item on delivered signals and fully at boot.
- f00fb1b: fix(core)!: every door that admits an API key records where the use came from on the `credential_use` row (#31898)
  
  Clause-②: yes (narrowing) — `RequestExecutionContextInput.transport` in `@objectstack/core` becomes a required key, typed `{ remoteAddress } | undefined`: a caller of `resolveRequestExecutionContext` now states the transport's peer address, or states that it hands none.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (runtime-interface-only packages/core/src/security/request-execution-context.ts#RequestExecutionContextInput) the narrowed member is an input key of a runtime TypeScript interface, which the compiler names at every caller (TS2741); no packages/spec schema, registered node type, stored row or ADR-0087 conversion surface names it, so there is nothing for `objectstack migrate meta` to rewrite -->
  
  **BREAKING** for a TypeScript caller of `resolveRequestExecutionContext`.
  
  Since #31821 the `credential_use` audit row records the client address and user agent of the use that opened the window, but only REST, the runtime dispatcher (its `/mcp` face included) and the stdio MCP transport handed their client facts over. An API key admitted at any other door wrote `metadata.ip_address_absent: 'not_supplied'`. Every door that can admit an API key now hands them over, so no door writes `not_supplied`:
  
  - the storage family (its sign-in gate reader, the parent-governed download authorizer and the upload attacher), the settings routes, the sharing-rule shareable-objects list, the share-link routes, the notification preference options, the datasource admin routes, the print route, the own-row delete routes, the organization settings door, the cloud-connection status and setup doors, and the marketplace local-plugin install.
  
  Each door hands only its transport's own peer address and the request headers. The address recorded is the one the deployment establishes under its one client-address trust rule (`IAuthService.resolveClientAddress`): `X-Forwarded-For` / `X-Real-IP` only when `server.trustProxy` is declared, otherwise the peer. No door reads a forwarded header itself. `@objectstack/core` exports the one helper the doors use, `credentialUseClientFor(authService, { headers, remoteAddress })`, and `transportPeerAddressOf(c)` for a Hono door's socket peer.
  
  Which credentials a door admits does not change. Doors that read only a session (`credentials: 'session-only'`) read no key and write no row; they state `transport: undefined`.
  
  What to do on upgrade:
  
  - A caller of `resolveRequestExecutionContext` that omitted `transport` no longer compiles (`TS2741: Property 'transport' is missing`). Pass `transport: { remoteAddress }` with the transport's own peer address (`undefined` when it has none), or `transport: undefined` for a call that hands no client facts, such as a `'session-only'` call. Never pass a forwarded header as `remoteAddress`: the auth service applies the trust rule.
- 327ef0f: fix(service-datasource, rest): every datasource refusal names its reason in `details.reason` and answers a one-line `message`, with the rationale moved to `details.hint`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  Part of #32169. A refusal of the datasource admin doors (`/api/v1/datasources/**`) answered `400 DATASOURCE_ADMIN_ERROR` with the reason buried in a `message` of up to 1,300 characters: the rule, its history and the remedy in one string, which a toast cannot show and a client cannot branch on. The external-datasource (federation) refusals had the same shape under `EXTERNAL_DATASOURCE_ERROR`.
  
  Now each refusal carries three parts:
  
  - `message`: one line, at most 160 characters, naming what was refused (the datasource and the key).
  - `details.reason`: a snake_case discriminator, one per condition (`invalid_name`, `reserved_name`, `already_exists`, `code_defined`, `driver_required`, `invalid_config`, `invalid_record`, `undeclared_key`, `empty_secret`, `credentials_ref_on_create`, `inline_ssl_key`, `pool_unsupported`, `external_binding_conflict`, `connector_not_lendable`, `objects_bound`; and for the federation doors `primary_not_federated`, `not_federation_source`, `schema_filter_unattributed`, `table_required`).
  - `details.hint`: the rationale and the remedy the message used to carry, when there is more to say than the line does. Facts the reason is about ride beside it (`keys` for `undeclared_key`, `objects` for `external_binding_conflict`, `connector` for `connector_not_lendable`).
  
  The error code and the HTTP status of every refusal are unchanged: a reason is a member of `details`, never a new code (ADR-0112). The connection test's `{ ok: false, error }` answer keeps the whole account (line, then hint) in its one string.
  
  `@objectstack/rest`'s federation twins (`/api/v1/external-datasources/**`) now relay the `details` of a refusal that declared its own `400` under the door's code, the same three conditions the admin routes' relay already required; any other error keeps answering its bare sentence.
  
  A client that matched on the old long `message` text should branch on `details.reason` instead, and show `details.hint` where it wants the rationale.
- adab62a: fix(service-datasource)!: the datasource admin door asks the walled-catalog verdict on every row-writing verb, as the /meta door does
  
  Clause-②: no (narrowing) — under the `isolated` and `group` tenancy postures, creating, changing or removing a datasource at the datasource admin routes (`POST /api/v1/datasources`, `PATCH` and `DELETE /api/v1/datasources/:name`, `POST /api/v1/datasources/:name/migrate-credential`) is a write to the environment's metadata catalog, and it is the platform operator's, as every other write to that catalog is.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped and nothing at rest changes: which caller the datasource admin routes admit to a datasource write under a walled tenancy posture is all that moves, and every stored datasource stays as it is. -->
  
  **BREAKING** accept-set narrowing at the datasource admin routes (`@objectstack/service-datasource`) under a walled tenancy posture.
  
  - **The rule.** Under `isolated` and `group` every organization shares the environment's metadata catalog, and a write to it is admitted only for the platform operator and for the engine's own writes (ADR-0131 D3, D12 items 7–8, D11). A datasource is a `datasource` item of that catalog, the same record `PUT /api/v1/meta/datasource/:name` writes. So each datasource admin route that writes a datasource record (create, update, remove, migrate-credential) asks the walled-catalog verdict the `/meta` write doors ask (`walledCatalogWriteVerdict`, `@objectstack/metadata-core`) for the type `datasource`, after the `manage_platform_settings` capability gate and before the datasource service is looked up.
  - **The answer.** A refused call answers `403 PERMISSION_DENIED` with the verdict's sentence for a `datasource` item, the one the `/meta` write doors answer, naming the posture. Nothing is stored, no secret is sealed or removed, and no pool is rebuilt or evicted.
  - **Unchanged.** The platform operator writes datasources under a wall as before. Under `single`, and on a deployment with no `tenancy` service, every caller holding `manage_platform_settings` writes datasources as before. Listing, reading, the driver catalog, both connection tests, the remote-table listing and the object draft are unchanged, and the capability gate answers first, as before.
  - **Who moves.** On a walled deployment, a datasource create, update, removal or credential migration by a caller below the platform operator, an organization's `admin_full_access` holder included, is refused; the platform operator performs it.
- Updated dependencies [7d0b47c]
- Updated dependencies [f6a429b]
- Updated dependencies [8aa2e91]
- Updated dependencies [c17719d]
- Updated dependencies [b90a6f7]
- Updated dependencies [486b0a9]
- Updated dependencies [9ed2ee1]
- Updated dependencies [769adff]
- Updated dependencies [e8dc483]
- Updated dependencies [bcdb1db]
- Updated dependencies [9ebca94]
- Updated dependencies [140d8ce]
- Updated dependencies [699ebd8]
- Updated dependencies [4c2cd29]
- Updated dependencies [4be8a2e]
- Updated dependencies [471add3]
- Updated dependencies [b5eb61d]
- Updated dependencies [771b2db]
- Updated dependencies [97e4249]
- Updated dependencies [9037b13]
- Updated dependencies [e3b56b2]
- Updated dependencies [a52761f]
- Updated dependencies [e8afd1e]
- Updated dependencies [bd65cb6]
- Updated dependencies [f19fbb8]
- Updated dependencies [217ba78]
- Updated dependencies [cde492d]
- Updated dependencies [eee4149]
- Updated dependencies [f3a52d3]
- Updated dependencies [d59a1eb]
- Updated dependencies [af3451b]
- Updated dependencies [3a27208]
- Updated dependencies [0c666c3]
- Updated dependencies [38717d3]
- Updated dependencies [ac890f5]
- Updated dependencies [aa57c76]
- Updated dependencies [fc869c2]
- Updated dependencies [fef212b]
- Updated dependencies [dc51811]
- Updated dependencies [b77c160]
- Updated dependencies [09720e2]
- Updated dependencies [25fea77]
- Updated dependencies [3da9a4c]
- Updated dependencies [4be9734]
- Updated dependencies [bb86ff9]
- Updated dependencies [2046d21]
- Updated dependencies [243eba1]
- Updated dependencies [fd749a4]
- Updated dependencies [d9d42d4]
- Updated dependencies [6a70821]
- Updated dependencies [9d939c5]
- Updated dependencies [d4a8439]
- Updated dependencies [69c7cd6]
- Updated dependencies [25e1c1a]
- Updated dependencies [47226e6]
- Updated dependencies [c7d1367]
- Updated dependencies [f5aaa0b]
- Updated dependencies [0005fec]
- Updated dependencies [2d6402c]
- Updated dependencies [77c203a]
- Updated dependencies [8293c74]
- Updated dependencies [60fe44f]
- Updated dependencies [29702d5]
- Updated dependencies [a839020]
- Updated dependencies [a7b8876]
- Updated dependencies [f7afab8]
- Updated dependencies [4dde0ae]
- Updated dependencies [590724f]
- Updated dependencies [38d416f]
- Updated dependencies [d2e2f6f]
- Updated dependencies [d5f3bc5]
- Updated dependencies [e3948ae]
- Updated dependencies [b55d6ab]
- Updated dependencies [1c5cee6]
- Updated dependencies [aad1603]
- Updated dependencies [7145bf3]
- Updated dependencies [55d9dd4]
- Updated dependencies [af8aab1]
- Updated dependencies [8d7f906]
- Updated dependencies [a59d00a]
- Updated dependencies [4bf9a2d]
- Updated dependencies [0c9aa82]
- Updated dependencies [49c8568]
- Updated dependencies [4564d6f]
- Updated dependencies [f2ea193]
- Updated dependencies [6990b0d]
- Updated dependencies [badf24d]
- Updated dependencies [5268f50]
- Updated dependencies [a30c4f4]
- Updated dependencies [0cba0ce]
- Updated dependencies [c893b3d]
- Updated dependencies [677d542]
- Updated dependencies [9bdeed2]
- Updated dependencies [3479c33]
- Updated dependencies [000a4c0]
- Updated dependencies [f4d9c09]
- Updated dependencies [c77dd17]
- Updated dependencies [ebe0a98]
- Updated dependencies [9038187]
- Updated dependencies [f108e6d]
- Updated dependencies [8847e09]
- Updated dependencies [40eaae7]
- Updated dependencies [45916c9]
- Updated dependencies [45916c9]
- Updated dependencies [45916c9]
- Updated dependencies [b2ce250]
- Updated dependencies [5cb7d7e]
- Updated dependencies [468e0c1]
- Updated dependencies [6106b73]
- Updated dependencies [0f920b9]
- Updated dependencies [33bc8ae]
- Updated dependencies [293a85b]
- Updated dependencies [ed4b832]
- Updated dependencies [b70d9aa]
- Updated dependencies [a1afbb9]
- Updated dependencies [150f740]
- Updated dependencies [42eb126]
- Updated dependencies [8cf1fd0]
- Updated dependencies [a5cb4f1]
- Updated dependencies [3c1eb63]
- Updated dependencies [d57be87]
- Updated dependencies [2b752f1]
- Updated dependencies [c0068ed]
- Updated dependencies [7fe019f]
- Updated dependencies [e735425]
- Updated dependencies [71d094c]
- Updated dependencies [8b16445]
- Updated dependencies [f4b4c8a]
- Updated dependencies [db50231]
- Updated dependencies [0e1311d]
- Updated dependencies [8c75f83]
- Updated dependencies [3aa0b42]
- Updated dependencies [82e6da1]
- Updated dependencies [e2e6ec7]
- Updated dependencies [e2e6ec7]
- Updated dependencies [77a675d]
- Updated dependencies [77a675d]
- Updated dependencies [acfc86c]
- Updated dependencies [18ed2db]
- Updated dependencies [39aa3f6]
- Updated dependencies [b6e6545]
- Updated dependencies [836d408]
- Updated dependencies [90457e7]
- Updated dependencies [06060c6]
- Updated dependencies [76e4c2c]
- Updated dependencies [47bc621]
- Updated dependencies [efbe1a0]
- Updated dependencies [2d1a76b]
- Updated dependencies [3b7219e]
- Updated dependencies [3fed8ce]
- Updated dependencies [907fdca]
- Updated dependencies [f25414e]
- Updated dependencies [75d7fb1]
- Updated dependencies [41106b5]
- Updated dependencies [8aaa69f]
- Updated dependencies [59630d9]
- Updated dependencies [82a3ed2]
- Updated dependencies [5e85952]
- Updated dependencies [ef4af73]
- Updated dependencies [7e697ff]
- Updated dependencies [d9a232f]
- Updated dependencies [3487ccc]
- Updated dependencies [2b3e3eb]
- Updated dependencies [5b7269f]
- Updated dependencies [6dd196d]
- Updated dependencies [d834a36]
- Updated dependencies [0cd594b]
- Updated dependencies [8beac67]
- Updated dependencies [b96b875]
- Updated dependencies [c62e72a]
- Updated dependencies [450bfb6]
- Updated dependencies [5defbfe]
- Updated dependencies [f56354c]
- Updated dependencies [e55347d]
- Updated dependencies [5f84ef0]
- Updated dependencies [5f84ef0]
- Updated dependencies [f647430]
- Updated dependencies [36a8700]
- Updated dependencies [31ae944]
- Updated dependencies [fdfcc7a]
- Updated dependencies [5a8dbc7]
- Updated dependencies [fb94249]
- Updated dependencies [e627eaa]
- Updated dependencies [c8223fb]
- Updated dependencies [3224545]
- Updated dependencies [8fca8f7]
- Updated dependencies [26d30d7]
- Updated dependencies [3684d18]
- Updated dependencies [d9f626b]
- Updated dependencies [1a66fcf]
- Updated dependencies [2b880f1]
- Updated dependencies [6180c87]
- Updated dependencies [bc41e01]
- Updated dependencies [f00fb1b]
- Updated dependencies [4d398be]
- Updated dependencies [c72ec19]
- Updated dependencies [c655af8]
- Updated dependencies [93ff5dd]
- Updated dependencies [c7dd505]
- Updated dependencies [016ec88]
- Updated dependencies [01559b8]
- Updated dependencies [8075338]
- Updated dependencies [93f0d43]
- Updated dependencies [c7dc143]
- Updated dependencies [aad7d2f]
- Updated dependencies [4f6fb53]
- Updated dependencies [7d4fcb6]
- Updated dependencies [4c928f5]
- Updated dependencies [171cf6d]
- Updated dependencies [ff04ad8]
- Updated dependencies [36b216b]
- Updated dependencies [84aabea]
- Updated dependencies [b96d492]
- Updated dependencies [ed95466]
- Updated dependencies [91d88ec]
- Updated dependencies [f714b0a]
- Updated dependencies [ba8e993]
- Updated dependencies [9bff554]
- Updated dependencies [1368536]
- Updated dependencies [7aab601]
- Updated dependencies [c419609]
- Updated dependencies [88282a7]
- Updated dependencies [d074c28]
- Updated dependencies [48d6b47]
- Updated dependencies [e765a09]
- Updated dependencies [1e474e3]
- Updated dependencies [7575116]
- Updated dependencies [0763bf6]
- Updated dependencies [de6d893]
- Updated dependencies [5192297]
- Updated dependencies [326453e]
- Updated dependencies [6d6f86b]
- Updated dependencies [a95cb06]
- Updated dependencies [f1d1f6c]
- Updated dependencies [a03cf66]
- Updated dependencies [90106d6]
- Updated dependencies [26f4e6d]
- Updated dependencies [6ff08b0]
- Updated dependencies [f09517e]
- Updated dependencies [2ae811e]
- Updated dependencies [1216abf]
- Updated dependencies [cac0f1a]
- Updated dependencies [3c18783]
- Updated dependencies [76684a7]
- Updated dependencies [e336a33]
- Updated dependencies [3452dec]
- Updated dependencies [e47da23]
- Updated dependencies [f0f729e]
- Updated dependencies [1af8253]
- Updated dependencies [be0c0a2]
- Updated dependencies [c54d60c]
- Updated dependencies [101adaf]
- Updated dependencies [6219588]
- Updated dependencies [6cec006]
- Updated dependencies [245afc1]
- Updated dependencies [070e879]
- Updated dependencies [a888c5c]
- Updated dependencies [9ae8291]
- Updated dependencies [a2cb3aa]
- Updated dependencies [4f1de9f]
- Updated dependencies [8c77203]
- Updated dependencies [386891e]
- Updated dependencies [9891065]
- Updated dependencies [870ce55]
- Updated dependencies [c54a23d]
- Updated dependencies [28a1527]
- Updated dependencies [9af0766]
- Updated dependencies [fd63747]
- Updated dependencies [1ff2c7f]
- Updated dependencies [0b23b2a]
- Updated dependencies [6d10967]
- Updated dependencies [fc45328]
- Updated dependencies [04c35f0]
- Updated dependencies [a596c03]
- Updated dependencies [ccaee99]
- Updated dependencies [d4b14a8]
- Updated dependencies [8004529]
- Updated dependencies [152b53c]
- Updated dependencies [3a83b53]
- Updated dependencies [e003ebb]
- Updated dependencies [6739719]
- Updated dependencies [5d4f2aa]
- Updated dependencies [9dbcc1f]
- Updated dependencies [19f9053]
- Updated dependencies [133f75a]
- Updated dependencies [f4cd4ec]
- Updated dependencies [d0fbe11]
- Updated dependencies [dcb5fb3]
- Updated dependencies [eca7cd2]
- Updated dependencies [cf4b9bf]
- Updated dependencies [767f110]
- Updated dependencies [14754c7]
- Updated dependencies [766a5df]
- Updated dependencies [e1dac19]
- Updated dependencies [e542831]
- Updated dependencies [3299873]
- Updated dependencies [7d13a33]
- Updated dependencies [44a030b]
- Updated dependencies [21510bb]
- Updated dependencies [0fd363d]
- Updated dependencies [f127b04]
- Updated dependencies [5210acf]
- Updated dependencies [d6b88f1]
- Updated dependencies [4123865]
- Updated dependencies [6ffe37e]
- Updated dependencies [63a470a]
  - @objectstack/spec@18.4.0
  - @objectstack/core@18.4.0
  - @objectstack/metadata-core@18.4.0
  - @objectstack/driver-sql@18.4.0
  - @objectstack/driver-turso@18.4.0
  - @objectstack/types@18.4.0
  - @objectstack/driver-mongodb@18.4.0
  - @objectstack/driver-memory@18.4.0
  - @objectstack/driver-sqlite-wasm@18.4.0

## 18.3.0

### Patch Changes

- a315560: fix(service-datasource): Test on a saved datasource whose connect failed answers that connect failure, not "no registered driver"
  
  Clause-②: no — no accepted input changes and no request that was served is refused; `POST /api/v1/datasources/NAME/test` keeps its `200 { ok: false, error }` answer, and only the `error` text changes, for a datasource whose last connect failed.
  Metadata-protocol: none
  
  A Postgres datasource created with a wrong host or password answers `status: 'error'` with the connect failure in `statusReason`. Pressing Test then said `Datasource 'NAME' has no registered driver to introspect.`: true of the engine (a failed connect registers no driver), and pointing the admin at installing a driver that is installed. Test now answers the datasource's retained connect verdict, the same `reason` the create answer and the admin list serve as `statusReason`, when the datasource has no live driver and its last connect failed.
  
  - One message: Test reads `getConnectionState` on the shared `datasource-connection` service, the store `statusReason` already reads. It builds no second failure text.
  - Test still does not re-attempt the connect. An edit rebuilds the pool and replaces the verdict: a rebuild that fails again is answered with its own fresh reason, and one that connects is tested through its live driver.
  - Unchanged: a datasource with no connect verdict and no driver keeps the driver-missing sentence; a connected datasource, the primary datasource, and a datasource whose failed rebuild kept its old pool serving are probed through their live driver as before; a blocked (policy-refused) verdict keeps the engine's answer.
  - `ExternalDatasourceServiceConfig` gains an optional `connectionState` reader; a host that does not wire it keeps the old answer.
- e270dab: fix(service-datasource)!: `POST /api/v1/datasources/:name/test` refuses a name that no saved datasource has with `404 RESOURCE_NOT_FOUND`, as the other by-name doors do, instead of answering `200 { ok: false }`
  
  Clause-②: no (narrowing) — `POST /api/v1/datasources/:name/test` and the in-process `ExternalDatasourceService.testConnection(name)` refuse a name that resolves no saved datasource with `404 RESOURCE_NOT_FOUND`, which they answered `200 { ok: false }` before. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes: the Test door's request and its { ok, latencyMs, tableCount, error } answer keep their shape, and a name that resolves no saved datasource is now refused instead of answered. A failed probe of a datasource that does not exist had no meaning to keep, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the saved-datasource Test door (`@objectstack/service-datasource`), served at `POST /api/v1/datasources/:name/test`.
  
  - **Before.** Testing a saved datasource by a name that no saved datasource has (a typo, a removed datasource, a name from another deployment) was answered `200` with `{ ok: false, error: "[ObjectQL] Datasource '…' has no registered driver to introspect." }`. That is the answer a saved datasource that is down gets, so an admin tool or script could not tell "this datasource is down" from "this datasource does not exist". `GET`, `PATCH` and `DELETE /api/v1/datasources/:name` already answered the same name `404`.
  - **Now.** That request is refused `404` with `error.code` `RESOURCE_NOT_FOUND` and the message `GET /api/v1/datasources/:name` gives for the same name. Nothing is probed. The name is resolved through the same stored-record read the sibling by-name doors make. In process, `ExternalDatasourceService.testConnection(name)` throws that `404` error instead of returning `{ ok: false }`.
  - **Unchanged.** A saved datasource that fails its probe still answers `200 { ok: false, error }`, and one that is up still answers `200 { ok: true, … }`. The platform's primary datasource (`default`) is still tested through its live driver, whether or not a datasource record is stored for it. Every other outcome of `testConnection` is still returned, never thrown.
  - **Who sees it.** A caller holding the platform-settings capability who tests a name that no saved datasource has.
  
  **The remedy.** None needed: pick the datasource from `GET /api/v1/datasources`, or check the name. A script that read `ok: false` as "does not exist" now reads `404`.
- af52253: fix(service-datasource): testing a datasource draft no longer creates its SQLite database file
  
  Clause-②: no
  Metadata-protocol: none
  
  "Test connection" on a datasource draft (`POST /api/v1/datasources/test`) saves nothing, yet for a file-backed SQLite draft it opened the database the way a server boot does, so the file, and every missing directory above it, was created on disk although no datasource was saved. A mistyped path left a stray database wherever the server process could write. Measured on every file-backed driver the default factory builds: `sqlite` / `sqlite3`, `sqlite-wasm`, and `turso` / `libsql` with a `file:` url.
  
  - **What the probe answers now.** A draft whose database file does not exist is refused: the probe answers `ok: false` with an error that names the file and says it does not exist. Nothing is created: neither the file nor its directory.
  - **What still works.** A draft naming an existing database file, or `:memory:`, probes as before. Saving a datasource still creates its file on connect, as do the boot restore and every hot pool: only the probe asks for an existing file.
  - **Whichever factory builds.** The check is the probe's own and runs before the driver factory is asked for anything, so it holds for a host-registered factory too. Nothing a host or an author can write changes: no exported type or function signature moves.
- a7c2595: fix(service-datasource, rest): the datasource Sync doors and their federation twins answer a name that no saved datasource has `404 RESOURCE_NOT_FOUND`, as `GET /api/v1/datasources/:name` does, instead of a `400` federation refusal
  
  Clause-②: no
  Metadata-protocol: none
  
  - **Before.** `GET /api/v1/datasources/:name/remote-tables`, `POST /api/v1/datasources/:name/object-draft`, and the federation twins under `/api/v1/datasources/:name/external/` (`GET tables`, `POST tables/:remote/draft`, `POST tables/:remote/import`, `POST refresh-catalog`) answered a name that resolves no saved datasource `400 EXTERNAL_DATASOURCE_ERROR` (`EXTERNAL_IMPORT_ERROR` for the import) with "has no datasource definition, so nothing declares it a federation source …". That reads as a malformed request, or as advice to re-declare the datasource `external`, when the datasource does not exist.
  - **Now.** They answer `404` with `error.code` `RESOURCE_NOT_FOUND` and the message `GET /api/v1/datasources/:name` gives for the same name (`Datasource "NAME" does not exist.`). In process, `ExternalDatasourceService.listRemoteTables`, `generateObjectDraft`, `importObject` and `refreshCatalog` throw that `404` error for such a name. Every by-name datasource door now spells this answer through one helper.
  - **Unchanged.** A datasource that exists and is not a federation source (a managed one, or the platform's primary datasource) is still refused `400` with the door's code and its reason.
- 869fa76: fix(service-datasource): a plugin-driver datasource connected or reconnected through the connection service keeps the engine's correctness floor (#27666)
  
  Clause-②: yes (narrowing) — `EngineDatasourceDef` (`@objectstack/spec/contracts`) gains an optional `driver` key, and a plugin-driver datasource connected through the datasource-connection service is now held behind the #27277 floor, so its accepted reads and writes narrow as that floor's changeset describes
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authored schema is added, removed, renamed or re-shaped; the new key is on an engine-facing contract that the connection service fills itself. A datasource that now gets the floor needs no metadata change, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** for a host whose datasource-driver factory builds plugin drivers: those datasources are now floored (a read matching more than 1000 rows answers 422 `EXTERNAL_ROW_CAP_EXCEEDED`, predicate bulk writes and `aggregate` are refused by name), as manifest-declared ones already were.
  
  The engine holds a plugin driver on a non-managed datasource behind a correctness floor (row cap, the query re-applied in memory, remote write refusals mapped) when the datasource definition it stores names a driver id that is not built in. Only the engine's own manifest install path carried that id. The datasource-connection service registered the definition without it, and `EngineDatasourceDef` had no such key, so a datasource created at runtime through datasource management was never floored, and one edited and reconnected lost the floor (the eviction drops the stored definition, and the connect that follows had no id to keep). Nothing said so: a driver that ignored `where` could answer rows outside the caller's sharing or row-level scope.
  
  - `EngineDatasourceDef` (`@objectstack/spec/contracts`) gains an optional `driver`, the datasource's driver id. An engine never reads an absent key as "built in": a caller that registers only the write-gate facts keeps the id stored before it.
  - `DatasourceConnectionService.connect` registers the definition with `record.driver`. `reconnect`'s keep-old-pool restore registers the OLD record's driver id (`previous.driver`; `previous` now carries it), not the new record's, because the kept pool was built from the old record.
  
  A built-in driver (memory, sqlite, sqlite-wasm, postgres, mysql, mongodb, turso) and a managed datasource are unchanged: the floor engages only for a driver id a server plugin published on a datasource whose `schemaMode` is not `managed`. A host that registers no driver factory for plugin ids (the default) sees no change today.
  
  What to do: nothing. A host whose factory builds plugin drivers gets the floor on those datasources from the connection service's next connect.
- e063a87: feat(service-datasource): a datasource defined in code reads its credential at connect from `OS_DATASOURCE_<NAME>_PASSWORD`
  
  Clause-②: yes (widening) — `@objectstack/service-datasource` exports `datasourceEnvCredentialVar`, `resolveDatasourceEnvCredentialsSwitch`, `DATASOURCE_ENV_CREDENTIALS_SWITCH` and the `DatasourceEnvCredentialSource` type, and `DatasourceConnectionServiceConfig` gains the optional `envCredentials`; `@objectstack/spec/data` exports `CODE_DEFINED_CREDENTIAL_ROUTE`. Nothing an author writes is added or refused.
  Metadata-protocol: none
  
  A datasource declared in code (`defineDatasource`, or a package's `*.datasource.ts`) had no way to get its password: the driver contracts refuse `config.password` and a `user:password@` URL, the Setup → Datasources form cannot edit a code datasource, and nothing mints a `sys_secret:` handle for one. Now the credential stays out of the declaration and is read at connect from a variable derived from the datasource name: `warehouse` reads `OS_DATASOURCE_WAREHOUSE_PASSWORD` (upper-cased; every character outside `A-Z0-9` becomes `_`). The value is the connection's secret: the password for postgres, mysql and mongodb, the `authToken` for turso.
  
  - **A host switch.** `OS_DATASOURCE_ENV_CREDENTIALS` takes `on` or `off`; any other value refuses the boot with a sentence. `os serve` (and so `os start` and `os dev`) turns it on unless the operator set it. Every other composition leaves it off, so a host that loads several tenants' artifacts into one process never reads the variable.
  - **Code datasources only, by provenance.** The variable is read on the boot's declared connect, for a name in the host's code-datasource set: the booted artifact's datasources and those of a package installed locally. A datasource created through Setup or the API under the same name never reads it, and neither does the `default` datasource, which keeps `OS_DATABASE_URL`. A record's own `origin` is never consulted.
  - **A declared credential wins.** With `external.credentialsRef` or `external.connector` declared the variable is not read, and a reference that fails to resolve stays fail-closed.
  - **Unset.** The connect goes ahead without a secret as before; when the database then refuses, the reason names the variable to set.
  - **Two names deriving one variable** are refused at their connect.
  - **Who can read it.** Any code datasource the host registers under a name reads that name's variable, including one in an installed package. Install only packages you trust with the credentials in the process environment.
  
  The credential refusals (`config.password`, a URL userinfo password, a credential query parameter, the mongo `options` passthrough) and the two `password` guidance entries on `DatasourceSchema` / `ExternalDatasourceSettingsSchema` end with one shared sentence naming this route, after the Setup and `external.credentialsRef` routes they already name. `planCredentialMigration`'s remedy for a code-defined row names the row's variable.
- ca54eac: fix(service-datasource): `POST /api/v1/datasources/:name/external/validate` answers a name no saved datasource has `404 RESOURCE_NOT_FOUND`, as `GET /datasources/:name` and the other federation doors do
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema, accepted value, stored row, stored shape or export moves. What narrows is one HTTP answer: a validate request for a datasource name that does not exist now gets the 404 the sibling by-name doors already give it, instead of an empty 200 report. There is no metadata for `objectstack migrate meta` to rewrite and nothing to tombstone; the fix for a caller is to stop addressing a datasource that does not exist. -->
  
  `ExternalDatasourceService.validateDatasource(name)` selected the federated objects bound to `name` and validated them. For a name with no saved datasource it selected nothing and returned an empty, vacuously `ok` report, so the validate door answered `200 { ok: true, results: [] }` and a caller could not tell "nothing on this datasource is federated" from "this datasource does not exist".
  
  It now checks that the datasource exists first, the check `testConnection` makes (#27510): a name that resolves no saved datasource throws the package's one `datasourceNotFoundError` (`404`, `RESOURCE_NOT_FOUND`, `Datasource "NAME" does not exist.`) before anything is listed or introspected, and the REST route relays it as such. Only existence is asked, not the full federation guard: a saved datasource with nothing federated, a managed one included, and the platform's primary datasource (not looked up, as it may have no stored record) keep their `200` empty report.
  
  **Side effect.** The runtime's background drift check (`external.validation.checkIntervalMs`) also calls `validateDatasource`. For a datasource that was deleted after its timer was armed, a tick now lands in the check's existing catch (one `warn`, "drift check could not be performed", no events) where it used to return an empty report silently.
  
  **BREAKING** for a caller of `POST /api/v1/datasources/:name/external/validate`, or of `validateDatasource`, that addresses a datasource name that does not exist.
  
  - **Before.** `200` with `{ ok: true, results: [] }`; `validateDatasource` resolved to `{ ok: true, results: [] }`.
  - **Now.** `404 RESOURCE_NOT_FOUND`; `validateDatasource` rejects with that error.
  - **Fix.** Address a saved datasource, or treat the `404` as "no such datasource".
- 6d9419b: fix(service-datasource): a code object bound to a Setup-created managed datasource gets its table when the datasource's pool opens, on create and after a restart (#27701)
  
  Clause-②: no
  Metadata-protocol: none
  
  An author declares an object with `datasource: 'warehouse'`, and an admin creates `warehouse` in Setup → Datasources. Boot's schema sync skipped the object, because no `warehouse` driver existed yet, and the pool the admin door opened synced nothing either. The datasource answered `ok`, the table was never created, and every read of the object was a 500 (Postgres `42P01`), the same after every restart.
  
  - **Now.** Opening a runtime datasource's pool (the admin create, the boot rehydration, and a peer replica's convergence on a new datasource) syncs the schema of the objects already bound to it, as boot does for a declared datasource. A table that is missing is created; a table that exists is left as the sync leaves it. One object's refused sync is logged at `error` and does not fail the connect, as on the declared path.
  - ⛔ **Only a managed datasource.** A datasource whose `schemaMode` is `external` or `validate-only` syncs nothing for its objects, so it never gets DDL. Its mode is read as the driver factory reads it.
  - **Not changed.** An edit that rebuilds the pool (a changed `config`, credential, `schemaMode` or `active`) still syncs nothing.
- 8f25cee: fix(service-datasource)!: a datasource create may not name a stored credential reference; it stores only the one its own secret is bound under (#27722)
  
  Clause-②: no (narrowing) — the datasource admin door's create refuses a draft that names `external.credentialsRef`, where it stored the value as given before. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes: a create draft value the admin door used to store as given is refused. The fix for a caller is to send the credential as `secret` and leave the key out, which the refusal says; there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing on the datasource admin door's create (`POST /api/v1/datasources`, `IDatasourceAdminService.createDatasource`), the same rule #27582 set for `secret` fields: a write may only seal a new value or keep its own record's stored reference.
  
  - **Before.** A create draft's `external.credentialsRef` was stored as given, beside or instead of the reference a supplied `secret` is bound under.
  - **Now.** A create has no stored reference of its own, so a draft that names `external.credentialsRef` is refused with `400` before anything is written: no record, no secret, no pool. The message names the key and never the value, and the answer is the same whatever the value names. The only reference a create stores is the one its own `secret` is bound under.
  - **Unchanged.** An update keeps the record's own reference unless a supplied `secret` rewraps it, as before. A create with a `secret` and no `external.credentialsRef` binds it as before. The Console's datasource form never sends the key, so it is unaffected.
  - **Who sees it.** A caller of the admin door's create that sends `external.credentialsRef`.
  
  **The remedy.** Send the credential as `secret` and leave `external.credentialsRef` out; the door binds it and stores the reference.
- 07585bf: fix(service-datasource): `DatasourceConnectionService.reconnect` requires `previous`, and the engine's datasource read-back answers the stored driver id (#27727)
  
  Clause-②: yes (narrowing) — `DatasourceConnectionService.reconnect` now requires `opts.previous` with its `driver` id and refuses a call without it, and `ObjectQL.listDatasourceDefs` widens its answer by the stored `driver` key
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any authored schema is added, removed, renamed or re-shaped: the narrowed parameter is on a host-facing service method, and the widened answer is an engine read-back. A datasource needs no metadata change, so there is nothing for a migration to rewrite. -->
  
  **BREAKING** for a host that calls `DatasourceConnectionService.reconnect` itself without `previous`: the call is now a type error and, at runtime, rejects before anything is evicted. The in-repo caller (the datasource admin plugin's update path) already passes it.
  
  The engine keeps a plugin driver on a non-managed datasource behind its correctness floor only while the stored datasource definition names the driver id. `reconnect` evicts the definition with the driver, and when a rebuild fails it restores the kept pool under a definition built from `previous`. Without `previous` that definition named no driver, so a kept plugin-driver pool was served without the floor, and nothing said so.
  
  - `DatasourceConnectionService.reconnect`: `opts.previous` (the record the live pool was built from, including its `driver`) is required. A call without it, or with an empty `driver`, rejects with an error naming what to pass, and the live pool is left untouched.
  - `ObjectQL.listDatasourceDefs` answers each definition's stored `driver` id when it has one, so a sweep can ask which datasources name a plugin driver. A definition that never named one is still listed without the key.
  - `IDataEngine.registerDatasourceDef` (`@objectstack/spec/contracts`) now says what the engine already does: last write wins, except an absent `driver` keeps the id stored before it.
  
  What to do: a host that calls `reconnect` directly passes the stored record as it was before the update as `previous`. Nothing else changes.
- d3b0a40: feat(datasource): import objects from an OData datasource's `$metadata` — EDM types map to field types, the key to the id, and navigations to lookups; Studio's datasource page imports several entity sets at once, and MCP gains `list_remote_tables` / `import_object`
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **Type matrix (`@objectstack/spec/data`).** `SqlDialect` gains `'odata'`, whose aliases map the EDM primitives (`Edm.String`, `Edm.Int16/32/64`, `Edm.Decimal`, `Edm.Double`, `Edm.Boolean`, `Edm.Date`, `Edm.DateTimeOffset`, `Edm.TimeOfDay`, `Edm.Guid`, `Edm.Binary`, `Edm.Stream`, `Collection(…)`) onto the matrix's canonical types. `Edm.Duration`, the geography / geometry families and a service's own enum or complex types stay unknown, so a draft flags them for review. `Edm.Int64` and `Edm.Decimal` take the same verdict as SQL `bigint` / `numeric` (exact for `number`).
  - **Gate 2 gets looser, for SQL federation too.** `lookup` and `master_detail` are now exact under the `text`, `integer` and `bigint` rows, as they already were under `uuid`: a reference stores the target's id, which on a federated object is the remote key a foreign-key column carries. Before, `isCompatible` refused a lookup over `CustomerID int` or `varchar` as a `type_mismatch` error, so the boot validation (`onMismatch: 'fail'`) refused any federated object that declared one. Nothing that passed before fails now.
  - **Draft (`@objectstack/service-datasource`).** For an OData datasource (the driver reports dialect `odata-4.0`, read as the `odata` vocabulary) `generateObjectDraft` / `importObject` / `refreshCatalog` and the validation map EDM types through that arm. A column whose name is not a snake_case field name drafts as its snake_case spelling with `external.columnMap` carrying the remote name (`CategoryID` → `category_id`); `rename` overrides now land in `columnMap` too, so a renamed field stays bound to its column. A remote table name drafts the same way (`Products` → `products`; a leading capital used to give `_products`). A single-valued navigation becomes a `lookup` on the column its `ReferentialConstraint` names when the constraint references the target's single key and the target is imported on the same datasource (or is the object itself); every other navigation is left out of the draft and named in `review` with its reason — import the target first.
  - **Driver (`@objectstack/driver-odata`).** `introspectSchema()` lists each navigation's `referentialConstraints`.
  - **Studio.** The datasource page's tables tab selects several entity sets and imports them in one go, saving lookup targets before the tables that reference them; the write opt-in is offered only on a datasource that allows writes, and an imported object stays read-only otherwise (single-table dialog included).
  - **MCP.** `list_remote_tables` and `import_object` reach the same `IExternalDatasourceService` calls, registered only for a token whose scopes name `metadata:write`, and refused by the runtime bridge without the capability the REST twins require (`FEDERATION_READ_CAPABILITY` / `FEDERATION_WRITE_CAPABILITY`, now exported from `@objectstack/rest`).
- ed8b237: feat: a datasource that names a connector instance in `external.connector` borrows that instance's credential at runtime, and its driver presents it per request
  
  Clause-②: yes
  Metadata-protocol: none
  
  The runtime half of ADR-0015 amendment D7. A datasource over a vendor API that names a declared connector instance now reads with that instance's credential — the one set under Setup → Connector credentials (or the instance's environment variable, or the host's resolver) — so one credential serves the connector's flow actions and the datasource's virtual objects:
  
  ```ts
  connectors: [{ name: 'sap_s4', type: 'api', provider: 'openapi', providerConfig: { spec: './sap-openapi.json' },
    auth: { type: 'bearer', credentialRef: 'sap_token' } }],
  datasources: [{ name: 'sap_orders', driver: 'sap_orders', config: {},
    schemaMode: 'external', external: { connector: 'sap_s4' } }],
  // served by createODataDriverPlugin({ name: 'sap_orders', serviceRoot: '…' }), its auth left at 'none'
  ```
  
  - **`@objectstack/service-automation`** registers a `connector-credential-source` service that lends a declared instance's credential (bearer, API key, basic), resolved through the same chain the connector itself uses. A credential set or changed through the credential door is picked up by the datasource's next request, with no restart.
  - **`@objectstack/service-datasource`** borrows it when such a datasource connects (a plugin driver the engine already adopted from its `driver.<name>` service is judged at that connect too), is probed (Test connection) or is saved from the admin door, and hands the driver factory a credential handle on `DatasourceConnectionSpec.credential`. A datasource whose instance is not declared, is a catalog descriptor, has no `auth` credential or is disabled — or a stack with no automation service to lend it — is refused, fail-closed, with a reason naming the fix: it never connects to fail its first read with an upstream 401.
  - **`@objectstack/driver-odata`** presents it: a datasource it serves that names `external.connector` borrows the handle at its first request and sends every request through `callWithBorrowedCredential`, in the form the instance's `auth` declares (bearer, basic, or an API key as a header or query parameter). An upstream's error text is stripped of every spelling of the presented credential before it is thrown (`withoutBorrowedCredential`), so an API key sent as a query parameter never reaches an error body through a service that echoes the request URI. `external.credentialsRef` keeps its path; both channels at once, or an `auth.scheme` set on the plugin beside the connector, refuse the request.
  - **`@objectstack/types`** carries the contract (`IConnectorCredentialSource`, `ConnectorCredentialHandle`, `CONNECTOR_CREDENTIAL_SOURCE_SERVICE`) and `callWithBorrowedCredential`, the one rule a plugin driver presents a borrowed credential by: refreshed when it has expired, refreshed once and retried on a `401`, and a `503 SERVICE_UNAVAILABLE` naming the instance when the fresh one is refused too.
  
  Nothing changes for a datasource that binds its own secret with `external.credentialsRef`. The handle answers the grant-bearing kinds (OAuth2 and the app-credential exchange) through the same interface when connector instances can declare them; a driver written against it today needs no change then.
- 3e039e0: fix(service-datasource): an edit that rebuilds a Setup-created managed datasource's pool gives the objects bound to it their tables on the new pool (#27750)
  
  Clause-②: no
  Metadata-protocol: none
  
  #27701 made a runtime managed datasource's pool sync the objects bound to it when the pool opens. An edit that rebuilds the pool still synced nothing: an admin who moved `warehouse` to a new database (a changed `config`) left every code object bound to it without a table there, and every read of it failed until the tables were recreated by hand.
  
  - **Now.** The rebuild (`PATCH /api/v1/datasources/:name` → `updateDatasource` → `reregisterPool` → `DatasourceConnectionService.reconnect`) carries the objects bound to the NEW record into the rebuild's connect, so its sync loop gives them their tables, as on create. The same holds when an edit re-activates an inactive datasource. `reconnect` takes them as a new optional `objects` option.
  - **One gate.** The open (`registerPool`) and the rebuild (`reregisterPool`) read the bound objects through one helper.
  - ⛔ **Only a managed datasource.** A datasource whose `schemaMode` is `external` or `validate-only` syncs nothing for its objects on the rebuild either, so it never gets DDL.
  - **Not changed.** When the rebuild fails and the previous pool is kept, nothing is synced: that pool already served those objects.
- 00c9a0b: fix: a plugin-driver datasource refused at boot for its connector instance's credential recovers on the next granted borrow, and the connector call path withholds the form-encoded spelling of a credential
  
  Clause-②: yes (widening)
  Metadata-protocol: none
  
  - **`@objectstack/service-datasource`**: a datasource served by a plugin driver (driver-odata) that names `external.connector`, whose instance could not lend at boot (undeclared, disabled, no `auth`), was recorded `failed-credentials` and marked unavailable until a restart, although the driver borrows again on every request and served as soon as the instance was repaired. The first borrow the lender grants for that instance now retracts the verdict and the engine's unavailable mark, so Setup → Datasources shows it available again with no restart. A grant for any other instance leaves it standing. The degraded-boot banner says which recovery applies; with no lender registered the verdict still lasts until a restart.
  - **`@objectstack/types`**: `IConnectorCredentialSource` gains an optional `onLent(listener)`, called with the instance's name on every granted borrow and returning the unsubscribe. A source without it keeps working; nothing then retracts such a verdict.
  - **`@objectstack/service-automation`**: the connector credential source implements `onLent`. The connector call path's `credentialForms` now takes its list from `borrowedCredentialForms`, so an upstream that echoes an API key in a form-encoded query string (a space written `+`) has that spelling withheld from the degraded reason, the stored status and the logs, as a datasource borrowing the same credential already had.
- a0f8654: fix(service-datasource): an unset env credential is a note after the driver's error, and a failed connect holds no claim on its variable (#28283)
  
  Clause-②: no
  Metadata-protocol: none
  
  Two corrections to the code-defined datasource's env-credential slot (`OS_DATASOURCE_<NAME>_PASSWORD`, #27687):
  
  - **The driver's error explains the failure.** When a code datasource's connect failed with the variable unset, the reason read `<driver error> — datasource 'x' is defined in code and reads its credential from OS_DATASOURCE_X_PASSWORD at connect, which is not set on this host` for every failure, so an unreachable host, a missing driver module or a TLS failure read as a missing password. The sentence is now a trailing note: `<driver error> (note: datasource 'x' is defined in code and reads its credential from OS_DATASOURCE_X_PASSWORD at connect, which is not set on this host)`. A login refusal still names the variable to set. The reason is operator-facing text (the connect verdict, Setup → Datasources, the fail-fast boot message); no code or status changes.
  - **A failed connect releases its variable.** The guard that refuses two datasources deriving one variable recorded the owner before the build and released it only on `disconnect`, so a connect that failed kept it and a later datasource deriving the same variable was refused as a collision against one that never connected. The connect that claimed the variable now releases it when it fails. Two datasources that are both live are still refused.
- f3d84b3: fix(service-datasource)!: `POST /api/v1/datasources` and `PATCH /api/v1/datasources/:name` refuse a top-level `password` or `connectionString` by name, with the build door's prescription, instead of dropping it and answering success
  
  Clause-②: no (narrowing) — a create or edit body that carries `password` or `connectionString` at its top level, which answered 201 / 200 with the key silently dropped, is refused with `400 DATASOURCE_ADMIN_ERROR`. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes: the admin write doors now refuse two top-level keys that `DatasourceSchema` already refuses at the build door, with that schema's own message. A refused body was never stored (the key was dropped), so there is nothing at rest for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the datasource admin write doors (`@objectstack/service-datasource`).
  
  - **Before.** The doors built the stored record from its known keys only, so a `password` or a `connectionString` written at the top level of the body vanished and the write answered success. The author got a datasource that could not connect and no explanation, while `os compile` refused the same datasource by name.
  - **Now.** Either key at the top level of a create or edit body is refused before anything is read or written, naming the key and never its value. The message is `DatasourceSchema`'s own refusal for that key, the one `os compile` prints: a `password` is bound through the connection form's secret field or `external.credentialsRef`; a `connectionString` belongs in `config` as `url`. An edit is refused even when it touches only `label` or `active`.
  - **Unchanged.** A credential sent as `secret` is still stored in the secret store and bound at `external.credentialsRef`. `config.password` keeps the driver contract's refusal. Other unknown top-level keys are still dropped as before.
  
  **The remedy.** Send the credential as `secret` (the connection form's secret field), or move a connection string into `config.url` without userinfo.
- 819b101: fix(service-datasource)!: `POST /api/v1/datasources/test`, `POST /api/v1/datasources` and `PATCH /api/v1/datasources/:name` refuse every top-level key `DatasourceSchema` refuses, with that schema's own message, instead of dropping it
  
  Clause-②: no (narrowing) — a test, create or edit body carrying a top-level key the datasource schema does not declare (a `password` on the test door; on all three doors a `url` or `host` one level too high, an alias such as `type`, a retired block such as `readReplicas`, or any unknown key), which the test door probed without and the write doors answered 201 / 200 with the key silently dropped, is refused with `400 DATASOURCE_ADMIN_ERROR`. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped, and no export or type changes: the datasource admin doors now refuse the top-level keys that `DatasourceSchema` already refuses at the build door, with that schema's own message. A refused body was never stored (the key was dropped), so there is nothing at rest for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the datasource admin doors (`@objectstack/service-datasource`).
  
  - **Before.** The unsaved-draft probe and the two write doors built their record from its known keys only. A top-level `password` on the probe vanished, so the probe tested a different connection than the one described. On all three doors any other key the strict schema refuses vanished the same way, and the write answered success.
  - **Now.** A top-level key `DatasourceSchema` does not declare is refused before anything is read, written or probed, naming the key and never its value. The message is the schema's own refusal, the one `os compile` prints: for example `url` belongs inside `config`, `type` is `driver`, `readReplicas` is retired. The test door answers under the heading `This connection draft is not a valid datasource.`; create and edit under `Invalid datasource 'NAME'.`. This supersedes the "other unknown top-level keys are still dropped as before" line of the #28549 entry.
  - **Unchanged.** Keys the schema declares pass the check, including the ones the doors do not store (`origin`, `description`, `ssl`, `autoConnect`). A credential sent as `secret` is still split off by the route and bound at `external.credentialsRef`. The probe's other answers (`ok: false` with a reason) are unchanged.
  
  **The remedy.** Remove the key, or move it where the message says: connection keys into `config`, the credential into `secret`. Keys copied from a `GET /api/v1/datasources` or `GET /api/v1/datasources/NAME` answer that the schema does not declare (`hasSecret`, `redactedConfigKeys`, `definedIn`, `status`, `statusReason`) are not sent back on an edit.
- dd6349e: fix(service-datasource)!: the datasource admin doors store `ssl`, `autoConnect` and `description` instead of dropping them, and the connection test probes the same TLS block a Save stores
  
  Clause-②: yes (narrowing) — `POST /api/v1/datasources` and `PATCH /api/v1/datasources/:name` now store every top-level key `DatasourceSchema` declares (`ssl`, `autoConnect` and `description` were accepted and dropped), `GET /api/v1/datasources/:name` serves them, `POST /api/v1/datasources/test` hands the draft's `ssl` to the probe, and the exported `DatasourceDraft`, `StoredDatasource`, `ProbeInput` and `ConnectivityBearingFields` types gain those members. One body that used to answer 201 / 200 (with the whole `ssl` block dropped) is now refused with `400 DATASOURCE_ADMIN_ERROR`: an `ssl` block carrying a client private key (`ssl.key`).
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: the doors now store keys DatasourceSchema already declares. The one refused body (an inline ssl.key) was never stored, because the doors dropped the whole ssl block, so there is nothing at rest for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the datasource admin doors (`@objectstack/service-datasource`): an inline `ssl.key` is refused.
  
  - **Before.** Create and edit built the stored record from a hand list of eight keys (`name`, `label`, `driver`, `schemaMode`, `config`, `external`, `pool`, `active`). `ssl`, `autoConnect` and `description` passed the undeclared-key check (the schema declares them) and were then dropped, so a datasource saved with a TLS block was stored, and connected, without one. The connection test probed the same short record.
  - **Now.** The stored set is read from `DatasourceSchema`'s shape at run time, so a key the schema declares later is stored the day it lands. Create, edit and the test probe use that one projection; an edit that changes `ssl` rebuilds the live connection. A read serves `ssl`, `autoConnect` and `description`.
  - **Not taken from the body**, by design: `origin` (stamped `runtime`) and the ADR-0010 protection envelope (`_lock*`, `_provenance`, `_packageId`, `_packageVersion`), which only a code package's loader sets.
  - **`ssl.key`.** The client private key has no sealed channel at this door (a `secret` is the only one, and it takes no TLS key), so storing it would put key material in the datasource row in cleartext. All three doors refuse it by name, never echoing the value; `enabled`, `rejectUnauthorized`, `ca` and `cert` are stored. A read never serves a key a stored row already holds, and an edit that sends back the served `ssl` block keeps that stored key.
  - This supersedes the line of the #28612 entry that names `description`, `ssl` and `autoConnect` among the keys "the doors do not store".
  
  **The remedy.** Leave `ssl.key` out of the request; the rest of the TLS block is honoured.
- 0a41075: fix(service-datasource)!: the datasource admin doors refuse an empty `secret` instead of sealing it over the working credential
  
  Clause-②: no (narrowing) — `POST /api/v1/datasources` and `PATCH /api/v1/datasources/:name` refuse one body that used to answer 201 / 200: a `secret` whose value is the empty string (`"secret": ""` or `"secret": { "value": "" }`), now `400 DATASOURCE_ADMIN_ERROR` naming `secret`. No new error code, no new answer member, no exported type changes.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any schema is added, removed, renamed or re-shaped: secret is the doors' own credential channel, split off the body before the datasource draft is judged. The refused value stored nothing usable, and a row sealed with it before is reported at connect with a reason that says the credential is empty, so there is nothing at rest for a migration to rewrite. -->
  
  **BREAKING** accept-set narrowing at the datasource admin doors (`@objectstack/service-datasource`): an empty `secret` is refused.
  
  - **Before.** An empty `secret` was taken as a value. A create sealed it as the datasource's credential. An edit took it as a rotation: a new `sys_secret` row holding an empty value, `external.credentialsRef` repointed at it, and the working row removed. The live pool kept serving, so the datasource broke only at its next connect, with the old credential already gone.
  - **Now.** Both doors refuse it before anything is written: no `sys_secret` row is written, the stored record and its `credentialsRef` are unchanged, and no row is removed. A whitespace-only value is still a value, sealed and used as sent. `null` and an absent `secret` keep the stored credential, as before.
  - **Rows sealed before.** A datasource whose stored credential decrypts to an empty value still fails closed at connect (`failed-credentials`), and its status reason now says the credential is empty instead of blaming a missing `sys_secret` row or a changed encryption key.
  - **Who moves.** The console sends `secret` only when the field holds a value, so it never sent an empty one. A script or SDK call that sends `"secret": ""` to mean "no change" gets the 400.
  
  **The remedy.** To keep the stored credential, leave `secret` out of the request (or send `null`). To replace it, send the new credential.
- e66e309: fix(service-datasource): the credential migration's drop-inline refusal names an empty stored credential as empty
  
  Clause-②: no
  Metadata-protocol: none
  
  When a datasource already references a stored secret that decrypts to an empty value (a row sealed empty before the admin doors refused an empty `secret`), the credential migration still refuses to drop the inline copy, with the same `refused` status, but its reason now says the credential is empty, in the connect path's wording, instead of blaming a missing `sys_secret` row or a changed encryption key. A missing row or a decrypt failure keeps its sentence.
- 4771869: fix(service-datasource)!: creating a runtime datasource refuses `drivers`, the name the driver-catalog route answers, so a datasource is never created that its edit form cannot load (#29164)
  
  Clause-②: no (narrowing) — `POST /api/v1/datasources` with `name: 'drivers'`, which answered 201 before, now answers 400 `DATASOURCE_ADMIN_ERROR` naming the reserved name. Nothing is widened.
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No schema key, export or stored shape changes: the runtime datasource-admin create door refuses one more name, the way it already refused `default`. A stored row of that name is not rewritten or refused, so there is nothing for a migration to rewrite and no tombstone. -->
  
  **BREAKING** accept-set narrowing at the datasource-admin create door (`@objectstack/service-datasource`).
  
  - **Before.** `GET /api/v1/datasources/drivers` is the driver catalog, mounted ahead of `GET /api/v1/datasources/:name`. A runtime datasource named `drivers` was created and listed, but its detail read always answered the catalog, so Setup → Datasources could never open its edit form.
  - **Now.** Create refuses every literal path segment the admin routes mount beside a same-method `/datasources/:name` route; today that is `drivers` alone. The refusal is the same 400 `DATASOURCE_ADMIN_ERROR` that `default` already answers. `test` stays creatable: `POST /datasources/test` (the unsaved-draft probe) sits beside no `POST /datasources/:name`, so a datasource named `test` keeps every by-name door.
  - **Stored rows.** A `drivers` row created before this release is not refused or rewritten. It stays listed, patchable, removable and probe-able by name; its detail read still answers the catalog.
  
  **The remedy.** Create the datasource under another name. For a stored `drivers` row, create the same connection under another name, move the objects bound to `drivers` onto it, then remove `drivers` (`DELETE /api/v1/datasources/drivers`, which refuses while any object is still bound).
- c9aaee9: fix(spec)!: a datasource named `drivers` is refused at every door that parses a datasource, not only at the admin create door
  
  Clause-②: no (narrowing)
  Metadata-protocol: narrowed
  Skills-docs: none in `skills/**` — `skills/objectstack-data/rules/datasources.md` teaches `default` as host-reserved and no file under `skills/**` declares or shows a datasource named `drivers`; every taught use stays true. Docs: `content/docs/data-modeling/drivers.mdx` said `drivers` was reserved at the admin API only; it now names the schema refusal and every door.
  
  **BREAKING** for a datasource named `drivers`.
  
  - **Before.** The datasource admin API mounts the driver catalog at `GET /api/v1/datasources/drivers`, ahead of the by-name read `GET /api/v1/datasources/:name`, so a datasource named `drivers` can never be read by name (its Setup edit form never loads). The admin create door (`POST /api/v1/datasources`) refused the name, but `DatasourceSchema.name` accepted it, so the same unreachable datasource was still declared in code (`defineDatasource`, a stack's `datasources`) and saved through the metadata save door (`PUT /api/v1/meta/datasource/drivers` answered 200).
  - **Now.** `DatasourceSchema.name` refuses every name in the new export `ROUTE_SHADOWED_DATASOURCE_NAMES` (`@objectstack/spec/data`, today `['drivers']`) with one `invalid_format` issue at `name`: `Datasource name 'drivers' is reserved: the datasource admin API serves its own route at /api/v1/datasources/drivers, ahead of the by-name read /api/v1/datasources/:name, so a datasource of that name could never be read by name. Pick another name.` So `defineStack`, `os validate`, `os build` and the metadata save door (422 `INVALID_METADATA`, nothing stored) all refuse it. The published JSON Schema carries the refusal as a second `pattern` on `name`.
  - **One list.** `@objectstack/service-datasource` now reads the spec's list: the admin registrar mounts the driver catalog from a segment typed as a member of it, and the create door refuses each name in it, as before.
  - **Not changed.** `default` (the host's primary datasource row still parses; a stack still may not declare it), `test`, and names that only contain the word (`driver`, `drivers_archive`, `my_drivers`).
  - **Stored rows.** A stored datasource row named `drivers` still loads, with `_diagnostics` reading `valid: false` and carrying the refusal, and its next metadata save is refused. Through the admin door it stays listed and removable, and a `label`/`active`-only edit still saves. Nothing rewrites it: the new name, and every object that routes to it, are the author's call. The upgrade guide entry is `datasource-name-route-shadowed-refused`.
  - **The remedy.** Rename the datasource (for example to `driver_registry`) and point every object `datasource` / `datasourceMapping` rule that names it at the new name.
  
  <!-- adr-0087: registered datasource-name-route-shadowed-refused -->
- Updated dependencies [ea025d3]
- Updated dependencies [2f21b48]
- Updated dependencies [0ea90c7]
- Updated dependencies [dbf7e04]
- Updated dependencies [a9f654e]
- Updated dependencies [b49b752]
- Updated dependencies [d8a9cc5]
- Updated dependencies [b53d9f3]
- Updated dependencies [8eeb3b3]
- Updated dependencies [4f05de4]
- Updated dependencies [95f818d]
- Updated dependencies [b3f7344]
- Updated dependencies [d90657b]
- Updated dependencies [1c5fe3c]
- Updated dependencies [ff26bc4]
- Updated dependencies [21a13f1]
- Updated dependencies [c68869c]
- Updated dependencies [162f668]
- Updated dependencies [43714ca]
- Updated dependencies [63e3873]
- Updated dependencies [9bf6598]
- Updated dependencies [a98693d]
- Updated dependencies [7dd5a2f]
- Updated dependencies [d9bf777]
- Updated dependencies [804a2b0]
- Updated dependencies [bb91ae8]
- Updated dependencies [d434481]
- Updated dependencies [f9f27a0]
- Updated dependencies [02b1392]
- Updated dependencies [c26d643]
- Updated dependencies [13e85be]
- Updated dependencies [13dc413]
- Updated dependencies [eab4bba]
- Updated dependencies [e438a55]
- Updated dependencies [2205863]
- Updated dependencies [9fab076]
- Updated dependencies [74801d1]
- Updated dependencies [17b5152]
- Updated dependencies [ef7067f]
- Updated dependencies [031d97a]
- Updated dependencies [0c47e87]
- Updated dependencies [e01edb2]
- Updated dependencies [f79fa74]
- Updated dependencies [b358e79]
- Updated dependencies [5374967]
- Updated dependencies [8a218fc]
- Updated dependencies [1539aad]
- Updated dependencies [cdd9f0a]
- Updated dependencies [3fe9d25]
- Updated dependencies [2ecf6a7]
- Updated dependencies [fbe344b]
- Updated dependencies [354dfcd]
- Updated dependencies [d887aa9]
- Updated dependencies [39fd5fb]
- Updated dependencies [5aad4e0]
- Updated dependencies [5bd3d2f]
- Updated dependencies [81b4599]
- Updated dependencies [c13ef04]
- Updated dependencies [6eaf404]
- Updated dependencies [79ed6f7]
- Updated dependencies [40320f1]
- Updated dependencies [49d652e]
- Updated dependencies [685d9f3]
- Updated dependencies [0fb0dda]
- Updated dependencies [e3470ed]
- Updated dependencies [9ac5ae5]
- Updated dependencies [c082af6]
- Updated dependencies [6dbff8e]
- Updated dependencies [c63ce2a]
- Updated dependencies [12b5aec]
- Updated dependencies [8b1740a]
- Updated dependencies [b88519e]
- Updated dependencies [e5b5c5b]
- Updated dependencies [d4ff1a0]
- Updated dependencies [10f27b6]
- Updated dependencies [fe9e856]
- Updated dependencies [d4ff1a0]
- Updated dependencies [ae16687]
- Updated dependencies [efdf11a]
- Updated dependencies [2655ebd]
- Updated dependencies [14e9685]
- Updated dependencies [0cd578f]
- Updated dependencies [a33fce2]
- Updated dependencies [385aa12]
- Updated dependencies [8bb2c31]
- Updated dependencies [8d79bbd]
- Updated dependencies [b8f4acc]
- Updated dependencies [4145210]
- Updated dependencies [194e66c]
- Updated dependencies [57c51aa]
- Updated dependencies [3604371]
- Updated dependencies [1ed3360]
- Updated dependencies [73b7270]
- Updated dependencies [6762dd9]
- Updated dependencies [556f323]
- Updated dependencies [b445807]
- Updated dependencies [6abcb72]
- Updated dependencies [7735d1d]
- Updated dependencies [7739573]
- Updated dependencies [bc4c963]
- Updated dependencies [86edcaf]
- Updated dependencies [ad3a640]
- Updated dependencies [fbaacfe]
- Updated dependencies [dbf576b]
- Updated dependencies [4fa4f2c]
- Updated dependencies [76b4ae4]
- Updated dependencies [0368504]
- Updated dependencies [6663a66]
- Updated dependencies [fbb8bec]
- Updated dependencies [f557d90]
- Updated dependencies [aad9ad5]
- Updated dependencies [e0aed00]
- Updated dependencies [72b08ee]
- Updated dependencies [bf658d1]
- Updated dependencies [3702be4]
- Updated dependencies [4a5396b]
- Updated dependencies [9d29223]
- Updated dependencies [7538f27]
- Updated dependencies [21c4bdd]
- Updated dependencies [2c683cf]
- Updated dependencies [86c9d53]
- Updated dependencies [bfdaba4]
- Updated dependencies [8441a01]
- Updated dependencies [db44327]
- Updated dependencies [0027c4a]
- Updated dependencies [684f2f6]
- Updated dependencies [869fa76]
- Updated dependencies [2fc3861]
- Updated dependencies [74aae1e]
- Updated dependencies [2b4b970]
- Updated dependencies [e063a87]
- Updated dependencies [03cc871]
- Updated dependencies [7811c3f]
- Updated dependencies [755e285]
- Updated dependencies [07585bf]
- Updated dependencies [9cbe507]
- Updated dependencies [2695de7]
- Updated dependencies [0a4b0fb]
- Updated dependencies [b373263]
- Updated dependencies [d3b0a40]
- Updated dependencies [ed8b237]
- Updated dependencies [a68430a]
- Updated dependencies [6da8c3c]
- Updated dependencies [1ea3fe9]
- Updated dependencies [3e0fd7a]
- Updated dependencies [f552fa8]
- Updated dependencies [dc4755c]
- Updated dependencies [0a52b7d]
- Updated dependencies [4793aa4]
- Updated dependencies [119931d]
- Updated dependencies [3a054cb]
- Updated dependencies [f934a41]
- Updated dependencies [00c9a0b]
- Updated dependencies [0c64014]
- Updated dependencies [a7bdac4]
- Updated dependencies [c3842ac]
- Updated dependencies [916531a]
- Updated dependencies [d85ff19]
- Updated dependencies [7e3822c]
- Updated dependencies [645534d]
- Updated dependencies [3cc45cc]
- Updated dependencies [3a2f4c0]
- Updated dependencies [5b7dbb8]
- Updated dependencies [8d36669]
- Updated dependencies [e26cf9a]
- Updated dependencies [6e0b16a]
- Updated dependencies [7c3cc88]
- Updated dependencies [9b1dc99]
- Updated dependencies [f3fe660]
- Updated dependencies [3739d8d]
- Updated dependencies [f4a8eed]
- Updated dependencies [8f36f6b]
- Updated dependencies [80a9f99]
- Updated dependencies [11a7f96]
- Updated dependencies [b357250]
- Updated dependencies [75c2658]
- Updated dependencies [35f2055]
- Updated dependencies [fb4e0bb]
- Updated dependencies [7d846b5]
- Updated dependencies [fc5d509]
- Updated dependencies [71de060]
- Updated dependencies [6fd87b7]
- Updated dependencies [d359857]
- Updated dependencies [3238750]
- Updated dependencies [f23e051]
- Updated dependencies [bed8306]
- Updated dependencies [04c8930]
- Updated dependencies [001c04b]
- Updated dependencies [8ce974c]
- Updated dependencies [2d3aa8c]
- Updated dependencies [85a1b9d]
- Updated dependencies [361ea24]
- Updated dependencies [ea1751b]
- Updated dependencies [3fd4d6b]
- Updated dependencies [a00f335]
- Updated dependencies [700ec85]
- Updated dependencies [8bceb6a]
- Updated dependencies [8771726]
- Updated dependencies [ef0f6a1]
- Updated dependencies [9eaa209]
- Updated dependencies [ba0084e]
- Updated dependencies [462935d]
- Updated dependencies [0ecc2c4]
- Updated dependencies [d6e0967]
- Updated dependencies [519089e]
- Updated dependencies [16e7a80]
- Updated dependencies [044d201]
- Updated dependencies [12333ba]
- Updated dependencies [e7a6cc7]
- Updated dependencies [4d278c9]
- Updated dependencies [76bf6c5]
- Updated dependencies [1a95c74]
- Updated dependencies [5114b0e]
- Updated dependencies [e62dcc5]
- Updated dependencies [0c1829a]
- Updated dependencies [bc02a77]
- Updated dependencies [36fa4ff]
- Updated dependencies [c594e1c]
- Updated dependencies [e170d42]
- Updated dependencies [f5a400a]
- Updated dependencies [7b293c4]
- Updated dependencies [3fb74b6]
- Updated dependencies [1617b7f]
- Updated dependencies [b399cb8]
- Updated dependencies [a9782b3]
- Updated dependencies [60d8522]
- Updated dependencies [8196881]
- Updated dependencies [8d208a4]
- Updated dependencies [5493b88]
- Updated dependencies [663b7c0]
- Updated dependencies [c708de6]
- Updated dependencies [50df124]
- Updated dependencies [3cb8553]
- Updated dependencies [70943dd]
- Updated dependencies [92b7bbd]
- Updated dependencies [2081a5e]
- Updated dependencies [892eb66]
- Updated dependencies [2cba2eb]
- Updated dependencies [bf03ebb]
- Updated dependencies [2c3574c]
- Updated dependencies [1335c6b]
- Updated dependencies [bdb19ca]
- Updated dependencies [d8c611d]
- Updated dependencies [ec0316e]
- Updated dependencies [8bb2417]
- Updated dependencies [2ac698b]
- Updated dependencies [d0df873]
- Updated dependencies [462b4f9]
- Updated dependencies [9a0c622]
- Updated dependencies [138dacf]
- Updated dependencies [7f4258f]
- Updated dependencies [1ac1c24]
- Updated dependencies [97ca257]
- Updated dependencies [104cd1a]
- Updated dependencies [f1d795b]
- Updated dependencies [b3d1415]
- Updated dependencies [078e581]
- Updated dependencies [18e4ac1]
- Updated dependencies [51058ef]
- Updated dependencies [4df6292]
- Updated dependencies [f125ce4]
- Updated dependencies [b16ee8b]
- Updated dependencies [86d0a8c]
- Updated dependencies [d089dac]
- Updated dependencies [3557366]
- Updated dependencies [29c70ca]
- Updated dependencies [b5e7ba5]
- Updated dependencies [38a278b]
- Updated dependencies [5f7d554]
- Updated dependencies [6a940d1]
- Updated dependencies [bb82da1]
- Updated dependencies [85ea12f]
- Updated dependencies [85f7a0d]
- Updated dependencies [e9fb529]
- Updated dependencies [7b55ea9]
- Updated dependencies [4138ce8]
- Updated dependencies [53dda03]
- Updated dependencies [ba1f164]
- Updated dependencies [20f052d]
- Updated dependencies [9467a1b]
- Updated dependencies [8b65633]
- Updated dependencies [c268b72]
- Updated dependencies [d68d129]
- Updated dependencies [bd68248]
- Updated dependencies [5924e50]
- Updated dependencies [f72bc9e]
- Updated dependencies [a20dcae]
- Updated dependencies [5d46f43]
- Updated dependencies [c9aaee9]
- Updated dependencies [3d6f230]
- Updated dependencies [7eb0b19]
- Updated dependencies [8e6ab05]
- Updated dependencies [e756782]
- Updated dependencies [8209a2f]
- Updated dependencies [aee9c47]
- Updated dependencies [0e75081]
- Updated dependencies [45b4922]
- Updated dependencies [399df5b]
- Updated dependencies [31204d1]
- Updated dependencies [2c881fb]
- Updated dependencies [1bdf674]
- Updated dependencies [4b8cbe2]
- Updated dependencies [5f99582]
- Updated dependencies [63f962f]
- Updated dependencies [df8d020]
- Updated dependencies [6f09464]
- Updated dependencies [772b356]
- Updated dependencies [4008e62]
- Updated dependencies [b64bb72]
- Updated dependencies [b861525]
- Updated dependencies [6903c93]
- Updated dependencies [4b06a54]
- Updated dependencies [ebbb5b8]
- Updated dependencies [9bdfe37]
- Updated dependencies [a81b7cb]
- Updated dependencies [eeb3117]
- Updated dependencies [a5fcd06]
- Updated dependencies [56076fd]
- Updated dependencies [fdb9a07]
- Updated dependencies [57958aa]
- Updated dependencies [59775a0]
- Updated dependencies [744211f]
- Updated dependencies [87956dc]
- Updated dependencies [3482f3d]
- Updated dependencies [3ff7fb7]
- Updated dependencies [a6a369e]
- Updated dependencies [601832b]
- Updated dependencies [5c4e752]
- Updated dependencies [4ab2e7e]
- Updated dependencies [589049b]
- Updated dependencies [d0f308c]
- Updated dependencies [4dc41e6]
- Updated dependencies [eb05ea2]
- Updated dependencies [55a4898]
- Updated dependencies [f87239a]
- Updated dependencies [2ae8c89]
- Updated dependencies [a4daa85]
- Updated dependencies [b64980a]
- Updated dependencies [bbb98c4]
- Updated dependencies [1bb9536]
- Updated dependencies [2bf71ce]
- Updated dependencies [c1af99c]
- Updated dependencies [8ed47cb]
- Updated dependencies [99a6a78]
- Updated dependencies [1a8ba3f]
- Updated dependencies [1a8ba3f]
- Updated dependencies [3ac22c9]
- Updated dependencies [ceef714]
- Updated dependencies [b388cfe]
- Updated dependencies [04b1402]
- Updated dependencies [672bda0]
- Updated dependencies [3e54f99]
- Updated dependencies [710c2da]
- Updated dependencies [5d759b1]
- Updated dependencies [cfd237f]
  - @objectstack/spec@18.3.0
  - @objectstack/core@18.3.0
  - @objectstack/metadata-core@18.3.0
  - @objectstack/driver-memory@18.3.0
  - @objectstack/types@18.3.0
  - @objectstack/driver-sql@18.3.0
  - @objectstack/driver-mongodb@18.3.0
  - @objectstack/driver-sqlite-wasm@18.3.0
  - @objectstack/driver-turso@18.3.0

## 18.2.0

### Patch Changes

- 0dc4b5d: fix(rest): an unknown resource answers `404 RESOURCE_NOT_FOUND` at the package draft and commit-trail doors, the flow runs list and delete, and the datasource by-name write doors, as their read siblings already did
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No key of any metadata schema is removed, renamed or re-shaped, so there is nothing for `objectstack migrate meta` to rewrite and no tombstone. What changes is the HTTP answer eight REST doors give for a resource name that does not exist. -->
  
  **BREAKING** (a served-set narrowing) for a caller that sends one of these doors a package id, flow name or datasource name that does not exist. Five of them used to answer such a request `200` with an empty result. All eight now refuse it.
  
  Eight doors answered a request about a resource that does not exist as if it were an empty or a bad request, while their sibling doors answered `404` for the same name. An SDK or AI caller could not tell "no such thing" from "nothing yet". Each now answers `404 RESOURCE_NOT_FOUND`, with the status, code and message its sibling gives for the same name. The answer before and after, per door:
  
  - `POST /api/v1/packages/:id/publish-drafts`, for a package the registry does not hold: `200 { success: false, outcome: 'nothing_to_publish' }` → `404 RESOURCE_NOT_FOUND "Package '<id>' not found"`. That is the answer of `GET /api/v1/packages/:id`.
  - `POST /api/v1/packages/:id/discard-drafts`: `200 { success: true, discardedCount: 0 }` → the same `404`.
  - `GET /api/v1/packages/:id/commits`: `200 { commits: [] }` → the same `404`.
  - `GET /api/v1/automation/:name/runs`, for a flow the engine does not hold: `200 { runs: [], hasMore: false }` → `404 RESOURCE_NOT_FOUND "Flow '<name>' not found"`. That is the answer of `POST /api/v1/automation/:name/trigger`.
  - `DELETE /api/v1/automation/:name`, for a flow that neither the engine nor the metadata store holds: `200 { name, deleted: true }` → the same `404`.
  - `PATCH /api/v1/datasources/:name`, for a datasource that does not exist: `400 DATASOURCE_ADMIN_ERROR "Datasource '<name>' not found."` → `404 RESOURCE_NOT_FOUND 'Datasource "<name>" does not exist.'`. That is the answer of `GET /api/v1/datasources/:name`, word for word.
  - `DELETE /api/v1/datasources/:name`: the same `400` → the same `404`.
  - `POST /api/v1/datasources/:name/migrate-credential`: the same `400` → the same `404`.
  
  Unchanged: a resource that exists keeps its answer. An empty page for a flow that has not run, `nothing_to_publish` for a package with nothing pending, and `400 DATASOURCE_ADMIN_ERROR` for a code-defined datasource all stay as they were. Drafts or commits the store holds for an id the registry no longer lists are still published, discarded or listed. A stored flow the engine does not hold is still deleted. A failed ADR-0045 visibility flip still answers `200` with its `unhideError`.
  
  **What changes for you.** `ObjectStackClient` already throws on any non-2xx answer. `packages.publishDrafts`, `packages.discardDrafts`, `packages.listCommits`, `automation.listRuns` and `automation.delete` now reject with the not-found message for an unknown id, instead of resolving an empty result. Treat that rejection as "no such resource". An embedder calling `DatasourceAdminService.updateDatasource`, `removeDatasource` or `migrateCredential` directly now gets an error carrying `code: 'RESOURCE_NOT_FOUND'` and `status: 404`. Its message is now `Datasource "<name>" does not exist.`.
- 2409c9c: chore(packages): ship a LICENSE in the 14 published packages that had none
  
  Clause-②: no
  Metadata-protocol: none
  
  npm packs a package's own `LICENSE` whatever its `files` says, and nothing in the release tooling copies the repository's root `LICENSE` into a package, so these 14 published tarballs carried no licence text at all while declaring `"license": "Apache-2.0"`. Each now carries a byte-for-byte copy of the root `LICENSE`, the same file the other 59 published packages already ship. With this, every one of the 73 published packages outside `ui/` ships a LICENSE and a README.
- 8061f33: chore(packages): publishing metadata — per-format types in `exports`, declared `sideEffects`, and a README for the 18 published packages without one
  
  Clause-②: no
  Metadata-protocol: none
  
  Measured on a fresh `origin/main` build of all 73 published packages outside `ui/`, each staged as `npm pack` would ship it, with publint 0.3.25 and @arethetypeswrong/cli 0.18.5. Before: 73 of 73 packages carried at least one publint message and 48 carried an attw problem. After: 3 packages carry a publint message and 16 carry an attw problem, each remaining class needing a change this one deliberately does not make — an export-map shape change, or a dual-build fix in `@objectstack/core`.
  
  - **Types per module format.** On 38 manifests one `types` entry served both formats, so a TypeScript consumer importing the ESM build was handed the CJS declarations — every one of attw's 38 `FalseCJS`. Each `{types, import, require}` entry becomes `{import: {types, default}, require: {types, default}}` pointing at the declaration file the same tsup run already emits for that format. No subpath is added or removed, and no JavaScript target moves. `@objectstack/core` keeps its single `types` entry: its `.d.ts` and `.d.cts` declare the same classes with private members, so serving them per format gives a consumer that reaches `core` through both resolution modes two incompatible `ObjectKernel` types, which is `@objectstack/plugin-dev`'s declaration build (it awaits `import('@objectstack/objectql')` inside a CommonJS build). Its `FalseESM` therefore stays, measured and unfixed here.
  - **`sideEffects` on the 72 manifests that declared none**, read per package rather than set in bulk: `@objectstack/service-cluster-redis` registers its `redis` cluster driver at module load and `create-objectstack`'s bin reaches its program through a bare import, so both declare their entry files side-effectful; everything else is `false`.
  - **`publishConfig: { access: 'public' }`** on the 17 that had none, the value the other 56 already declare.
  - **`type`** on the 39 that shipped `.js` without declaring a format — every `.js` under their `dist/` was read first and is CommonJS, which is what the absent field already meant — **`engines.node >= 22.0.0`** on the 22 that had no `engines`, and **`repository.url`** as the full `git+https://` git URL on 71.
  - **A README for 18 published packages that had none**: one paragraph, the first import a reader writes, and a link to the package's docs page. They are the pages npm renders, and for these 18 npm rendered nothing.
- 3b480e0: docs: TypeScript's legacy `node10` module resolution is unsupported for packages with subpath exports
  
  Clause-②: no
  Metadata-protocol: none
  
  These fifteen packages declare their entry points only through `exports`, including subpaths such as `@objectstack/spec/kernel`. TypeScript's legacy `node10` resolution (`moduleResolution: "node"`, the default when `module` is `commonjs`) ignores `exports`, so a project configured that way cannot resolve the types of any subpath import, while the root entry still appears to work. Each package's README now says so in one line, and the plugin development guide gains a "Module resolution" paragraph. No `exports` map changes and no `typesVersions` fallback is added.
  
  What to do: set `moduleResolution` to `node16`, `nodenext` or `bundler` in the consuming project's `tsconfig.json`.
- Updated dependencies [733b3c8]
- Updated dependencies [48e84a9]
- Updated dependencies [384bb7b]
- Updated dependencies [fc4ac58]
- Updated dependencies [a0fac02]
- Updated dependencies [ab0bc89]
- Updated dependencies [42d9fe8]
- Updated dependencies [2af790f]
- Updated dependencies [cc10e74]
- Updated dependencies [8654435]
- Updated dependencies [65145d3]
- Updated dependencies [888d686]
- Updated dependencies [f6ba134]
- Updated dependencies [b77bb37]
- Updated dependencies [f1ddace]
- Updated dependencies [9993165]
- Updated dependencies [557973d]
- Updated dependencies [49653f9]
- Updated dependencies [6021b5e]
- Updated dependencies [7cd2ebf]
- Updated dependencies [4bcc4df]
- Updated dependencies [47af3dd]
- Updated dependencies [073f08b]
- Updated dependencies [07586f5]
- Updated dependencies [fa44dd2]
- Updated dependencies [0c81694]
- Updated dependencies [4034f47]
- Updated dependencies [52f3f51]
- Updated dependencies [d727348]
- Updated dependencies [5e113b3]
- Updated dependencies [493a6c4]
- Updated dependencies [d65cbb6]
- Updated dependencies [f00e8d5]
- Updated dependencies [d1663ba]
- Updated dependencies [2163e80]
- Updated dependencies [b00fc55]
- Updated dependencies [dd5e355]
- Updated dependencies [e2a4b6a]
- Updated dependencies [be78977]
- Updated dependencies [3446d43]
- Updated dependencies [436d284]
- Updated dependencies [dc71845]
- Updated dependencies [6d9d3ef]
- Updated dependencies [be531f6]
- Updated dependencies [f0b33ee]
- Updated dependencies [9ca36b1]
- Updated dependencies [39a78b1]
- Updated dependencies [c8cb510]
- Updated dependencies [9494dd8]
- Updated dependencies [1af2cea]
- Updated dependencies [8061f33]
- Updated dependencies [617f27e]
- Updated dependencies [b029c90]
- Updated dependencies [495fa07]
- Updated dependencies [876aa27]
- Updated dependencies [40f5c6e]
- Updated dependencies [3b480e0]
- Updated dependencies [af13616]
- Updated dependencies [4548ba3]
- Updated dependencies [6a2866a]
- Updated dependencies [3a2d38c]
- Updated dependencies [88f22e0]
- Updated dependencies [17f8217]
- Updated dependencies [5e7cf63]
- Updated dependencies [6e47e16]
  - @objectstack/core@18.2.0
  - @objectstack/types@18.2.0
  - @objectstack/spec@18.2.0
  - @objectstack/metadata-core@18.2.0
  - @objectstack/driver-turso@18.2.0
  - @objectstack/driver-sql@18.2.0
  - @objectstack/driver-mongodb@18.2.0
  - @objectstack/driver-memory@18.2.0
  - @objectstack/driver-sqlite-wasm@18.2.0

## 18.1.0

### Minor Changes

- 6b9e6df: **Shipped in 18.0.0**, whose CHANGELOG missed this entry; listed here one release late.
  
  fix(service-datasource): Setup → Datasources: Test answers truthfully for the platform's primary datasource and for drivers that cannot introspect, and Sync on the primary datasource refuses with the true reason
  
  Clause-②: yes (widening: the published `ExternalDatasourceServiceConfig`, exported from the package entry, gains one optional member, the `liveDriver` callback; no status code, error code or accepted value moves on any route, and Test's answer keeps its existing keys)
  
  - **What was wrong.** The Datasources page listed the primary datasource (`default`) as connected, which is true. Its Test then answered `200 { ok: false }` and Sync answered `400`, both saying the datasource "has no registered driver to introspect". The primary datasource's driver is registered under the driver's own name, not under `default`, and both doors looked it up by `default`. A connected `memory` datasource also got `ok: false` from Test, because Test was an introspection round trip and that driver cannot introspect.
  - **Test, `POST /api/v1/datasources/:name/test`.** For the primary datasource, Test now finds the live driver the way the connection service's own teardown does and answers its health check: `{ ok: true, latencyMs }`. It does not list the platform database's tables. For a driver with no schema introspection (`memory`, `mongodb`), Test answers the health check too, `{ ok: true, latencyMs }` with no `tableCount`, instead of `ok: false`. A driver that fails its health check answers `ok: false`. Every other datasource is tested exactly as before (an introspection round trip with `tableCount`), and so is a datasource with no live driver.
  - **Sync on the primary datasource.** `GET …/remote-tables`, `POST …/object-draft`, the import (`POST …/external/tables/:remote/import`) and the catalog refresh still refuse `default`, with the same status and code as before (`400 EXTERNAL_DATASOURCE_ERROR`, or `EXTERNAL_IMPORT_ERROR` on the import). The message now gives the true reason: the primary datasource is the platform's managed storage, not a federation source, so there are no remote tables to list, draft or import from it. Its tables are never introspected.
  - **Unchanged.** Sync on every other datasource, including a managed runtime one, answers exactly as before.
  - **New, optional: `ExternalDatasourceServiceConfig.liveDriver`.** `(datasource) => driver | undefined` returns the live driver registered for a datasource, resolved by the primary datasource's naming rule. `ExternalDatasourceServicePlugin` wires it. Test reads it to reach the primary datasource and drivers without schema introspection.
  
  What to do: nothing, if the plugin builds the service. If you build `ExternalDatasourceService` yourself, pass `liveDriver` to get the new Test answers; without it, Test stays the introspection round trip, as before.
- 7f99616: fix(driver-sql): a SQLite file whose bytes are not a SQLite database fails `connect()` at once, naming the file, and a development boot no longer moves it aside and replaces it with an empty database (#24960)
  
  `SqlDriver.connect()` runs `PRAGMA auto_vacuum` as the connection's first statement. On a file that is not a SQLite database (plain text, another format, a file encrypted by another engine) SQLite answers `SQLITE_NOTADB`, which `connect()` logged as "Failed to set PRAGMA auto_vacuum=INCREMENTAL" and swallowed. It resolved over a file it could not read. In production the first query failed later. On a development boot, `resolveSqliteDriver` (`@objectstack/service-datasource`) answered the failed probe by stepping down to wasm SQLite, whose open renamed the file to `<file>.corrupt-<timestamp>`, wrote an empty database in its place and read `connected`, under a warning that blamed the native addon.
  
  `connect()` now refuses such a file with a `SqliteDatabaseFileError` (`code: 'SQLITE_NOTADB'`, `filename`, a message naming the file), as it already did for `SQLITE_CANTOPEN`, in every mode and before anything is written. A declared datasource's boot prints `datasource '<name>': connect failed — <reason>`. `resolveSqliteDriver` classifies `SQLITE_NOTADB` as a file failure and re-throws it instead of stepping down, so the operator's file is left exactly as it was found. A real database file, an empty file and an absent file connect as before, and a native addon that cannot load still steps down to wasm SQLite.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed (`SqliteDatabaseFileError` keeps its shape; only the set of codes it is raised with grows by one), so there is nothing for `objectstack migrate meta` to rewrite. What changes is the answer `SqlDriver.connect()` gives for a SQLite file that is not a database: a rejection where it resolved. The remedy is the datasource's file, never a rewrite of a package source or a stored row. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (`SqlDriver.connect()`'s accept set narrows): a connect that resolved over a SQLite file that is not a database now rejects. It ships as `minor` under the launch-window convention for accept-set narrowings: during the launch window a breaking change does not take `major`, so the level does not say it breaks, and breaking-ness is carried by this banner and the disposition above.
  
  - **Before:** `connect()` resolved; in production the first query failed with `DATABASE_ERROR`, and on a development boot the file was renamed to `<file>.corrupt-<timestamp>` and an empty database was written in its place.
  - **Now:** `connect()` rejects with `SqliteDatabaseFileError`, `code: 'SQLITE_NOTADB'`, naming the file; the file is untouched.
  - **Fix:** point the datasource at a SQLite database file, or move the file aside yourself (an absent file is created empty on the next connect).
- d6a5fa3: fix(driver-sql): a SQLite database whose header SQLite cannot read fails `connect()` at once, naming the file, and a dangling symbolic link as the database's directory is refused on the boot that writes, as the read-only boot already refused it (#25019)
  
  Three more SQLite files a declared datasource cannot use, each now classified by the file's own driver at connect:
  
  - **A database whose header or schema SQLite cannot read** (a file truncated inside its 100-byte header, or short of the pages its schema names). The connection's first statement, `PRAGMA auto_vacuum`, answers `SQLITE_CORRUPT`; `SqlDriver.connect()` logged it as "Failed to set PRAGMA auto_vacuum=INCREMENTAL" and resolved over a file no statement could read. On a development boot, `resolveSqliteDriver` (`@objectstack/service-datasource`) then stepped down to wasm SQLite, whose open renamed the file to `<file>.corrupt-<timestamp>` and wrote an empty database in its place, under a warning that blamed the native addon. `connect()` now refuses it with a `SqliteDatabaseFileError` (`code: 'SQLITE_CORRUPT'`, `filename`, a message naming the file) in every mode, before anything is written, and `resolveSqliteDriver` re-throws it instead of stepping down. A database damaged deeper inside still connects: its first statement answers, and the damage surfaces on the read that reaches it, as before.
  - **A dangling symbolic link as the database's directory, on the boot that writes.** `connect()` took `mkdir`'s `EEXIST` on the link for a concurrent creator and resolved; the first statement then failed with a code-less "directory does not exist", and a development boot stepped down to wasm SQLite under the same false native-addon warning. `connect()` now refuses it with `SqliteDatabaseFileError` (`code: 'ENOENT'`), naming the file and the link, which is the error the read-only boot (`sqliteAbsentFile: 'empty-in-memory'`) gives for the same path.
  - **A dangling symbolic link as the database file itself, on the read-only boot.** When the directory its chain of links ends in does not exist, the read-only boot read the file absent and reported the datasource connected, while the boot that writes refuses the same path with `SQLITE_CANTOPEN`. The read-only boot now refuses it too (`code: 'ENOENT'`), naming the link's target. When that directory exists, both boots behave as before: the read-only boot opens an empty in-memory database, and the boot that writes creates the file through the link.
  
  A real database file, an absent file in a directory that exists or can be made, and a native addon that cannot load over a real database keep today's behaviour.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed (`SqliteDatabaseFileError` keeps its shape; only the set of codes and paths it is raised for grows), so there is nothing for `objectstack migrate meta` to rewrite. What changes is the answer `SqlDriver.connect()` and the read-only judgement give for three SQLite files a datasource cannot use: a rejection where each resolved. The remedy is the datasource's file or its path, never a rewrite of a package source or a stored row. The other categories are closed on facts: both packages publish (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (`SqlDriver.connect()`'s accept set and the read-only boot's narrow): a connect that resolved over a SQLite database whose header SQLite cannot read, or over a path whose directory is a dangling symbolic link, now rejects; a read-only boot that read a dangling file link absent although its target's directory does not exist now rejects. It ships as `minor` under the launch-window convention for accept-set narrowings: during the launch window a breaking change does not take `major`, so the level does not say it breaks, and breaking-ness is carried by this banner and the disposition above.
  
  - **Before:** `connect()` resolved; in production the first query failed with `DATABASE_ERROR`, and on a development boot a damaged file was renamed to `<file>.corrupt-<timestamp>` and replaced with an empty database, and a dangling-link directory stepped down to wasm SQLite under a warning that blamed the native addon. The read-only boot reported a dangling file link connected.
  - **Now:** `connect()` rejects with `SqliteDatabaseFileError`, `code: 'SQLITE_CORRUPT'` for the damaged file and `code: 'ENOENT'` for the dangling-link directory, naming the file (and the link); the read-only boot rejects the dangling file link with `code: 'ENOENT'`, naming its target. The file is untouched.
  - **Fix:** restore the database from a backup, or move the damaged file aside yourself (an absent file is created empty on the next connect); point the dangling link at a directory that exists, or point the datasource at a real path.
- 2354058: feat(spec,driver-turso)!: turso `config.encryptionKey` is removed — it never encrypted anything, in any mode, and is now refused everywhere it is written instead of accepted on a remote datasource
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed
  
  <!-- adr-0087: registered turso-config-encryption-key-removed, turso-config-encryption-key-retired -->
  
  `encryptionKey` was declared as an AES-256 key for the database file. Nothing ever applied it. A local or embedded-replica file is read and written through better-sqlite3, which has no encryption codec, so #25020 already refused the key there. A remote database was never handed the key either: its storage encryption is configured on the server. That left a key that parsed on a remote datasource and did nothing. It was also the one credential-shaped key a datasource could still write in plain text (`STILL_WRITABLE_CREDENTIAL_KEYS`). Under ADR-0049 (enforce-or-remove) it is removed.
  
  **BREAKING** accept-set narrowing on a published schema, a published constructor and an exported type. It ships as `minor` under the repo's launch-window convention for breaking changes (`scripts/check-changeset-no-major.mjs`).
  
  - **`@objectstack/spec`**: `TursoConfigSchema.encryptionKey` is a `retiredKey()` tombstone. Authoring it is a `tsc` error and a parse error at `config.encryptionKey`, in every mode and with any value, the empty string included. The error carries the removal prescription. It is the only issue reported on that config, whatever else is wrong. The misspellings `encryption_key` and `encryptionkey` get the same prescription. The #25020 local and replica refusal arms are gone, since the tombstone subsumes them.
  - **`@objectstack/driver-turso`**: the published mirror `TursoConfigSchema` refuses the key the same way, as `z.never()`. `TursoDriverConfig.encryptionKey` is typed `never`. `new TursoDriver()` and `createTursoDriver()` refuse a defined `encryptionKey` with `VALIDATION_ERROR` / 400 in every mode, before anything else is checked, in the schema's words.
  - **`@objectstack/service-datasource`**: the exported `TursoDriverConfigInput.encryptionKey` is typed `never`. The shared loader still forwards a declared value, so a legacy stored row reaches the constructor's refusal instead of being dropped in silence.
  
  ### Migration: FROM → TO
  
  | You wrote | Write instead |
  | --- | --- |
  | `url: 'libsql://my-db.turso.io', encryptionKey: '…'` (also `https://`, `ws(s)://`) | delete `encryptionKey`. Storage encryption for a remote database is configured on the Turso server |
  | `encryptionKey: ''` (or any unset value) | delete `encryptionKey` |
  | `url: 'file:./data/app.db', encryptionKey: '…'` (also `:memory:`, or a replica beside `syncUrl`) | delete `encryptionKey` (already refused since #25020). Put the file on an encrypted disk or volume if it must be encrypted at rest |
  
  The fix in one line: delete `encryptionKey` from every turso datasource.
  
  ### The ADR-0087 disposition
  
  - **D2 `turso-config-encryption-key-removed`** deletes the key from a turso datasource's `config` when its value is unset (any non-string, or `''`) or when it sits beside a remote url (`libsql://`, `https://`, `http://`, `ws://`, `wss://`, in any case). It emits one notice per key. Nothing is lost: the driver never read the value.
  - A non-empty key beside a local url is **not** deleted. Removing it would let a datasource whose operator believed the file was encrypted boot in silence. It keeps the #25020 posture instead: the row fails at driver construction with the prescription, and the author deletes the key by hand.
  - The conversion is retired from the load path. A live author is refused at parse and taught. Stored rows (the datasource loaders), built artifacts inside their declared-floor window and `os migrate meta --from 17` replay it.
  - `RETIRED_KEYS_BY_MAJOR[18]` gains `data/TursoConfig:encryptionKey`. The D3 entry is `turso-config-encryption-key-retired`.
  
  ### Stored rows stay redacted
  
  A tombstone is excluded from the schema-derived credential list, by its `[REMOVED]` prefix. Measured: after the retirement, no existing path would have withheld a stored `encryptionKey` on read. The derived turso list (`authToken`) is non-empty, so the canonical fallback never applies. `STILL_WRITABLE_CREDENTIAL_KEYS` is therefore renamed `RETIRED_CREDENTIAL_KEYS` and keeps `turso: ['encryptionKey']`. A legacy row's value is still withheld and still named in `redactedConfigKeys`, on the admin door and the metadata door alike.
  
  ### Blast radius
  
  Measured on this tree: no example, template, CLI scaffold, published skill, host default or environment variable authors the key. A tree-scoped absence pin now holds that. Whether any out-of-repo deployment declares it is not measured, and is not claimed to be zero.
- b9c7a8f: fix(service-datasource)!: the datasource admin API refuses to make a datasource managed while objects bind it with `external`, as the metadata save door does
  
  Clause-②: no (narrowing)
  
  Metadata-protocol: narrowed
  
  <!-- adr-0087: not-required (already-registered object-external-binding-managed-datasource-refused) no rule is added or changed: the admin door now asks the save door's existing ADR-0015 §4.2 predicate, and that ledger entry already describes the refused shape and its fix -->
  
  **BREAKING** (what the datasource admin API stores narrows), shipped as `minor` under the 18.x convention for breaking changes.
  
  `POST /api/v1/datasources` (`createDatasource`) and `PATCH /api/v1/datasources/:name` (`updateDatasource`) write the datasource without entering the metadata save door. So they stored a datasource that is managed (`schemaMode: 'managed'`, or no `schemaMode`, the spec default) while objects bind it with `external`: the pair `PUT /api/v1/meta/datasource/:name` refuses (ADR-0015 §4.2). The runtime then skips those objects' DDL as federated while the boot validation and the write gate judge them as managed.
  
  - **FROM:** the admin API created a managed datasource under objects that already name it with `external`, and a `PATCH` that set `schemaMode: 'managed'` (or edited another bound field of a datasource that is already managed) was stored.
  - **TO:** both refuse with `400 DATASOURCE_ADMIN_ERROR`, one line per bound object, each the spec predicate's own message (`externalBindingDatasourceRefusal`, `@objectstack/spec/data`). Nothing is stored or registered, no secret is minted and the live pool is untouched.
  - **Unchanged:** a federated datasource (`schemaMode: 'external'` or `'validate-only'`) and a datasource no object binds with `external` keep their answers. A `PATCH` that changes only `label` or `active` is not judged, so a datasource can still be renamed or taken out of service.
  - **For a host that builds `DatasourceAdminService` itself:** `DatasourceAdminServiceConfig` gains a required member, `listObjectsBoundTo(datasource)`, returning the objects that name the datasource with their `external` binding. `DatasourceAdminServicePlugin` answers it from the engine's object registry (the `objectql` service's `registry`, the one the save door writes through to), so an object saved or imported at runtime counts at once.
  - **The fix for an author:** declare the datasource `schemaMode: 'external'` (or `'validate-only'`) with its `external` settings, or remove `external` from the bound objects first, then make it managed.

### Patch Changes

- 72a302a: fix(service-datasource)!: Sync (remote tables, object draft, import, catalog refresh) refuses a managed datasource with the existing `400`, because ADR-0015 §4.2 reserves federation for a datasource whose `schemaMode` is not `managed`
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What changes is the answer four runtime REST doors give a caller who asks them to list, draft, import or catalog the tables of a datasource the platform owns; the remedy is to sync from a datasource declared `external` or `validate-only`, never a rewrite of a package source or a stored row. Objects an earlier import already bound to a managed datasource are not touched. -->
  
  **BREAKING** (four REST doors' accept set narrows). ADR-0015 §1 puts a federated object on a datasource whose `schemaMode` is not `managed`, and §4.2 allows `object.external` only there; `managed` is the spec's default. The Sync doors refused only the platform's primary datasource (`default`). Every other managed datasource answered, including the runtime datasources an administrator creates in Setup → Datasources, which are saved with no `schemaMode` and so are managed: their tables were listed, drafted and imported as federated objects. The engine's write gate (ADR-0015 §5.3) gates only non-managed datasources, so nothing stood behind such an import. One guard in the federation service now refuses before anything is introspected, and every door that reaches the service inherits it.
  
  - **FROM:** on a datasource other than `default` whose `schemaMode` is `managed`, declared or by default, `GET /api/v1/datasources/:name/remote-tables` and `GET /api/v1/datasources/:name/external/tables` answered `200` with its tables; `POST /api/v1/datasources/:name/object-draft` and `POST /api/v1/datasources/:name/external/tables/:remote/draft` answered `200` with a federated object draft bound to it; `POST /api/v1/datasources/:name/external/tables/:remote/import` answered `201` and saved that object; `POST /api/v1/datasources/:name/external/refresh-catalog` answered `200` and stored an `external_catalog` for it. A name with no datasource definition was introspected whenever a driver was registered under it.
  - **TO:** each of those requests answers `400` with the code its door already serves for a refusal, `EXTERNAL_DATASOURCE_ERROR` (the import: `EXTERNAL_IMPORT_ERROR`), and a message naming the rule and the remedy. Nothing is introspected, drafted, saved or stored. A name with no datasource definition gets the same refusal: nothing declares it a federation source.
  - **Unchanged:** `default` keeps its own refusal and message. A datasource declared `schemaMode: 'external'` or `'validate-only'` lists, drafts, imports and refreshes as before. Test (`POST /api/v1/datasources/:name/test`) and validation (`POST /api/v1/datasources/:name/external/validate`) answer as before; validation already skipped a managed datasource, and it now asks the same predicate the guard asks. No status code or error code is added.
  - **The fix for an integrator:** sync from a datasource the platform does not own. Declare it with `schemaMode: 'external'` (or `'validate-only'`) and its `external` settings; for a runtime datasource, send both in `PATCH /api/v1/datasources/:name`. A managed datasource's tables are the platform's own objects: define objects on it directly instead of importing them.
- ea08ce5: fix(service-datasource): a datasource whose database client is not installed (`pg`, `mysql2`, `better-sqlite3`) is refused with the install of that client, not with "Run `pnpm install && pnpm build`"
  
  Clause-②: no
  
  - **What was wrong.** When a boot-critical datasource could not connect because a module could not be resolved, the refusal always ended on the unbuilt-workspace remedy: "The driver package could not be LOADED at all … That is a build precondition … Run `pnpm install && pnpm build`, then start again." That is right for a monorepo checkout whose driver build output is missing. It is wrong for a project that points at PostgreSQL or MySQL without installing the database client: `pg` and `mysql2` are optional peers of `@objectstack/driver-sql` (and `better-sqlite3` an optional dependency) that the project installs itself, so neither command adds them, and a reader who followed the advice was refused again with the same text.
  - **Now.** When the module that could not be resolved is one of those three clients (knex reports it as `Cannot find module 'pg'`), the refusal ends on the install of that client instead: `npm install pg` (with the `pnpm add` and `yarn add` spellings beside it), and no build step. It names no environment variable.
  - **Unchanged.** A driver package whose build output is missing, or a required `@objectstack/…` driver package that is not installed (any but the optional `@objectstack/driver-turso`, `@objectstack/driver-mongodb` and `@objectstack/driver-sqlite-wasm`), still ends on `pnpm install && pnpm build`. A refused connection, a wrong DSN or a rejected password still ends on the same sentence as before. When the boot is refused, the error type, the retained connection state and the `OS_ALLOW_DRIVER_CONNECT_FAILURE` degraded boot do not change: only the closing sentence of the refusal is different.
  
  What to do: install the client the refusal names next to the server that opens the datasource, then start again.
- b811c73: fix(service-datasource): a datasource whose optional driver package is not installed (`@objectstack/driver-turso`, `@objectstack/driver-mongodb`, `@objectstack/driver-sqlite-wasm`) is refused with that package's install alone, no longer followed by "Run `pnpm install && pnpm build`"
  
  Clause-②: no
  
  - **What was wrong.** A `turso`, `mongodb` or `sqlite-wasm` datasource whose driver package is not installed is refused at boot, and the refusal already says so and names the install (`npm install @objectstack/driver-turso`, with the `pnpm add` and `yarn add` spellings beside it). It then went on to end on the unbuilt-workspace remedy anyway: "… That is a build precondition … Run `pnpm install && pnpm build`, then start again." Those are two fixes that contradict each other, and the second does nothing for a project, which adds these optional packages itself. Measured on the published release with a declared `turso` datasource and no `@objectstack/driver-turso` installed.
  - **Now.** When the module that could not be resolved is one of those three packages, by its bare name (`Cannot find package '@objectstack/driver-turso'` under ESM, `Cannot find module '@objectstack/driver-turso'` under CJS), the refusal ends on one sentence that defers to the install named above it. It names no second command, no build step and no environment variable.
  - **Unchanged.** A driver package whose build output is missing (the error names a path into its `dist/`, which is what a monorepo checkout that has been installed but not built reports), or a required `@objectstack/…` package that is not installed, still ends on `pnpm install && pnpm build`. A missing `pg`, `mysql2` or `better-sqlite3` client still ends on the install of that client. A refused connection, a wrong DSN or a rejected password still ends on the same sentence as before. When the boot is refused, the error type, the retained connection state and the `OS_ALLOW_DRIVER_CONNECT_FAILURE` degraded boot do not change, and the driver factory's own messages are unchanged: only the closing sentence of the refusal is different.
  
  What to do: install the driver package the refusal names next to the server that opens the datasource, then start again.
- 5d27d32: fix(service-datasource): in development, a SQLite datasource whose file cannot be opened or created fails its connect, as in production, instead of stepping down to an in-memory engine
  
  Clause-②: no
  
  `resolveSqliteDriver` probes a native `better-sqlite3` connection in development and steps down to wasm SQLite, then to an in-memory engine, when the probe fails. It used to step down on any probe failure. So a declared SQLite datasource whose file could not be opened read `connected` on a development boot (`NODE_ENV=development`, which the source-tree `bin/run-dev.js` sets). Examples: a path under a regular file, a parent directory the process cannot make, a permission refusal, a directory where the file should be. Every query on it then went to an empty in-memory store, so a maintenance command could report a store it never opened as examined and clean.
  
  - **Now:** a probe failure that is the database file failing to open or be created is re-thrown in development, as in production. The datasource's connect fails with the driver's `SqliteDatabaseFileError`, which names the file and the operating system's answer (`EEXIST`, `ENOTDIR`, `ENOENT`, `EACCES`, … or `SQLITE_CANTOPEN`). `listConnectionStates()` reports it as `failed`. This holds for every SQLite datasource, the primary included, so a development boot whose primary database file cannot be opened now stops and names the file.
  - **Unchanged:** a native addon that cannot load (an ABI mismatch, an addon that was never built, a missing `better-sqlite3`) still steps down to wasm SQLite, with the same warning. An absent file in a directory that exists, or that the driver can make, still opens natively and is created. Production behaviour is unchanged.
  
  What to do: if a development boot now refuses a SQLite datasource, fix its `filename`. The boot names the path it could not open.
- 27dc53b: fix(driver-sqlite-wasm)!: a file wasm SQLite cannot read is refused at connect, naming the file, and left as it was found, instead of being renamed and replaced with an empty database (#25019)
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration is removed or narrowed (`WasmSqliteConnection` and `SqliteWasmDriver` keep their shapes; the private quarantine method is gone), so there is nothing for `objectstack migrate meta` to rewrite. What changes is the answer wasm SQLite's connect gives for a database file it cannot read: a rejection naming the file where it renamed the file and resolved over an empty database. The remedy is the datasource's file, never a rewrite of a package source or a stored row. -->
  
  **BREAKING** (wasm SQLite's connect accept set narrows). `WasmSqliteConnection.open()` used to answer a file sql.js could not read by renaming it to `<file>.corrupt-<timestamp>` and starting an empty database in its place, with one warning. That self-heal was written for wasm SQLite's own torn writes, which the atomic flush has since closed; what still reached it was an operator's file on a declared datasource. A datasource declared `driver: 'sqlite-wasm'` over such a file read `available` over the empty replacement, in development and production alike, and a declared `sqlite` datasource on a development boot whose native addon cannot load stepped down to wasm SQLite and met the same rename. The native driver already refuses the same files at connect.
  
  - **FROM:** a file sql.js cannot read (plain text, another format, a database truncated inside its header or short of the pages its schema names) was moved to `<file>.corrupt-<timestamp>`; `connect()` resolved over an empty database, and the datasource read `available`. On a development boot whose native addon cannot load, `resolveSqliteDriver` (`@objectstack/service-datasource`) returned that wasm driver, and when wasm SQLite failed for any reason it went on to the in-memory driver.
  - **TO:** `SqliteWasmDriver.connect()` rejects with the native driver's `SqliteDatabaseFileError`: `code: 'SQLITE_NOTADB'` for bytes that are not a database, `code: 'SQLITE_CORRUPT'` for a database it cannot read, `filename`, and a message naming the file and how to move it aside. Nothing is renamed, nothing is written beside it, and a stale write-ahead log beside a refused file stays where it is. `WasmSqliteConnection.open()` rejects with the same code and `filename`. `resolveSqliteDriver` re-throws that refusal at the wasm rung instead of trying the in-memory driver, so the datasource's connect fails and its connection state says so. Any other wasm failure, sql.js itself not loading first among them, still goes on to the in-memory driver.
  - **Unchanged:** a real database opens and answers; an absent file is created; an empty file opens as an empty database; a native addon that cannot load over a real or absent file still steps down to wasm SQLite.
  - **The fix for an operator:** restore the database from a backup, or move the unreadable file aside yourself (`mv '<file>' '<file>.unreadable'`) and start again: an absent file is created empty on the next connect. A development server whose own wasm image is damaged no longer starts itself clean; this is that step, done by hand.
- 28c9a2c: fix(spec,driver-turso)!: a turso datasource that declares `encryptionKey` on a local file or an embedded replica is refused where it is written and when the driver is built, instead of being accepted and written in plaintext
  
  Clause-②: no (narrowing) — the accept set of the `turso` `datasource.config` contract, of the published `TursoConfigSchema` mirror and of `new TursoDriver()` narrows by one key beside a `file:` url or `:memory:`, in every mode. No key is added, removed or renamed, and no exported symbol moves. `@objectstack/service-datasource` is graded `patch`: the TSDoc of its exported `TursoDriverConfigInput.encryptionKey` no longer promises an encrypted file, and nothing else in it changes.
  
  `encryptionKey` was declared as an "AES-256 encryption key for the local database file", and nothing applied it. The turso driver reads and writes a local or replica file through better-sqlite3, which has no encryption codec (`PRAGMA key` is a silent no-op there). Measured on the driver source with a test key: a local datasource with `encryptionKey` constructed, connected and wrote its rows, and plain better-sqlite3, opening the file read-only with no key, read them back. An embedded replica fared no better: only its sync client was handed the key, after the local engine had already written the file in plaintext, and a file that client encrypted is one the local engine cannot open. An operator who declared the key got an unencrypted file and no signal.
  
  **BREAKING** accept-set narrowing on a published schema and a published constructor, shipped as `minor` under the repo's launch-window convention for breaking changes (`scripts/check-changeset-no-major.mjs`). A non-empty `encryptionKey` on a local datasource (a `file:` url or `:memory:`) or an embedded replica (a `file:` url beside `syncUrl`), detected or forced with `mode`, is refused now, at both doors together, with one message per mode that names the mode and what does encrypt. The key is judged by where the database lives, not by the mode: the same `file:` url or `:memory:` under a forced `mode: 'remote'` is refused too, in its own words, because the driver hands that url to the libSQL client it builds, which is handed no key, so the file was written in plaintext all the same:
  
  - **at authoring**, as one `custom` issue on `encryptionKey` (`config.encryptionKey` on a datasource): `DatasourceSchema`, `validateDriverConfig`, `defineStack` / `os validate`, and a save or test connection through the datasource admin service;
  - **at construction**, `VALIDATION_ERROR` / 400 from `new TursoDriver()` (and `createTursoDriver()`), before any database file is opened.
  
  For a local or replica datasource the message is the same text at all three places; for a `file:` url or `:memory:` under a forced `mode: 'remote'`, the schema and the constructor give the forced-remote text, while the driver mirror, which declares no `mode` and strips it, refuses the same config in the local text. A test holds the constructor's copy equal to the schema's issue byte for byte in every mode, and the mirror's verdict and words equal to the schema's wherever no `mode` is forced. It comes last among the local-engine refusals: a url the engine cannot open, a lone `sync` and a forced `mode` the driver would ignore each keep their own message. An empty `encryptionKey` is unset and is still accepted. A remote url (`libsql://`, `https://`, `ws(s)://`) is not judged by this refusal. The `encryptionKey` describe texts no longer promise an encrypted file.
  
  ### Migration: FROM → TO
  
  | You wrote | Write instead |
  | --- | --- |
  | `url: 'file:./data/app.db', encryptionKey: '…'` | drop `encryptionKey`; put the file on an encrypted disk or volume if it must be encrypted at rest |
  | `url: 'file:./data/replica.db', syncUrl: 'libsql://my-db.turso.io', encryptionKey: '…'` | drop `encryptionKey`, the same way |
  | `url: 'file:./data/app.db', mode: 'remote', encryptionKey: '…'` (or `url: ':memory:'`) | drop `encryptionKey`, the same way |
  | either, where the data must be encrypted at rest and no encrypted volume is available | a remote Turso database (`url: 'libsql://my-db.turso.io'`), whose storage encryption is the server's to configure, not this key's |
  
  The fix in one line: delete `encryptionKey` from every turso datasource whose `url` is a `file:` url or `:memory:`.
  
  A datasource row stored in this shape is not re-parsed when it loads, so it now fails when the driver is built. `factory.create` throws the refusal. The connection service records the datasource as `failed-degraded` with the message, and a test connection answers `ok: false` ("Failed to build driver: …"). Under ADR-0062 D5, the boot fails fast when objects bind to that datasource or are routed to it, or when it is boot-critical. Otherwise it is left unconnected with a warning. Before this change the same row booted and wrote its file in plaintext.
  
  Blast radius, measured on this tree: no example, template, CLI scaffold or published skill authors the key, and no host default or environment variable sets it (a turso `encryptionKey` reaches the driver only from an authored `datasource.config`). Whether any out-of-repo deployment declares such a config is NOT measured and is not claimed to be zero.
  
  <!-- adr-0087: registered turso-config-local-encryption-key-refused -->
- 03966ce: fix(plugin-auth)!: lift the better-auth family from 1.7.3 to 1.7.12 for the security fixes published since
  
  `@objectstack/plugin-auth` declares the better-auth family exactly, so a fresh install resolves what this package tested. All five declared ranges (`better-auth`, `@better-auth/core`, `@better-auth/oauth-provider`, `@better-auth/scim`, `@better-auth/sso`) move from `1.7.3` to `1.7.12`, still exact. The lift takes the fixes published in 1.7.4 to 1.7.12 for packages this plugin mounts: GHSA-965c-763c-88jm and GHSA-r4xp-prcw-77qf (1.7.7), and the oauth-provider, SSO, SCIM, JWT and password-reset fixes up to 1.7.12. Every symbol this package imports from the family is still exported. It also pulls in `better-call` 1.4.4, `@better-auth/utils` 0.5.0 and `@better-fetch/fetch` 1.3.2, the versions 1.7.12 declares.
  
  Clause-②: no (narrowing)
  Metadata-protocol: none
  
  <!-- adr-0087: not-required (no-migration-prescription) No metadata moves: no spec key, authorable spelling, object definition or stored shape is added, removed, renamed or re-shaped, and no exported declaration of this package is removed or narrowed, so there is nothing for `objectstack migrate meta` to rewrite. What changes is the vendor library under the auth endpoints: some requests it accepted are now refused, and some refusals change status. The remedies are operational (restart an in-flight sign-in, correct an SSO provider's issuer), never a rewrite of a package source or a stored row. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id is named or touched (not registered or already-registered); and nothing exported is removed or narrowed (not runtime-interface-only, type-surface-only or runtime-export-retired). -->
  
  **BREAKING** (the auth endpoints refuse some requests 1.7.3 accepted, and some refusals change status), shipped as `patch` under ruling A: it changes nothing a metadata author can write, and a non-protocol breaking change ships `patch` while keeping this BREAKING banner and its ADR-0087 disposition.
  
  - **FROM:** a Magic Link, OAuth or social sign-in, SAML or account-linking flow started before the upgrade could complete after it.
    **TO:** it fails, and the user starts it again. 1.7.7 stores Magic Link and OAuth-state verification rows under new identifier prefixes and keys the OAuth state cookie per purpose, so a link or a pending identity-provider round-trip minted by 1.7.3 is not found: a Magic Link answers `?error=INVALID_TOKEN`, an OAuth callback answers a state mismatch.
  - **FROM:** an OIDC SSO provider whose configured issuer differed from its discovery document's `issuer`, for example only by a trailing slash, signed users in.
    **TO:** the provider is refused with `issuer_mismatch`. 1.7.12 also refuses an OIDC ID token that carries no `exp` or `iat`.
  - **FROM:** `POST /api/v1/auth/oauth2/token` with a PKCE `code_verifier` that does not match the challenge answered `401`.
    **TO:** it answers `400` with `error: 'invalid_grant'`.
  - **FROM:** `GET /api/v1/auth/get-session` answered `401 UNAUTHENTICATED` ("Sign in first") when the session store could not be read, the same answer a signed-out browser gets, and an in-process `api.getSession` resolved `null`.
    **TO:** it answers `500` with `code: 'FAILED_TO_GET_SESSION'` and keeps the session cookie, and the in-process read rejects. Callers that treat a failed read as anonymous on purpose (the request-context resolution in `@objectstack/core` and `@objectstack/runtime`) still do.
  - **FROM:** `POST /api/v1/auth/sign-in/email` with a password longer than the configured maximum answered as an ordinary failed sign-in.
    **TO:** it answers `400` with `code: 'PASSWORD_TOO_LONG'` before any account is looked up. It still counts as a failed attempt for the account lockout.
  - **FROM:** a DPoP proof sent to the token endpoint was checked against the URL of the request as it reached the server.
    **TO:** it is checked against the configured public base URL plus the request path. Behind a proxy that rewrites the host, a proof bound to the public URL is now accepted and a proof bound to the internal URL is refused with `invalid_dpop_proof`.
  - **FROM:** `GET /api/v1/auth/get-session` with a cookie for a session that no longer exists answered `401` and left the cookie in place.
    **TO:** the same `401` also clears the stale session cookies.
  - **New route:** `POST /api/v1/auth/oauth2/client/rotate-keys` (`private_key_jwt` key rotation) is now published, and refused with `403 access_denied` because this package does not enable client key rotation.
  - **Unchanged:** the package's exports and configuration; sign-up, sign-in and session cookies (`HttpOnly; SameSite=Lax; Path=/`, no `Secure` on plain HTTP); the active organization stamped on a new session; implicit account linking and its unlink records; single-use reservations (a replayed DPoP proof or client assertion is still refused); and where sessions and verification values are stored with or without a host `secondaryStorage`.
  - **`@objectstack/spec` and `@objectstack/cli` (patch, text only, not breaking):** the TSDoc on the organization schema's optional `updatedAt` now records that its better-auth measurement still holds on 1.7.12, and the `os migrate account-issuer` description no longer names a better-auth version. No schema, type, flag or behaviour changes in either package.
  - **`@objectstack/service-datasource` (patch, text only, not breaking):** the `resolveSqliteDriver` docs now describe the error better-sqlite3 13 actually throws for an addon that was never built: its loader's `require()` of the absent `build/Release/better_sqlite3.node`, which Node answers with `MODULE_NOT_FOUND`. The docs used to name a helper package's message that 13.x no longer produces. Development still steps down to wasm SQLite on that error, as before. No code changes.
  - **What to do as an operator:** tell users that a Magic Link, social, SSO or account-linking sign-in begun before the upgrade must be started again after it. Check each OIDC SSO provider's configured issuer against its discovery document and set it to the exact `issuer` string the document publishes. An OAuth client that branched on `401` for a PKCE failure should branch on `400 invalid_grant`. A browser client that read every non-`200` `/get-session` answer as "signed out" should treat a `500` as "try again".
- Updated dependencies [448374d]
- Updated dependencies [94842ba]
- Updated dependencies [7cacad5]
- Updated dependencies [df8bb40]
- Updated dependencies [0091d84]
- Updated dependencies [d5d8146]
- Updated dependencies [5e9b100]
- Updated dependencies [7532ea3]
- Updated dependencies [fde7456]
- Updated dependencies [74fcec1]
- Updated dependencies [b42c621]
- Updated dependencies [de9cd1f]
- Updated dependencies [925fd07]
- Updated dependencies [e7befa7]
- Updated dependencies [55d7aab]
- Updated dependencies [eee65af]
- Updated dependencies [644e4b2]
- Updated dependencies [0715fac]
- Updated dependencies [60b42cd]
- Updated dependencies [b9a79ef]
- Updated dependencies [63085c3]
- Updated dependencies [0b8bce4]
- Updated dependencies [2069b81]
- Updated dependencies [5d66021]
- Updated dependencies [7f99616]
- Updated dependencies [4d99158]
- Updated dependencies [1862d8d]
- Updated dependencies [30d21f6]
- Updated dependencies [eddffc3]
- Updated dependencies [69712d5]
- Updated dependencies [dfe60e3]
- Updated dependencies [e939357]
- Updated dependencies [045858f]
- Updated dependencies [baedcec]
- Updated dependencies [03c12a5]
- Updated dependencies [386f60f]
- Updated dependencies [d6a5fa3]
- Updated dependencies [27dc53b]
- Updated dependencies [28c9a2c]
- Updated dependencies [8c73398]
- Updated dependencies [2354058]
- Updated dependencies [edcc8ce]
- Updated dependencies [fccbd9d]
- Updated dependencies [c8f4c43]
- Updated dependencies [4e2c42f]
- Updated dependencies [02ad31a]
- Updated dependencies [03966ce]
- Updated dependencies [e3aa111]
- Updated dependencies [863c580]
- Updated dependencies [7f5b19d]
- Updated dependencies [14e7239]
- Updated dependencies [fe0ec2b]
- Updated dependencies [dfab597]
- Updated dependencies [9127f23]
- Updated dependencies [3a440b0]
- Updated dependencies [24360dc]
- Updated dependencies [ecb4e69]
- Updated dependencies [8dfd126]
- Updated dependencies [bda53bb]
- Updated dependencies [b62f959]
- Updated dependencies [b964ea1]
- Updated dependencies [4395cbc]
- Updated dependencies [9019af9]
- Updated dependencies [45f9962]
- Updated dependencies [e5eab06]
- Updated dependencies [dc532e8]
- Updated dependencies [d196748]
- Updated dependencies [5f30f00]
- Updated dependencies [7db1697]
- Updated dependencies [f5b6b3f]
- Updated dependencies [f4112a7]
- Updated dependencies [db1c7cc]
- Updated dependencies [303aef0]
- Updated dependencies [b3034ee]
- Updated dependencies [d12e650]
- Updated dependencies [830a63a]
- Updated dependencies [1000cc7]
- Updated dependencies [ee63b47]
- Updated dependencies [bdf762c]
- Updated dependencies [27b3f1f]
- Updated dependencies [7c68b10]
- Updated dependencies [915e940]
- Updated dependencies [025f6de]
- Updated dependencies [9f39094]
- Updated dependencies [6abee03]
  - @objectstack/spec@18.1.0
  - @objectstack/core@18.1.0
  - @objectstack/driver-sql@18.1.0
  - @objectstack/driver-turso@18.1.0
  - @objectstack/driver-memory@18.1.0
  - @objectstack/metadata-core@18.1.0
  - @objectstack/driver-sqlite-wasm@18.1.0
  - @objectstack/types@18.1.0
  - @objectstack/driver-mongodb@18.1.0

## 18.0.0

### Minor Changes

- 60571dd: fix(service-datasource)!: listing a datasource's remote tables refuses a schema filter it cannot apply (`?schema=` or the datasource's `external.allowedSchemas`), instead of answering 200 with tables the filter never narrowed
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No spec key, stored shape, export or error code is added, removed or renamed. `?schema=` and `external.allowedSchemas` keep their declared meaning, and the refusal uses the code already registered for this service, `EXTERNAL_DATASOURCE_ERROR`. The listing now refuses a request it used to answer with tables neither filter had narrowed. Nothing stored changes, so there is nothing for `objectstack migrate meta` to rewrite. -->
  
  **BREAKING** (an answer narrowing on two public HTTP doors, `GET /api/v1/datasources/:name/remote-tables` and its twin `GET /api/v1/datasources/:name/external/tables`), shipped as `minor` under the launch-window convention for breaking changes.
  
  `listRemoteTables` learns a table's schema only from a schema-qualified name (`sales.orders`). The in-tree SQL driver (PostgreSQL, MySQL, SQLite, and the Turso and SQLite-wasm drivers built on it) reports bare names, so both filters skipped every table. On a Postgres datasource with tables in `public` and `sales`, `?schema=sales` answered 200 with the `public` tables. A datasource that declared `external.allowedSchemas` had every table listed, the ones outside the list included.
  
  - **Now.** When `?schema=` or `external.allowedSchemas` is in force and the driver's introspection named no schema for a table, the listing answers `400` with `error.code: 'EXTERNAL_DATASOURCE_ERROR'`. The message names the datasource, the filter and one unattributed table, and says what to do. Both route spellings answer the same envelope.
  - **Unchanged.** A listing with neither filter answers every table, as before. A driver that reports schema-qualified names is narrowed by both filters, as before. A filter no table can pass whatever its schema answers an empty list: an empty `external.allowedSchemas`, or a `?schema=` the allow-list leaves out.
  
  What to do. On a datasource served by the in-tree SQL driver, list without `?schema=`. If such a datasource declares `external.allowedSchemas`, the driver cannot enforce it: limit what the connection itself can reach (its database, or `config.schema` on Postgres) and remove `external.allowedSchemas`. `os datasource list-tables --schema` and `@objectstack/client`'s `datasources.external.listTables(name, { schema })` now report the refusal instead of the unfiltered list. The console's schema browser sends no `?schema=`, so it is affected only on a datasource that declares `external.allowedSchemas`.
- 8532783: feat(service-datasource,metadata-core)!: the datasource-admin plugin reads the environment's stored `datasource` rows only; a legacy organization-scoped row is neither loaded at boot nor served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered metadata-read-organization-scope-retired) That entry retires every metadata read of a row stored organization-scoped, the boot hydration included, and states that such a row is served by no read and loaded by no boot. This changeset carries the same rule to the datasource-admin plugin's own reads of sys_metadata: no key, export or stored shape is removed, renamed or re-shaped, and nothing is rewritten. -->
  
  **BREAKING (narrowing).** Graded `minor` on the v18 prerelease line, as the read narrowing it completes.
  
  **What changes.** `DatasourceAdminServicePlugin` reads stored `datasource` rows in five places — the boot restore (`restoreRuntimeDatasources`), the by-name read behind cluster convergence and the `/meta` door's datasource projection, and the existence probes behind its own create, update and remove. Each now reads the environment's rows only, judged by the same row-value test the metadata reads apply. A row stored organization-scoped by an earlier release:
  
  - is no longer registered at boot, so the datasource-admin door and the metadata read door no longer serve it, and no live pool is opened from it;
  - is never updated or deleted by an admin create, update or remove under its name — those write and remove an environment row of their own;
  - stays at rest, and the boot report `[metadata_org_scoped_unserved]` keeps naming it. Nothing is deleted or rewritten; the v18 migration ceremony (`os migrate`, ADR-0131 D10) carries it.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | a legacy organization-scoped runtime datasource a deployment relied on | re-create it through the datasource-admin door or save it through the `/meta` door to make it environment-wide now, or wait for the v18 migration ceremony |
  
  `@objectstack/metadata-core` exports `isLegacyOrganizationRow`, the one row-value test for such a row; `@objectstack/objectql`'s authored hook and action binders now read it from there, with no change in what they bind.
- 08b38cb: fix(services)!: the datasource admin, share-link, webhook redeliver and storage families refuse a session the ADR-0069 authentication policy holds
  
  Clause-②: no (narrowing) — a session ADR-0069 holds out of protected resources is refused by families that answered it; core's existing exports only, no published schema or export moves.
  
  <!-- adr-0087: not-required (no-migration-prescription) A runtime authentication narrowing at four families of routes mounted directly on the host server, not a metadata change. No spec key, export, option, config field, response field or stored shape is removed, renamed or re-shaped, and a session the policy does not hold receives the same answers as before, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. What narrows is which sessions these families serve: a session whose user carries the ADR-0069 posture (an expired password, or enforced MFA not yet enrolled) is now refused with the gate's 403 before any of the family's logic runs. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers these routes and this diff adds none (not registered / already-registered); and no published interface or type changes (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  ADR-0069 holds a signed-in user out of every protected resource while their password has expired or while enforced MFA is not yet enrolled, until they remediate. REST and the runtime dispatcher already refuse such a session. Four families of routes mounted straight on the host server never asked, so they served it as an ordinary signed-in caller:
  
  - **`@objectstack/service-datasource`**: the datasource admin family (`registerDatasourceAdminRoutes`). Its door now asks the shared decision (`evaluateAuthGate`, `@objectstack/core`) about the session it already reads, before the anonymous floor and the capability check.
  - **`@objectstack/plugin-sharing`**: the share-link family (`registerShareLinkRoutes`). Every route, the two capability-token routes included, is now mounted through one door that refuses a context carrying `authGate`. `SharingServicePlugin`'s resolver now puts the session's posture on that context, as REST does.
  - **`@objectstack/plugin-webhooks`**: the redeliver door (`WebhookOutboxPlugin`), on both of its faces: the route the plugin mounts, and the `webhooks` service's `handleRedeliver`.
  - **`@objectstack/service-storage`**: the storage family, the two capability-token raw-transfer routes included. Every route is now mounted through one door. The posture is bound where every other storage gate is bound, so both the plugin's own mount and the host door `mountStorageRoutes` carry it. When a gate feature is active, the door reads the session and refuses a held one. When the gate is active but the session cannot be read, the door answers the declared `503` (`SERVICE_UNAVAILABLE`), as REST does. A direct call of `registerStorageRoutes` mounts the family exactly as before, because like the other storage gates this one is bound by the package's composition. No exported declaration changes.
  
  - **Refused now:** a held session gets `403` with the gate's own `code` (`PASSWORD_EXPIRED` or `MFA_REQUIRED`) and `message`, in each family's declared error envelope, before the family does anything else. This is the answer REST gives the same session.
  - **Unchanged:** a session the policy does not hold is served exactly as before, and an API-key caller is unaffected because it has no session to hold. A CORS preflight is answered as before.
  
  What changes for you. A user the policy holds must remediate (change the password, or enroll an authenticator) before these routes answer them, as on every other protected route. If you mount the storage routes through `mountStorageRoutes`, the gate is bound from the kernel's `auth` service with nothing to configure. If you mount `registerShareLinkRoutes` yourself with your own `contextFromRequest`, set `authGate` on the context it returns for a held session; the door refuses on that field.
- 0f05907: feat(spec,core,plugin-auth)!: an API key answers as its owner's session does when the ADR-0069 policy holds the account, the forced reset gets its own code and an explicit revocation switch
  
  Clause-②: yes (narrowing) — the published contract widens (the posture codes become a closed vocabulary with a declared scope, a new `PASSWORD_RESET_REQUIRED` code, a per-user posture member on the auth service contract, new `@objectstack/core` exports) and the API-key door narrows (a key whose owner holds an account-scope posture is refused where it was served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key admission seam plus one new error code, not a metadata change. No authorable spec key, stored shape or metadata surface is removed or renamed, so `objectstack migrate meta` has nothing to rewrite. `ExecutionContext.authGate.code` narrows from a bare string to the closed posture vocabulary, but that field is server-constructed only and never authored; its one producer already wrote only members of it. What narrows is which API keys are served (a key whose owner owes MFA enrolment is refused with 403 MFA_REQUIRED), and the administrator-forced password change answers its own code. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key door, and a changed code for the administrator-forced password change), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling C′ on #23287: posture codes are a closed vocabulary, and each code declares what it holds.
  
  - **The vocabulary and its scope (`@objectstack/spec/kernel`).** `AuthGateCodeSchema` is the closed set of codes an `authGate` may carry: `PASSWORD_EXPIRED`, `PASSWORD_RESET_REQUIRED` and `MFA_REQUIRED`. `AUTH_GATE_SCOPES` declares each code's scope once: `MFA_REQUIRED` holds the **account** (every credential of the user); `PASSWORD_EXPIRED` and `PASSWORD_RESET_REQUIRED` hold the **credential** (password sign-in alone). `ExecutionContext.authGate.code` is typed against the vocabulary, and `PASSWORD_RESET_REQUIRED` is registered for `@objectstack/plugin-auth` in the error-code ledger.
  - **One per-user posture computation (`@objectstack/plugin-auth`, `IAuthService.resolveUserAuthGates`).** It answers every posture a user holds, most urgent first, keyed by user id and the organization the credential operates in. The session gate shows its first entry, as before.
  - **One judgment at the shared key-admission seam (`@objectstack/core`).** `resolveApiKeyAdmission` asks that computation for the key's owner and holds the key on an account-scope posture (a new `held` outcome). `resolveAuthzContext` resolves a held key as a held principal: the owner, `credential: 'api_key'`, and the posture on `authGate`. Both new inputs are optional (`userAuthGates`), and `userAuthGateSourceOf(authService)` binds one from an auth service.
  - **REST and the runtime dispatcher** judge a key-admitted request by the key's answer, and re-read the session cookie for the gate only when a session admitted the caller. The declared-endpoint fallback does the same.
  - **The raw-host families** take the same answer through the shared seam: datasource admin, share links, settings, and the storage family's door. The webhook-redeliver door admits no API key at all, and still does not.
  - **The forced reset (`POST /api/v1/auth/admin/set-user-password`, the `set_user_password` action).** `must_change_password` now answers `PASSWORD_RESET_REQUIRED` instead of reusing `PASSWORD_EXPIRED`. The act carries `revokeSessionsAndKeys`, **on by default**: it ends every live session of the user and revokes every API key they own, and the response reports what landed (`revoked: { sessions, apiKeys, failed, complete }`).
  
  What changes for you:
  
  - **Refused now:** an API key whose owner owes MFA enrolment past the grace window gets `403 MFA_REQUIRED`, with the message the session gets, on every face that admits keys. It works again the moment the owner enrols, with nothing reissued: the refusal is not a revocation.
  - **Unchanged:** a key whose owner's password expired, or whose administrator forced a password change, keeps working. A session sent beside an API key no longer answers for the key.
  - **A forced password change answers `PASSWORD_RESET_REQUIRED`.** A client that recognises `PASSWORD_EXPIRED` to show its change-password flow should recognise `PASSWORD_RESET_REQUIRED` the same way.
  - **An administrator's password reset now signs the user out everywhere and revokes their API keys by default.** For a routine reset, pass `revokeSessionsAndKeys: false` (or clear the switch in the Set Password dialog). Revoked keys stay revoked after the password change; an administrator can restore a key a routine reset revoked with the Restore API Key action, or the owner mints a replacement.
  - **Hosts calling `resolveAuthzContext` or `resolveApiKeyAdmission` directly** pass `userAuthGates: userAuthGateSourceOf(authService)` to have the key's owner asked. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `held` outcome.
- 1d79556: feat(spec,core,runtime,plugin-auth)!: API keys get a lifecycle: a 90-day default expiry, a one-year ceiling, a 90-day inactivity expiry, a one-year grace for keys created with none, and distinct refusal codes
  
  Clause-②: yes (narrowing) — the published contract widens (four `auth` settings keys, the `IAuthService.resolveApiKeyLifecyclePolicy` member and its `ApiKeyLifecyclePolicy` type, four registered error codes, new `@objectstack/core` exports) and the API-key doors narrow (a signing past the ceiling is refused; an inactive key, a key past its grace, and a revoked or expired key sent beside a session are refused where they were served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key signing door and the shared key-admission seam, not a metadata change. No authorable spec key, stored shape or metadata surface is removed, renamed or re-shaped, so `objectstack migrate meta` has nothing to rewrite: the four new `auth` settings keys are additive and defaulted, `sys_api_key` gains no column (its existing `expires_at` and `last_used_at` are written by the platform), and `ResolveAuthzInput.apiKeyLifecycle` / the sixth parameter of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal` are server-side wiring no author writes. What narrows is which API keys are served and which signings are accepted; the remedy is a new key or a nearer date, never a rewrite of a package source or a stored row. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key doors), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling A on #23367: the key store stays `sys_api_key`, and the policy is auth configuration.
  
  - **The policy (`@objectstack/plugin-auth`, `IAuthService.resolveApiKeyLifecyclePolicy`).** Three `auth` settings keys, bound by `bindAuthSettings`: `api_key_default_expiry_days` (90), `api_key_max_expiry_days` (365) and `api_key_inactivity_days` (90; `0` turns it off). A fourth, `api_key_policy_started_at`, is recorded once — on the first boot that runs the policy, at `kernel:bootstrapped` — and anchors the two clocks below; it survives restarts and is never overwritten by the platform.
  - **The signing door (`POST /api/v1/keys`).** A signing that names no `expires_at` gets the default life and the response echoes it. An `expires_at` further away than the ceiling is refused `400 API_KEY_EXPIRY_TOO_LONG`, naming the latest date allowed; exactly the ceiling is accepted. A kernel with no auth service signs as before.
  - **The key-admission seam (`resolveApiKeyAdmission`, `@objectstack/core`).** A real key its own state refuses is a new outcome, `lifecycle`, with one of three distinct codes: `API_KEY_REVOKED`, `API_KEY_EXPIRED` (past `expires_at`, or past the grace of a key created with none) or `API_KEY_INACTIVE` (no recorded use for longer than the window). `resolveAuthzContext` raises it as the branded `ApiKeyLifecycleRefusalError` (`403`, a located message naming the key's prefix, the date and the remedy). An unknown key is still `none`.
  - **`last_used_at` is written.** Its description promised "Automatically updated on each API call", and nothing wrote it. The seam now stamps it on an admitted (or held) call, at most once an hour per key, and the inactivity judgment reads the value as it was BEFORE that call's stamp, so a key's own use cannot revive it. A stamp that fails never fails the request; it is said once, at `error`.
  - **Keys created before the policy.** A key with no expiry gets one year from `api_key_policy_started_at`; the date is stamped onto its `expires_at` the first time it is admitted, so the keys page shows it, and the refusal after it names it. A key with no recorded use counts its inactivity from the same anchor (or from its own creation, when later) — never from an earlier `created_at`, since no use was ever recorded before the policy.
  - **Every face that admits keys** passes the policy source (`apiKeyLifecyclePolicySourceOf(authService)`, a required input beside `userAuthGates`). Every one of them answers the refusal's `403` and code: the runtime dispatcher (the MCP HTTP endpoint among its routes), the REST data API, the settings routes, the storage download routes, the datasource admin routes, the share-link routes, the marketplace install-local routes and the MCP stdio transport. Each relays the refusal by its brand, so every other identity fault at those doors keeps its existing answer.
  - **`OS_CLOUD_API_KEY` is untouched.** It is the runtime's outbound credential to the control plane, never admitted by this seam.
  
  What changes for you:
  
  - **A key created without an expiry now expires.** It used to live until revoked; it now lives 90 days (or the configured default). Pass `expires_at` to choose, and create a new key before it ends.
  - **A signing asking for more than a year is refused** `400 API_KEY_EXPIRY_TOO_LONG`, where it used to be accepted. Ask for the date the message names, or an earlier one.
  - **A key unused for 90 days is refused** `403 API_KEY_INACTIVE`, where it used to be served. It is not revoked; the remedy is a new key.
  - **A key that already existed with no expiry keeps working for one year** from the date the policy took effect on your deployment (`auth.api_key_policy_started_at`), then answers `403 API_KEY_EXPIRED` naming that date. Replace such keys within the year.
  - **A revoked or expired key answers its own code** (`403 API_KEY_REVOKED` / `API_KEY_EXPIRED`) on every face that accepts a key, where it used to answer the generic `401`; and a session cookie sent beside such a key no longer answers for it.
  - **Hosts calling `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** pass `apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService)` (or the sixth argument), or an explicit `undefined` where no auth service exists. A caller of `resolveAuthzContext` that wants the located answer re-raises `ApiKeyLifecycleRefusalError` (`isApiKeyLifecycleRefusalError`) the way it re-raises the store outage. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `lifecycle` outcome.
- dd29bbe: feat(metadata-core,metadata-protocol)!: the `sys_metadata` family declares no organization column — `sys_metadata`, `sys_metadata_audit`, `sys_metadata_commit` and `sys_metadata_history` (ADR-0131 D6/D7)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered sys-metadata-organization-column-retired, sys-metadata-audit-organization-column-retired, sys-metadata-commit-organization-column-retired, sys-metadata-history-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  Metadata is the environment's (ADR-0131 D6). The four tables of the metadata family no longer declare `organization_id`, and each sets `systemFields.tenant: false`, so the engine injects none back. The engine refuses an undeclared field, so nothing reads or writes the column any more.
  
  FROM → TO:
  
  - An authored filter, list-view column, report grouping, formula or seed key naming `organization_id` on one of the four tables → delete it; no organization owns a row. The field resolver answers it as an unknown field.
  - `new SysMetadataRepository({ engine, organizationId, orgLabel })` → `new SysMetadataRepository({ engine, orgLabel })`. The `organizationId` option is gone: every repository reads and writes the environment's rows.
  - `DatabaseLoader`'s `organizationId` option (and so `MetadataManager.setDatabaseDriver` / `setDataEngine`'s `organizationId` argument) → accepted and ignored, like `environmentId`: no write stamps it and no read filters on it. Drop the argument.
  - `@objectstack/spec`: the published `ApiError.code` / `ErrorCode` enum widens by `LEGACY_ORGANIZATION_ROWS_UNREADABLE`, registered under `@objectstack/metadata-core`.
  - `isLegacyOrganizationRow(row)` (`@objectstack/metadata-core`) → `readLegacyOrganizationRows(driver, table?)`. The row-value test read a key the engine no longer returns, so it is removed. The new read answers from the physical column, through the table's driver (`engine.getDriverForObject`): id → organization, empty on a migrated or fresh database. A seam that cannot answer is refused (`LegacyOrganizationRowsUnreadable`), never read as "none".
  - An existing database → run `os migrate organization-ownership` (review its plan), then `os migrate organization-ownership --apply --plan-file FILE` with that plan file. The ceremony promotes or reports the legacy organization rows, then drops the physical column. Until it has run, the v18 runtime refuses to start against the database.
  
  The indexes are re-keyed with the column:
  
  - The overlay unique key is (`type`, `name`, `package_id`, `bundle_member`): the declared `idx_sys_metadata_overlay_active` and the runtime partial indexes of the same names. Removing the organization TIGHTENS uniqueness. On a database the ceremony has not cleared, two legacy organizations' rows, or an organization's row and the environment's, can share a key. There the runtime index migration keeps the previous index and names the duplicates (ADR-0120 D4); it never drops a row. `os migrate duplicates` and the boot report group by the same key.
  - `sys_metadata_history` is unique on (`event_seq`) and on (`type`, `name`, `version`). Its other indexes, and those of `sys_metadata_audit` and `sys_metadata_commit`, lose their organization prefix.
  - `idx_sys_metadata_org_type` is gone.
  
  What else changes:
  
  - The boot line `[metadata_org_scoped_unserved]` is gone with the column it read. A database still holding legacy organization rows is refused at boot instead, until the ceremony has run.
  - The package uninstall no longer removes a legacy organization's row of the package's name: no row carries an organization.
  - Who reads the family through the generic data door (`/data/sys_metadata_*`), before → after:
    - `sys_metadata_audit`, `sys_metadata_history`, `sys_metadata_commit`, **under a wall** (`isolated` / `group`): before, the tenant wall filtered each caller to its own organization's rows, and an `organization_admin` read its organization's. With the column gone the wall has nothing to filter on, so without a gate that admin would read every organization's trail, history bodies and commit ranges. After: each requires `studio.access` (`requiredPermissions`, the #22107 precedent). The capability is platform-scoped, so an `organization_admin` holding it by role does not exist, and that admin is refused.
    - The same three, **under `single`**: before, any caller whose grant covered the table (a read wildcard) read it. After: `studio.access` is required there too. A Studio author (the platform admin among them) reads as before; a plain member is refused.
    - Every `/meta` door serving these rows admits `studio.access`: `/meta/:type/:name/history`, `/audit` and `/diff` admit `studio.access` or `manage_metadata`, and `/packages/:id/commits` admits `studio.access` alone; `setup.access` alone is refused at all four. `requiredPermissions` is an AND-gate and cannot name an any-of set, and `setup.access` is held by organization admins, so it could not be the gate. A caller holding only `manage_metadata` therefore still reads the history and audit rows through `/meta`, but not the commit rows, and none of them through the data door.
    - `sys_metadata` stays ungated, before and after: its rows are what `/meta` already serves to every organization.
  - On a database the ceremony has not migrated (which `os serve` refuses, but every `os migrate` boot opens, the ceremony's own among them), the legacy organization rows are still told apart, off the physical column:
    - every read the metadata protocol makes of the family goes through one seam that leaves them out. That covers boot hydration; the `/meta` list, by-name, layered and draft-preview reads; the item lock (`_lock`) the reads report and the save and delete gates enforce; the package-less write and read address; and the package, commit, audit, history and diff reads. Two reads keep them on purpose and read the column themselves: `os migrate meta --stored` reports such a row, and the commit revert refuses a legacy commit by name. The authored hook and action binders leave them out too;
    - the metadata repository's write never resolves to one: before, a save of an address that only a legacy organization's row held rewrote that row in place (measured on the ceremony's template promotion). Now the write targets the environment's row, and with none it creates one, which the re-keyed unique index refuses beside the organization's row until the ceremony settles it;
    - `os migrate meta --stored` reports such a row `skipped` and never re-saves it;
    - `os migrate security-catalog-overlays` neither lists nor deletes it;
    - a commit recorded in a legacy organization's layer is still refused by the revert;
    - the runtime-datasource reads, the packaged permission-set overlay reading, the kernel:ready security-catalog echo, the stored flow-credential move and a `DatabaseLoader` (engine- or driver-backed) leave them out.
  - `SqlDriver.listPhysicalColumns(object, options?)` (new, read-only): a table's physical column names, from the catalog, joining `options.transaction`. `TursoDriver`'s remote face answers it from the remote catalog. Every boot asks whether the family still carries the retired column, and it asks this way, not through `execute()`. So `os migrate plan` keeps its "a plan writes nothing" line on a migrated or fresh database. The legacy rows themselves are read with a raw statement only where the column exists.
  - `GET /forms/:slug` and `POST /forms/:slug/submit` no longer read the Default Organization's legacy layer. Every metadata read is now environment → code. The doors judge each candidate against the environment's view list, which holds one item per package of a view name. So a withdrawal in one package still closes that name's form in every package. On a deployment with no organization this closes more than before, which is the fail-closed direction. A withdrawal saved only at the organization layer is carried onto the environment by the ceremony's `metadata-promotion` step, which the runtime requires before it starts.
  - The protocol's `getMetaItems` drops its undocumented `legacyFormOrganizationId` request key. It was never in the spec's `GetMetaItemsRequest`, and only those doors passed it. A caller that still passes it now gets the environment's list.

### Patch Changes

- 8a399b2: The datasource admin door and the metadata door agree on a runtime datasource: a datasource saved through `/api/v1/meta/datasource/:name` is listed and editable through `/api/v1/datasources` in the same boot and after a restart, and one created through the admin door can be edited and removed through the metadata door (#21923)
  
  Clause-②: no
  
  `DatasourceSchema.origin` publishes `runtime` as "created via the Studio wizard, persisted in the runtime metadata store, environment-scoped, editable", and says `origin` is never accepted from client input. Three things broke that for a datasource the metadata door wrote, or one the admin door wrote:
  
  - **The admin door read `origin` from the record.** It served `origin ?? 'code'`, so after a restart a datasource saved through the metadata door (whose body carries no `origin`, or asserts `origin: 'code'`) was served as code-defined, and `PATCH /api/v1/datasources/:name` answered `400 DATASOURCE_ADMIN_ERROR` ("… is code-defined and cannot be edited at runtime."). It now serves `code` only for a name the host registers from code (the host's code-datasource set, the one the boot restore and the metadata door's refusal read), and `runtime` for every other name, whatever the record says. Boot pool rehydration follows the served origin, so such a datasource also gets its live pool after a restart.
  - **A metadata-door write never reached the admin door until a restart.** The metadata door persisted the row but never registered it where the admin door lists, so in the same boot `GET /api/v1/datasources` omitted it and `PATCH` answered "not found". The datasource-admin plugin now registers the protocol's awaited `datasource` mutation projector: after a metadata-door save, publish, revert, rollback or delete, the admin door's registry follows the stored row and the live pool converges on it (opened on a create, rebuilt on a connectivity change, evicted on a delete) before the metadata door answers. A write under a name the host defines in code changes nothing here, so the metadata door's `DELETE` of a leftover row under such a name still leaves the code definition served.
  - **An admin-created row could not be edited or removed through the metadata door.** The admin door stored its `sys_metadata` row with no `checksum`, the column the metadata door's optimistic lock compares, so `PUT` and `DELETE /api/v1/meta/datasource/:name` answered `409 METADATA_CONFLICT` for every admin-created datasource. The admin door now stamps the checksum the metadata door's repository stamps (`hashSpec` from `@objectstack/metadata-core`, which becomes a runtime dependency of this package). A row stored before this release has no checksum until the admin door next writes it: editing that datasource through the admin door once makes it editable through the metadata door.
  
  Cluster convergence (a peer replica's signal after an admin-door write) decides "code" from the same set, so a stored row under a code-defined name never opens a pool there, and every other stored row is pooled as runtime.
  
  **Unchanged.** A code-defined datasource stays read-only through both doors: the admin door's `PATCH` and `DELETE` still answer `400 DATASOURCE_ADMIN_ERROR`, and the metadata door's still answer `403 NOT_OVERRIDABLE`. A host that composes no code-datasource producer (neither `AppPlugin` nor `DefaultDatasourcePlugin`) registers no set, and the admin door then serves every datasource as runtime, as its boot restore already treats every stored row.
- 4f4c4ed: fix(auth,services): the remaining in-process session reads no longer renew a browser session behind its cookie (#22258)
  
  **What was wrong.** better-auth's `getSession` renews a session older than `session.updateAge`: it moves `sys_session.expires_at` to `now + expiresIn` and stages the renewed session cookie on that call's own response. Nine doors in these packages read the session in-process (`auth.api.getSession({ headers })`) and answer with their own response, so the renewal landed in the database and its cookie was discarded. The browser kept its old cookie, which then expired before the session: a dead cookie beside a live bearer, after which every cookie-only path saw a signed-out user. The doors: `POST /api/v1/auth/admin/oauth2/toggle-disabled`, every `/api/v1/auth/admin/*` mount behind the shared platform-admin gate, `POST /api/v1/auth/admin/unlock-user` and `POST /api/v1/auth/admin/has-permission` (`@objectstack/plugin-auth`); `POST /api/v1/webhooks/redeliver`; the storage upload and download doors (`/api/v1/storage/*`); the share-link management routes (`/api/v1/share-links`); the settings routes (`/api/settings`); and the datasource-admin routes (`/api/v1/datasources/*`).
  
  **The rule now** is the one the REST, dispatcher, current-user and cloud-connection doors already follow. Each of these reads goes through `inProcessSessionReadInput(headers)` from `@objectstack/types`:
  
  - **A request carrying a session cookie** (a browser, including a console that sends its cookie beside its bearer) reads with `query.disableRefresh`. The session renews only through `GET /api/v1/auth/get-session`, which re-issues the cookie with `Max-Age = expiresIn`, so cookie and session expire together.
  - **A bearer-only request** (`@objectstack/client` outside a browser, the `os` CLI) is unchanged: a read past `updateAge` still renews the session, and no cookie is set on a response to a request that sent none.
  
  **Upgrading.** Nothing to change. `@objectstack/plugin-webhooks` now depends on `@objectstack/types` directly; it already reached it through `@objectstack/core`.
- 6a6a4d3: fix: a refused on-demand schema sync (`syncObjectSchema`) is logged at `error`, naming what was not created and how to fix it (#22985)
  
  Three places create an object's storage after the boot's own schema sync has run. When the driver refused that DDL, each of them logged a `warn` and carried on, so the deployment looked healthy while a table did not exist. Each now logs one `error` line that says what was not created, that nothing else will look wrong, and what fixes it. The driver's refusal is kept out of the line itself. Nothing else changes: the boot, the connect and the publish still complete as before.
  
  - **`@objectstack/service-messaging`**: boot-time provisioning of the eight notification tables. A refused table logs `[messaging] could not provision <table> storage — its storage was NOT created. …` at `error`, once per table per boot, with the refusal in the record's meta. The fix it names: resolve the refusal, then restart or run `os migrate apply`. This used to be a `warn`. Under `skipSchemaSync` / `OS_SKIP_SCHEMA_SYNC=1` the provisioning still issues no DDL, so this line cannot appear.
  - **`@objectstack/service-datasource`**: connecting a declared datasource re-runs the schema sync of every object bound to it. A refused object logs `datasource '<name>': object '<object>' has NO working storage here — …` at `error`, once per object per connect, with the refusal in meta. On a logger that has no `error`, the same line is logged at `warn`. The fix it names: resolve the refusal, then restart. This used to be a `warn` reading `syncObjectSchema('<object>') failed`.
  - **`@objectstack/metadata-protocol`**: publishing an object whose storage sync is refused logs `[Protocol] object '<name>' was published but its storage was NOT created or altered — …` with `console.error`. The driver's refusal is the second argument. The fix it names: resolve the refusal, then publish the object again or restart. The publish still answers success. This replaces the `console.warn` line `[Protocol] table sync failed for object '<name>': …`, so a log search for that text now finds nothing.
- Updated dependencies [5a871e4]
- Updated dependencies [ffba02e]
- Updated dependencies [29d0ed3]
- Updated dependencies [1b40780]
- Updated dependencies [78b1a63]
- Updated dependencies [ca426cb]
- Updated dependencies [4ad3ce5]
- Updated dependencies [8016a9d]
- Updated dependencies [df9d07e]
- Updated dependencies [8eac321]
- Updated dependencies [a5a781b]
- Updated dependencies [9a7838e]
- Updated dependencies [191e043]
- Updated dependencies [b12e16a]
- Updated dependencies [fbafb85]
- Updated dependencies [35450f0]
- Updated dependencies [1e8b628]
- Updated dependencies [12d1476]
- Updated dependencies [7c2eab9]
- Updated dependencies [14ccb1d]
- Updated dependencies [c0803b0]
- Updated dependencies [4bc3bec]
- Updated dependencies [1f949da]
- Updated dependencies [ecb7b44]
- Updated dependencies [41edf73]
- Updated dependencies [1c1144f]
- Updated dependencies [014863d]
- Updated dependencies [3983965]
- Updated dependencies [3230d66]
- Updated dependencies [0c910d5]
- Updated dependencies [317cddd]
- Updated dependencies [b2e7870]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [dac99c2]
- Updated dependencies [0d3ea29]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [9e9e6f9]
- Updated dependencies [60bcfe7]
- Updated dependencies [66949b7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [f9b4217]
- Updated dependencies [eebaf3b]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [7958bdf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [a45d5d8]
- Updated dependencies [b15f8a1]
- Updated dependencies [f6e1d49]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [194a42d]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [86f53a4]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [87e902d]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [777eed2]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [5677add]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [ed03834]
- Updated dependencies [e1deaef]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [4216796]
- Updated dependencies [a22e67b]
- Updated dependencies [5f37d36]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [c40a0dd]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [1912af4]
- Updated dependencies [e5f9f01]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [60f9baf]
- Updated dependencies [f5ef054]
- Updated dependencies [584e737]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [301eec6]
- Updated dependencies [572ecfb]
- Updated dependencies [5547ad4]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [0f05907]
- Updated dependencies [5e725b8]
- Updated dependencies [086fa46]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [3fed1eb]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [a35f7a6]
- Updated dependencies [daafae6]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [f606ba2]
- Updated dependencies [d176b0a]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [c5dd7fc]
- Updated dependencies [ee0e115]
- Updated dependencies [c2bb302]
- Updated dependencies [4feb2d0]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [1ac24f2]
- Updated dependencies [0a052e6]
- Updated dependencies [c7dd48a]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [ae0ca66]
- Updated dependencies [c03077e]
- Updated dependencies [f77ba41]
- Updated dependencies [53646fc]
- Updated dependencies [23d0bc7]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [30ce56e]
- Updated dependencies [df2c551]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [ae4dfaf]
- Updated dependencies [6422da5]
- Updated dependencies [2034975]
- Updated dependencies [61e5ee9]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [c4111c6]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [b0a1df0]
- Updated dependencies [077b75f]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [45e6001]
- Updated dependencies [e46ce7b]
- Updated dependencies [9f024d8]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [fa26308]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [01fafde]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [26501ae]
- Updated dependencies [31e7d0b]
- Updated dependencies [94e60c0]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [adb7910]
- Updated dependencies [f573976]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [325a92e]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/core@18.0.0
  - @objectstack/spec@18.0.0
  - @objectstack/metadata-core@18.0.0
  - @objectstack/driver-sql@18.0.0
  - @objectstack/driver-turso@18.0.0
  - @objectstack/types@18.0.0
  - @objectstack/driver-mongodb@18.0.0
  - @objectstack/driver-sqlite-wasm@18.0.0
  - @objectstack/driver-memory@18.0.0

## 18.0.0-next.5

### Patch Changes

- Updated dependencies [fa26308]
- Updated dependencies [01fafde]
- Updated dependencies [26501ae]
- Updated dependencies [94e60c0]
- Updated dependencies [adb7910]
- Updated dependencies [69f342b]
- Updated dependencies [2ec6827]
- Updated dependencies [2ec6827]
- Updated dependencies [fb0d85b]
- Updated dependencies [ff48407]
  - @objectstack/spec@18.0.0-next.5
  - @objectstack/metadata-core@18.0.0-next.5
  - @objectstack/core@18.0.0-next.5
  - @objectstack/driver-memory@18.0.0-next.5
  - @objectstack/driver-mongodb@18.0.0-next.5
  - @objectstack/driver-sql@18.0.0-next.5
  - @objectstack/driver-sqlite-wasm@18.0.0-next.5
  - @objectstack/driver-turso@18.0.0-next.5
  - @objectstack/types@18.0.0-next.5

## 18.0.0-next.4

### Patch Changes

- Updated dependencies [b2e7870]
- Updated dependencies [eebaf3b]
- Updated dependencies [194a42d]
- Updated dependencies [bb7ccde]
- Updated dependencies [df000d4]
- Updated dependencies [646303e]
- Updated dependencies [f5ef054]
- Updated dependencies [b0a1df0]
- Updated dependencies [eda6f14]
- Updated dependencies [2ee5861]
- Updated dependencies [e46ce7b]
- Updated dependencies [2ac0616]
- Updated dependencies [1489952]
- Updated dependencies [030a7b8]
- Updated dependencies [b1845ed]
- Updated dependencies [70cfb12]
- Updated dependencies [8bfb17d]
- Updated dependencies [8215ff7]
- Updated dependencies [4f11af5]
- Updated dependencies [b036ac5]
- Updated dependencies [d537a31]
- Updated dependencies [6ec0e12]
- Updated dependencies [af284b0]
- Updated dependencies [14a8bd2]
- Updated dependencies [1e001c7]
- Updated dependencies [0b44840]
- Updated dependencies [ef65646]
- Updated dependencies [586705d]
- Updated dependencies [1173017]
- Updated dependencies [2ce2e36]
- Updated dependencies [584b422]
- Updated dependencies [62e2b6d]
- Updated dependencies [370833a]
- Updated dependencies [3a734e0]
- Updated dependencies [ba5bfe9]
- Updated dependencies [31e7d0b]
- Updated dependencies [741aa85]
- Updated dependencies [db1f1fd]
- Updated dependencies [f573976]
  - @objectstack/core@18.0.0-next.4
  - @objectstack/spec@18.0.0-next.4
  - @objectstack/metadata-core@18.0.0-next.4
  - @objectstack/driver-memory@18.0.0-next.4
  - @objectstack/driver-mongodb@18.0.0-next.4
  - @objectstack/driver-sql@18.0.0-next.4
  - @objectstack/driver-sqlite-wasm@18.0.0-next.4
  - @objectstack/driver-turso@18.0.0-next.4
  - @objectstack/types@18.0.0-next.4

## 18.0.0-next.3

### Patch Changes

- Updated dependencies [b15f8a1]
- Updated dependencies [4216796]
- Updated dependencies [c40a0dd]
- Updated dependencies [60f9baf]
- Updated dependencies [3fed1eb]
- Updated dependencies [a35f7a6]
- Updated dependencies [f606ba2]
- Updated dependencies [105902f]
- Updated dependencies [f901746]
- Updated dependencies [ee0e115]
- Updated dependencies [8684079]
- Updated dependencies [a69a40a]
- Updated dependencies [0a052e6]
- Updated dependencies [ae0ca66]
- Updated dependencies [23d0bc7]
- Updated dependencies [8776119]
- Updated dependencies [0a168a3]
- Updated dependencies [97b8e7a]
- Updated dependencies [af3873b]
- Updated dependencies [9cb9d95]
- Updated dependencies [f846cc2]
- Updated dependencies [30ce56e]
- Updated dependencies [df2c551]
- Updated dependencies [1ecb08a]
- Updated dependencies [adad73f]
- Updated dependencies [ae4dfaf]
- Updated dependencies [6422da5]
- Updated dependencies [2034975]
- Updated dependencies [61e5ee9]
- Updated dependencies [d0fe050]
- Updated dependencies [dd11563]
- Updated dependencies [2c702fd]
- Updated dependencies [92fd343]
- Updated dependencies [bbdfc05]
- Updated dependencies [d050a8f]
- Updated dependencies [c4111c6]
- Updated dependencies [4ffdebe]
- Updated dependencies [d731b89]
- Updated dependencies [905f57b]
- Updated dependencies [66d2757]
- Updated dependencies [e246f06]
- Updated dependencies [a65a59b]
- Updated dependencies [077b75f]
- Updated dependencies [8a83ceb]
- Updated dependencies [462d02f]
- Updated dependencies [45e6001]
- Updated dependencies [9f024d8]
  - @objectstack/spec@18.0.0-next.3
  - @objectstack/metadata-core@18.0.0-next.3
  - @objectstack/driver-sql@18.0.0-next.3
  - @objectstack/driver-turso@18.0.0-next.3
  - @objectstack/core@18.0.0-next.3
  - @objectstack/driver-memory@18.0.0-next.3
  - @objectstack/driver-mongodb@18.0.0-next.3
  - @objectstack/driver-sqlite-wasm@18.0.0-next.3
  - @objectstack/types@18.0.0-next.3

## 18.0.0-next.2

### Minor Changes

- 0f05907: feat(spec,core,plugin-auth)!: an API key answers as its owner's session does when the ADR-0069 policy holds the account, the forced reset gets its own code and an explicit revocation switch
  
  Clause-②: yes (narrowing) — the published contract widens (the posture codes become a closed vocabulary with a declared scope, a new `PASSWORD_RESET_REQUIRED` code, a per-user posture member on the auth service contract, new `@objectstack/core` exports) and the API-key door narrows (a key whose owner holds an account-scope posture is refused where it was served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key admission seam plus one new error code, not a metadata change. No authorable spec key, stored shape or metadata surface is removed or renamed, so `objectstack migrate meta` has nothing to rewrite. `ExecutionContext.authGate.code` narrows from a bare string to the closed posture vocabulary, but that field is server-constructed only and never authored; its one producer already wrote only members of it. What narrows is which API keys are served (a key whose owner owes MFA enrolment is refused with 403 MFA_REQUIRED), and the administrator-forced password change answers its own code. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key door, and a changed code for the administrator-forced password change), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling C′ on #23287: posture codes are a closed vocabulary, and each code declares what it holds.
  
  - **The vocabulary and its scope (`@objectstack/spec/kernel`).** `AuthGateCodeSchema` is the closed set of codes an `authGate` may carry: `PASSWORD_EXPIRED`, `PASSWORD_RESET_REQUIRED` and `MFA_REQUIRED`. `AUTH_GATE_SCOPES` declares each code's scope once: `MFA_REQUIRED` holds the **account** (every credential of the user); `PASSWORD_EXPIRED` and `PASSWORD_RESET_REQUIRED` hold the **credential** (password sign-in alone). `ExecutionContext.authGate.code` is typed against the vocabulary, and `PASSWORD_RESET_REQUIRED` is registered for `@objectstack/plugin-auth` in the error-code ledger.
  - **One per-user posture computation (`@objectstack/plugin-auth`, `IAuthService.resolveUserAuthGates`).** It answers every posture a user holds, most urgent first, keyed by user id and the organization the credential operates in. The session gate shows its first entry, as before.
  - **One judgment at the shared key-admission seam (`@objectstack/core`).** `resolveApiKeyAdmission` asks that computation for the key's owner and holds the key on an account-scope posture (a new `held` outcome). `resolveAuthzContext` resolves a held key as a held principal: the owner, `credential: 'api_key'`, and the posture on `authGate`. Both new inputs are optional (`userAuthGates`), and `userAuthGateSourceOf(authService)` binds one from an auth service.
  - **REST and the runtime dispatcher** judge a key-admitted request by the key's answer, and re-read the session cookie for the gate only when a session admitted the caller. The declared-endpoint fallback does the same.
  - **The raw-host families** take the same answer through the shared seam: datasource admin, share links, settings, and the storage family's door. The webhook-redeliver door admits no API key at all, and still does not.
  - **The forced reset (`POST /api/v1/auth/admin/set-user-password`, the `set_user_password` action).** `must_change_password` now answers `PASSWORD_RESET_REQUIRED` instead of reusing `PASSWORD_EXPIRED`. The act carries `revokeSessionsAndKeys`, **on by default**: it ends every live session of the user and revokes every API key they own, and the response reports what landed (`revoked: { sessions, apiKeys, failed, complete }`).
  
  What changes for you:
  
  - **Refused now:** an API key whose owner owes MFA enrolment past the grace window gets `403 MFA_REQUIRED`, with the message the session gets, on every face that admits keys. It works again the moment the owner enrols, with nothing reissued: the refusal is not a revocation.
  - **Unchanged:** a key whose owner's password expired, or whose administrator forced a password change, keeps working. A session sent beside an API key no longer answers for the key.
  - **A forced password change answers `PASSWORD_RESET_REQUIRED`.** A client that recognises `PASSWORD_EXPIRED` to show its change-password flow should recognise `PASSWORD_RESET_REQUIRED` the same way.
  - **An administrator's password reset now signs the user out everywhere and revokes their API keys by default.** For a routine reset, pass `revokeSessionsAndKeys: false` (or clear the switch in the Set Password dialog). Revoked keys stay revoked after the password change; an administrator can restore a key a routine reset revoked with the Restore API Key action, or the owner mints a replacement.
  - **Hosts calling `resolveAuthzContext` or `resolveApiKeyAdmission` directly** pass `userAuthGates: userAuthGateSourceOf(authService)` to have the key's owner asked. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `held` outcome.
- 1d79556: feat(spec,core,runtime,plugin-auth)!: API keys get a lifecycle: a 90-day default expiry, a one-year ceiling, a 90-day inactivity expiry, a one-year grace for keys created with none, and distinct refusal codes
  
  Clause-②: yes (narrowing) — the published contract widens (four `auth` settings keys, the `IAuthService.resolveApiKeyLifecyclePolicy` member and its `ApiKeyLifecyclePolicy` type, four registered error codes, new `@objectstack/core` exports) and the API-key doors narrow (a signing past the ceiling is refused; an inactive key, a key past its grace, and a revoked or expired key sent beside a session are refused where they were served).
  
  <!-- adr-0087: not-required (no-migration-prescription) An authentication-policy change at the API-key signing door and the shared key-admission seam, not a metadata change. No authorable spec key, stored shape or metadata surface is removed, renamed or re-shaped, so `objectstack migrate meta` has nothing to rewrite: the four new `auth` settings keys are additive and defaulted, `sys_api_key` gains no column (its existing `expires_at` and `last_used_at` are written by the platform), and `ResolveAuthzInput.apiKeyLifecycle` / the sixth parameter of `resolveApiKeyAdmission` and `resolveApiKeyPrincipal` are server-side wiring no author writes. What narrows is which API keys are served and which signings are accepted; the remedy is a new key or a nearer date, never a rewrite of a package source or a stored row. The packages publish (not unpublished), no ADR-0087 id covers this and none is added (not registered or already-registered). -->
  
  **BREAKING** (an accept-set narrowing at the API-key doors), shipped as `minor` under the launch-window convention for breaking changes.
  
  Ruling A on #23367: the key store stays `sys_api_key`, and the policy is auth configuration.
  
  - **The policy (`@objectstack/plugin-auth`, `IAuthService.resolveApiKeyLifecyclePolicy`).** Three `auth` settings keys, bound by `bindAuthSettings`: `api_key_default_expiry_days` (90), `api_key_max_expiry_days` (365) and `api_key_inactivity_days` (90; `0` turns it off). A fourth, `api_key_policy_started_at`, is recorded once — on the first boot that runs the policy, at `kernel:bootstrapped` — and anchors the two clocks below; it survives restarts and is never overwritten by the platform.
  - **The signing door (`POST /api/v1/keys`).** A signing that names no `expires_at` gets the default life and the response echoes it. An `expires_at` further away than the ceiling is refused `400 API_KEY_EXPIRY_TOO_LONG`, naming the latest date allowed; exactly the ceiling is accepted. A kernel with no auth service signs as before.
  - **The key-admission seam (`resolveApiKeyAdmission`, `@objectstack/core`).** A real key its own state refuses is a new outcome, `lifecycle`, with one of three distinct codes: `API_KEY_REVOKED`, `API_KEY_EXPIRED` (past `expires_at`, or past the grace of a key created with none) or `API_KEY_INACTIVE` (no recorded use for longer than the window). `resolveAuthzContext` raises it as the branded `ApiKeyLifecycleRefusalError` (`403`, a located message naming the key's prefix, the date and the remedy). An unknown key is still `none`.
  - **`last_used_at` is written.** Its description promised "Automatically updated on each API call", and nothing wrote it. The seam now stamps it on an admitted (or held) call, at most once an hour per key, and the inactivity judgment reads the value as it was BEFORE that call's stamp, so a key's own use cannot revive it. A stamp that fails never fails the request; it is said once, at `error`.
  - **Keys created before the policy.** A key with no expiry gets one year from `api_key_policy_started_at`; the date is stamped onto its `expires_at` the first time it is admitted, so the keys page shows it, and the refusal after it names it. A key with no recorded use counts its inactivity from the same anchor (or from its own creation, when later) — never from an earlier `created_at`, since no use was ever recorded before the policy.
  - **Every face that admits keys** passes the policy source (`apiKeyLifecyclePolicySourceOf(authService)`, a required input beside `userAuthGates`). Every one of them answers the refusal's `403` and code: the runtime dispatcher (the MCP HTTP endpoint among its routes), the REST data API, the settings routes, the storage download routes, the datasource admin routes, the share-link routes, the marketplace install-local routes and the MCP stdio transport. Each relays the refusal by its brand, so every other identity fault at those doors keeps its existing answer.
  - **`OS_CLOUD_API_KEY` is untouched.** It is the runtime's outbound credential to the control plane, never admitted by this seam.
  
  What changes for you:
  
  - **A key created without an expiry now expires.** It used to live until revoked; it now lives 90 days (or the configured default). Pass `expires_at` to choose, and create a new key before it ends.
  - **A signing asking for more than a year is refused** `400 API_KEY_EXPIRY_TOO_LONG`, where it used to be accepted. Ask for the date the message names, or an earlier one.
  - **A key unused for 90 days is refused** `403 API_KEY_INACTIVE`, where it used to be served. It is not revoked; the remedy is a new key.
  - **A key that already existed with no expiry keeps working for one year** from the date the policy took effect on your deployment (`auth.api_key_policy_started_at`), then answers `403 API_KEY_EXPIRED` naming that date. Replace such keys within the year.
  - **A revoked or expired key answers its own code** (`403 API_KEY_REVOKED` / `API_KEY_EXPIRED`) on every face that accepts a key, where it used to answer the generic `401`; and a session cookie sent beside such a key no longer answers for it.
  - **Hosts calling `resolveAuthzContext`, `resolveApiKeyAdmission` or `resolveApiKeyPrincipal` directly** pass `apiKeyLifecycle: apiKeyLifecyclePolicySourceOf(authService)` (or the sixth argument), or an explicit `undefined` where no auth service exists. A caller of `resolveAuthzContext` that wants the located answer re-raises `ApiKeyLifecycleRefusalError` (`isApiKeyLifecycleRefusalError`) the way it re-raises the store outage. Code switching exhaustively over `ApiKeyAdmission['outcome']` handles the new `lifecycle` outcome.
- dd29bbe: feat(metadata-core,metadata-protocol)!: the `sys_metadata` family declares no organization column — `sys_metadata`, `sys_metadata_audit`, `sys_metadata_commit` and `sys_metadata_history` (ADR-0131 D6/D7)
  
  Clause-②: yes (narrowing)
  
  <!-- adr-0087: registered sys-metadata-organization-column-retired, sys-metadata-audit-organization-column-retired, sys-metadata-commit-organization-column-retired, sys-metadata-history-organization-column-retired -->
  
  **BREAKING**, shipped as `minor` under the repo's launch-window convention for breaking changes.
  
  Metadata is the environment's (ADR-0131 D6). The four tables of the metadata family no longer declare `organization_id`, and each sets `systemFields.tenant: false`, so the engine injects none back. The engine refuses an undeclared field, so nothing reads or writes the column any more.
  
  FROM → TO:
  
  - An authored filter, list-view column, report grouping, formula or seed key naming `organization_id` on one of the four tables → delete it; no organization owns a row. The field resolver answers it as an unknown field.
  - `new SysMetadataRepository({ engine, organizationId, orgLabel })` → `new SysMetadataRepository({ engine, orgLabel })`. The `organizationId` option is gone: every repository reads and writes the environment's rows.
  - `DatabaseLoader`'s `organizationId` option (and so `MetadataManager.setDatabaseDriver` / `setDataEngine`'s `organizationId` argument) → accepted and ignored, like `environmentId`: no write stamps it and no read filters on it. Drop the argument.
  - `@objectstack/spec`: the published `ApiError.code` / `ErrorCode` enum widens by `LEGACY_ORGANIZATION_ROWS_UNREADABLE`, registered under `@objectstack/metadata-core`.
  - `isLegacyOrganizationRow(row)` (`@objectstack/metadata-core`) → `readLegacyOrganizationRows(driver, table?)`. The row-value test read a key the engine no longer returns, so it is removed. The new read answers from the physical column, through the table's driver (`engine.getDriverForObject`): id → organization, empty on a migrated or fresh database. A seam that cannot answer is refused (`LegacyOrganizationRowsUnreadable`), never read as "none".
  - An existing database → run `os migrate organization-ownership` (review its plan), then `os migrate organization-ownership --apply --plan-file FILE` with that plan file. The ceremony promotes or reports the legacy organization rows, then drops the physical column. Until it has run, the v18 runtime refuses to start against the database.
  
  The indexes are re-keyed with the column:
  
  - The overlay unique key is (`type`, `name`, `package_id`, `bundle_member`): the declared `idx_sys_metadata_overlay_active` and the runtime partial indexes of the same names. Removing the organization TIGHTENS uniqueness. On a database the ceremony has not cleared, two legacy organizations' rows, or an organization's row and the environment's, can share a key. There the runtime index migration keeps the previous index and names the duplicates (ADR-0120 D4); it never drops a row. `os migrate duplicates` and the boot report group by the same key.
  - `sys_metadata_history` is unique on (`event_seq`) and on (`type`, `name`, `version`). Its other indexes, and those of `sys_metadata_audit` and `sys_metadata_commit`, lose their organization prefix.
  - `idx_sys_metadata_org_type` is gone.
  
  What else changes:
  
  - The boot line `[metadata_org_scoped_unserved]` is gone with the column it read. A database still holding legacy organization rows is refused at boot instead, until the ceremony has run.
  - The package uninstall no longer removes a legacy organization's row of the package's name: no row carries an organization.
  - Who reads the family through the generic data door (`/data/sys_metadata_*`), before → after:
    - `sys_metadata_audit`, `sys_metadata_history`, `sys_metadata_commit`, **under a wall** (`isolated` / `group`): before, the tenant wall filtered each caller to its own organization's rows, and an `organization_admin` read its organization's. With the column gone the wall has nothing to filter on, so without a gate that admin would read every organization's trail, history bodies and commit ranges. After: each requires `studio.access` (`requiredPermissions`, the #22107 precedent). The capability is platform-scoped, so an `organization_admin` holding it by role does not exist, and that admin is refused.
    - The same three, **under `single`**: before, any caller whose grant covered the table (a read wildcard) read it. After: `studio.access` is required there too. A Studio author (the platform admin among them) reads as before; a plain member is refused.
    - Every `/meta` door serving these rows admits `studio.access`: `/meta/:type/:name/history`, `/audit` and `/diff` admit `studio.access` or `manage_metadata`, and `/packages/:id/commits` admits `studio.access` alone; `setup.access` alone is refused at all four. `requiredPermissions` is an AND-gate and cannot name an any-of set, and `setup.access` is held by organization admins, so it could not be the gate. A caller holding only `manage_metadata` therefore still reads the history and audit rows through `/meta`, but not the commit rows, and none of them through the data door.
    - `sys_metadata` stays ungated, before and after: its rows are what `/meta` already serves to every organization.
  - On a database the ceremony has not migrated (which `os serve` refuses, but every `os migrate` boot opens, the ceremony's own among them), the legacy organization rows are still told apart, off the physical column:
    - every read the metadata protocol makes of the family goes through one seam that leaves them out. That covers boot hydration; the `/meta` list, by-name, layered and draft-preview reads; the item lock (`_lock`) the reads report and the save and delete gates enforce; the package-less write and read address; and the package, commit, audit, history and diff reads. Two reads keep them on purpose and read the column themselves: `os migrate meta --stored` reports such a row, and the commit revert refuses a legacy commit by name. The authored hook and action binders leave them out too;
    - the metadata repository's write never resolves to one: before, a save of an address that only a legacy organization's row held rewrote that row in place (measured on the ceremony's template promotion). Now the write targets the environment's row, and with none it creates one, which the re-keyed unique index refuses beside the organization's row until the ceremony settles it;
    - `os migrate meta --stored` reports such a row `skipped` and never re-saves it;
    - `os migrate security-catalog-overlays` neither lists nor deletes it;
    - a commit recorded in a legacy organization's layer is still refused by the revert;
    - the runtime-datasource reads, the packaged permission-set overlay reading, the kernel:ready security-catalog echo, the stored flow-credential move and a `DatabaseLoader` (engine- or driver-backed) leave them out.
  - `SqlDriver.listPhysicalColumns(object, options?)` (new, read-only): a table's physical column names, from the catalog, joining `options.transaction`. `TursoDriver`'s remote face answers it from the remote catalog. Every boot asks whether the family still carries the retired column, and it asks this way, not through `execute()`. So `os migrate plan` keeps its "a plan writes nothing" line on a migrated or fresh database. The legacy rows themselves are read with a raw statement only where the column exists.
  - `GET /forms/:slug` and `POST /forms/:slug/submit` no longer read the Default Organization's legacy layer. Every metadata read is now environment → code. The doors judge each candidate against the environment's view list, which holds one item per package of a view name. So a withdrawal in one package still closes that name's form in every package. On a deployment with no organization this closes more than before, which is the fail-closed direction. A withdrawal saved only at the organization layer is carried onto the environment by the ceremony's `metadata-promotion` step, which the runtime requires before it starts.
  - The protocol's `getMetaItems` drops its undocumented `legacyFormOrganizationId` request key. It was never in the spec's `GetMetaItemsRequest`, and only those doors passed it. A caller that still passes it now gets the environment's list.

### Patch Changes

- Updated dependencies [0d3ea29]
- Updated dependencies [f9b4217]
- Updated dependencies [87d0619]
- Updated dependencies [4e0838d]
- Updated dependencies [584e737]
- Updated dependencies [301eec6]
- Updated dependencies [5547ad4]
- Updated dependencies [0f05907]
- Updated dependencies [086fa46]
- Updated dependencies [b1e9280]
- Updated dependencies [05ab9ef]
- Updated dependencies [1d79556]
- Updated dependencies [07b27b3]
- Updated dependencies [d0c09e4]
- Updated dependencies [1692cd1]
- Updated dependencies [73c7dc4]
- Updated dependencies [8693110]
- Updated dependencies [ad5a7d7]
- Updated dependencies [dd29bbe]
- Updated dependencies [dd29bbe]
- Updated dependencies [6f21216]
- Updated dependencies [2372e0a]
- Updated dependencies [5afa1e0]
- Updated dependencies [56b2612]
- Updated dependencies [1418de4]
- Updated dependencies [7a96bf8]
- Updated dependencies [daafae6]
- Updated dependencies [5fd2c76]
- Updated dependencies [be48c5e]
- Updated dependencies [57994c3]
- Updated dependencies [23e689d]
- Updated dependencies [bc0538a]
- Updated dependencies [d176b0a]
- Updated dependencies [c5dd7fc]
- Updated dependencies [c2bb302]
- Updated dependencies [4feb2d0]
- Updated dependencies [1ac24f2]
- Updated dependencies [c7dd48a]
- Updated dependencies [462dff3]
- Updated dependencies [8044f4d]
- Updated dependencies [c03077e]
- Updated dependencies [f77ba41]
- Updated dependencies [53646fc]
- Updated dependencies [069fd40]
- Updated dependencies [941c78a]
  - @objectstack/spec@18.0.0-next.2
  - @objectstack/core@18.0.0-next.2
  - @objectstack/metadata-core@18.0.0-next.2
  - @objectstack/driver-sql@18.0.0-next.2
  - @objectstack/driver-turso@18.0.0-next.2
  - @objectstack/driver-mongodb@18.0.0-next.2
  - @objectstack/driver-sqlite-wasm@18.0.0-next.2
  - @objectstack/driver-memory@18.0.0-next.2
  - @objectstack/types@18.0.0-next.2

## 18.0.0-next.1

### Minor Changes

- 08b38cb: fix(services)!: the datasource admin, share-link, webhook redeliver and storage families refuse a session the ADR-0069 authentication policy holds
  
  Clause-②: no (narrowing) — a session ADR-0069 holds out of protected resources is refused by families that answered it; core's existing exports only, no published schema or export moves.
  
  <!-- adr-0087: not-required (no-migration-prescription) A runtime authentication narrowing at four families of routes mounted directly on the host server, not a metadata change. No spec key, export, option, config field, response field or stored shape is removed, renamed or re-shaped, and a session the policy does not hold receives the same answers as before, so there is no tombstone and nothing for `objectstack migrate meta` to rewrite. What narrows is which sessions these families serve: a session whose user carries the ADR-0069 posture (an expired password, or enforced MFA not yet enrolled) is now refused with the gate's 403 before any of the family's logic runs. The other categories are closed on facts: the packages publish (not unpublished); no ADR-0087 id covers these routes and this diff adds none (not registered / already-registered); and no published interface or type changes (not runtime-interface-only / type-surface-only). -->
  
  **BREAKING** (an accept-set narrowing), shipped as `minor` under the launch-window convention for breaking changes.
  
  ADR-0069 holds a signed-in user out of every protected resource while their password has expired or while enforced MFA is not yet enrolled, until they remediate. REST and the runtime dispatcher already refuse such a session. Four families of routes mounted straight on the host server never asked, so they served it as an ordinary signed-in caller:
  
  - **`@objectstack/service-datasource`**: the datasource admin family (`registerDatasourceAdminRoutes`). Its door now asks the shared decision (`evaluateAuthGate`, `@objectstack/core`) about the session it already reads, before the anonymous floor and the capability check.
  - **`@objectstack/plugin-sharing`**: the share-link family (`registerShareLinkRoutes`). Every route, the two capability-token routes included, is now mounted through one door that refuses a context carrying `authGate`. `SharingServicePlugin`'s resolver now puts the session's posture on that context, as REST does.
  - **`@objectstack/plugin-webhooks`**: the redeliver door (`WebhookOutboxPlugin`), on both of its faces: the route the plugin mounts, and the `webhooks` service's `handleRedeliver`.
  - **`@objectstack/service-storage`**: the storage family, the two capability-token raw-transfer routes included. Every route is now mounted through one door. The posture is bound where every other storage gate is bound, so both the plugin's own mount and the host door `mountStorageRoutes` carry it. When a gate feature is active, the door reads the session and refuses a held one. When the gate is active but the session cannot be read, the door answers the declared `503` (`SERVICE_UNAVAILABLE`), as REST does. A direct call of `registerStorageRoutes` mounts the family exactly as before, because like the other storage gates this one is bound by the package's composition. No exported declaration changes.
  
  - **Refused now:** a held session gets `403` with the gate's own `code` (`PASSWORD_EXPIRED` or `MFA_REQUIRED`) and `message`, in each family's declared error envelope, before the family does anything else. This is the answer REST gives the same session.
  - **Unchanged:** a session the policy does not hold is served exactly as before, and an API-key caller is unaffected because it has no session to hold. A CORS preflight is answered as before.
  
  What changes for you. A user the policy holds must remediate (change the password, or enroll an authenticator) before these routes answer them, as on every other protected route. If you mount the storage routes through `mountStorageRoutes`, the gate is bound from the kernel's `auth` service with nothing to configure. If you mount `registerShareLinkRoutes` yourself with your own `contextFromRequest`, set `authGate` on the context it returns for a held session; the door refuses on that field.

### Patch Changes

- Updated dependencies [dac99c2]
- Updated dependencies [66949b7]
- Updated dependencies [7958bdf]
- Updated dependencies [87e902d]
- Updated dependencies [777eed2]
- Updated dependencies [ed03834]
- Updated dependencies [5f37d36]
- Updated dependencies [1912af4]
- Updated dependencies [76815b9]
- Updated dependencies [4d1e4a8]
- Updated dependencies [4cc3ff9]
- Updated dependencies [c056979]
- Updated dependencies [4f68ba1]
- Updated dependencies [107853c]
- Updated dependencies [543b33d]
- Updated dependencies [b529a5c]
- Updated dependencies [1623faf]
- Updated dependencies [b4d573a]
- Updated dependencies [3c1a046]
- Updated dependencies [37510aa]
- Updated dependencies [c857a93]
- Updated dependencies [345d1be]
- Updated dependencies [430e5f5]
- Updated dependencies [14a13bc]
- Updated dependencies [ca0bdbc]
- Updated dependencies [572ecfb]
- Updated dependencies [707b3cd]
- Updated dependencies [6673c80]
- Updated dependencies [5e725b8]
- Updated dependencies [eeb95f7]
- Updated dependencies [d89f491]
- Updated dependencies [dc39326]
- Updated dependencies [775ed65]
- Updated dependencies [e4ec6ec]
- Updated dependencies [325a92e]
  - @objectstack/spec@18.0.0-next.1
  - @objectstack/core@18.0.0-next.1
  - @objectstack/types@18.0.0-next.1
  - @objectstack/metadata-core@18.0.0-next.1
  - @objectstack/driver-memory@18.0.0-next.1
  - @objectstack/driver-mongodb@18.0.0-next.1
  - @objectstack/driver-sql@18.0.0-next.1
  - @objectstack/driver-sqlite-wasm@18.0.0-next.1
  - @objectstack/driver-turso@18.0.0-next.1

## 18.0.0-next.0

### Minor Changes

- 8532783: feat(service-datasource,metadata-core)!: the datasource-admin plugin reads the environment's stored `datasource` rows only; a legacy organization-scoped row is neither loaded at boot nor served (ADR-0131 D6)
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (already-registered metadata-read-organization-scope-retired) That entry retires every metadata read of a row stored organization-scoped, the boot hydration included, and states that such a row is served by no read and loaded by no boot. This changeset carries the same rule to the datasource-admin plugin's own reads of sys_metadata: no key, export or stored shape is removed, renamed or re-shaped, and nothing is rewritten. -->
  
  **BREAKING (narrowing).** Graded `minor` on the v18 prerelease line, as the read narrowing it completes.
  
  **What changes.** `DatasourceAdminServicePlugin` reads stored `datasource` rows in five places — the boot restore (`restoreRuntimeDatasources`), the by-name read behind cluster convergence and the `/meta` door's datasource projection, and the existence probes behind its own create, update and remove. Each now reads the environment's rows only, judged by the same row-value test the metadata reads apply. A row stored organization-scoped by an earlier release:
  
  - is no longer registered at boot, so the datasource-admin door and the metadata read door no longer serve it, and no live pool is opened from it;
  - is never updated or deleted by an admin create, update or remove under its name — those write and remove an environment row of their own;
  - stays at rest, and the boot report `[metadata_org_scoped_unserved]` keeps naming it. Nothing is deleted or rewritten; the v18 migration ceremony (`os migrate`, ADR-0131 D10) carries it.
  
  **What moves for consumers.**
  
  | From | To |
  |:--|:--|
  | a legacy organization-scoped runtime datasource a deployment relied on | re-create it through the datasource-admin door or save it through the `/meta` door to make it environment-wide now, or wait for the v18 migration ceremony |
  
  `@objectstack/metadata-core` exports `isLegacyOrganizationRow`, the one row-value test for such a row; `@objectstack/objectql`'s authored hook and action binders now read it from there, with no change in what they bind.

### Patch Changes

- 8a399b2: The datasource admin door and the metadata door agree on a runtime datasource: a datasource saved through `/api/v1/meta/datasource/:name` is listed and editable through `/api/v1/datasources` in the same boot and after a restart, and one created through the admin door can be edited and removed through the metadata door (#21923)
  
  Clause-②: no
  
  `DatasourceSchema.origin` publishes `runtime` as "created via the Studio wizard, persisted in the runtime metadata store, environment-scoped, editable", and says `origin` is never accepted from client input. Three things broke that for a datasource the metadata door wrote, or one the admin door wrote:
  
  - **The admin door read `origin` from the record.** It served `origin ?? 'code'`, so after a restart a datasource saved through the metadata door (whose body carries no `origin`, or asserts `origin: 'code'`) was served as code-defined, and `PATCH /api/v1/datasources/:name` answered `400 DATASOURCE_ADMIN_ERROR` ("… is code-defined and cannot be edited at runtime."). It now serves `code` only for a name the host registers from code (the host's code-datasource set, the one the boot restore and the metadata door's refusal read), and `runtime` for every other name, whatever the record says. Boot pool rehydration follows the served origin, so such a datasource also gets its live pool after a restart.
  - **A metadata-door write never reached the admin door until a restart.** The metadata door persisted the row but never registered it where the admin door lists, so in the same boot `GET /api/v1/datasources` omitted it and `PATCH` answered "not found". The datasource-admin plugin now registers the protocol's awaited `datasource` mutation projector: after a metadata-door save, publish, revert, rollback or delete, the admin door's registry follows the stored row and the live pool converges on it (opened on a create, rebuilt on a connectivity change, evicted on a delete) before the metadata door answers. A write under a name the host defines in code changes nothing here, so the metadata door's `DELETE` of a leftover row under such a name still leaves the code definition served.
  - **An admin-created row could not be edited or removed through the metadata door.** The admin door stored its `sys_metadata` row with no `checksum`, the column the metadata door's optimistic lock compares, so `PUT` and `DELETE /api/v1/meta/datasource/:name` answered `409 METADATA_CONFLICT` for every admin-created datasource. The admin door now stamps the checksum the metadata door's repository stamps (`hashSpec` from `@objectstack/metadata-core`, which becomes a runtime dependency of this package). A row stored before this release has no checksum until the admin door next writes it: editing that datasource through the admin door once makes it editable through the metadata door.
  
  Cluster convergence (a peer replica's signal after an admin-door write) decides "code" from the same set, so a stored row under a code-defined name never opens a pool there, and every other stored row is pooled as runtime.
  
  **Unchanged.** A code-defined datasource stays read-only through both doors: the admin door's `PATCH` and `DELETE` still answer `400 DATASOURCE_ADMIN_ERROR`, and the metadata door's still answer `403 NOT_OVERRIDABLE`. A host that composes no code-datasource producer (neither `AppPlugin` nor `DefaultDatasourcePlugin`) registers no set, and the admin door then serves every datasource as runtime, as its boot restore already treats every stored row.
- 4f4c4ed: fix(auth,services): the remaining in-process session reads no longer renew a browser session behind its cookie (#22258)
  
  **What was wrong.** better-auth's `getSession` renews a session older than `session.updateAge`: it moves `sys_session.expires_at` to `now + expiresIn` and stages the renewed session cookie on that call's own response. Nine doors in these packages read the session in-process (`auth.api.getSession({ headers })`) and answer with their own response, so the renewal landed in the database and its cookie was discarded. The browser kept its old cookie, which then expired before the session: a dead cookie beside a live bearer, after which every cookie-only path saw a signed-out user. The doors: `POST /api/v1/auth/admin/oauth2/toggle-disabled`, every `/api/v1/auth/admin/*` mount behind the shared platform-admin gate, `POST /api/v1/auth/admin/unlock-user` and `POST /api/v1/auth/admin/has-permission` (`@objectstack/plugin-auth`); `POST /api/v1/webhooks/redeliver`; the storage upload and download doors (`/api/v1/storage/*`); the share-link management routes (`/api/v1/share-links`); the settings routes (`/api/settings`); and the datasource-admin routes (`/api/v1/datasources/*`).
  
  **The rule now** is the one the REST, dispatcher, current-user and cloud-connection doors already follow. Each of these reads goes through `inProcessSessionReadInput(headers)` from `@objectstack/types`:
  
  - **A request carrying a session cookie** (a browser, including a console that sends its cookie beside its bearer) reads with `query.disableRefresh`. The session renews only through `GET /api/v1/auth/get-session`, which re-issues the cookie with `Max-Age = expiresIn`, so cookie and session expire together.
  - **A bearer-only request** (`@objectstack/client` outside a browser, the `os` CLI) is unchanged: a read past `updateAge` still renews the session, and no cookie is set on a response to a request that sent none.
  
  **Upgrading.** Nothing to change. `@objectstack/plugin-webhooks` now depends on `@objectstack/types` directly; it already reached it through `@objectstack/core`.
- 6a6a4d3: fix: a refused on-demand schema sync (`syncObjectSchema`) is logged at `error`, naming what was not created and how to fix it (#22985)
  
  Three places create an object's storage after the boot's own schema sync has run. When the driver refused that DDL, each of them logged a `warn` and carried on, so the deployment looked healthy while a table did not exist. Each now logs one `error` line that says what was not created, that nothing else will look wrong, and what fixes it. The driver's refusal is kept out of the line itself. Nothing else changes: the boot, the connect and the publish still complete as before.
  
  - **`@objectstack/service-messaging`**: boot-time provisioning of the eight notification tables. A refused table logs `[messaging] could not provision <table> storage — its storage was NOT created. …` at `error`, once per table per boot, with the refusal in the record's meta. The fix it names: resolve the refusal, then restart or run `os migrate apply`. This used to be a `warn`. Under `skipSchemaSync` / `OS_SKIP_SCHEMA_SYNC=1` the provisioning still issues no DDL, so this line cannot appear.
  - **`@objectstack/service-datasource`**: connecting a declared datasource re-runs the schema sync of every object bound to it. A refused object logs `datasource '<name>': object '<object>' has NO working storage here — …` at `error`, once per object per connect, with the refusal in meta. On a logger that has no `error`, the same line is logged at `warn`. The fix it names: resolve the refusal, then restart. This used to be a `warn` reading `syncObjectSchema('<object>') failed`.
  - **`@objectstack/metadata-protocol`**: publishing an object whose storage sync is refused logs `[Protocol] object '<name>' was published but its storage was NOT created or altered — …` with `console.error`. The driver's refusal is the second argument. The fix it names: resolve the refusal, then publish the object again or restart. The publish still answers success. This replaces the `console.warn` line `[Protocol] table sync failed for object '<name>': …`, so a log search for that text now finds nothing.
- Updated dependencies [317cddd]
- Updated dependencies [fec87e7]
- Updated dependencies [c28f317]
- Updated dependencies [2e10c9a]
- Updated dependencies [67b669e]
- Updated dependencies [0253192]
- Updated dependencies [bfc15d2]
- Updated dependencies [2ff0825]
- Updated dependencies [7aa8d51]
- Updated dependencies [95a8435]
- Updated dependencies [9e9e6f9]
- Updated dependencies [60bcfe7]
- Updated dependencies [d112087]
- Updated dependencies [4806b18]
- Updated dependencies [1802315]
- Updated dependencies [06cc45d]
- Updated dependencies [7de0265]
- Updated dependencies [7895671]
- Updated dependencies [b389e43]
- Updated dependencies [c8b062f]
- Updated dependencies [117d34d]
- Updated dependencies [6729e10]
- Updated dependencies [1920cf3]
- Updated dependencies [41d0d40]
- Updated dependencies [c52bfb4]
- Updated dependencies [c7d6037]
- Updated dependencies [72b26ed]
- Updated dependencies [2d21b9c]
- Updated dependencies [f66fdc7]
- Updated dependencies [9fdb127]
- Updated dependencies [615c696]
- Updated dependencies [968acc8]
- Updated dependencies [111ffff]
- Updated dependencies [12b9daf]
- Updated dependencies [d85615d]
- Updated dependencies [6a06e3b]
- Updated dependencies [0e9e7b7]
- Updated dependencies [0af4f66]
- Updated dependencies [9a0401f]
- Updated dependencies [9c93ce6]
- Updated dependencies [ac9f8bd]
- Updated dependencies [04e776b]
- Updated dependencies [a7df552]
- Updated dependencies [2f70c22]
- Updated dependencies [78f841b]
- Updated dependencies [c565813]
- Updated dependencies [d5a14dd]
- Updated dependencies [93125ae]
- Updated dependencies [56c8844]
- Updated dependencies [5cfd866]
- Updated dependencies [d4680d2]
- Updated dependencies [cdeabec]
- Updated dependencies [d7c5c33]
- Updated dependencies [a87d8be]
- Updated dependencies [15ec50e]
- Updated dependencies [db4c45b]
- Updated dependencies [51290bc]
- Updated dependencies [ad381fd]
- Updated dependencies [2b61f2d]
- Updated dependencies [8f2e808]
- Updated dependencies [3b49318]
- Updated dependencies [4e9fe9f]
- Updated dependencies [9ad3d24]
- Updated dependencies [326a90a]
- Updated dependencies [9fe7448]
- Updated dependencies [2e11d90]
- Updated dependencies [4578c56]
- Updated dependencies [c512c25]
- Updated dependencies [215e662]
- Updated dependencies [3d886ee]
- Updated dependencies [f4069c5]
- Updated dependencies [d8d0711]
- Updated dependencies [a45d5d8]
- Updated dependencies [f6e1d49]
- Updated dependencies [e9a1f5c]
- Updated dependencies [40a6ee5]
- Updated dependencies [5910b5e]
- Updated dependencies [7098aca]
- Updated dependencies [97610a5]
- Updated dependencies [081e6a0]
- Updated dependencies [1884948]
- Updated dependencies [3089848]
- Updated dependencies [e23eccb]
- Updated dependencies [ac8f2c5]
- Updated dependencies [db9cf80]
- Updated dependencies [e75dced]
- Updated dependencies [9af0005]
- Updated dependencies [9af0005]
- Updated dependencies [440bed6]
- Updated dependencies [b2549a8]
- Updated dependencies [ee8751d]
- Updated dependencies [96e4be4]
- Updated dependencies [35ef501]
- Updated dependencies [faf6348]
- Updated dependencies [557ae7c]
- Updated dependencies [6a3fe25]
- Updated dependencies [7731d70]
- Updated dependencies [3073b72]
- Updated dependencies [c76edeb]
- Updated dependencies [5b12503]
- Updated dependencies [514bf3c]
- Updated dependencies [20e7d52]
- Updated dependencies [b3a3634]
- Updated dependencies [3e72f93]
- Updated dependencies [86f53a4]
- Updated dependencies [f89b5f5]
- Updated dependencies [d25b187]
- Updated dependencies [0e00d36]
- Updated dependencies [d748ae8]
- Updated dependencies [dab6bf4]
- Updated dependencies [ed1de8c]
- Updated dependencies [a00cf99]
- Updated dependencies [5fb1746]
- Updated dependencies [29a163f]
- Updated dependencies [e223152]
- Updated dependencies [9f5eca5]
- Updated dependencies [9963322]
- Updated dependencies [b27b894]
- Updated dependencies [874a38d]
- Updated dependencies [02d9f69]
- Updated dependencies [f53f14b]
- Updated dependencies [a800912]
- Updated dependencies [d973c34]
- Updated dependencies [156ddfa]
- Updated dependencies [5081090]
- Updated dependencies [b6eb25f]
- Updated dependencies [165587e]
- Updated dependencies [e04759d]
- Updated dependencies [ea9fd99]
- Updated dependencies [b32ee3e]
- Updated dependencies [91f46d0]
- Updated dependencies [e5899a6]
- Updated dependencies [d7b26df]
- Updated dependencies [490cb6d]
- Updated dependencies [e865300]
- Updated dependencies [ec7c7e0]
- Updated dependencies [ec7c7e0]
- Updated dependencies [c74d843]
- Updated dependencies [6d5191e]
- Updated dependencies [85edd61]
- Updated dependencies [e84aeb3]
- Updated dependencies [322ff1e]
- Updated dependencies [7b0a9c9]
- Updated dependencies [5fc57b3]
- Updated dependencies [fe58bbc]
- Updated dependencies [c4e7fa5]
- Updated dependencies [581ca7d]
- Updated dependencies [3f0b6f2]
- Updated dependencies [b7cd1af]
- Updated dependencies [9814035]
- Updated dependencies [55382dc]
- Updated dependencies [b1d701b]
- Updated dependencies [efcbac7]
- Updated dependencies [51f36e7]
- Updated dependencies [20028df]
- Updated dependencies [69d4218]
- Updated dependencies [5ce6773]
- Updated dependencies [8532783]
- Updated dependencies [9432bac]
- Updated dependencies [3f69471]
- Updated dependencies [8bc7836]
- Updated dependencies [e5687cb]
- Updated dependencies [1e62f71]
- Updated dependencies [ec7f7f8]
- Updated dependencies [038d4c9]
- Updated dependencies [5677add]
- Updated dependencies [147a0d1]
- Updated dependencies [1959aac]
- Updated dependencies [e1deaef]
- Updated dependencies [1badd31]
- Updated dependencies [58f5c90]
- Updated dependencies [55828c5]
- Updated dependencies [7856110]
- Updated dependencies [9b37edb]
- Updated dependencies [a22e67b]
- Updated dependencies [62ce45d]
- Updated dependencies [c5b43b6]
- Updated dependencies [39e93ef]
- Updated dependencies [02bec6c]
- Updated dependencies [719183f]
- Updated dependencies [8464380]
- Updated dependencies [8c10776]
- Updated dependencies [252a582]
- Updated dependencies [f931e76]
- Updated dependencies [e5f9f01]
- Updated dependencies [ef1fcb2]
- Updated dependencies [ace0a53]
- Updated dependencies [de70e97]
- Updated dependencies [74c4b34]
- Updated dependencies [e040b8c]
- Updated dependencies [f451a59]
- Updated dependencies [ba95607]
- Updated dependencies [b53b949]
- Updated dependencies [ea9fd99]
- Updated dependencies [1e44436]
- Updated dependencies [2acff87]
- Updated dependencies [299a2c6]
- Updated dependencies [e23eccb]
- Updated dependencies [bf492c8]
- Updated dependencies [c7a3234]
  - @objectstack/spec@18.0.0-next.0
  - @objectstack/core@18.0.0-next.0
  - @objectstack/driver-sql@18.0.0-next.0
  - @objectstack/metadata-core@18.0.0-next.0
  - @objectstack/types@18.0.0-next.0
  - @objectstack/driver-turso@18.0.0-next.0
  - @objectstack/driver-memory@18.0.0-next.0
  - @objectstack/driver-mongodb@18.0.0-next.0
  - @objectstack/driver-sqlite-wasm@18.0.0-next.0

## 17.7.0

### Minor Changes

- 07e933b: fix(service-datasource)!: "Import as Object" saves the imported federated object through the metadata door's own save, so it is durable and reads from its remote table; federated validation stops reporting the platform's injected anchors as missing remote columns (#21788)
  
  **BREAKING** — the import route now answers `400` to some re-imports that used to answer `201`.
  
  Clause-②: no (narrowing)
  
  - **The import was neither durable nor mapped.** `POST /api/v1/datasources/:name/external/tables/:remote/import` held the generated object in the metadata service's memory only. No `sys_metadata` row was written, the object's storage was not synced, and the driver was never told the object's remote table. An object imported under a name that differs from its remote table answered `201` and then `500 DATABASE_ERROR` (`no such table: <name>`) on its first read. Every import was gone after a restart (`404 OBJECT_NOT_FOUND`).
  - **It now saves like `PUT /api/v1/meta/object/:name`.** The import calls `saveMetaItem` on the `protocol` service with the request that door sends for an `object`. The object becomes a `sys_metadata` row the next boot binds, it is written through to the engine registry, and it is mapped onto its `external.remoteName` table. An import under a different name and one under the remote table's own name both serve the remote rows, before and after a restart. The save door is looked up when an import runs. A deployment with no metadata save door still refuses the import with "requires a writable metadata store", before any remote introspection.
  - **What narrows.** The metadata door's refusals now apply to the import, and the route relays each one as `400 EXTERNAL_IMPORT_ERROR` with the door's message. A re-import that would drop a field the stored object already has, or change its type, is refused as a destructive change. It used to answer `201` with an in-memory overwrite that a restart discarded. An import whose `name` collides with an object the metadata door will not overwrite is refused the same way. The route's request and response shapes are unchanged.
  - **If a re-import or a name is refused:** import the table again under a new `name`. To change an object you already imported, save its new definition through `PUT /api/v1/meta/object/:name?force=true`, which accepts the destructive change on purpose. Re-submitting the import with `?force=true` does not help, because the import route reads no `force`.
  - **Federated validation compares only what the remote owns.** A stored federated object is read back with the anchors the platform injects without storage (`organization_id`, `created_by`, `updated_by`, `owner_id`, `owning_business_unit_id`). The boot validation gate and `POST …/external/validate` reported each of them as a `missing_column` at error severity. So once a datasource with the default `external.validation.onMismatch: 'fail'` held such an object, it refused to boot. Validation now skips the columns `unprovisionedInjectedColumns` names. This closes the boot abort for objects saved through `PUT /api/v1/meta/object/:name`, not only for imports. A declared column the remote lacks is still a `missing_column` at error severity, and `fail` still aborts on it.
  
  <!-- adr-0087: not-required (no-migration-prescription) a runtime refusal on one REST route: the external-table import now relays the metadata door's own save refusals (a destructive re-import, a name that door will not overwrite) as 400 where it answered 201 with an in-memory write no restart kept. No authorable metadata key, spelling, export, config field or stored shape moves: no schema changes, no sys_metadata row is read or rewritten, and which table or name an operator meant to re-import is not something a ledger entry can rewrite. The validation half refuses less, not more. The other categories are closed on facts: @objectstack/service-datasource publishes (not unpublished); no ADR-0087 id covers this route (not already-registered); and the change is a runtime verdict, not a declaration (not runtime-interface-only or type-surface-only). -->
- bc7747c: fix(service-datasource)!: on `objectstack start`, external validation and the boot gate compare every federated object
  
  **BREAKING (narrowing)** — on `objectstack start` a deployment with real schema drift on a
  federated object can now refuse to boot, as its `external.validation.onMismatch` setting
  declares.
  
  The federation service (`ExternalDatasourceServicePlugin`) read the `metadata` service once,
  in its `init()`, and kept the answer. `objectstack start` composes no metadata plugin: its
  `metadata` service is the kernel's in-memory fallback, which the kernel registers after every
  plugin's `init()`, just before the start phase. So on `start` the federation service kept "no
  metadata service" for the life of the process, and every read behind it answered as if the
  deployment declared nothing. It now asks for the `metadata` service each time it reads it, so
  `start` sees what `objectstack dev` always saw.
  
  | on `objectstack start` | before | now |
  | --- | --- | --- |
  | the boot gate (ADR-0015 §5.2) | logged "all federated objects match their remote schema" with `objects: 0`, having compared nothing, so no `onMismatch` policy ever applied | compares every federated object and applies each datasource's `onMismatch` to every measured mismatch |
  | `POST /api/v1/datasources/:name/external/validate` | `ok: true` with no rows | one row per federated object bound to the datasource, with its diffs |
  | `POST /api/v1/datasources/:name/external/refresh-catalog` | answered the snapshot, never stored it | also stores it as the datasource's `external_catalog` record |
  | `GET /api/v1/datasources/:name/external/tables` | ignored the datasource's `external.allowedSchemas` | leaves out a table whose schema is outside them |
  | draft and import names | never resolved a package namespace: drafts were unprefixed, and an import's explicit `name` was never held to the ADR-0028 prefix rule | resolve the namespace of the datasource's package when the datasource carries package provenance; an import whose explicit `name` lacks that prefix is refused `400 EXTERNAL_IMPORT_ERROR` |
  
  **What to do if a `start` deployment now refuses to boot.** Under `onMismatch: 'fail'` (the
  default) the boot stops with `ExternalSchemaMismatchError`, naming the object, the datasource
  and each drifted column. Either fix the drift (align the object's fields, its
  `external.columnMap` or `external.ignoreColumns`, or the remote table) or set
  `external.validation.onMismatch: 'warn'` on that datasource, which boots and logs the drift
  instead. To see the drift before deploying, call
  `POST /api/v1/datasources/:name/external/validate` on `objectstack dev`, which already
  compared. A remote that cannot be reached still never stops the boot. An import refused for
  its name takes a `name` carrying the datasource package's namespace prefix.
  
  **Unchanged.** `objectstack dev`, and every composition that registers a metadata plugin before
  the federation service, answers exactly as before: measured on the showcase, every federation
  door and the boot gate gave the same answers before and after. What validation judges, what
  each `onMismatch` value does, and the boot gate's skip for a datasource that sets
  `external.validation.checkOnBoot: false` are unchanged.
  
  Clause-②: no (narrowing)
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable key, spelling, export, config field or stored shape is removed or renamed, and no stored row is read or rewritten: on a composition with no metadata plugin the federation service now reads the metadata service it always declared it reads, so the boot gate and the federation doors judge the objects and datasources the deployment already declares. The handling above is an operator choice between two settings that already exist, not a FROM to TO mapping that objectstack migrate meta could apply. The other categories are closed on facts: the package publishes (not unpublished); no ADR-0087 id covers when a plugin resolves a service (not registered / already-registered); and the change is runtime behaviour, not a declaration (not runtime-interface-only / type-surface-only). -->
- 76fec88: Platform plumbing in these four packages now passes the explicit system opt-in (`{ isSystem: true }`) on its data-engine calls. Until now it reached the engine with no principal and no opt-in, and the security middleware let that through only because of its principal-less hand-off.
  
  Clause-②: yes (widening)
  
  - **Why `yes (widening)`:** two exported option types gain an optional `context` that an adapter must forward as-is. They are `SettingsEngine.find` / `.insert` (`@objectstack/service-settings`) and `SecretStoreEngineLike.delete` (`@objectstack/service-datasource`), so both packages take a `minor`. An implementation written against the old types still type-checks, and nothing accepted or refused at any door changes.
  - **service-settings:** `SettingsService` reads and writes its own `sys_setting` rows under the opt-in: `loadRows`, plus the existence probe and insert in `upsertRow` (the update already used it). The `sys_setting_audit` writer does too.
  - **service-datasource:** the `sys_metadata` helpers behind runtime datasources use the opt-in. They cover boot restore, cluster convergence, and persist and delete behind the admin doors. So do the `sys_secret` binder's `bind`, `unbind` and `resolve`.
  - **plugin-webhooks:** the auto-enqueuer's subscription refresh and the redeliver guard's subscription lookup use the opt-in.
  - **service-messaging:** two paths use the opt-in. One is the dispatcher's claim path: `claim`, `claimDigest` and the visibility-timeout reap on both outboxes. The other is the emit fan-out: the `sys_notification` row, the recipient's address and locale reads, the preference reads, the inbox row and the delivered receipt.
  - **A user reference that names no user is still refused.** The engine skips its dangling-reference check for an `isSystem` write, so each producer that writes a user reference checks it first. The checked references are the `actor_id` of `sys_notification`, `sys_inbox_message` and `sys_setting_audit`, and the `user_id` of a user-scope `sys_setting` row. An unknown id is refused with the engine's own answer: `VALIDATION_FAILED`, one `reference_not_found` finding, and the same message. A write that names no user is unchanged.
  - What each call reads and writes is otherwise unchanged. None of the gates the middleware runs before its hand-off applies to these objects.
  - ⛔ No new export on any package entry, and no new elevation API.
- 753e7a1: fix(service-datasource,runtime,metadata-protocol)!: a stored datasource row no longer displaces a code-defined datasource at boot, and the metadata door refuses edits to the host's `default` (#21922, #21944)
  
  Clause-②: no (narrowing)
  
  A code-defined datasource (one the installed artifact declares in `*.datasource.ts`, or the host's own `default`) is read-only: `DatasourceSchema.origin` publishes it as "GitOps-owned, read-only in the UI", and the datasource-admin service states "code wins on collision". The boot restore broke both. It registered every stored `datasource` row in `sys_metadata` over whatever the runtime had registered from code, so after a restart a row left under a code-defined name was served by the admin door, editable there when it carried `origin: 'runtime'`, and handed to pool rehydration. A stored `default` row opened a second live pool named `default` on the row's own connection. The metadata door also still saved edits to `default`, the one code-defined datasource no package declares.
  
  The runtime now keeps one in-memory set of the datasource names it registers from code, on the kernel service `code-datasource-names`: `AppPlugin` adds the datasources the artifact declares and `DefaultDatasourcePlugin` adds `default`, both in `init()`, so the set is complete before any `start()` runs. The boot restore skips a stored row under a name in that set, and the metadata door's code-datasource check reads the same set.
  
  **BREAKING — what moves for consumers.**
  
  - After a restart over a stored row under a code-defined datasource's name, `GET /api/v1/datasources` serves the code definition (`origin: code`) instead of the row, and `PATCH /api/v1/datasources/:name` answers `400 DATASOURCE_ADMIN_ERROR` ("… is code-defined and cannot be edited at runtime.") where it answered 200 for a row that carried `origin: 'runtime'`.
  - No live pool is opened from such a row at boot.
  - `PUT /api/v1/meta/datasource/default` answered 200 and now answers `403 NOT_OVERRIDABLE`. `DELETE /api/v1/meta/datasource/default` with no stored row answered 200 and now answers the same `403`. The refusal's remedy names the host's database configuration (the database URL the server starts with), which is what defines `default`; every other code-defined datasource's refusal still names its `*.datasource.ts` source.
  - The skipped row is kept, and the boot logs one warning naming it.
  
  **Remedy.**
  
  - To change a code-defined datasource, change its code definition and redeploy: its `*.datasource.ts` source, or the host's database configuration for `default`.
  - A row the boot warning names is removable, and removing it is the repair: `DELETE /api/v1/meta/datasource/:name` answers 200 and deletes it.
  
  **Unchanged.** A runtime datasource with no code twin restores, saves and deletes through both doors as before. A host that composes neither `AppPlugin` nor `DefaultDatasourcePlugin` registers no set, and its stored rows restore as before. While a stored row exists under a code-defined name, `GET /api/v1/meta/datasource/:name` still serves that row (the metadata door reads its stored overlay first); after the `DELETE` above it serves the code definition, in the same boot.
  
  <!-- adr-0087: not-required (no-migration-prescription) a boot-restore verdict and a metadata-door verdict on datasources the host registers from code, which the published contract already calls read-only: no authorable key, spelling, export or stored shape moves, and no stored row is rewritten, converted or dropped. A row an earlier runtime write left under a code-defined name stays in sys_metadata and is removed by the operator with the metadata door's own DELETE; which stored edit an operator meant to keep is not something a ledger entry can rewrite. The other categories are closed on facts: every bumped package publishes (not unpublished); no ADR-0087 id covers this restore or this door (not already-registered); and the change is a verdict, not a declaration (not runtime-interface-only or type-surface-only). -->

### Patch Changes

- f9bcd08: Datasource and approval refusals, warnings, field help and generated-draft comments no longer cite tracker numbers; each one states the decision behind it in words
  
  Clause-②: no
  
  Some strings these two packages show to operators, administrators and flow authors pointed at an issue-tracker number for the reason behind them. The number goes; where the sentence did not already say what was decided, it now does.
  
  - `@objectstack/service-datasource`: the credential-migration refusal says an unbindable key is either an alias spelling from before inline credentials were refused at publish, which no connection builder reads, or turso's `encryptionKey`, which has no secret slot of its own because the one slot carries the `authToken`; the remote-primary-key comment in a generated object draft says a driver's introspection can report only the first column of a composite key, so the list is a lower bound.
  - `@objectstack/plugin-approvals`: the `queue` approver warning says the platform has no ownership queue to expand the type from, that the type is no longer offered for authoring, and to route the step to a team, department or position instead; the live-record warnings say approvers are being resolved against the trigger snapshot instead of the live record they are normally resolved from; the recall refusal's log line names the admin override; the `sys_approval_action` `via_override` help (in every shipped locale) says a platform or organization admin may act on any pending request, so that one nobody in its slate can decide never stays stuck; the cross-organization team, team-member and manager warnings, the expanded-to-nobody warning, the revise-window refusal, the `attachments` help and the `sys_approval_delegation` description drop their citations.
  
  Text only: no status, error code, field, route or control flow moves. A client or log filter that matches the old text (for example a tracker-number suffix) needs the new spelling.
- 57cc695: feat(spec): `CryptoContext` gains a required `scope` discriminant, and `LocalCryptoProvider` binds it into a delimiter-safe, versioned AAD (ADR-0128 D1–D3, #21326 stage 1)
  
  Clause-②: yes
  
  **BREAKING** for `ICryptoProvider` implementers and for every direct caller of
  `encrypt`, `decrypt` or `rotateKey`: `CryptoContext.scope` is required, so a
  context literal without it stops compiling (`TS2741`), and the compiler names the
  missing member. `LocalCryptoProvider` also refuses such a context at runtime with
  `CryptoContextScopeError`, for a caller the compiler never saw. Code that only
  injects a provider is unaffected.
  
  `scope` is a member of the new closed set `CRYPTO_CONTEXT_SCOPES` (type
  `CryptoContextScope`), one member per producer of `CryptoContext`:
  `settings` (`SettingsService`), `object_secret_field` (the ObjectQL engine's
  secret-field path) and `datasource_credential` (the datasource secret binder).
  Each producer in this release passes its own member on every call. A new producer
  adds its own member; it never borrows an existing one.
  
  What the contract now requires of every provider that binds AAD:
  
  - **Producer-discriminated (D1).** The AAD binds `(scope, namespace, key)`, so a
    ciphertext sealed by one producer does not authenticate under another
    producer's context, whatever the two `(namespace, key)` pairs are.
  - **Delimiter-safe (D2).** Distinct triples produce distinct AAD bytes. An
    unescaped join is not permitted.
  - **Versioned.** A ciphertext records which AAD derivation sealed it, and is
    opened only with that derivation. An unknown derivation fails closed. No second
    derivation or scope is ever tried after a failure (D3).
  
  `LocalCryptoProvider` seals every new value under derivation version 2: a lead
  byte that never occurs in UTF-8, a versioned label, then the scope, namespace and
  key, each prefixed with its 4-byte length. The ciphertext carries a `v2:` marker.
  A ciphertext with no marker is version 1, the bare base64 every earlier release
  sealed, and it still opens with the older `(namespace, key)` binding. Existing
  secrets therefore keep working with no action, and carry the older binding until
  they are re-wrapped. Re-wrapping existing ciphertext at rest is stage 2 of
  #21326. `rotateKey` already re-seals a version-1 handle under version 2. Any other
  marker is refused with `UnknownCiphertextVersionError`.
  
  Operational note: a secret set or rotated by this release carries the `v2:`
  marker, and an earlier release cannot open it. A rollback past this release needs
  those values to be set again.
  
  `@objectstack/objectql` and `@objectstack/service-datasource` pass their own
  scope on every seal and open. Their public surface is unchanged.
  
  <!-- adr-0087: not-required (no-migration-prescription) `CryptoContext` and `ICryptoProvider` are TypeScript contracts with no metadata surface: no Zod schema, no authorable key, no export renamed or removed, and no stored row changes shape (`sys_secret.ciphertext` is provider-defined, and every existing ciphertext still opens), so `objectstack migrate meta` has nothing to rewrite. The affected party is a provider implementer or a direct caller, and the compiler names the missing member at their call site. -->
- e864db5: fix(service-datasource): a destructive re-import's refusal names the remedies that work from the import route, instead of a `?force=true` that route never reads (#21841)
  
  Clause-②: yes (widening)
  
  - **What was wrong.** "Import as Object" (`POST /api/v1/datasources/:name/external/tables/:remote/import`) saves through the metadata door's own `saveMetaItem`. A re-import that would drop or retype a field the stored object still carries is refused by that save's destructive-change gate, and the import route relays the refusal as `400 EXTERNAL_IMPORT_ERROR`. The refusal ended `re-submit with ?force=true to proceed.` The import route reads no `force`, so a caller who did exactly that got the identical refusal back.
  - **What the refusal says now.** The import states its own write face, and the refusal ends: this import cannot be forced, because the external-table import route accepts no `force`. Import the table under a new `name`, or save the changed definition through `PUT /api/v1/meta/object/:name?force=true`, which accepts the destructive change on purpose. Both remedies are measured on the showcase: each one answers `201` or `200` where the re-import answered `400`. The same words appear in this package's earlier changeset for the import.
  - **What widens.** `SaveMetaItemRequestSchema.writeFace` (`@objectstack/spec`) and `saveMetaItem`'s `writeFace` parameter (`@objectstack/metadata-protocol`) gain one member, `'external-import'`. The member is stated by the server. No door reads it from a request body, and the import's own options cannot carry it, or a `force`, into the save. Nothing accepted today is refused.
  - **What does not change.** The refusal itself stays: a destructive re-import is still `400 EXTERNAL_IMPORT_ERROR`, and the stored definition does not move. The import route gains no `force`. Acknowledging a destructive change stays on the metadata door. The other faces' wording is unchanged. A `422 INVALID_METADATA` relayed by the import keeps its full findings in the message, because the import route's envelope carries no `issues`.
- 25eb7de: fix(service-datasource): `POST /api/v1/datasources/:name/external/validate` sees a federated object saved at runtime, with no restart (#21842)
  
  Clause-②: no
  
  - **What was wrong.** The federation service read its objects from the `metadata` service. That service holds a copy of the engine's object registry taken once at boot. `PUT /api/v1/meta/object/:name`, and the external-table import that saves through it, write `sys_metadata` and the engine registry, but never that copy. So after a federated object was saved at runtime, validate answered the code-defined objects only, and listed the saved one after a restart. An object re-saved at runtime was judged on its definition as it stood at boot.
  - **What it reads now.** `ExternalDatasourceServicePlugin` reads objects (`listObjects` and `getObject`) from the engine's object registry on the `objectql` service, which is the registry the save writes through to. The registry is looked up when validation runs, not when the plugin starts. A saved or imported object is listed and judged on what was saved, the moment the save answers.
  - **What does not move.** The comparison is unchanged: the same federation predicate, the same column and type checks, and datasource definitions read from the same place. On `objectstack dev` the boot validation gate sweeps the same objects with the same verdicts as before. No route's request or response shape changes, and no export is added.
- faf8dce: An import over a code-defined datasource is held to the namespace of the package that declares it (ADR-0028), and the draft door answers the prefixed name (#21889).
  
  Clause-②: no
  
  - **Before.** `POST /api/v1/datasources/:name/external/tables/:remote/import` with an explicit `name` that carried no namespace prefix answered `201` and saved an unprefixed federated object, and `POST …/external/tables/:remote/draft` answered the bare remote table name with a `TODO(namespace)` note. Measured on the showcase's `showcase_external` under `objectstack dev` and `objectstack start`.
  - **`@objectstack/runtime`.** `AppPlugin` registers each code-defined datasource through `applyProtection` with the id and version of the package body that declares it, so the item carries `_packageId`, `_packageVersion` and `_provenance: 'package'`. On an ADR-0130 `packages[]` artifact each datasource takes its own body's id, never the artifact's top-level manifest id. A top-level datasource that no body declares keeps its registration under the artifact's own id, and a warning names it.
  - **`@objectstack/service-datasource`.** The federation service reads the datasource's package record from the engine registry (`registry.getPackage` on the `objectql` service), the store the runtime publish gate reads for the same check. It used to ask the `metadata` service, which holds no package records in any composition, so no datasource resolved a namespace. The package id still comes only from the stamped `_packageId`.
  - **What a caller sees now.** On a datasource whose package declares `manifest.namespace`, an unprefixed import `name` answers `400 EXTERNAL_IMPORT_ERROR` with ADR-0028's message, which names the prefixed name to use. An import with no `name` override saves the prefixed name the draft derives (for example `showcase_customers` instead of `customers`). `GET /api/v1/meta/datasource` lists the three provenance keys on a code-defined datasource; all three are declared on `DatasourceSchema`. The datasource admin list (`GET /api/v1/datasources`) is unchanged, and the admin door still refuses to edit or remove a code-defined datasource.
  - **Unchanged.** A datasource that carries no `_packageId` (the host `default` is one) and a package that declares no namespace resolve no namespace, so their imports and drafts answer as before.
- Updated dependencies [ecb6ca0]
- Updated dependencies [135daaa]
- Updated dependencies [22c2d6f]
- Updated dependencies [909229e]
- Updated dependencies [0721848]
- Updated dependencies [bdd3654]
- Updated dependencies [aead296]
- Updated dependencies [c205b6c]
- Updated dependencies [db0cf22]
- Updated dependencies [f97660c]
- Updated dependencies [13a24ec]
- Updated dependencies [fd5a1cd]
- Updated dependencies [ad7c351]
- Updated dependencies [e901c27]
- Updated dependencies [a387354]
- Updated dependencies [f6b7520]
- Updated dependencies [36e4647]
- Updated dependencies [93a54b8]
- Updated dependencies [f623e2f]
- Updated dependencies [96a9719]
- Updated dependencies [41a3c8d]
- Updated dependencies [c52c49d]
- Updated dependencies [cfa4d74]
- Updated dependencies [99589f9]
- Updated dependencies [36ad321]
- Updated dependencies [dcc5ef4]
- Updated dependencies [748b240]
- Updated dependencies [9b7a0ef]
- Updated dependencies [5a9292e]
- Updated dependencies [30af17e]
- Updated dependencies [30af17e]
- Updated dependencies [30af17e]
- Updated dependencies [1c52a5e]
- Updated dependencies [99e1912]
- Updated dependencies [7ebb543]
- Updated dependencies [3911901]
- Updated dependencies [222ecc2]
- Updated dependencies [3937ad2]
- Updated dependencies [3a6d92f]
- Updated dependencies [7526058]
- Updated dependencies [53fd35e]
- Updated dependencies [23365ea]
- Updated dependencies [32d5769]
- Updated dependencies [16eefc6]
- Updated dependencies [6e33b67]
- Updated dependencies [57cc695]
- Updated dependencies [db3fee3]
- Updated dependencies [4c8363f]
- Updated dependencies [9f13c94]
- Updated dependencies [6d67ad5]
- Updated dependencies [ca0dfb6]
- Updated dependencies [45efcfa]
- Updated dependencies [6d728b8]
- Updated dependencies [6d728b8]
- Updated dependencies [c9c555a]
- Updated dependencies [68c5ab7]
- Updated dependencies [b793010]
- Updated dependencies [5555047]
- Updated dependencies [85e29b8]
- Updated dependencies [35dfb81]
- Updated dependencies [aa46322]
- Updated dependencies [100c394]
- Updated dependencies [72217cd]
- Updated dependencies [72af58c]
- Updated dependencies [1289925]
- Updated dependencies [958cfe2]
- Updated dependencies [ced3e1a]
- Updated dependencies [7d674df]
- Updated dependencies [3f1bc81]
- Updated dependencies [72f3c74]
- Updated dependencies [529d971]
- Updated dependencies [16d241a]
- Updated dependencies [4331a6b]
- Updated dependencies [440cd32]
- Updated dependencies [6c5697d]
- Updated dependencies [9a4182a]
- Updated dependencies [41b1333]
- Updated dependencies [f1e4ae5]
- Updated dependencies [eb9ef79]
- Updated dependencies [eb9ef79]
- Updated dependencies [f83d066]
- Updated dependencies [1ac7308]
- Updated dependencies [10454b3]
- Updated dependencies [9e9d693]
- Updated dependencies [6ec54f0]
- Updated dependencies [5d095a0]
- Updated dependencies [98eb3b9]
- Updated dependencies [a2aadab]
- Updated dependencies [fe10172]
- Updated dependencies [ed15448]
- Updated dependencies [9d91f58]
- Updated dependencies [9059082]
- Updated dependencies [309224d]
- Updated dependencies [e83c9f6]
- Updated dependencies [da40a5f]
- Updated dependencies [045f764]
- Updated dependencies [2df3d13]
- Updated dependencies [07bf21f]
- Updated dependencies [6fb7115]
- Updated dependencies [53021e3]
- Updated dependencies [a0176ef]
- Updated dependencies [149153c]
- Updated dependencies [ba57588]
- Updated dependencies [a43d90a]
- Updated dependencies [607463d]
- Updated dependencies [cab6396]
- Updated dependencies [e864db5]
- Updated dependencies [866683f]
- Updated dependencies [88a39c0]
- Updated dependencies [8e35895]
- Updated dependencies [1f04696]
- Updated dependencies [d16b9fb]
- Updated dependencies [bab7685]
- Updated dependencies [fb69825]
- Updated dependencies [48eb9c1]
- Updated dependencies [8832655]
- Updated dependencies [100f68b]
- Updated dependencies [8963dbf]
- Updated dependencies [1354e7b]
- Updated dependencies [1cbe165]
- Updated dependencies [15fe567]
- Updated dependencies [0bddffd]
- Updated dependencies [7e0066a]
  - @objectstack/spec@17.7.0
  - @objectstack/core@17.7.0
  - @objectstack/driver-memory@17.7.0
  - @objectstack/driver-mongodb@17.7.0
  - @objectstack/driver-sql@17.7.0
  - @objectstack/driver-turso@17.7.0
  - @objectstack/types@17.7.0
  - @objectstack/driver-sqlite-wasm@17.7.0

## 17.6.0

### Patch Changes

- 0e9ad74: Provenance comments in `service-datasource` were re-anchored
  
  Comment and docblock lines under `src/` that cited tracker numbers which no
  longer resolve on GitHub now cite the commit in this repository's history that
  decided the matter, and say in their own words what was decided. Comments
  only: no type, schema, export, log or refusal text, or runtime behaviour changes.
- c6954d6: fix(service-datasource): `POST` / `PATCH /api/v1/datasources` and `POST /api/v1/datasources/test` judge the datasource record they will persist against `DatasourceSchema`, the contract `os build` and `PUT /api/v1/meta/datasource/:name` already enforce (#21058)
  
  Clause-②: no
  
  - Before, these doors checked the driver `config` alone. A record that `DatasourceSchema` refuses was accepted `201`, and `GET /api/v1/meta/datasource/:name` then reported it `valid: false`. The record is now judged as it will be stored, with the `external.credentialsRef` that a supplied `secret` (or the existing binding) carries, before any secret or record is written. A refusal answers `400 DATASOURCE_ADMIN_ERROR` with `DatasourceSchema`'s own message, and nothing is persisted.
  - Newly refused, for example: a mongo `config.url` whose userinfo names no user, or a composed mongo `config` with no `username`, beside a `secret`. The bound secret was never used and the datasource connected anonymously. Fix: put the user in the url (`mongodb://user@host/db`) or in `config.username`, or send no `secret`. Also refused: `schemaMode: 'external'` or `'validate-only'` with no `external` block. Fix: send `external: {}` or the federation settings. Also refused: a create with no `config`, or a `pool` key the schema does not declare.
  - `POST /api/v1/datasources/test` answers `ok: false` with the same message instead of probing, so a green test no longer comes before a refused save.
  - A `PATCH` that changes only `label` and/or `active` is not judged. A row stored before this change can still be renamed or taken out of service.
- Updated dependencies [e5c7d07]
- Updated dependencies [addbbf0]
- Updated dependencies [93d4e0e]
- Updated dependencies [88b484e]
- Updated dependencies [9905e61]
- Updated dependencies [f11b5f2]
- Updated dependencies [0cb72cf]
- Updated dependencies [c1d8051]
- Updated dependencies [a918fe7]
- Updated dependencies [41dcf11]
- Updated dependencies [c46279f]
- Updated dependencies [688ddef]
- Updated dependencies [b1aab1e]
- Updated dependencies [274e162]
- Updated dependencies [05a7547]
- Updated dependencies [0efbdc3]
- Updated dependencies [c8dd8dd]
- Updated dependencies [03cdb9a]
- Updated dependencies [15b586d]
- Updated dependencies [542670d]
- Updated dependencies [e73ee2d]
- Updated dependencies [92fe081]
- Updated dependencies [c4c68ca]
- Updated dependencies [d78a0bd]
- Updated dependencies [5363e2d]
- Updated dependencies [c876a74]
- Updated dependencies [f1e921a]
- Updated dependencies [7a1faf1]
- Updated dependencies [c9d234c]
- Updated dependencies [df67985]
- Updated dependencies [42d78b9]
- Updated dependencies [3fbf3ca]
- Updated dependencies [24d521e]
- Updated dependencies [19fc8d6]
- Updated dependencies [b785c3b]
- Updated dependencies [2473e26]
- Updated dependencies [3a89d45]
- Updated dependencies [f379f57]
- Updated dependencies [889139c]
- Updated dependencies [05cb2bc]
- Updated dependencies [7510663]
- Updated dependencies [a6866da]
- Updated dependencies [1a75e39]
- Updated dependencies [cd901d7]
- Updated dependencies [d7631d5]
- Updated dependencies [d830d71]
- Updated dependencies [89801cd]
- Updated dependencies [1ab9892]
- Updated dependencies [fbec216]
- Updated dependencies [35587f7]
- Updated dependencies [ace770d]
- Updated dependencies [ed54768]
- Updated dependencies [d3f88fa]
- Updated dependencies [99786f9]
- Updated dependencies [63bfe69]
- Updated dependencies [1940afd]
- Updated dependencies [4f83db5]
- Updated dependencies [f5c7b2c]
- Updated dependencies [6afccda]
- Updated dependencies [671d4c1]
- Updated dependencies [bbcd20c]
- Updated dependencies [c8111a5]
- Updated dependencies [9ad6544]
- Updated dependencies [c9c182e]
- Updated dependencies [4b4ee88]
- Updated dependencies [b9087d7]
- Updated dependencies [f10d802]
- Updated dependencies [856321f]
- Updated dependencies [810d42b]
- Updated dependencies [6b004c0]
- Updated dependencies [93e9e42]
- Updated dependencies [ca5408c]
- Updated dependencies [b280546]
- Updated dependencies [975b248]
- Updated dependencies [ebb66aa]
- Updated dependencies [793fb83]
- Updated dependencies [cf0346e]
- Updated dependencies [8fec76a]
- Updated dependencies [53ed3d1]
- Updated dependencies [ceee88f]
- Updated dependencies [8460592]
- Updated dependencies [e18fea6]
- Updated dependencies [f750119]
- Updated dependencies [660a9b2]
- Updated dependencies [dcd3309]
- Updated dependencies [f6ccca4]
- Updated dependencies [95fed33]
- Updated dependencies [26437ae]
- Updated dependencies [f8178ff]
- Updated dependencies [d1633f3]
- Updated dependencies [32d3b3c]
- Updated dependencies [a3dc817]
- Updated dependencies [c6b3a01]
- Updated dependencies [bee75ce]
- Updated dependencies [2742e53]
- Updated dependencies [a75311d]
- Updated dependencies [d98bf24]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [8368f1c]
- Updated dependencies [31c3996]
- Updated dependencies [95555e7]
- Updated dependencies [a29a0ea]
- Updated dependencies [83480c6]
- Updated dependencies [013f97d]
- Updated dependencies [5d5e679]
- Updated dependencies [e07566b]
- Updated dependencies [11d28c1]
- Updated dependencies [399e3aa]
- Updated dependencies [ba03198]
- Updated dependencies [94608a7]
- Updated dependencies [58a77db]
- Updated dependencies [b3d7a70]
- Updated dependencies [b3917d9]
- Updated dependencies [c27404f]
- Updated dependencies [a11faee]
- Updated dependencies [2c1cef3]
- Updated dependencies [27c0cf3]
- Updated dependencies [097ef80]
- Updated dependencies [70dae53]
- Updated dependencies [665cab3]
- Updated dependencies [45ce12a]
- Updated dependencies [682873d]
- Updated dependencies [1bd14c9]
- Updated dependencies [62b90d7]
- Updated dependencies [cb45469]
- Updated dependencies [f3b16fc]
- Updated dependencies [d6d6e87]
- Updated dependencies [df1feae]
- Updated dependencies [e35c40a]
- Updated dependencies [336e191]
- Updated dependencies [9bdc6d3]
- Updated dependencies [24c554d]
- Updated dependencies [c6b6889]
- Updated dependencies [ebdb6f2]
- Updated dependencies [862f12c]
- Updated dependencies [3dc33b2]
- Updated dependencies [9969228]
- Updated dependencies [95e24b0]
- Updated dependencies [1a4c7f8]
- Updated dependencies [c7396f1]
- Updated dependencies [434c6c7]
- Updated dependencies [4b59a38]
- Updated dependencies [be5a83c]
- Updated dependencies [d2bc644]
- Updated dependencies [7923c8e]
- Updated dependencies [95b91cc]
- Updated dependencies [cfa9315]
- Updated dependencies [0803a8b]
- Updated dependencies [0d42104]
- Updated dependencies [a3d7588]
- Updated dependencies [b8191f7]
- Updated dependencies [315888d]
- Updated dependencies [1741c5d]
- Updated dependencies [3711e0b]
- Updated dependencies [a8acee2]
- Updated dependencies [a51920f]
- Updated dependencies [0f6dcac]
- Updated dependencies [682873f]
- Updated dependencies [2123fcc]
- Updated dependencies [00f045d]
  - @objectstack/spec@17.6.0
  - @objectstack/driver-sql@17.6.0
  - @objectstack/core@17.6.0
  - @objectstack/driver-turso@17.6.0
  - @objectstack/driver-memory@17.6.0
  - @objectstack/driver-mongodb@17.6.0
  - @objectstack/types@17.6.0
  - @objectstack/driver-sqlite-wasm@17.6.0

## 17.5.0

### Patch Changes

- 71629a1: refactor(core): one `classifyAdmissionTenancyPosture`, so six admission seams cannot each get the classification wrong (#16013)
  
  Six admission doors each hand-wrote the same try/catch on the `tenancy` read that
  feeds `resolveAuthzContext`: the registry's branded "never registered" rejection
  (`isServiceNotRegisteredError`, #13905) resolves quietly to `undefined` — the
  supported no-tenancy composition, where no posture-conditional refusal runs at
  all — and every other rejection becomes `AuthzStoreUnavailableError('tenancy', err)`
  (ADR-0112 `SERVICE_UNAVAILABLE` / 503), because the posture is an authorization
  INPUT and admission was therefore never DECIDED. That is #13906 decision 1
  option A, and it is the part nobody may get wrong: a quiet `catch` at any one of
  the six re-opens the defect, where a failure reads as "this check does not apply"
  and an ex-member's org-stamped API key is admitted.
  
  Nothing is broken today — every copy was correct — so this removes a standing
  hazard rather than fixing a defect. **No admission verdict changes**, on any
  wiring: the classification is byte-for-byte the decision the six copies made,
  now made once.
  
  - **`@objectstack/core` gains `classifyAdmissionTenancyPosture`** (and the
    `TenancyServiceResolver` type), exported from the package index beside
    `effectiveTenancyPosture`. It takes a THUNK and owns the classification only.
    The thunk is not a style choice: the REJECTION is what gets classified, so the
    resolution has to happen inside the helper's `try` — a caller that awaited the
    service first would need a `catch` of its own, which is the thing being
    deleted.
  - **The RESOLUTION deliberately did not move.** `rest-server.ts` branches on
    kernel-vs-provider, and asking twice would let a provider bound to the local
    kernel answer for a request that resolved to another environment; four seams
    read `ctx.getKernel()`; `service-storage` reads an already-normalised gate
    registry; and each seam's reason why a MISSING async accessor must stay quiet
    is its own argument (the storage door's is its declared degrade-to-ungated
    contract, the others' is the `KernelBase`/`LiteKernel` host shape). A helper
    that also owned how the service is reached would be wrong for one of them or
    grow a flag per seam — the copies again, with an extra step. Every one of
    those reasons stays written at its seam.
  - **Folded**: `packages/rest/src/rest-server.ts` (both wirings),
    `packages/cloud-connection/src/marketplace-install-local-plugin.ts`,
    `packages/plugins/plugin-sharing/src/sharing-plugin.ts`,
    `packages/services/service-datasource/src/admin-routes.ts`,
    `packages/services/service-settings/src/settings-service-plugin.ts`,
    `packages/services/service-storage/src/storage-service-plugin.ts`.
  - **Pinned where the decision now lives**:
    `packages/core/src/security/admission-tenancy-posture.test.ts` drives both
    rejections at the production seam — a real `ObjectKernel` that never
    registered `tenancy`, and one whose `tenancy` factory throws — each beside the
    brand predicate's own answer on that same rejection, so "the outage throws" is
    distinguishable from a helper that throws at everything. It also holds the
    constraint mechanically: the helper's source may not name an accessor, a
    kernel or a plugin context, and it takes exactly one parameter.
- 43e17b8: `os datasource introspect` now generates the authorised `*.object.ts` shape
  
  The Object draft rendered by `generateObjectDraft` (and served by
  `POST /api/v1/datasources/:name/external/tables/:remote/draft`) used the
  annotated-object-literal form. The director-seat ruling of 2026-09-12 (decision
  batch #122 item 1) makes `ObjectSchema.create({ … })` the one authorised shape
  for a `*.object.ts`, and the draft is destined for a committed `*.object.ts` —
  the command's own `--out objects/wh_order.object.ts` example says so. Drafts
  generated before this release were therefore written in the shape the platform
  refuses.
  
  FROM → TO, for a draft you already committed — one mechanical rewrite:
  
  ```ts
  // FROM
  import type { ServiceObject } from '@objectstack/spec/data';
  
  const wh_order: ServiceObject = {
    name: 'wh_order',
    // …
  };
  
  export default wh_order;
  
  // TO
  import { ObjectSchema } from '@objectstack/spec/data';
  
  export const wh_order = ObjectSchema.create({
    name: 'wh_order',
    // …
  });
  ```
  
  Two things change beyond the wrapper. The spec import is now a **value**
  import, because the factory runs when the file is evaluated — an `import type`
  would be elided and the module would throw on its own first line. And the
  export is **named only**: the `export default` is gone, matching the barrel the
  scaffolder writes (`export { X } from './x.object.js'`). A barrel that imported
  the draft as a default (`import X from './x.object.js'`) becomes
  `import { X } from './x.object.js'`.
  
  Regenerating the draft is the other route: re-run
  `os datasource introspect <datasource> --table <remote> --out <path>`.
  
  The two authored comment blocks the draft carries — the remote-primary-key note
  and the ADR-0028 unprefixed-name TODO — are unchanged.
  
  Clause-②: no
- Updated dependencies [863c7c4]
- Updated dependencies [0f95f43]
- Updated dependencies [825d70f]
- Updated dependencies [6057357]
- Updated dependencies [a60e04d]
- Updated dependencies [7f62536]
- Updated dependencies [abc4b83]
- Updated dependencies [7382c5d]
- Updated dependencies [ea2940d]
- Updated dependencies [7d0f911]
- Updated dependencies [48f5200]
- Updated dependencies [245f360]
- Updated dependencies [d0f1845]
- Updated dependencies [9dcdb77]
- Updated dependencies [6175da8]
- Updated dependencies [0283cb9]
- Updated dependencies [324968e]
- Updated dependencies [7843663]
- Updated dependencies [ce57857]
- Updated dependencies [744a0a3]
- Updated dependencies [c7d4825]
- Updated dependencies [4844840]
- Updated dependencies [fe71032]
- Updated dependencies [74eaab8]
- Updated dependencies [0b788da]
- Updated dependencies [f7a3495]
- Updated dependencies [97f4f8c]
- Updated dependencies [482d34d]
- Updated dependencies [7a25a3e]
- Updated dependencies [839d1b0]
- Updated dependencies [2fc092b]
- Updated dependencies [2dfe070]
- Updated dependencies [6059b29]
- Updated dependencies [88a072e]
- Updated dependencies [d4a1a28]
- Updated dependencies [baf9745]
- Updated dependencies [3d8779d]
- Updated dependencies [0bd7dae]
- Updated dependencies [d34f9b6]
- Updated dependencies [57343f7]
- Updated dependencies [271d6bb]
- Updated dependencies [1e20f81]
- Updated dependencies [38472ce]
- Updated dependencies [8b48903]
- Updated dependencies [2d235bc]
- Updated dependencies [aaacf1d]
- Updated dependencies [6548118]
- Updated dependencies [9dacf61]
- Updated dependencies [146c291]
- Updated dependencies [4db1bf1]
- Updated dependencies [e0e4a56]
- Updated dependencies [7aae005]
- Updated dependencies [bdb247d]
- Updated dependencies [d5c91dd]
- Updated dependencies [32be735]
- Updated dependencies [0e51278]
- Updated dependencies [48203ff]
- Updated dependencies [ada2869]
- Updated dependencies [d88a47d]
- Updated dependencies [2f1a6f6]
- Updated dependencies [23fc5d6]
- Updated dependencies [2d34f32]
- Updated dependencies [7b1e4a4]
- Updated dependencies [d7c0241]
- Updated dependencies [9e3c485]
- Updated dependencies [82cb69f]
- Updated dependencies [e1796ad]
- Updated dependencies [8271c81]
- Updated dependencies [c9eb773]
- Updated dependencies [fbc12be]
- Updated dependencies [ec2ede0]
- Updated dependencies [4342c99]
- Updated dependencies [132dd13]
- Updated dependencies [d285bf0]
- Updated dependencies [dfeba25]
- Updated dependencies [9059a94]
- Updated dependencies [0a88a80]
- Updated dependencies [2c1011b]
- Updated dependencies [12bb672]
- Updated dependencies [97233b9]
- Updated dependencies [c199772]
- Updated dependencies [f5a7250]
- Updated dependencies [1a2bb9e]
- Updated dependencies [eea7ccc]
- Updated dependencies [097d268]
- Updated dependencies [182bbde]
- Updated dependencies [5ce3705]
- Updated dependencies [24d622b]
- Updated dependencies [0252320]
- Updated dependencies [2eb4724]
- Updated dependencies [d46deba]
- Updated dependencies [e04a0af]
- Updated dependencies [6b97a20]
- Updated dependencies [e7ff9c2]
- Updated dependencies [75237a9]
- Updated dependencies [920f887]
- Updated dependencies [497655f]
- Updated dependencies [7c2c5ae]
- Updated dependencies [ada7012]
- Updated dependencies [3a9ad22]
- Updated dependencies [758ac40]
- Updated dependencies [be5c602]
- Updated dependencies [6d2571f]
- Updated dependencies [2bf6ef1]
- Updated dependencies [092d460]
- Updated dependencies [09e16a5]
- Updated dependencies [98bd798]
- Updated dependencies [cbcae14]
- Updated dependencies [8261ff7]
- Updated dependencies [24489f1]
- Updated dependencies [fc28c1d]
- Updated dependencies [6d64785]
- Updated dependencies [00c332b]
- Updated dependencies [b3b43b6]
- Updated dependencies [d93400f]
- Updated dependencies [b1d3945]
- Updated dependencies [9ccc417]
- Updated dependencies [134b410]
- Updated dependencies [84e6b05]
- Updated dependencies [cb1f274]
- Updated dependencies [5c28cc7]
- Updated dependencies [b0eb9a5]
- Updated dependencies [e233db9]
- Updated dependencies [176b035]
- Updated dependencies [a83dbb6]
- Updated dependencies [d3a2331]
- Updated dependencies [51297e9]
- Updated dependencies [2d892dd]
- Updated dependencies [156792e]
- Updated dependencies [5ba2ec3]
- Updated dependencies [abb01f1]
- Updated dependencies [e64ae15]
- Updated dependencies [02bdeaa]
- Updated dependencies [66abef3]
- Updated dependencies [25c9a83]
- Updated dependencies [ee5812a]
- Updated dependencies [68fea8b]
- Updated dependencies [c049e74]
- Updated dependencies [bb9794a]
- Updated dependencies [d402e32]
- Updated dependencies [63a8eb4]
- Updated dependencies [9a910c4]
- Updated dependencies [adabccf]
- Updated dependencies [340b6dc]
- Updated dependencies [fe0ae5c]
- Updated dependencies [99fcb4a]
- Updated dependencies [55095cc]
- Updated dependencies [0f1cd83]
- Updated dependencies [a3d4c59]
- Updated dependencies [74832b6]
- Updated dependencies [1aa5026]
- Updated dependencies [ef67b47]
- Updated dependencies [2b80461]
- Updated dependencies [2bdb81f]
- Updated dependencies [b9d5422]
- Updated dependencies [c7448dc]
- Updated dependencies [627382b]
- Updated dependencies [0b31d90]
- Updated dependencies [4b58dcf]
- Updated dependencies [c23cfb3]
- Updated dependencies [559041d]
- Updated dependencies [e0d0553]
- Updated dependencies [5100c42]
- Updated dependencies [596090e]
- Updated dependencies [5380daa]
- Updated dependencies [00b38d7]
- Updated dependencies [62bce5c]
- Updated dependencies [47a9002]
- Updated dependencies [7056ca5]
- Updated dependencies [731f020]
- Updated dependencies [5eebc9e]
- Updated dependencies [72c1640]
- Updated dependencies [5e5ec9f]
- Updated dependencies [170fd83]
- Updated dependencies [922923b]
- Updated dependencies [2cac363]
- Updated dependencies [fc91239]
- Updated dependencies [e6c34f6]
- Updated dependencies [062f5cd]
- Updated dependencies [0318faf]
- Updated dependencies [5d8319f]
- Updated dependencies [43f4766]
- Updated dependencies [8e8ea99]
- Updated dependencies [a484966]
- Updated dependencies [021755a]
- Updated dependencies [b929e0a]
- Updated dependencies [dbd4744]
- Updated dependencies [14a762f]
- Updated dependencies [b146102]
- Updated dependencies [75c0dac]
- Updated dependencies [9bb059d]
- Updated dependencies [07c6f82]
- Updated dependencies [502f179]
- Updated dependencies [f20fe29]
- Updated dependencies [362035c]
- Updated dependencies [7e0bfce]
- Updated dependencies [c120dbd]
- Updated dependencies [32b5831]
- Updated dependencies [74554a3]
- Updated dependencies [e56112c]
- Updated dependencies [aeaaa44]
- Updated dependencies [43460b9]
- Updated dependencies [44a2332]
- Updated dependencies [f34dda6]
- Updated dependencies [488f4f5]
- Updated dependencies [15f9284]
- Updated dependencies [a4ca69a]
- Updated dependencies [1ff3a8f]
- Updated dependencies [61dd96f]
- Updated dependencies [b971924]
- Updated dependencies [6afa59d]
- Updated dependencies [e37ea4d]
- Updated dependencies [8f6d831]
- Updated dependencies [fa29803]
- Updated dependencies [b01bdbc]
- Updated dependencies [adbdbc5]
- Updated dependencies [6cc8dcd]
- Updated dependencies [ba77509]
- Updated dependencies [408ca2e]
- Updated dependencies [ec292cf]
- Updated dependencies [dc0ab6a]
- Updated dependencies [19e58e2]
- Updated dependencies [7e1b048]
- Updated dependencies [342808c]
- Updated dependencies [b3615f1]
- Updated dependencies [0b4022b]
- Updated dependencies [a60c913]
- Updated dependencies [5c5b67f]
- Updated dependencies [3f9e2ea]
- Updated dependencies [77f54bf]
- Updated dependencies [ccccdcc]
- Updated dependencies [48c91e9]
- Updated dependencies [2b52a5b]
- Updated dependencies [0f057b6]
- Updated dependencies [3875ae6]
- Updated dependencies [1c16889]
- Updated dependencies [1912237]
- Updated dependencies [fc29c74]
- Updated dependencies [95fb417]
- Updated dependencies [4ec3987]
- Updated dependencies [5b9402d]
- Updated dependencies [2cf9db7]
- Updated dependencies [dc1b986]
- Updated dependencies [655e8c0]
- Updated dependencies [041c8cf]
- Updated dependencies [e3277c3]
- Updated dependencies [cc6dfd9]
- Updated dependencies [7536721]
- Updated dependencies [9df3934]
- Updated dependencies [0b83e01]
- Updated dependencies [ebc6afe]
- Updated dependencies [6696056]
- Updated dependencies [0e06f3b]
- Updated dependencies [c1dfa52]
- Updated dependencies [2548ba5]
- Updated dependencies [9282578]
- Updated dependencies [ecf90b2]
- Updated dependencies [e07843b]
- Updated dependencies [1f89ba0]
- Updated dependencies [1f0b341]
- Updated dependencies [90ff10a]
- Updated dependencies [2bbebf5]
- Updated dependencies [369bcbe]
- Updated dependencies [467fa76]
- Updated dependencies [3bd28e2]
- Updated dependencies [beac798]
- Updated dependencies [9347c1f]
- Updated dependencies [c164186]
- Updated dependencies [e7344f0]
- Updated dependencies [4d7e740]
- Updated dependencies [de091b5]
- Updated dependencies [6aa3188]
- Updated dependencies [0142415]
- Updated dependencies [a0920b4]
- Updated dependencies [ae7a35a]
- Updated dependencies [9bfbacb]
- Updated dependencies [cf55914]
- Updated dependencies [17bd318]
- Updated dependencies [681868c]
- Updated dependencies [a9fb83e]
- Updated dependencies [2274894]
- Updated dependencies [e462186]
- Updated dependencies [98f722a]
- Updated dependencies [b5853da]
- Updated dependencies [4ac9319]
- Updated dependencies [560b724]
- Updated dependencies [16c5473]
- Updated dependencies [b276d44]
- Updated dependencies [3f86dc5]
- Updated dependencies [61609ed]
- Updated dependencies [172b4cf]
- Updated dependencies [fc6ddb8]
- Updated dependencies [67c98f6]
- Updated dependencies [b98fbc2]
- Updated dependencies [9d81af7]
- Updated dependencies [e7f69db]
- Updated dependencies [84156c7]
- Updated dependencies [3557f85]
- Updated dependencies [57c2b73]
- Updated dependencies [f09d412]
- Updated dependencies [adbbc5d]
- Updated dependencies [e0f17a3]
- Updated dependencies [0bf85ea]
- Updated dependencies [1df29df]
- Updated dependencies [8d76c2d]
- Updated dependencies [8a44ce7]
- Updated dependencies [ca753c0]
- Updated dependencies [8ecbe0f]
- Updated dependencies [6a4aec7]
- Updated dependencies [2491729]
- Updated dependencies [84880f9]
- Updated dependencies [e4471e6]
- Updated dependencies [e8fcf55]
- Updated dependencies [fe677ae]
- Updated dependencies [55daf89]
- Updated dependencies [8d1f7ab]
- Updated dependencies [e01d347]
- Updated dependencies [dbddf02]
- Updated dependencies [cfc3bcf]
- Updated dependencies [dd1b803]
- Updated dependencies [03d6cb0]
- Updated dependencies [9e7824a]
- Updated dependencies [437bb0d]
- Updated dependencies [49144fc]
- Updated dependencies [e2c4e12]
- Updated dependencies [08c8484]
- Updated dependencies [93cfc3f]
- Updated dependencies [6ac33a5]
- Updated dependencies [443b2f4]
- Updated dependencies [7e7fab7]
- Updated dependencies [b09ce67]
- Updated dependencies [4df101c]
- Updated dependencies [6a6a17b]
- Updated dependencies [733822c]
- Updated dependencies [e5cf27d]
- Updated dependencies [a91d12a]
- Updated dependencies [bea6d2e]
- Updated dependencies [f415bcf]
- Updated dependencies [615c468]
- Updated dependencies [5f9d7d7]
- Updated dependencies [31d281d]
- Updated dependencies [569d4d2]
- Updated dependencies [9e9bb46]
- Updated dependencies [0d7ed5a]
- Updated dependencies [2aa25ef]
- Updated dependencies [0e1afe8]
- Updated dependencies [288611e]
- Updated dependencies [dfd8e39]
- Updated dependencies [89f87f2]
- Updated dependencies [28ad7e4]
- Updated dependencies [e6b7d8c]
- Updated dependencies [3062e50]
- Updated dependencies [40b315b]
- Updated dependencies [d3958ba]
- Updated dependencies [f2c7eef]
- Updated dependencies [7e36a3c]
- Updated dependencies [5a6267f]
- Updated dependencies [0bbe400]
- Updated dependencies [862b6ce]
- Updated dependencies [80153f5]
- Updated dependencies [26daf0b]
- Updated dependencies [826f327]
- Updated dependencies [7e5246d]
- Updated dependencies [b810ddb]
- Updated dependencies [7dc45eb]
- Updated dependencies [17e4f52]
- Updated dependencies [dcd3bce]
- Updated dependencies [2d91c9a]
- Updated dependencies [15bf186]
- Updated dependencies [b285508]
- Updated dependencies [2c31070]
- Updated dependencies [7db1332]
- Updated dependencies [aeb0557]
- Updated dependencies [1c1b8c8]
- Updated dependencies [05077d4]
- Updated dependencies [ba5927f]
- Updated dependencies [75b2169]
- Updated dependencies [de8c973]
- Updated dependencies [fc0db22]
- Updated dependencies [65352b7]
- Updated dependencies [e956924]
- Updated dependencies [2304b16]
- Updated dependencies [3e8b492]
- Updated dependencies [5b674f5]
- Updated dependencies [c7ad16f]
- Updated dependencies [48efe91]
- Updated dependencies [fb38607]
- Updated dependencies [dc07593]
- Updated dependencies [e967cbd]
- Updated dependencies [8255a51]
- Updated dependencies [d1c01ff]
- Updated dependencies [9e1689f]
- Updated dependencies [b057434]
- Updated dependencies [f6ceddc]
- Updated dependencies [40626bd]
- Updated dependencies [e2c55ed]
- Updated dependencies [4c42fd1]
- Updated dependencies [5f392f0]
- Updated dependencies [a362e0e]
- Updated dependencies [f26fb8e]
- Updated dependencies [bc2ec80]
- Updated dependencies [0da638c]
- Updated dependencies [041d9fd]
- Updated dependencies [f03f6c7]
- Updated dependencies [b8ec127]
- Updated dependencies [cf79182]
- Updated dependencies [e81c4e5]
- Updated dependencies [28f9277]
- Updated dependencies [929d9e3]
- Updated dependencies [8a5240a]
- Updated dependencies [c1d54db]
- Updated dependencies [c7af6bd]
- Updated dependencies [1f0b565]
- Updated dependencies [23aa83c]
- Updated dependencies [357f499]
- Updated dependencies [80aef80]
- Updated dependencies [c3ebe4a]
- Updated dependencies [65ad77d]
- Updated dependencies [88a9330]
- Updated dependencies [3cbcedb]
- Updated dependencies [88a9330]
- Updated dependencies [3cbcedb]
- Updated dependencies [bdea10a]
- Updated dependencies [a61ae59]
- Updated dependencies [fb59fb5]
- Updated dependencies [a54ecaa]
- Updated dependencies [854639b]
- Updated dependencies [44c917a]
- Updated dependencies [613d35a]
- Updated dependencies [e08c8b0]
- Updated dependencies [0ee32ed]
- Updated dependencies [2bed4c3]
- Updated dependencies [77c801e]
- Updated dependencies [58b36fa]
- Updated dependencies [4792049]
- Updated dependencies [53ec0b1]
- Updated dependencies [71629a1]
- Updated dependencies [0a56d3b]
- Updated dependencies [f8e5790]
- Updated dependencies [d2c1d19]
- Updated dependencies [681871e]
- Updated dependencies [54e8234]
- Updated dependencies [288fe9c]
- Updated dependencies [d127f9b]
- Updated dependencies [4bbf766]
- Updated dependencies [c17b494]
- Updated dependencies [d414e2b]
- Updated dependencies [af98a04]
- Updated dependencies [43cbe14]
- Updated dependencies [c86d351]
- Updated dependencies [6e3462d]
- Updated dependencies [6e3e546]
- Updated dependencies [c4d1759]
- Updated dependencies [f7a9740]
- Updated dependencies [96451ec]
- Updated dependencies [555a89c]
- Updated dependencies [b90aff8]
- Updated dependencies [0f38ab0]
- Updated dependencies [9cdffbe]
- Updated dependencies [331a1a2]
- Updated dependencies [9788f1e]
- Updated dependencies [3cf6449]
- Updated dependencies [3cf6449]
- Updated dependencies [2bd53f1]
- Updated dependencies [5f9f846]
- Updated dependencies [5a95b0e]
- Updated dependencies [5d527f7]
- Updated dependencies [5bf2330]
- Updated dependencies [9165d5c]
- Updated dependencies [d9e1587]
- Updated dependencies [07150b3]
- Updated dependencies [143c715]
- Updated dependencies [fb2bccf]
- Updated dependencies [d2badf7]
- Updated dependencies [d64bcb6]
- Updated dependencies [d4f5232]
- Updated dependencies [396eae3]
- Updated dependencies [ecdfc94]
- Updated dependencies [f04be62]
- Updated dependencies [de1a611]
- Updated dependencies [4fba503]
- Updated dependencies [db76982]
- Updated dependencies [5cf58eb]
- Updated dependencies [66e266c]
- Updated dependencies [3b1dab9]
- Updated dependencies [7607076]
- Updated dependencies [1555ed4]
- Updated dependencies [776d64c]
- Updated dependencies [03b19d9]
- Updated dependencies [6154165]
- Updated dependencies [199002b]
- Updated dependencies [ab450f4]
- Updated dependencies [21ab410]
- Updated dependencies [025588a]
- Updated dependencies [a49e8ae]
- Updated dependencies [f3e3d59]
- Updated dependencies [9bd4344]
- Updated dependencies [51efbf1]
- Updated dependencies [9c44eed]
- Updated dependencies [bbca441]
- Updated dependencies [7cd5874]
- Updated dependencies [3cb84d0]
- Updated dependencies [119a02b]
- Updated dependencies [eea8787]
- Updated dependencies [7887077]
- Updated dependencies [29dd1a6]
  - @objectstack/spec@17.5.0
  - @objectstack/core@17.5.0
  - @objectstack/types@17.5.0
  - @objectstack/driver-sql@17.5.0
  - @objectstack/driver-memory@17.5.0
  - @objectstack/driver-turso@17.5.0
  - @objectstack/driver-mongodb@17.5.0
  - @objectstack/driver-sqlite-wasm@17.5.0

## 17.4.0

### Patch Changes

- fb447b4: The datasource admin routes derive the tenancy posture before resolving the caller
  
  `requireDatasourceAdmin` resolved the request with `resolveAuthzContext({ ql, headers, getSession })` and supplied no `tenancyPosture`. Both posture-conditional API-key refusals are gated on the caller supplying one — `organization_required` and `organization_membership_ended` — so neither ran on this family, and an API key stamped with an organization its owner had left was admitted; the routes then gated it on `authz.systemPermissions` alone. Because this family gates on system capabilities rather than on organization-scoped rows, the consequence was an admitted principal rather than a cross-organization row read.
  
  The posture is now read off the kernel's `tenancy` service and classified rather than swallowed: a service that was never registered stays quiet (`undefined` — the supported no-tenancy composition, unchanged behaviour), while one that was registered and failed to build raises `AuthzStoreUnavailableError` instead of degrading to "no posture". Patch rather than minor: no accept set widens, and a declared guard returns to enforced.
- e9fcd6b: fix(service-datasource): the shared libSQL config builder reads the canonical `config.timeoutMs` (#16023, follow-up on #15680)
  
  `buildTursoDriverConfig` — the ONE seam both libSQL loaders go through (#7314) —
  still consulted `config.timeout` after #15680 renamed that authored key to
  `timeoutMs` and tombstoned the old spelling. A turso datasource authored the
  canonical way therefore reached the seam, matched nothing, and had its timeout
  **silently dropped**: no diagnostic in any channel.
  
  The reader now consults `config.timeoutMs`. The DRIVER key it lands on is
  unchanged and still spelled `timeout` — `TursoDriverConfig.timeout` is
  published-but-inert (#16024), and renaming an inert key would ratify it as real,
  which is what ADR-0049 exists to prevent. So this seam is the one place the
  authored and driver spellings differ, and it now says so.
  
  ## No fallback arm for the retired spelling — the seam's own precedent
  
  Both sibling arms in `default-datasource-driver-factory.ts` already answer this
  in the same words: sqlite's "`filename` is the whole contract … so no `??`
  tolerance survives here", mongo's "`url` is the one spelling". A renamed
  datasource config key reaches a reader already canonical from two directions —
  authoring refuses the retired spelling at the door (`retiredKey()`: `tsc`
  `never` plus a parse-time prescription), and a stored `sys_metadata` row replays
  the full ADR-0087 chain including `retiredFromLoadPath` entries at
  `loadDatasourceRows` / `loadDatasourceRow`, so the D2 conversion
  `turso-config-timeout-to-timeout-ms` has rewritten the key before this table
  sees it. A `??` arm would be a consumer-side dialect (Prime Directive #12) for a
  spelling both doors have closed.
  
  `authToken`'s legacy arm is not a counter-precedent: it is kept for a LIVE route
  (host boot translating `OS_DATABASE_AUTH_TOKEN` into a config it constructs
  itself, which never meets the authoring schema), not for a retired spelling.
  
  ## Why the covering test did not catch it, and what replaces it
  
  `TursoConfigSource.config` is a bare string-keyed bag, so `tsc` cannot see a
  rename through it — the tombstone's type channel, which caught the alias tables
  elsewhere in this stack, does not reach here. And the covering test authored the
  **retired** spelling at all three of its turso `config` sites, so it was green
  for exactly the behaviour that had become wrong. A test that pins the retired
  spelling cannot notice this class of bug.
  
  The three sites now author the canonical spelling, and the file gains cases
  DERIVED from the authoring contract rather than written against today's key
  list: they read `TursoConfigSchema`'s own `retiredKey()` tombstones and assert
  that (a) every canonical replacement is consulted by some reader, and (b) no
  retired spelling is — probed at every JS type a reader could type-test, with a
  vacuity guard so a mis-derived empty list fails instead of passing. They hold
  for the next rename without being edited.
  
  The two sibling pins that author the same spec — `packages/cli`'s driver
  correspondence check and `packages/runtime`'s cross-loader convergence check —
  move to the canonical spelling with it; their assertions read driver keys and
  are unchanged.
- c5d6803: Published `.js.map` files no longer embed the complete original source text (`sourcesContent`) — comments included. `sourcemap: true` was esbuild shorthand, and esbuild's own default for `sourcesContent` is `true`; nobody had decided to publish every package's full source (including `@internal`/test-only comments) to npm inside its source maps, it fell out of a default nobody had looked at. Measured before this change: 55 of 57 publishable packages shipped embedded source text, and maps were roughly half of `@objectstack/spec`'s published bytes.
  
  `sourcesContent: false` is now set at one shared place (`scripts/tsup-drop-sources-content.mjs`, wired into every `tsup.config.ts` via tsup's `esbuildOptions` hook — most packages build through the repo-root config directly and pick this up with no config change of their own). `mappings` are untouched, so stack-trace positions still resolve correctly to the original file/line/column; only the embedded source text is gone.
  
  `@objectstack/cli` (built with `tsc`, not `tsup`) never embedded source text to begin with — its maps' `sources` entries point at `src/**` paths that are not part of the published tarball either way. That is not a defect unique to `cli`: every `tsup`-built package's `sources` entries are `../src/**`-relative paths that are equally outside `files: ["dist", …]`, and were merely masked by the embedded content that just stopped shipping. Shipping `src/**` in `files[]` to make `sources` resolve was rejected — it would put most of the removed bytes straight back. So `cli`'s maps are left exactly as `tsc` emits them: this is now the fleet-consistent shape (accurate `mappings`, non-resolving-but-honest `sources` labels, no embedded text), not an outlier.
  
  A new gate, `pnpm check:sourcemap-no-sources-content`, sweeps every built, non-private package's `dist/**/*.map` and fails if any of them carries a non-empty `sourcesContent` array — so a future `tsup.config.ts` that skips the shared hook, or a toolchain upgrade that changes esbuild's default back, is caught rather than silently re-publishing source text.
- Updated dependencies [fe0d9a4]
- Updated dependencies [ecd2158]
- Updated dependencies [f2b5e46]
- Updated dependencies [2ed6be6]
- Updated dependencies [ed7243d]
- Updated dependencies [6ba0db4]
- Updated dependencies [625b0c3]
- Updated dependencies [233222e]
- Updated dependencies [07f40e5]
- Updated dependencies [54bb2f1]
- Updated dependencies [ceb4877]
- Updated dependencies [e9fcd6b]
- Updated dependencies [90e7e6d]
- Updated dependencies [2bdabe6]
- Updated dependencies [ca326b5]
- Updated dependencies [8f404a5]
- Updated dependencies [68437d4]
- Updated dependencies [abb140c]
- Updated dependencies [8333a6c]
- Updated dependencies [3e3ecb0]
- Updated dependencies [3030369]
- Updated dependencies [d5d8d50]
- Updated dependencies [e08892d]
- Updated dependencies [ae05f2e]
- Updated dependencies [b548e43]
- Updated dependencies [c463d03]
- Updated dependencies [64bd6a3]
- Updated dependencies [13c48c2]
- Updated dependencies [b0529e1]
- Updated dependencies [66dc6ab]
- Updated dependencies [6f94458]
- Updated dependencies [6e67b86]
- Updated dependencies [132742f]
- Updated dependencies [85a2459]
- Updated dependencies [50dc214]
- Updated dependencies [e89fa92]
- Updated dependencies [e9fcd6b]
- Updated dependencies [8976ea1]
- Updated dependencies [56fe8c2]
- Updated dependencies [acabd24]
- Updated dependencies [ab50c8f]
- Updated dependencies [6491463]
- Updated dependencies [89cf4d6]
- Updated dependencies [21c5dcb]
- Updated dependencies [10d05bb]
- Updated dependencies [e9fcd6b]
- Updated dependencies [2003259]
- Updated dependencies [a646120]
- Updated dependencies [a06faeb]
- Updated dependencies [001a83b]
- Updated dependencies [6d4d5d3]
- Updated dependencies [45cfa1b]
- Updated dependencies [7862fb7]
- Updated dependencies [1ca95df]
- Updated dependencies [a646120]
- Updated dependencies [2200f8e]
- Updated dependencies [7862fb7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ed5d557]
- Updated dependencies [7862fb7]
- Updated dependencies [a646120]
- Updated dependencies [5071310]
- Updated dependencies [2200f8e]
- Updated dependencies [0145680]
- Updated dependencies [bc0ac1d]
- Updated dependencies [bca21f7]
- Updated dependencies [e9fcd6b]
- Updated dependencies [2025b1f]
- Updated dependencies [1a7a7c9]
- Updated dependencies [e9fcd6b]
- Updated dependencies [ef3a138]
- Updated dependencies [68d5dfd]
- Updated dependencies [3e21cf0]
- Updated dependencies [4cfc93b]
- Updated dependencies [efd6b43]
- Updated dependencies [859ded3]
- Updated dependencies [fa125f3]
- Updated dependencies [74628d9]
- Updated dependencies [a646120]
- Updated dependencies [6f1ce7d]
- Updated dependencies [7778115]
- Updated dependencies [2c753fe]
- Updated dependencies [52804cd]
- Updated dependencies [3f89967]
- Updated dependencies [53cf263]
- Updated dependencies [21aabbc]
- Updated dependencies [9c270bb]
- Updated dependencies [76c8c5a]
- Updated dependencies [8f2ecb3]
- Updated dependencies [088f761]
- Updated dependencies [a84e1ce]
- Updated dependencies [bf1054a]
- Updated dependencies [d8d2776]
- Updated dependencies [222dc0f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [32c917d]
- Updated dependencies [f9a3c32]
- Updated dependencies [f502898]
- Updated dependencies [51ae731]
- Updated dependencies [af7edfe]
- Updated dependencies [b60f48b]
- Updated dependencies [c78c918]
- Updated dependencies [1cf7392]
- Updated dependencies [db4bf90]
- Updated dependencies [5f4f1f6]
- Updated dependencies [cf9bda4]
- Updated dependencies [784cb92]
- Updated dependencies [7629f4d]
- Updated dependencies [51df9fd]
- Updated dependencies [a7da4de]
- Updated dependencies [de0bcdd]
- Updated dependencies [70f7d6d]
- Updated dependencies [c677cda]
- Updated dependencies [554a160]
- Updated dependencies [f7da71e]
- Updated dependencies [7f745c3]
- Updated dependencies [61821e5]
- Updated dependencies [5eb24f8]
- Updated dependencies [2a3decc]
- Updated dependencies [cc00df2]
- Updated dependencies [cc00df2]
- Updated dependencies [f4e6adf]
- Updated dependencies [ee4a59b]
- Updated dependencies [4db3c61]
- Updated dependencies [5ca314a]
- Updated dependencies [e0af1a8]
- Updated dependencies [4771bd9]
- Updated dependencies [414c1fc]
- Updated dependencies [22c0279]
- Updated dependencies [0db2947]
- Updated dependencies [92b5d7f]
- Updated dependencies [613bfbd]
- Updated dependencies [abae16a]
- Updated dependencies [094b8fd]
- Updated dependencies [c7aca0d]
- Updated dependencies [33e939f]
- Updated dependencies [c1d8f98]
- Updated dependencies [8e0b297]
- Updated dependencies [d4f9b2a]
- Updated dependencies [5f7fa1d]
- Updated dependencies [87f0ccc]
- Updated dependencies [aedbaef]
- Updated dependencies [a727043]
- Updated dependencies [c5d6803]
- Updated dependencies [10d05bb]
- Updated dependencies [69602e5]
- Updated dependencies [c3ce76c]
- Updated dependencies [7936b29]
- Updated dependencies [46803fa]
- Updated dependencies [c2a336c]
- Updated dependencies [9f890d3]
- Updated dependencies [0bb2318]
- Updated dependencies [b72226f]
- Updated dependencies [f7db8f4]
- Updated dependencies [1ecee3e]
- Updated dependencies [9408b7f]
- Updated dependencies [e9fcd6b]
- Updated dependencies [9bcd9be]
- Updated dependencies [b398ad2]
- Updated dependencies [99261a7]
- Updated dependencies [81b426f]
- Updated dependencies [001af1c]
- Updated dependencies [fb77aa5]
- Updated dependencies [3d3f60e]
- Updated dependencies [581d8f8]
- Updated dependencies [f81afe3]
- Updated dependencies [40a44b9]
- Updated dependencies [f89812e]
- Updated dependencies [7a7fb03]
- Updated dependencies [8fd246d]
- Updated dependencies [78bc4ad]
  - @objectstack/spec@17.4.0
  - @objectstack/driver-sql@17.4.0
  - @objectstack/core@17.4.0
  - @objectstack/driver-turso@17.4.0
  - @objectstack/driver-memory@17.4.0
  - @objectstack/driver-mongodb@17.4.0
  - @objectstack/driver-sqlite-wasm@17.4.0
  - @objectstack/types@17.4.0

## 17.3.0

### Minor Changes

- 3d79144: feat(service-datasource): `DatasourceDriverHandle.introspectSchema` declares the spec introspection contract, so a mis-shaped custom driver fails to compile naming the wrong field (#11381, option C of the #11123 ruling)
  
  **BREAKING** for TypeScript hosts that build custom external-datasource
  drivers, shipped as `minor` under the repo's launch-window convention for
  breaking changes.
  
  `DatasourceDriverHandle.introspectSchema` — the seam every host-built driver
  crosses, since the framework deliberately ships no driver-by-id registry —
  was typed `Promise<unknown>`. The `isPrimary` → `primaryKey` retirement
  (#11124, shipped in 17.2.0) named the compiler as the channel that reaches
  every affected consumer, but against an `unknown` return that channel
  provably never fired: a host driver spelling the per-column primary-key flag
  `isPrimary`, or returning `{ tables }` with no `dialect`/`introspectedAt`,
  compiled clean, and the mis-shape surfaced only as a federated table whose
  records silently could not be located or updated.
  
  The member now declares `Promise<IntrospectedSchema>` — the one introspection
  contract in `packages/spec` (`contracts/schema-diff-service.ts`). A
  mis-shaped driver is refused at compile time, at the offending field:
  `Property 'primaryKey' is missing in type '…' but required in type
  'IntrospectedColumn'`, and on a fresh literal additionally `'isPrimary' does
  not exist in type 'IntrospectedColumn'`. A driver that already returns the
  spec shape — or a richer declared type extending it, the driver-sql /
  objectql pattern (table-level `primaryKeys`, per-column `maxLength`) —
  compiles unchanged.
  
  Runtime behaviour does not change. The `primaryKeyReader` compatibility belt
  in `ExternalDatasourceService` keeps absorbing the retired spelling from
  producers no compiler reaches (drivers already built against older versions,
  plain-JS drivers, casts). Removing that belt is #11123 option B — a later,
  separate step gated on this tightening being released and the retirement
  being published — and is not part of this change.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/services/service-datasource/src/contracts/datasource-driver-factory.ts#DatasourceDriverHandle) the tightened member is a published runtime TypeScript interface describing a driver handle's capability surface — not a metadata surface. There is no Zod schema, no `packages/spec` declaration of the old `Promise<unknown>` signature, and no stored representation of a driver handle, so `objectstack migrate meta` has nothing to rewrite; the channel that reaches every affected consumer is the compiler, precisely and at every site. -->
- ef8a4b9: feat(service-datasource,service-cluster): fan datasource record writes out to peer replicas — a deleted datasource no longer keeps draining `/api/v1/ready` on every replica that did not serve the DELETE (#13805)
  
  Measured on a live 3-replica EE deployment: the ObjectQL DRIVER registry had
  no cluster propagation in either direction. Each replica filled it at boot
  from the shared datasource records and mutated it only for the writes IT
  served, so after `DELETE /api/v1/datasources/:name` only the replica that
  served the DELETE evicted the stuck driver (#13578's door) — the other N-1
  kept it, and `/api/v1/ready` kept answering 503 there, until restart. A
  datasource created through one replica likewise had no pool on any other
  until restart.
  
  Maintainer-ruled design (2026-09-01): the driver registry adopts the same
  cluster-invalidation family `metadata.mutated` (#13331) established — no
  second propagation mechanism, no bespoke poll loop, and no delete-only
  broadcast (that would have made delete more cluster-aware than create, a new
  asymmetry rather than a repair).
  
  - **Symmetric publisher at the three write doors.** `DatasourceAdminService`
    now publishes the record's ADDRESS on a new cluster channel
    `datasource.mutated` (`DATASOURCE_MUTATION_CLUSTER_CHANNEL`, payload
    `ClusterDatasourceMutationPayload` — `{ originNode?, name }`) after
    `createDatasource`, `updateDatasource` and `removeDatasource`. Fire-and-
    forget: a publish failure never fails the write it announces.
    `migrateCredential` does not publish — it leaves the live pool alone by
    design, on every replica alike.
  - **Peers converge from their own read of the SHARED record.** On receipt a
    replica re-reads the durable `sys_metadata` row for that name — the same
    store its boot rehydration reads, not its per-replica metadata registry —
    and converges its live pool through the seams it already owns: builds what
    is missing, rebuilds in place what changed (`reregisterPool`, keeping the
    old pool on failure exactly as the serving replica's update path does),
    evicts what is gone (`unregisterPool` → the #13578 eviction door), and
    leaves a matching pool untouched. The payload is a signal, never trusted
    content, so a duplicate or re-ordered delivery converges to the same pool
    state by construction — which is what makes a replayed create safe without
    any new idempotency machinery. A name the replica never pooled is left
    alone, so a stray signal cannot reach a code-defined pool.
  - **New attach seam, mirrored from the shipped bridges.**
    `DatasourceAdminService.attachDatasourceMutationPubSub(pubsub, nodeId)` —
    idempotent on the `(pubsub, nodeId)` pair, loopback suppression via
    `originNode`, shaped after the protocol's `attachMetadataMutationPubSub()`.
    Only `IPubSub` from `@objectstack/spec/contracts` crosses it:
    `@objectstack/service-datasource` takes no dependency on the cluster
    service, and `@objectstack/objectql` — the registry's owner — is handed no
    bus. The host wires the receive half through a new optional
    `DatasourceAdminServiceConfig.convergePool` seam; `DatasourceAdminServicePlugin`
    supplies it.
  - **`MetadataClusterBridgePlugin` gains a third, independent lane** that
    late-binds the seam at `kernel:ready` beside the metadata-service and
    protocol lanes, duck-typed on the `datasource-admin` service. It skips the
    in-process memory driver (nothing to fan out to), the guard the other lanes
    carry, so a single-replica boot behaves byte-identically to before.
  
  No shipped driver exceeds at-most-once delivery, so a lost message still
  degrades to the pre-existing bound (the next boot's full rehydration); this
  channel narrows the window from "until every replica restarts" to one network
  hop. The `/api/v1/meta/datasource` metadata registry's own cross-replica
  coherence (#13609) is a different sink and is not touched here.
- a35fb43: Updating a datasource now rebuilds its live pool when the change actually bears on connectivity — and `active: false` actually takes it out of service
  
  `updateDatasource` persisted the merged record and called `registerPool`, whose
  connect-path idempotency guard answered `already-registered` while the OLD
  driver held the name and returned before building anything. Nothing on the
  update path called `disconnect` first. So reconfiguring a datasource — new
  host, new credentials, new pool settings, `active: false` — changed the stored
  record and left the running connection untouched until process restart, while
  `toSummary` kept reporting the ORIGINAL connect's retained `connected`: a
  successful save describing a pool the record no longer declared. The
  `active: false` corner is security-adjacent — an explicitly disabled data
  plane kept serving.
  
  What "Save" now means for the live pool, decided by what actually changed:
  
  - **A connectivity-bearing field changed** (`driver`, `config`, `external`
    including `credentialsRef`, `pool`, `schemaMode`, `active` — the set verified
    against what `attemptConnect` reads into driver construction; a supplied
    secret counts too, since a rewrap-in-place changes the credential without
    changing the ref) → the pool is rebuilt in place via the new
    `DatasourceConnectionService.reconnect`: the old registration is evicted
    (the #13578 door), a new driver is built FROM THE NEW RECORD through the one
    shared connect path, and the replaced pool's connection is closed.
  - **The rebuild fails** → the OLD driver instance is restored (with the
    datasource def eviction removed alongside it), so the datasource is never
    left pool-less: the previous configuration keeps serving while the retained
    verdict is loudly degraded and says exactly that. Runtime-admin writes still
    never brick a running server over a UI action.
  - **`active: false`** → the pool is torn down and the registry stops answering
    the name — matching every other lifecycle door (`connectDeclared` and boot
    rehydration never build a pool for a disabled record). `createDatasource`
    gets the same guard: a datasource born disabled no longer comes up serving.
  - **Nothing connectivity-bearing changed** (a label edit) → the idempotent
    no-op path, exactly as before: same driver instance, no eviction, no
    connection churn.
  
  Hosts wiring `DatasourceAdminServiceConfig` directly get the rebuild by
  supplying the new optional `reregisterPool` seam; without it the behaviour is
  unchanged (the idempotent register). The comparison itself is exported as
  `datasourceConnectivityChanged` so a custom seam can ask the same question the
  shipped update path asks.
- c4e8bbc: feat(datasource): size the SQL connection pool from `OS_DATABASE_POOL_MAX`
  
  A multi-replica deployment had no supported way to raise the number of database
  connections each replica opens. The reporter measured a live 3-replica cluster
  whose authed data API plateaued at ~25 rps while Postgres held only ~9-21 of its
  200 connections: the ceiling was the client pool, and the operator had no knob
  for it. Adding replicas raised the ceiling; sizing the pool — the cheap half —
  was not expressible at all.
  
  The pool for a `postgres` / `mysql` datasource is built by `buildSqlPool`, which
  gives every datasource that declares no `pool` block an explicit `{min: 0,
  max: 5}`. That includes the primary datasource: the one behind
  `OS_DATABASE_URL` is composed as a url and nothing else, so `max: 5` per replica
  was the effective ceiling on every self-hosted deployment, and it was reachable
  only by hand-authoring a `pool` block onto a datasource the operator does not
  write.
  
  `buildSqlPool` now reads `OS_DATABASE_POOL_MAX`. Precedence is a declared
  `pool.max` first, then the env, then today's `5` — an operator knob does not
  override what an author wrote about their own datasource, and it is the only
  site that decides the unspecified case, so the ordering is expressed once.
  
  **Nothing changes when the variable is unset**, which is the upgrade path for
  every existing deployment: the pool stays exactly `{min: 0, max: 5}`, pinned by
  a test whose job is to stay red if that ever drifts. A blank value is read as
  unset, so a declared-but-unfilled compose variable keeps today's behaviour too.
  
  A value that is not a positive integer refuses the boot, naming the variable,
  the value it rejected and the sizing rule — rather than the lenient
  `Number(process.env.X ?? default)` shape, where a typo becomes `NaN` and the
  operator who was trying to raise the ceiling silently keeps the one they meant
  to leave. A pool ceiling is only ever measured in production.
  
  Size it with `replicas × OS_DATABASE_POOL_MAX` below the database's
  `max_connections`, leaving headroom for migrations and admin connections.
  
  Only `postgres` / `mysql` are affected — they are the two arms that build a
  pool. `memory` / `sqlite` / `sqlite-wasm` / `turso` receive no pool parameter
  and reject a declared one outright; the env is read inside a function those arms
  never call, so it cannot reach them. `OS_DATABASE_POOL_MIN` is deliberately not
  exposed: this path already runs `min: 0`.

### Patch Changes

- 6a180e4: fix(core,rest,services)!: a permission-store read failure now fails LOUD instead of resolving as an authenticated caller holding zero capabilities (#13279)
  
  **BREAKING** runtime behaviour change on the shared authorization resolver,
  shipped as `minor` under the repo's launch-window convention.
  
  `resolveAuthzContext`'s per-read helper `tryFind` answered a THROWN read exactly
  the way it answered an EMPTY one: `[]`. So an outage of the permission store
  resolved as a well-formed context for an authenticated principal holding no
  capabilities, and the package-management door answered
  `403 FORBIDDEN` — "Reading packages requires the `studio.access` or
  `setup.access` capability." That answer was measured byte-identical
  (`JSON.stringify` equal, against a control that separates two answers which do
  differ) to what a caller who genuinely holds nothing receives. An administrator
  was told they lack a capability, during an outage of the store that holds the
  capability.
  
  Maintainer ruling 2026-08-30, verbatim 「第一批其余同意」: `tryFind` 区分「无行」
  与「读失败」,读失败 fail-loud —— 权限库不可达时不再解析为「已认证零能力」,而是
  响亮拒绝(与真实能力拒绝的 403 可区分)。
  
  Second maintainer ruling the same day (第 5 场总监席决裁批 #9, verbatim 「同意」),
  after implementing the first one showed that "the read failed" is two facts:
  采**选项 A** —— 把 `isMissingTableError` 从 `@objectstack/metadata` 迁至
  `@objectstack/types`(core 已依赖),metadata 保留 re-export 兼容;`tryFind` 仅对
  **未被判定为「表未 provision」**的读失败抛 `AuthzStoreUnavailableError`。
  
  **What changed.** A permission-store read that is issued and throws now raises
  `AuthzStoreUnavailableError`, which carries the EXISTING ADR-0112 wire code
  `SERVICE_UNAVAILABLE` and status `503`. No code is added to the closed wire
  vocabulary and no response envelope gains or loses a key — only which declared
  code an outage selects. Doors that map thrown errors through
  `resolveThrownHttpError` answer 503 with no per-door change.
  
  **What did NOT change**, and is pinned:
  
  - A reachable, genuinely EMPTY store (reads return no rows) still resolves to
    zero capabilities.
  - A genuine capability denial still answers `403 FORBIDDEN` with its message.
  - An ABSENT engine (`ql` unwired, so no read is ever issued) still resolves to
    an empty-but-valid envelope.
  - Anonymous requests never reach the store, so an outage cannot make them loud.
  - A REAL engine whose `sys_*` tables were never provisioned resolves to zero
    capabilities, quietly — pinned to be byte-identical to the empty-store
    envelope, in every dialect spelling and in the production wrapper shape where
    the driver's phrase is on `cause` rather than the outer message.
  
  **The boundary between the two kinds of read failure.** An earlier revision of
  this changeset claimed "embedders without a data plane are unaffected". That
  claim was too broad; it is retracted here, and the gap it named is now closed
  rather than merely disclosed. A read also throws when the table was never
  PROVISIONED — a real engine, wired and reachable, whose `sys_*` tables were
  never created — and that is a supported deployment shape, not an outage. There
  "zero capabilities" is the TRUE answer rather than a fabrication: nothing is
  provisioned, so nothing was withheld. Only an UNREACHABLE store — the ruling's
  own word 不可达 — leaves the capability set unknown, and only an unknown answer
  may not be reported as a denial.
  
  Treating the two alike was measured, not theorised: it turned four CI suites
  red, all from `no such table` on `sys_user` / `sys_member` /
  `sys_user_position` / `sys_user_permission_set`. Ordinary CRUD in
  `@objectstack/client` answered `503`; batch validation errors that owe `400`
  answered `503`, because authorization refused before validation ran; runtime
  notifications answered `401` where authenticated callers must be served `200`;
  and two `.integration.test.ts` noise guards reported that the driver and engine
  diagnostics for `sys_position` stopped being emitted — the eager throw aborted
  the resolution before that later read was ever issued, so a change made to stop
  a failed read being silent had made two other channels silent.
  
  `tryFind` therefore raises `AuthzStoreUnavailableError` only for a read failure
  that is NOT positively identified as an unprovisioned table.
  
  **`isMissingTableError` moved to `@objectstack/types`.** The classifier that
  draws that boundary already existed and was already right — driver-code based
  rather than prose-sniffing, documented so that "cannot say" never means "be
  loud". It lived in `@objectstack/metadata`, which DEPENDS ON `@objectstack/core`,
  so the resolver could not import it. Rather than keep a second copy of a
  security-relevant predicate, the ruling relocated the one classifier to
  `@objectstack/types` — the package core already depends on, and the repo's own
  stated Home rule for a cross-package error predicate ("every consumer of the
  question already depends on it, so adopting the predicate never adds an edge",
  `packages/types/src/unique-violation.ts`). `@objectstack/metadata/errors` still
  exports `isMissingTableError`, re-exported from the new home, so no consumer of
  that published subpath changes.
  
  Its sibling `isSchemaAlreadyExistsError` moved with it — the two are not two
  modules but two signatures over one matcher, and separating them would have
  meant re-rolling the matcher, which is the duplication the module exists to
  prevent. Both are now exported from `@objectstack/types`; the metadata subpath
  deliberately still publishes only `isMissingTableError`, which is the only one
  anything imports through it.
  
  ⚠️ **Signed-off risk, recorded because it is load-bearing.** Gating loudness on
  a driver-error predicate was approved with its false-positive direction stated:
  mis-reading a genuine outage as "table not provisioned" silently restores the
  quiet 403 this change removes, with no thrown error and no other failing test.
  That direction is accepted, not overlooked — the predicate keys on driver codes,
  SQLSTATEs and errnos first, excludes the known superstring traps up front, and
  returns `false` for anything it does not positively recognise, so an
  unrecognised outage stays loud by default. The risk is written beside the
  predicate in `resolve-authz-context.ts` and both directions are pinned by name
  in `authz-store-unavailable.test.ts`. ⛔ Do not widen `isMissingTableError` to
  make a first boot quieter: every widening moves outages into the quiet branch.
  
  **All-transport, not just REST.** Every transport authorizing through
  `resolveAuthzContext` inherits this. Six of the eight production transports
  wrapped the call in a fail-closed `catch` that would have re-silenced the
  outage — measured, not assumed: with the resolver loud but the nets untouched,
  the package door answered `401`, i.e. the outage merely changed disguises. Those
  `catch` blocks now re-raise via `isAuthzStoreUnavailableError` and keep their
  previous behaviour for every other fault. The transport set is rebuilt from
  source and audited for set equality on every test run, so a transport added
  later cannot inherit the old silence unnoticed.
  
  Callers that treat any throw from `resolveAuthzContext` as "anonymous" should
  re-raise `isAuthzStoreUnavailableError(err)` instead: degrading it restores the
  disguise this removes.
  
  <!-- adr-0087: not-required (runtime-interface-only packages/core/src/security/resolve-authz-context.ts#ResolvedAuthzContext, packages/core/src/security/authz-store-unavailable.ts#AuthzStoreUnavailableError) The breaking surface is runtime TypeScript in `@objectstack/core`'s security module and nothing else: `resolveAuthzContext` stops always-resolving and raises `AuthzStoreUnavailableError` when a permission-store read is issued and throws. NO metadata surface is touched in either direction. No Zod schema changes, no `packages/spec` declaration is added or removed, no authorable key moves, no stored row shape changes, and no object definition is edited — a customer's metadata app is byte-for-byte unaffected, so `objectstack migrate meta` has nothing to visit and there is no tombstone to mint. The wire vocabulary is likewise untouched: `SERVICE_UNAVAILABLE` is an EXISTING `StandardErrorCode` member that `HttpStatusErrorCodeMap` already maps to 503, so this change only selects a different DECLARED code for an outage rather than adding one. Both named symbols resolve at HEAD as exported declarations whose files are not `*.zod.ts`, are not under `packages/spec/src/contracts/`, are not object definitions and are not `z.input` projections; neither is referenced in code by any metadata surface (the `packages/spec` hits for `resolveAuthzContext` are comment prose describing the envelope, which this gate masks). The channel that reaches an affected consumer is therefore code review and this changeset, never the upgrade guide: a ledger entry could not express "your fail-closed catch should re-raise this error", because there is no metadata for a migration to rewrite. -->
- 77b91bd: fix(service-datasource): derive `ConnectionEngineLike` from the engine contract instead of re-declaring it, and stop promising `registerDriver` accepts any value (#12010)
  
  `ConnectionEngineLike` — the exported view `DatasourceConnectionService` drives
  the ObjectQL `'data'` engine through — hand-declared seven engine members. The
  #12010 inventory measured what that cost, and one half of it was unsafe rather
  than merely duplicated.
  
  **The unsafe half.** The seam declared
  `registerDriver?: (driver: unknown, isDefault?: boolean) => void`,
  while the engine contract declares `registerDriver(driver: IDataDriver,
  isDefault?: boolean): void`. Under `strictFunctionTypes` that made the real
  engine **not assignable** to this view, and it told every consumer of the
  exported type that the engine accepts *any* value as a driver — which it does
  not, so a mis-shaped driver reaching `registerDriver` was a runtime problem the
  type was structured not to see. The parameter is now the contract's
  `IDataDriver`, which repairs both halves at once: the seam stops over-promising
  AND the engine becomes assignable to it.
  
  **The duplicated half.** Three members (`registerDatasourceDef`,
  `markDatasourceUnavailable`, `clearDatasourceUnavailable`) were declared by no
  contract at all when the card was filed — real `ObjectQL` methods, called
  across a package boundary, meeting no compiler on the producer side. #12248
  adjudicated all three onto `IDataEngine`, and #12482 followed with
  `syncObjectSchema`. All seven members are now **derived**
  (`Partial<Pick<IObjectQLEngine, …>>`) rather than re-written, the same #4251 B3
  move `datasource-admin-plugin.ts` already made for its sibling `DataEngineLike`
  one file over. Drift now lands as a build error here instead of a silent
  disagreement.
  
  `Partial` is preserved deliberately: `registerDriver` is required on the
  contract, while this service treats its absence as graceful degradation (the
  datasource is left metadata-only, `'skipped-no-infra'`). Making it required
  would change what a lightweight kernel does at boot.
  
  No runtime behaviour changes. The one cast the factory escape hatch still needs
  (`DatasourceDriverHandle.driver` is declared `unknown`, open to any host-built
  driver) moved to the single call site that constructs the value, and the
  `disconnect()` path dropped its cast entirely now that `getDriverByName` answers
  the contract's `IDataDriver | undefined`.
  
  **For hosts:** if you implement `ConnectionEngineLike` directly, its members are
  now the engine contract's members. An implementation whose `registerDriver`
  takes a wider parameter (`unknown`, `any`) is still accepted; one that returns a
  narrower value from `getDriverByName` than `IDataDriver | undefined` is not, and
  should answer the contract type.
- 776a098: docs(spec,service-datasource): `CryptoContext` documents the three producer vocabularies, and the AAD sentence narrows to the guarantee that holds (#12599)
  
  Documentation-only correction to the `ICryptoProvider` contract. No behavior
  changes and no schema shape changes: `gen:schema`, `gen:openapi` and `gen:docs`
  all regenerate byte-identically over this diff. It ships because the corrected
  TSDoc is emitted into the published `.d.ts`, so it is what every consumer of
  `@objectstack/spec` reads at the call site.
  
  `CryptoContext.namespace` / `.key` documented themselves as a settings
  coordinate ("Settings namespace the value belongs to" / "Specifier key within
  the namespace"), one layer below the three producers that actually construct
  the type:
  
  | producer | `ctx.namespace` | `ctx.key` | where `handle.id` is recorded |
  |---|---|---|---|
  | `SettingsService` | settings namespace | specifier key | `sys_setting.value_enc` |
  | the ObjectQL engine's secret-field path | **object name** | **field name** | a `secret:` ref on the business row |
  | the datasource secret binder | caller-supplied, default `datasource` | datasource name | a `sys_secret:` credentialsRef |
  
  The prose now names all three, and `CryptoHandle.id`, `encrypt()` and
  `rotateKey()` no longer describe `sys_setting.value_enc` as the general
  destination of a handle.
  
  The load-bearing half is the AAD sentence. It read "Helps reject ciphertexts
  that were copied across namespaces", which overstates what a binding over this
  pair can provide: `(namespace, key)` is **one flat space shared by all three
  vocabularies**, `sys_secret` declares the pair non-unique by design, and nothing
  reserves a name in one vocabulary against another. The sentence is replaced by
  the guarantee that actually holds — such a binding rejects a ciphertext swapped
  between two coordinates *within one producer's vocabulary*, and does **not**
  exclude a cross-vocabulary pair. The docblock records this as the contract's
  present state and names the intended end state (a producer-discriminated AAD)
  so the weak guard is not read as the designed one.
  
  The same settings-only prose on `DatasourceSecretBinderDeps.namespace`
  ("Settings namespace recorded on the secret row") is corrected in the same
  change.
  
  Recorded under the maintainer ruling of 2026-08-27 on #12599 (Option A now,
  with the producer-discriminated AAD recorded as direction in its own ADR).
- fa5d137: feat(devx,datasource,automation): published `src/**` may only import workspace packages it declares (#10062)
  
  A package's non-test `src/**` was free to import any workspace package,
  declared or not, and nothing checked it. The class was filed with one member
  and a mitigation — the import was type-only, so nothing reached the emitted
  JavaScript and rollup-plugin-dts inlined the declaration rather than naming an
  unresolvable module. It grew to four members with no signal, and one of them
  killed the mitigation: `service-automation/src/flow-precedence.ts` **value**
  imports from `@objectstack/objectql`, which it does not declare, and because
  the shared tsup config externalises only `dependencies`/`peerDependencies`, the
  bundler answered by inlining objectql's implementation into
  `service-automation/dist/index.js` — a second copy of another package's code,
  kept correct by build configuration alone.
  
  `pnpm check:undeclared-dep-imports` is the gate, and the per-member fixes here
  are decided one at a time rather than by a uniform policy — declaring makes a
  coupling real and installable, routing it away removes it, and the two are not
  interchangeable:
  
  * **`@objectstack/service-datasource`** now declares `@objectstack/driver-sql`
    and `@objectstack/driver-memory` as **dependencies**. Both are loaded through
    an *unguarded* `await import(...)` on the postgres, mysql, sqlite and memory
    arms, so a consumer reaching one of those paths needed a package it was never
    told to install, and would have met `ERR_MODULE_NOT_FOUND` rather than a
    diagnosis. The three *guarded* driver arms — `@objectstack/driver-sqlite-wasm`,
    `@objectstack/driver-mongodb`, `@objectstack/driver-turso` — are deliberately
    left undeclared: each load sits in a `try`/`catch` that answers an absent
    package with the fault, the consequence and the install command, and each
    rides as an optional install. Declaring them would install them (turso drags
    `@libsql/client`'s native bindings) and, measured on this branch, takes a live
    assertion out of the tree: `default-datasource-driver-factory.test.ts` reaches
    the missing-package arm with no stub precisely because the package does not
    resolve from here.
  * **`@objectstack/metadata-core`** now owns the ADR-0029 D9.6 provenance pair,
    `isCodeArtifactBody` and `isTenantAuthored`, sunk out of
    `@objectstack/objectql`'s registry by the same criterion as the write-verb
    dispatch predicates and the audit governance table beside them: a second layer
    needs the answer and the reverse import would either close a cycle or make the
    consumer depend on the whole data engine for one predicate. `objectql`
    re-exports `isCodeArtifactBody` from its original path, so its public API is
    unchanged; `service-automation` imports it from `metadata-core`, which it
    already declared, and its bundle no longer carries a copy of objectql's code.
  
  Two members stay recorded rather than remediated, because the tree already
  carries the decision not to declare them together with its reason
  (`@objectstack/runtime` → `@objectstack/driver-turso`, whose bare `import()` is
  a host-replaceable default thunk under #6268; `@objectstack/rest` →
  `@objectstack/objectql`, whose absence must degrade to `501 NOT_IMPLEMENTED`
  rather than fail module load). Their ledger rows carry mechanical evidence and
  go red the moment that evidence stops holding — in particular, a `type-only`
  row reds on the day its import becomes a value import, which is exactly the
  transition nothing caught the first time.
- ba64877: Deleting a datasource now evicts its driver from the data-engine registry, so `/api/v1/ready` recovers without a process restart
  
  **BREAKING** `IObjectQLEngine` gains a REQUIRED member, shipped as `minor`
  under the repo's launch-window convention for breaking changes.
  
  `unregisterDriver(name: string): boolean` is additive for CONSUMERS — nothing
  they already call changes — but it breaks any third-party *implementer* of
  `IObjectQLEngine` at compile time, and the interface is on the published
  surface (`packages/spec/src/contracts/index.ts` re-exports it and `./contracts`
  is a published export path). Graded `minor` to match this contract's own
  precedent: the three prior changes to it all took `minor`, including one that
  added five members that were **all optional** and therefore broke nobody by
  construction. A required member grading below that would be inconsistent.
  
  The ObjectQL driver registry had a `registerDriver` door and no counterpart, so
  nothing could ever leave it. Deleting a datasource emptied the admin door while
  `GET /api/v1/ready` kept naming the deleted datasource's driver — the readiness
  probe reports whatever `checkDriversHealth()` finds in that registry — and on a
  multi-replica deployment the only recovery was restarting every process.
  
  `IObjectQLEngine` gains `unregisterDriver(name)`, the removal counterpart of
  `registerDriver`. The registry owns the invariant rather than each caller: an
  eviction has to drop the driver entry, clear the `defaultDriver` NAME when it
  pointed at the evicted driver (otherwise `getDefaultDriverName()` answers with a
  name nothing backs), and drop the datasource definition that has no removal door
  of its own. Evicting does not disconnect the pool — teardown belongs to whoever
  owns it.
  
  Three lifecycle paths now use it:
  
  - **Datasource delete / pool teardown** — `DatasourceConnectionService.disconnect()`
    evicts after closing the pool, which is the path `DELETE /api/v1/datasources/:name`
    reaches. The default driver is evicted under its natural registered name.
  - **Failed-start rollback** — a connect that throws after registering now rolls
    that registration back, instead of leaving a driver the admin list reports as
    failed and the readiness probe still pings.
  - **Engine teardown** — `destroy()` disconnects and then evicts, so a destroyed
    engine no longer reports drivers whose pools it has already closed.
  
  Eviction is per-replica, matching how driver registration already works
  (each replica registers pools from the shared datasource records at boot);
  propagating it cluster-wide would need a broadcast channel the driver registry
  does not have today.
  
  <!-- adr-0087: not-required (no-migration-prescription) this change is purely ADDITIVE: `IObjectQLEngine` gains a member and nothing is renamed, retired or converted, so there is no authored metadata for `objectstack migrate meta` to rewrite and no migration to prescribe. The breaking half is compile-time only, against third-party IMPLEMENTERS of the interface; consumers are unaffected. Deliberately NOT claimed as runtime-interface-only: this gate classifies packages/spec/src/contracts/** as a metadata surface, so that category is false here even though the symbol is a TypeScript interface with no Zod schema behind it. -->
- e7191ce: fix(build): give each `exports` condition its own `types` target in the 28 dual-build packages (#13112)
  
  **Published-surface change, zero runtime change.** No emitted byte moves; what
  moves is which declaration file a resolver READS. Maintainer ruling 2026-08-29
  (decision batch #3, verbatim 「同意」) chose declaring the files over deleting
  them.
  
  ## What was wrong
  
  These 28 packages are `"type": "module"` and dual-built, and each spelled one
  `types` condition as a **sibling** of `import`/`require`:
  
  ```json
  "exports": { ".": {
    "types": "./dist/index.d.ts", "import": "./dist/index.js", "require": "./dist/index.cjs"
  } }
  ```
  
  A sibling `types` answers for **both** conditions, so a CommonJS consumer was
  handed `dist/index.d.ts` — an ES-module declaration, because the package is
  `"type": "module"` — for an entry point it reaches with `require`. Measured with
  `tsc --traceResolution` on a `"type": "commonjs"` fixture at `moduleResolution:
  node16`:
  
  ```
  error TS1479: The current file is a CommonJS module whose imports will produce
  'require' calls; however, the referenced file is an ECMAScript module and cannot
  be imported with 'require'.
  ```
  
  The JavaScript at `dist/index.cjs` loads perfectly (`check:dual-build-cjs-loads`
  has asserted that for months). It is the **types** that told the consumer the
  supported `require` entry point could not be required. The `dist/index.d.cts`
  twin tsup emits beside it — 36 files, 5,517,701 B on this build — was named by
  no condition at all and shipped in every tarball unreachable.
  
  ## What changed
  
  Each condition now names its own declaration, the shape TypeScript documents:
  
  ```json
  "exports": { ".": {
    "import":  { "types": "./dist/index.d.ts",  "default": "./dist/index.js" },
    "require": { "types": "./dist/index.d.cts", "default": "./dist/index.cjs" }
  } }
  ```
  
  33 entry points across 27 packages, subpaths included. The root `types` field is
  untouched, so `node10` resolvers are unaffected; the `import` condition resolves
  exactly what it resolved before, measured as an unchanged control in the same
  run.
  
  ## `@objectstack/core` is deliberately NOT changed
  
  Splitting a declaration in two makes TypeScript compare it nominally, and
  `ObjectKernel` carries a `private plugins` member that reaches every plugin
  through `PluginContext.getKernel()`. With core split, whole-repo `pnpm build`
  fails in `@objectstack/verify` with 5 × TS2345 ("Types have separate
  declarations of a private property 'plugins'"); with core held back and the
  other 27 split, 71/71 tasks pass. So core keeps the sibling-`types` shape and
  its two `.d.cts` files (220,854 B) stay unreachable, declared as such in
  `check:dual-build-cjs-loads`. Splitting it needs a decision about core's public
  types, not about an exports map.
  
  ## For consumers
  
  - **ESM consumers: nothing changes.** Same declaration file, byte for byte.
  - **CJS consumers under `node16`/`nodenext`: TS1479 goes away** and the
    declarations they get are the ones built for CommonJS.
  - **`node10` / `moduleResolution: node` consumers: nothing changes** — they never
    read `exports`.
  - Nothing is removed: every path that resolved before still resolves.
  
  Packages that are CJS-first (`require` → `./dist/index.js`, no `"type": "module"`)
  were already correct and are untouched — their `dist/index.d.ts` really is the
  CommonJS declaration. Their ESM mirror (an unreachable `.d.mts` under the
  `import` condition) is a separate, larger population and is filed separately per
  the ruling, not fixed here.
  
  `check:dual-build-cjs-loads` grew a fourth invariant (TYPED) that reds on the old
  shape, so the drift cannot return silently.
- 30d96ab: `ExternalDatasourceServicePlugin` types the `'data'` service with the real engine contract (`IDataEngine`, `@objectstack/spec/contracts`) and deletes its private structural `DataEngineLike` re-declaration — the workaround the untyped `IDataEngine.introspectDatasource()` forced (#11493). The introspection fallback branch now probes `getDriverByName?` (the registry member the contract declares) instead of `getDatasourceDriver?`, a spelling no engine in either repository ever had, so the degradation path is reachable for the first time.
- bbf1167: `importObject` now refuses an explicit `opts.name` that violates the ADR-0028
  namespace-prefix rule (#11061). The override used to be taken verbatim
  (`opts.name ?? draft.name`) and persisted through `metadata.register('object',
  …)` — the one runtime write path no namespace gate looks at — so
  `POST /api/v1/datasources/:name/external/tables/:remote/import` with
  `{"name": "customers"}` minted an unprefixed federated object that
  `defineStack()` and the publish pre-flight would both have refused.
  
  The refusal answers `400 EXTERNAL_IMPORT_ERROR` (the family's registered
  ADR-0112 code, in the #8016 thrown-refusal shape) carrying
  `validateObjectNamespacePrefix`'s own actionable message — the same text the
  publish gate serves for the identical violation, e.g. `Object 'customers' is
  missing the package namespace prefix. Rename it to 'wh_customers' (namespace =
  'wh').` A compliant override (`wh_customers`), a `sys_*` platform-reserved
  name, and any override on a datasource whose package resolves no namespace are
  accepted exactly as before; the derived-name path (no `name` in the body) is
  unchanged.
- 51ecb2f: feat(spec): treat a nested datasource-config credential position identically to the top-level key it mirrors — derived at every depth, on both doors (#13405)
  
  **BREAKING** accept-set narrowing, the nested closure of the #9040 family. A
  credential under the very spelling the top level refuses and redacts — one
  object level down (`options.auth.token`, `options.pool.password`, a
  `tunnel.password` on a contract-less driver) — was accepted at publish and
  served back by every datasource read door in cleartext with
  `redactedConfigKeys: []`, because the read side's nested judgment was only the
  hand-enumerated `passthroughSecretPaths` table and the write side had no nested
  name judgment at all.
  
  Both sides are now derived from ONE source instead of hand-maintained:
  
  - The canonical credential spellings and former aliases moved to
    `driver/common.zod.ts` (`CREDENTIAL_KEY_SPELLINGS`) — the bottom of the
    driver-schema import graph — so the write door's passthrough walk and the
    read redactor consume the same list (#8300's no-second-copy posture applied
    to the list itself).
  - **Read door** (`redactDatasourceConfig`, behind both consumers — the
    datasource-admin routes and the kernel per-type redaction hook): the
    credential-name judgment and the URL composite (userinfo + query params) now
    run at EVERY object depth, for every driver, contract-less included. Nested
    removals are reported as dotted paths in `redactedKeys`, plus a new
    `redactedPaths` field carrying exact segments. `passthroughSecretPaths`
    remains only as the residue it always should have been: CLIENT-MEASURED
    secret spellings (`proxyPassword`, `key`, `passphrase`, …) that mirror no
    top-level key.
  - **Write door** (`credentialFreeMongoOptions`): a non-empty string under a
    credential-spelled key is refused at any object depth of the mongodb
    `options` passthrough, with a prescription that does not inherit the
    `auth.password`-only "wins over" reassurance. The measured `auth.password`
    refusal keeps its own message; nothing is double-reported.
  - **Schema derivation walked at depth**: `refusedCredentialPaths` /
    `refusedCredentialPathsOfSchema` extend the `z.never()` derivation below the
    top level, so a driver contract that refuses a key inside a nested object
    shape is covered the day it lands (none exists today — pinned per driver).
  - **Arrays are off the walk** on both doors — the same structural line
    `valueAtPath`/`withoutPath` already drew — so row-shaped data (memory's
    `initialData` seeds) keeps its own fields without a per-driver exclusion
    list.
  - `restoreRedactedConfig` (service-datasource) is now DERIVED from the
    redactor instead of mirroring it rule by rule: it grafts stored material
    back wherever the patch is indistinguishable from what the read path served,
    so an untouched "Save" on an affected legacy row keeps its stored material
    for every current and future redaction source, and an author's edit always
    wins. The metadata write door's generic `carryForwardRedactedValues` already
    walks the dotted paths and needs no change.
  
  Semantic migration entry
  `datasource-config-options-nested-credential-spelling-refused` (protocol major
  18) carries the authored-artifact upgrade: remove the nested key, or bind the
  real secret through `external.credentialsRef` / the connection form.
  
  <!-- adr-0087: registered datasource-config-options-nested-credential-spelling-refused -->
- 090f230: fix(datasource,runtime): declare the guarded optional-driver loads as optional peers, so a consumer is told at install time (#12943)
  
  Five guarded `await import(...)` loads of workspace driver packages sat in
  published `src/**` with no manifest declaration a consumer could see:
  `@objectstack/service-datasource` reaches `driver-turso`, `driver-sqlite-wasm`
  (twice) and `driver-mongodb`, and `@objectstack/runtime` reaches `driver-turso`.
  `driver-mongodb` and `driver-sqlite-wasm` were `devDependencies` of
  `service-datasource`, which tells an installing consumer nothing at all;
  `driver-turso` was in no section of either manifest.
  
  Each is now an optional `peerDependencies` entry with
  `peerDependenciesMeta: { optional: true }` — the form `@objectstack/cli` already
  uses for `driver-turso`. **Nothing is installed and no code path changes**: an
  optional peer declares a relationship that already existed at runtime, so
  `npm ls`, a lockfile, an audit tool and a reader of the manifest can all see the
  driver a datasource may ask for, instead of learning about it only by hitting
  the failure arm. The runtime errors were already good — each carries its install
  command as data — but they arrive at the moment of failure rather than at
  install time.
  
  The `rest` to `objectql` occurrence of the same shape is deliberately left
  alone: `@objectstack/rest`'s non-coupling to the data engine is a stated
  architectural position, not a hygiene gap.
  
  Three test pins had reached their missing-package arm with no stub, because the
  undeclared package genuinely did not resolve from the importing package. pnpm
  links an optional workspace peer, so that is no longer true, and each pin's own
  comment had said in advance what to do about it. All three now stage the absence
  (`vi.doMock` with the resolver's own `ERR_MODULE_NOT_FOUND`) and keep every
  assertion, including the typed-identity ones that make `serve.ts`'s
  `e instanceof MissingDriverPackageError` boot-fatality branch meaningful.
- 735f5c7: **Federation:** `SchemaDiffEntry` gains a distinct `unreachable` kind — "the remote could not be read" is no longer reported as `missing_table`, and a transient outage no longer aborts boot under the default `onMismatch: 'fail'` (#11166, maintainer ruling 2026-08-23).
  
  `ExternalDatasourceService.validateEach` used to convert **any** per-object validation throw — including `connect ECONNREFUSED` from remote introspection — into a `{ kind: 'missing_table', severity: 'error' }` row, indistinguishable from a genuinely dropped table. Downstream, that shape meant: the boot gate (`ExternalValidationPlugin.runValidation`) aborted startup for a 30-second network blip, and the background drift checker raised `external.schema.drift` events claiming the schema changed on every tick the remote stayed down.
  
  Now:
  
  - **`@objectstack/spec`** (minor): `SchemaDiffEntryKind` adds `'unreachable'` — the one kind that asserts *nothing about the remote schema*; it states that validation was indeterminate because the remote (or the object definition) could not be read. The throwing error's text is carried in `actual`. Every other kind remains a measured fact about a schema that was successfully read. Additive: existing entries and their meanings are unchanged. Consumers that exhaustively switch on the kind union (e.g. a `Record<SchemaDiffEntryKind, …>`) will get a compile-time prompt to label the new member; non-exhaustive consumers see a new string value at runtime and should render it as-is.
  - **`@objectstack/service-datasource`** (patch): the per-object catch in `validateEach` classifies every throw as `unreachable` (rows stay `ok: false`, `severity: 'error'`). `missing_table` is still reported — but only from its measured branch: a table absent from an introspection that returned.
  - **`@objectstack/runtime`** (patch): the boot gate no longer feeds `unreachable` rows to the `onMismatch` policy — no abort under `fail`; instead it logs a loud `warn` naming the datasource, the object, the underlying error, and that the object's schema is unverified for this boot, under every `onMismatch` value. Measured mismatches keep the existing policy behavior, including sitting beside an unreachable row in the same report. The drift checker still emits `external.schema.drift` for unreachable rows (consumers discriminate on `kind`), but its operator-facing summary now says "could not read the remote", never "drift detected", for them.
- 29d0676: `validateAll`/`validateDatasource` now read each datasource's live schema once per sweep instead of once per federated object: the sweep threads a per-call introspection memo through the validation body, so M objects on one datasource cost one remote introspection round-trip (a rejected read is shared the same way — one connection attempt, M failure rows). The memo lives and dies inside a single call, so a long-lived service never serves a stale schema to a later sweep, and direct `validateObject` calls still read live every time. The `IExternalDatasourceService.validateAll` docstring, which promised "parallelised per datasource" while the implementation parallelised per object, now states the actual behaviour.
- Updated dependencies [809d417]
- Updated dependencies [387e231]
- Updated dependencies [f794e4e]
- Updated dependencies [cae2169]
- Updated dependencies [b812a54]
- Updated dependencies [2d4fa75]
- Updated dependencies [0e4e51b]
- Updated dependencies [e84bbf6]
- Updated dependencies [effae80]
- Updated dependencies [efb3513]
- Updated dependencies [d62f990]
- Updated dependencies [c45d8e6]
- Updated dependencies [2e3e8c7]
- Updated dependencies [e621291]
- Updated dependencies [655b106]
- Updated dependencies [40a93b5]
- Updated dependencies [ef52884]
- Updated dependencies [101ad2c]
- Updated dependencies [d5b330d]
- Updated dependencies [9e1b2de]
- Updated dependencies [dda969c]
- Updated dependencies [1f45690]
- Updated dependencies [277948f]
- Updated dependencies [8bdd955]
- Updated dependencies [f3bbbef]
- Updated dependencies [4f24e9d]
- Updated dependencies [e27583e]
- Updated dependencies [4bd6faa]
- Updated dependencies [86cbe37]
- Updated dependencies [6a180e4]
- Updated dependencies [474242f]
- Updated dependencies [63cd487]
- Updated dependencies [bd4aa4e]
- Updated dependencies [803eaab]
- Updated dependencies [f8e8f03]
- Updated dependencies [983edf1]
- Updated dependencies [eae824e]
- Updated dependencies [178f90c]
- Updated dependencies [f6fa22c]
- Updated dependencies [8a483b3]
- Updated dependencies [84de7e3]
- Updated dependencies [3bc2e38]
- Updated dependencies [34e8099]
- Updated dependencies [97bcd99]
- Updated dependencies [df59de0]
- Updated dependencies [96e25a8]
- Updated dependencies [f75a38a]
- Updated dependencies [7a25e7d]
- Updated dependencies [1fa05a6]
- Updated dependencies [c85a265]
- Updated dependencies [dcb10a5]
- Updated dependencies [773a999]
- Updated dependencies [35dffea]
- Updated dependencies [d8024f0]
- Updated dependencies [8120808]
- Updated dependencies [0010797]
- Updated dependencies [776a098]
- Updated dependencies [5060877]
- Updated dependencies [4f6325d]
- Updated dependencies [52954c0]
- Updated dependencies [2aa8456]
- Updated dependencies [93809a3]
- Updated dependencies [7c0d0c3]
- Updated dependencies [daae7aa]
- Updated dependencies [8dc22d6]
- Updated dependencies [279431e]
- Updated dependencies [948dd6b]
- Updated dependencies [3b4c56c]
- Updated dependencies [ae8edd2]
- Updated dependencies [e25403c]
- Updated dependencies [a81aa9d]
- Updated dependencies [f9ffd01]
- Updated dependencies [64baa68]
- Updated dependencies [9fa70d7]
- Updated dependencies [09db64a]
- Updated dependencies [92916e7]
- Updated dependencies [a84f3ea]
- Updated dependencies [f2eaae8]
- Updated dependencies [09f9361]
- Updated dependencies [c804f0c]
- Updated dependencies [34d3011]
- Updated dependencies [4642f4c]
- Updated dependencies [de96cf4]
- Updated dependencies [b7f645a]
- Updated dependencies [56c093c]
- Updated dependencies [c09451b]
- Updated dependencies [93940d4]
- Updated dependencies [aa3f9ba]
- Updated dependencies [ba64877]
- Updated dependencies [9d3c04d]
- Updated dependencies [d29e42f]
- Updated dependencies [87ad30c]
- Updated dependencies [fcd0efc]
- Updated dependencies [d0e3a88]
- Updated dependencies [3f42920]
- Updated dependencies [dd4113e]
- Updated dependencies [992161b]
- Updated dependencies [ebcc34e]
- Updated dependencies [64505a5]
- Updated dependencies [ca3fd4b]
- Updated dependencies [7345308]
- Updated dependencies [79b6a22]
- Updated dependencies [30d96ab]
- Updated dependencies [f658793]
- Updated dependencies [c95ad19]
- Updated dependencies [e58ea8b]
- Updated dependencies [4a17645]
- Updated dependencies [3795c5f]
- Updated dependencies [8ab926b]
- Updated dependencies [9dac1ae]
- Updated dependencies [7317cf2]
- Updated dependencies [e25e839]
- Updated dependencies [5997207]
- Updated dependencies [8b13cc8]
- Updated dependencies [4a4a35d]
- Updated dependencies [4a4a35d]
- Updated dependencies [86e765a]
- Updated dependencies [1d7e76a]
- Updated dependencies [53dc739]
- Updated dependencies [fd289be]
- Updated dependencies [03bf7b1]
- Updated dependencies [f90e820]
- Updated dependencies [18d816a]
- Updated dependencies [e8bd715]
- Updated dependencies [b91c351]
- Updated dependencies [a28a3c0]
- Updated dependencies [daeaaf9]
- Updated dependencies [c459da6]
- Updated dependencies [e914733]
- Updated dependencies [f887e52]
- Updated dependencies [881f8d8]
- Updated dependencies [3bfa1e6]
- Updated dependencies [0a8ebf3]
- Updated dependencies [901355c]
- Updated dependencies [107bb4b]
- Updated dependencies [34ce8e7]
- Updated dependencies [33681ea]
- Updated dependencies [bfe13c8]
- Updated dependencies [0fb3044]
- Updated dependencies [4635f3e]
- Updated dependencies [fd289be]
- Updated dependencies [ee3595c]
- Updated dependencies [b2eab95]
- Updated dependencies [93940d4]
- Updated dependencies [3a04b01]
- Updated dependencies [45b9051]
- Updated dependencies [b9e9227]
- Updated dependencies [d395692]
- Updated dependencies [5894d30]
- Updated dependencies [a3765f6]
- Updated dependencies [2d5cee3]
- Updated dependencies [e22158f]
- Updated dependencies [7404925]
- Updated dependencies [0c2334f]
- Updated dependencies [e062370]
- Updated dependencies [778c59f]
- Updated dependencies [d2619fd]
- Updated dependencies [af56546]
- Updated dependencies [6acb11a]
- Updated dependencies [33c5fd3]
- Updated dependencies [20b0fdb]
- Updated dependencies [905019b]
- Updated dependencies [a286411]
- Updated dependencies [98c0d33]
- Updated dependencies [368a82e]
- Updated dependencies [a3d5724]
- Updated dependencies [93ea19b]
- Updated dependencies [9ee2dcf]
- Updated dependencies [8cb96ec]
- Updated dependencies [8f10a79]
- Updated dependencies [6269a55]
- Updated dependencies [a17da05]
- Updated dependencies [a8c00e2]
- Updated dependencies [22e5236]
- Updated dependencies [0fb8760]
- Updated dependencies [df18120]
- Updated dependencies [e5ce2ed]
- Updated dependencies [be21955]
- Updated dependencies [bc56e18]
- Updated dependencies [be21955]
- Updated dependencies [a9ee989]
- Updated dependencies [4d0d944]
- Updated dependencies [15d58db]
- Updated dependencies [d63b014]
- Updated dependencies [ff37576]
- Updated dependencies [9abe4e4]
- Updated dependencies [2cc7122]
- Updated dependencies [178325b]
- Updated dependencies [50d6c92]
- Updated dependencies [9e0ba21]
- Updated dependencies [311433f]
- Updated dependencies [0e5bea6]
- Updated dependencies [3e5ad08]
- Updated dependencies [9abe4e4]
- Updated dependencies [b7131f3]
- Updated dependencies [e5812fa]
- Updated dependencies [c4ecf0c]
- Updated dependencies [eaba72e]
- Updated dependencies [2cf35d4]
- Updated dependencies [602d4a0]
- Updated dependencies [795d14e]
- Updated dependencies [7085f90]
- Updated dependencies [dee4dd4]
- Updated dependencies [e40a28c]
- Updated dependencies [7e83932]
- Updated dependencies [ce7e497]
- Updated dependencies [51ecb2f]
- Updated dependencies [9086761]
- Updated dependencies [42a117b]
- Updated dependencies [1401ae7]
- Updated dependencies [4297fe7]
- Updated dependencies [e398863]
- Updated dependencies [d16df74]
- Updated dependencies [f11fc61]
- Updated dependencies [e808890]
- Updated dependencies [8f79379]
- Updated dependencies [e6ca40e]
- Updated dependencies [0c77ea4]
- Updated dependencies [52954c0]
- Updated dependencies [89eb997]
- Updated dependencies [7131f12]
- Updated dependencies [aa5994e]
- Updated dependencies [be93457]
- Updated dependencies [a65db76]
- Updated dependencies [56cc64d]
- Updated dependencies [2cf5a96]
- Updated dependencies [15eb2c9]
- Updated dependencies [5691b07]
- Updated dependencies [431d2fb]
- Updated dependencies [2a6122b]
- Updated dependencies [225e769]
- Updated dependencies [8af88dd]
- Updated dependencies [fb5fbb8]
- Updated dependencies [c05b40b]
- Updated dependencies [80f1dcd]
- Updated dependencies [6c6157a]
- Updated dependencies [d7b3963]
- Updated dependencies [33184fd]
- Updated dependencies [7c41693]
- Updated dependencies [b72db01]
- Updated dependencies [dce5cd4]
- Updated dependencies [9688f58]
- Updated dependencies [556ebc1]
- Updated dependencies [177ebdc]
- Updated dependencies [8d237b4]
- Updated dependencies [2d2e6f0]
- Updated dependencies [2d8dd8d]
- Updated dependencies [22d573e]
- Updated dependencies [b5a2398]
- Updated dependencies [348860c]
- Updated dependencies [5383fa6]
- Updated dependencies [5b3ff63]
- Updated dependencies [1a6a19c]
- Updated dependencies [527e050]
- Updated dependencies [dd33bf9]
- Updated dependencies [4cb2a90]
- Updated dependencies [6757eb2]
- Updated dependencies [74a7804]
- Updated dependencies [53d3689]
- Updated dependencies [b3a63d3]
- Updated dependencies [1c66fe4]
- Updated dependencies [49f0dcf]
- Updated dependencies [033a34c]
- Updated dependencies [4d25d22]
- Updated dependencies [1ffee51]
- Updated dependencies [b826390]
- Updated dependencies [5ae4303]
- Updated dependencies [ece4dad]
- Updated dependencies [e9b377e]
- Updated dependencies [146f448]
- Updated dependencies [735f5c7]
- Updated dependencies [a7e18de]
- Updated dependencies [366f895]
- Updated dependencies [dc75ba8]
- Updated dependencies [cce0aa9]
- Updated dependencies [e764507]
- Updated dependencies [cff17af]
- Updated dependencies [39404f3]
- Updated dependencies [ca1965f]
- Updated dependencies [8619f95]
- Updated dependencies [b706af9]
- Updated dependencies [db8c288]
- Updated dependencies [0e5fe7f]
- Updated dependencies [add4360]
- Updated dependencies [cd13488]
- Updated dependencies [df1c75c]
- Updated dependencies [fc9ba76]
- Updated dependencies [0f94cc7]
- Updated dependencies [a11c1a5]
- Updated dependencies [71f9cd1]
- Updated dependencies [ee17d86]
- Updated dependencies [cdbd920]
- Updated dependencies [18c432e]
- Updated dependencies [3c418c4]
- Updated dependencies [fa8715a]
- Updated dependencies [a933ed7]
- Updated dependencies [b3ca463]
- Updated dependencies [a933ed7]
- Updated dependencies [0d4a6a8]
- Updated dependencies [518d5e5]
- Updated dependencies [6643ba1]
- Updated dependencies [eeba2ef]
- Updated dependencies [ec4c4d2]
- Updated dependencies [424f73c]
- Updated dependencies [cccbe51]
- Updated dependencies [a8d6b1d]
- Updated dependencies [e4a7695]
- Updated dependencies [87075b1]
- Updated dependencies [fc58a99]
- Updated dependencies [14cfc00]
- Updated dependencies [1c6f7b4]
- Updated dependencies [e854a53]
- Updated dependencies [07cced5]
- Updated dependencies [3956069]
- Updated dependencies [dfebfc8]
- Updated dependencies [5dd3bc9]
- Updated dependencies [9f4a6d5]
- Updated dependencies [4045b95]
- Updated dependencies [7adcd07]
- Updated dependencies [f5a7f9c]
- Updated dependencies [d028b37]
- Updated dependencies [c49afd0]
- Updated dependencies [f7b25c5]
- Updated dependencies [122ef38]
- Updated dependencies [4a37870]
- Updated dependencies [428f9b2]
- Updated dependencies [aa7ff56]
- Updated dependencies [c41b42e]
- Updated dependencies [c4db311]
- Updated dependencies [750fff5]
- Updated dependencies [c19035e]
- Updated dependencies [ececf7a]
- Updated dependencies [d173125]
- Updated dependencies [ed44512]
- Updated dependencies [242eb0a]
- Updated dependencies [443f0d3]
- Updated dependencies [8eeca27]
- Updated dependencies [8425c17]
- Updated dependencies [a5ef1d8]
- Updated dependencies [87ad30c]
- Updated dependencies [772d5de]
- Updated dependencies [ce80ec2]
- Updated dependencies [f24c90d]
- Updated dependencies [b372318]
- Updated dependencies [97a2263]
- Updated dependencies [29d0676]
- Updated dependencies [0169d49]
- Updated dependencies [6bd3231]
- Updated dependencies [1246b4c]
- Updated dependencies [d2b5ba8]
- Updated dependencies [b799ac5]
- Updated dependencies [8f74307]
- Updated dependencies [d23dc08]
- Updated dependencies [644ad50]
- Updated dependencies [9735662]
- Updated dependencies [4d5b4f8]
- Updated dependencies [0da7cd2]
- Updated dependencies [28a5c3e]
- Updated dependencies [4bc18e5]
- Updated dependencies [faed589]
  - @objectstack/spec@17.3.0
  - @objectstack/core@17.3.0
  - @objectstack/driver-sql@17.3.0
  - @objectstack/types@17.3.0
  - @objectstack/driver-memory@17.3.0
  - @objectstack/driver-mongodb@17.3.0
  - @objectstack/driver-turso@17.3.0
  - @objectstack/driver-sqlite-wasm@17.3.0

## 17.2.0

### Patch Changes

- e634ecf: fix(rest): `POST /datasources/:name/external/validate` does URL-scoped work (#10537)
  
  The route asked the `external-datasource` service for `validateAll()` — every
  federated object on every federated datasource, each validation driving a live
  `introspect(datasource)` remote-schema read — and then kept only the rows whose
  `datasource` matched the URL. The rows it kept were correct; the *work* was not
  scoped, so one datasource's health check paid for N datasources' remote
  round-trips and threw most of the measurement away. An unreachable *unrelated*
  remote slowed the answer for the datasource actually asked about (and produced
  rows that were then filtered off).
  
  Measured at the branch point, through the real Hono adapter and the real
  `ExternalDatasourceService` over a recording introspector: a request for one of
  three federated datasources introspected `['wh_a', 'wh_b', 'wh_c']`. A request
  naming a datasource that does not exist introspected all three as well, to
  answer the empty report it already answered.
  
  `ExternalDatasourceService` now carries `validateDatasource(datasource)`, the
  scoped twin of the sweep composed from the same primitives (`listObjects` →
  filter → `validateObject`) and the same per-object catch, and the route calls
  it. Same request answers `['wh_a']`; an unknown name answers `[]`.
  
  **No response change.** The rows the post-filter used to keep are the rows the
  scoped composition returns — same objects, same diffs, same `data.ok` verdict,
  same `200`, the same `400 EXTERNAL_DATASOURCE_ERROR` when the service refuses,
  the same `503 SERVICE_UNAVAILABLE` when federation is not wired in, and an
  unknown `:name` still answers an empty, vacuously `ok` report rather than a
  `404`. The selection is keyed on `o.datasource ?? 'default'`, which is exactly
  the value `validateObject` reports back as `result.datasource`, so "the rows the
  sweep would have kept" and "the objects this selects" are the same set — pinned
  directly, in both packages, by comparing the scoped answer against the
  sweep-then-filter answer rather than against a remembered body.
  
  Because the output was already right, the pins that matter here are about the
  CALL RECORD, not the body: `external-datasource-validate-scope.test.ts` asserts
  which datasources were introspected and that `validateAll()` is not called at
  all, over a fixture carrying three federated datasources so the assertion can
  actually fail. A body-only test passes on both sides of this change.
  
  `validateDatasource` is **not** on `IExternalDatasourceService`: the contract
  offers `validateObject(objectName)` and `validateAll()`, and adding a
  per-datasource spelling to it is a spec-surface decision to take on its own
  terms. The composition therefore lives in the service — the only registrant of
  the `external-datasource` slot — and the REST registrar probes for it. A wired
  service with no scoped spelling takes the same `503` arm every other route in
  this family takes when the service cannot serve it, deliberately *not* a silent
  fallback to the fan-out: a fallback would leave the old behaviour reachable on a
  path no test drives.
  
  Unchanged: `validateAll()` itself, and the boot-validation sweep in
  `packages/runtime` that legitimately validates every federated object.
- f76fe42: Restore the introspected primary key in the persisted `external_catalog`
  (#10676). `ExternalDatasourceService` reads `column.primaryKey` — the
  `packages/spec` `IntrospectedColumn` spelling — but `plugin.ts` hands it the
  driver's `introspectSchema()` result unmodified, and `SqlDriver` (and
  `SqliteWasmDriver`, which extends it) speaks the other `IntrospectedColumn`
  contract, from `packages/objectql/src/util.ts`: it sets `column.isPrimary` and
  fills `table.primaryKeys`, never `column.primaryKey`.
  
  Measured against a live SQLite database: for a table declared
  `primary key (id)`, the driver's `id` column carries `isPrimary: true` and the
  table carries `primaryKeys: ['id']`, while `primaryKey` is `undefined`. Because
  `ExternalCatalogSchema` defaults `primaryKey` to `false`, `refreshCatalog`
  persisted a catalog in which **every** column of **every** remote table claimed
  not to be part of the remote key — so Studio's schema browser and the boot gate
  read a catalog that shows no primary keys at all.
  
  The seam now reads the union of all three signals (`primaryKey`, `isPrimary`,
  `table.primaryKeys`) rather than any one of them. No in-tree producer uses a
  `false` to negate a key another signal asserts, and taking the union means a
  producer that fills only the table-level list — or only the per-column flag —
  cannot lose half a composite key. No response or record shape changes: a field
  that should always have carried the introspected value starts carrying it.
  
  The regression pin drives the service off a **real** `SqlDriver.introspectSchema()`
  result rather than a hand-written fixture. The pre-existing suite could not see
  this defect precisely because it hand-wrote its fixture in the spec spelling, so
  no test ever fed the service what a driver actually emits.
  
  Not fixed here: `generateObjectDraft` still drops the key from the generated
  object definition. Its destination is an open contract question rather than a
  missing read — `fields.<name>.primaryKey` is **not** an authorable spec field
  key (an object literal carrying it fails `tsc` against `ServiceObject` with
  TS2353, and `ObjectSchema.safeParse` with `unrecognized_keys`), and there is no
  key on `ObjectExternalBindingSchema` to hold a remote primary key either. See
  #10676 for the routing decision.
- 4257e4e: `os datasource introspect --primary-key` (and `POST /object-draft` with
  `primaryKey`) now generates an object draft that compiles and parses (#11000).
  
  The generator emitted a field-level `primaryKey: true` — into the definition
  and onto the rendered field line. `primaryKey` is **not a key of the spec field
  schema**, so the `*.object.ts` the review-before-commit flow handed the user was
  refused by both instruments the file is annotated for:
  
  - `tsc --noEmit` against `ServiceObject` — `TS2353: Object literal may only
    specify known properties, and 'primaryKey' does not exist in type …`;
  - `ObjectSchema.safeParse` — `unrecognized_keys` at `["fields","<f>"]`.
  
  This was the last reason the `opts.primaryKey` path did not build. With #10712's
  namespace/`sharingModel` repairs already landed, **both** paths — `primaryKey`
  set and unset — now clear `defineStack()`'s namespace check, the
  `authoringRulesFor('build')` rule set, and `tsc --noEmit` over the rendered
  source.
  
  The introspected key is not discarded: it is preserved as a comment above the
  `fields` block, naming the column(s) the draft was given as the key —
  
  ```ts
    // Remote primary key: order_id, line_no
  ```
  
  — with the reason it is a comment rather than a field key, and an explicit
  caveat that for a composite key some drivers report only the first column
  (#10997), so the list is a lower bound rather than a verified complete key. A
  table with no reported key gets no comment at all.
  
  Per the maintainer ruling of 2026-08-22, an authorable spelling for a federated
  object's remote key (`external.primaryKey: string[]` on the binding schema) is
  **deferred, not rejected** — it returns as its own `packages/spec` change when
  federated upsert has a live runtime consumer to justify the surface.
- 3e26359: `os datasource introspect` now generates an object draft that `os build`
  accepts (#10712). The review-before-commit flow was handing the user a
  `*.object.ts` the platform's own validator refuses, on two independent counts:
  
  - **The object name carried no `${namespace}_` prefix**, so `defineStack()`
    refused it outright (ADR-0028) — measured as
    `Object 'customers' is missing the package namespace prefix.` The prefix is
    now derived from the datasource's OWN owning package (`_packageId` →
    that package's `manifest.namespace`), and applied through
    `validateObjectNamespacePrefix` — the same function `defineStack()` and the
    runtime publish gate call, so an already-prefixed remote table
    (`wh_accounts` under namespace `wh`) is not double-prefixed.
  - **No `sharingModel` was emitted**, so the author-time rule set refused it
    (`security-owd-unset`, ADR-0090 D1) — the same rule family #9666 hit for the
    `os init` template. The draft now declares `sharingModel: 'private'`
    explicitly, following the shape #9666 settled on for generated scaffolds:
    the rule's own recommended default, rendered with the reason attached.
  
  When no namespace can be resolved (a datasource with no package provenance, or
  a package that declares none) the draft keeps the bare remote-table name and
  the rendered source carries a loud `TODO(namespace)`. It does not invent a
  prefix — mirroring `defineStack`, which skips the check entirely rather than
  inventing one, and avoiding an `_customers` that would trade one invalid draft
  for another.
  
  At the time this landed, the `opts.primaryKey` path still did not build: it
  emitted `fields.<f>.primaryKey`, which is not an authorable spec field key.
  That was #11000, and it is fixed separately in this same release — both paths
  build now. See that changeset for what replaced the key.
- Updated dependencies [6936d07]
- Updated dependencies [59eb04d]
- Updated dependencies [9f05b7d]
- Updated dependencies [3b2af5e]
- Updated dependencies [7d2d112]
- Updated dependencies [5fa0d72]
- Updated dependencies [02b3b07]
- Updated dependencies [46d34ab]
- Updated dependencies [914c413]
- Updated dependencies [55809a0]
- Updated dependencies [ee2ff45]
- Updated dependencies [47cd3ec]
- Updated dependencies [52db1d1]
- Updated dependencies [5649efb]
- Updated dependencies [9d7d2de]
- Updated dependencies [c815c50]
- Updated dependencies [795ea05]
- Updated dependencies [2306a76]
- Updated dependencies [e5ea701]
- Updated dependencies [a40dcc1]
- Updated dependencies [def0d3e]
- Updated dependencies [8d0bb79]
- Updated dependencies [5acb58d]
- Updated dependencies [2e3cf95]
- Updated dependencies [4c93387]
- Updated dependencies [504c8d5]
- Updated dependencies [a037f7c]
- Updated dependencies [3ee8ddf]
- Updated dependencies [16cef97]
- Updated dependencies [a79bd35]
- Updated dependencies [6ceaa4b]
- Updated dependencies [15ea214]
- Updated dependencies [de19489]
- Updated dependencies [c684d00]
- Updated dependencies [923c424]
- Updated dependencies [1ec36b7]
- Updated dependencies [5f2e54c]
- Updated dependencies [189373b]
- Updated dependencies [35ad101]
- Updated dependencies [ceb33a9]
- Updated dependencies [73d9795]
- Updated dependencies [8012960]
- Updated dependencies [f34f56b]
- Updated dependencies [f399618]
- Updated dependencies [75e9301]
- Updated dependencies [2810695]
  - @objectstack/spec@17.2.0
  - @objectstack/core@17.2.0
  - @objectstack/types@17.2.0

## 17.1.0

### Minor Changes

- 3508678: feat(service-datasource): operator-initiated re-homing of stored cleartext datasource credentials into `sys_secret` (#8155)
  
  A datasource row created before #8078 closed the write door can still hold its
  credential in cleartext inside `config`. #8081 and #8154 closed the read paths so
  none of it is SERVED; neither removes what is already at rest. This adds the
  migration that does — `IDatasourceAdminService.migrateCredential(name)`, reached
  from the Setup action **"Move credential to the secret store"** on a datasource
  record, backed by `POST /api/v1/datasources/:name/migrate-credential`.
  
  **Per datasource, initiated by an operator, never a sweep.** There is no batch
  spelling of the route, deliberately: deciding a stored secret's identity with no
  operator present and rewriting rows at boot is the destructive shape the standing
  ruling escalates rather than permits. The inventory is free and already exists —
  `/meta` badges every affected row `_diagnostics: { valid: false }`, so the
  operator works from a list the platform already computes, and it shrinks visibly
  as each row is done.
  
  **Durability ordering.** The secret is written to the store, **read back and
  compared**, and only then does a single record write add
  `external.credentialsRef` and drop the inline key together. A crash before that
  write leaves the row untouched and working on its inline credential; a crash
  after it leaves a row referencing a secret this run already proved readable. A
  failed read-back or a failed record write unbinds the secret it just minted
  rather than orphaning it. It deliberately does NOT write the ref in one step and
  delete the key in a second: the connect path is fail-closed on a `credentialsRef`
  it cannot resolve (ADR-0062 D3) and never falls back to `config`, so a row
  carrying an unverified ref beside its cleartext is not a safe intermediate state.
  
  **Idempotent.** A row that already references a secret is never bound again — a
  re-run answers `already-bound`, writes nothing, and mints no second `sys_secret`
  row. A row holding both a ref and an inline copy (an interrupted run, or a wizard
  re-entry, whose redacted round-trip carries the stored credential forward by
  design) has the copy dropped against the ref it already has.
  
  **What it refuses, and what it tells the operator instead.** Only the key a
  driver's own contract declares as its inline credential slot is re-homed —
  `password` for postgres/mysql/mongodb, `authToken` for turso — because that is
  exactly the key the injected secret substitutes at connect time. Everything else
  is refused with a reason and a remedy rather than guessed at: a credential
  embedded in a connection URL (the mysql and mongodb DSN branches hand the URL to
  the client verbatim and drop the injected secret, so re-homing it could leave the
  datasource connecting unauthenticated), a pre-#8078 alias spelling that no
  connection builder reads, turso's still-writable `encryptionKey`, a code-defined
  datasource, and a host whose secret binder cannot read a secret back. Nothing is
  deleted that was not re-homed, and credential-shaped keys left behind are named
  in the result so "migrated" never reads as "this row is now clean".
- 20067c5: fix(runtime,mcp,service-datasource): the #6504 consumer sweep — three list consumers stop making claims a known-partial read cannot support (#6504)
  
  <!-- adr-0087: not-required (no-migration-prescription) No authorable surface is
  added, renamed, retired or tombstoned. Two package-local host-wiring interfaces
  gain OPTIONAL members (`DatasourceAdminServiceConfig.countBoundObjectsDiagnosed`,
  `McpDataBridge.listObjectsDiagnosed`); `packages/spec` is untouched, since
  `IMetadataService.listDiagnosed` — the contract this consumes — landed in PR
  #7721. -->
  
  `IMetadataService.listDiagnosed?(type)` (PR #7721) lets a plural read say whether
  its answer can be trusted as complete. This is the consumer half: the callers
  that were restating a possibly-short listing as a fact about the environment.
  
  Each consumer was qualified individually, per PR #6051's discipline, and most
  were left alone — a caller publishing a snapshot with no count has nothing to
  mis-state. Three make a claim, and each now withholds exactly that claim while
  still serving everything it could read:
  
  - **`removeDatasource` no longer deletes on a bound-object count it could not
    take completely.** The guard `if (bound > 0) throw` is the only thing standing
    in front of an irreversible delete that also unbinds the datasource's secret,
    and its input is derived from the metadata service's object listing. During a
    loader outage that listing goes silently short, and the worst value is the
    benign one: `0` reads exactly like "nothing is bound", so the guard OPENED.
    It now refuses with `SERVICE_UNAVAILABLE` / 503 — a dependency outage the
    operator can retry, not a client error — and the record, its credential and
    its pool all survive.
  - **The MCP `list_objects` tool stops publishing `totalCount` on a known-partial
    listing.** This is the same claim PR #7721 removed from the
    `objectstack://objects` resource, on the other MCP primitive: same payload
    shape, different door, never covered. A degraded read now serves the same
    objects with `totalCount` **absent** and `partial` / `returnedCount` /
    `warning` plus the 503 envelope in its place, so a client reading the total
    gets `undefined` rather than a believable wrong integer. Both bridges
    implement it — stdio (`@objectstack/mcp`) and HTTP (`@objectstack/runtime`) —
    because a completeness claim must not depend on which transport a client
    connected over.
  - **The ADR-0015 §5.2 boot gate stops announcing an all-clear over a sweep it
    could not complete.** It validated whatever `listObjects()` returned and then
    logged *all federated objects match their remote schema*, with a count.
    Federated objects behind an unreadable loader were never validated, so
    `onMismatch: 'fail'` could not have fired for them. The gate now warns that
    the swept set was incomplete and names what it did validate. ⛔ It does **not**
    abort boot on a degraded metadata read: turning a transient outage into a
    refusal to start would be a new failure mode bought with a diagnosis fix.
  
  Every new member is optional in the same way `listDiagnosed` itself is: a host
  whose metadata service predates the verdict behaves exactly as it did before,
  and a service without it reports nothing degraded — precisely what it could
  express.

### Patch Changes

- 5c38492: fix(security): the datasource-admin HTTP family requires authentication (#9391)
  
  Every route `registerDatasourceAdminRoutes` mounts under `/api/v1/datasources`
  — the list, the single read, the driver catalog, remote-table introspection,
  the two connection probes, the credential migration, and create / patch /
  remove — now answers `401 UNAUTHENTICATED` to a caller whose identity cannot be
  resolved. The refusal is made before any service is resolved and before any
  handler body runs, so an anonymous request reaches neither the datasource
  lifecycle nor a configured remote.
  
  This family mounts straight onto `IHttpServer` from a plugin `init()`, which is
  outside both seams that produce the platform's 401s: the REST server's
  `enforceAuth` runs inside `RestServer`'s own handlers, and the dispatcher
  domains' anonymous floor runs inside the dispatcher. Neither is a middleware a
  direct mount can be routed through, and the registrar carried no check of its
  own — so on a server where `/api/v1/data`, `/api/v1/meta`, `/api/v1/batch` and
  `/api/v1/security/explain` all refuse an anonymous caller, this one family did
  not.
  
  The guard imports rather than restates both halves of the decision:
  `shouldDenyAnonymous` (the one anonymous-deny decision every HTTP seam shares,
  so this family cannot drift on who counts as anonymous) over
  `resolveAuthzContext` (the one identity resolution `RestServer` and the runtime
  dispatcher perform, so every credential kind the platform admits — better-auth
  session and `sys_api_key` alike — is admitted here too). It fails closed:
  anything that throws or resolves to no identity is refused, and there is no
  posture, config key or absent service that opens the routes.
  
  **Why this is a fix and not a feature, and why `patch` rather than a breaking
  bump.** The change only ever narrows the accept set: every request admitted
  after it was admitted before, and the requests it now refuses are exactly the
  ones every sibling family already refuses. Nothing authorable is renamed,
  retired or tombstoned, and no declared contract changes shape — the routes'
  paths, request bodies, success payloads and existing failure codes are
  untouched, so there is no ADR-0087 conversion to register and no upgrade
  prescription to write. What changes is that a declared expectation starts being
  enforced. A caller that depended on reaching platform datasource configuration
  with no credential was depending on the defect.
  
  Authentication is the whole of it. Whether these routes should further require
  a platform-configuration capability is a separate, separately-ruled question
  (#9593) and is deliberately not anticipated here.
  
  Pinned by a both-sides test on one boot (`admin-routes-auth-guard.test.ts`): an
  anonymous caller is refused on every read and on every write verb, and an
  entitled caller still succeeds on the same routes in the same run — the second
  half being what distinguishes a guarded family from a broken one.
- 2420641: feat(spec): refuse a credential in the mongo options passthrough (`config.options.auth.password`) at publish (#9040)
  
  **BREAKING** accept-set narrowing, landing after the v17.0.0 cut (the lockstep
  launch-window convention ships it as `minor`; the migration prescription is
  registered under protocol major 18, where `os migrate meta` users will look).
  
  The FOURTH spelling of the same inline secret: #7990 refused the top-level
  `password` key, #8082 the URL userinfo (`user:password@host`), #8337 the
  credential-bearing URL query parameters — and the MongoClient `options`
  passthrough stayed open one syntax over.
  `options: { auth: { username, password } }` parsed green, persisted the
  password cleartext into `sys_metadata` (served back by the ordinary data API,
  unredacted), and genuinely authenticated: measured on `mongodb@7.5.0`, the
  client the driver spreads `config.options` into, the block is transformed into
  `MongoCredentials` — so the workaround was live, not inert.
  
  **What is refused** (write door, closed measured list
  `MONGO_OPTIONS_CREDENTIAL_PATHS` behind `credentialFreeMongoOptions`, composed
  with the #8336 placeholder refusal on the same slot): a NON-EMPTY STRING
  `options.auth.password`, with the binder prescription — and the "wins over"
  reassurance is true for this syntax: a bound `external.credentialsRef` secret
  outranks the passthrough `auth` block at connect (#8696, measured).
  Deliberately not refused, each measured: `auth.username` alone (#8876's
  asymmetry — a username is not credential material), an empty password (the
  passthrough twin of `user:@host`), every legitimate passthrough option
  (`replicaSet`, `tls`, timeouts — byte-identical pins),
  `authMechanismProperties.AWS_SESSION_TOKEN` (the v7 client itself throws on it
  under MONGODB-AWS and nothing reads it otherwise), and the binder-slotless
  client secrets (`proxyPassword`, `tlsCertificateKeyFilePassword`, `key`,
  `passphrase`) — refusing those would name a remedy that does not exist (the
  binder fills exactly one slot; the turso-`encryptionKey` posture, #8081
  item 4).
  
  **Read half** (additive, never the substitute — #8082's ruling): stored
  passthrough secrets are now redacted on every read exit —
  `options.auth.password` plus the binder-slotless names above and
  `AWS_SESSION_TOKEN` — reported as dotted `redactedKeys`
  (`options.auth.password`), which the metadata write door's generic
  carry-forward already walks, so an untouched "Save" keeps the stored
  credential on both admin doors (`restoreRedactedConfig` mirrors per leaf).
  The #8155 credential-migration planner refuses a stored passthrough-credential
  row with the per-row remedy instead of planning `nothing-to-migrate` over live
  cleartext (dropping only the nested leaf would leave an `auth` block the
  client refuses at construction, measured).
  
  ## FROM → TO
  
  ```yaml
  # before — parsed green; password stored cleartext in sys_metadata and
  # resolved into MongoCredentials at connect
  driver: mongodb
  config:
    url: mongodb://app@mongo.internal:27017/events
    options:
      replicaSet: rs0
      auth: { username: app, password: PLAINTEXT-IN-METADATA }
  
  # after — rejected with the binder prescription; bind the secret instead
  driver: mongodb
  config:
    url: mongodb://app@mongo.internal:27017/events
    options:
      replicaSet: rs0
  external:
    credentialsRef: sys_secret:01J9ZK4T2N   # or the connection form's secret field
  ```
  
  There is deliberately no automatic rewrite: moving the value requires
  encrypting it into `sys_secret` through a running secret binder, which a
  source-file transform cannot do — and auto-dropping only the nested password
  would leave an `auth` block the MongoDB client refuses outright.
  
  <!-- adr-0087: registered datasource-config-mongo-options-credential-refused -->
- f57fb38: feat(spec): refuse credential-bearing URL query parameters (`?authToken=` / `?password=`) in authored driver config at publish (#8337)
  
  **BREAKING** accept-set narrowing, landing after the v17.0.0 cut (the lockstep
  launch-window convention ships it as `minor`; the migration prescription is
  registered under protocol major 18, where `os migrate meta` users will look).
  
  The third spelling of the same secret: #7990 refused the inline credential
  keys, #8082 refused the URL userinfo form (`user:password@host`), and the
  query string stayed open — `libsql://x.turso.io?authToken=eyJ…` persisted the
  JWT cleartext into `sys_metadata` (served back by the ordinary data API) and,
  measured against the clients this tree pins, actually authenticates:
  `@libsql/core@0.17.4` assigns the URL's `?authToken=` OVER the config-level
  token — so the workaround also silently defeated the binder-injected secret —
  and `pg-connection-string@2.14.0` copies every query parameter into the client
  config, `?password=` winning over userinfo.
  
  **What is refused** (write door, shared value-level parse
  `urlCredentialQueryParams` beside #8082's `urlUserinfoPassword`): turso
  `config.url` / `config.syncUrl` carrying `?authToken=`, postgres `config.url`
  carrying `?password=` — matched case-insensitively on the percent-decoded key,
  non-empty values only, with the #8082-template prescription (datasource secret
  binder / `external.credentialsRef`; runtime-environment DSNs are unaffected).
  mysql and mongo URLs are deliberately NOT narrowed: both clients were measured
  ignoring `?password=`, so refusing it would widen past the measured defect.
  
  **What stays accepted:** every credential-free URL byte-identically, benign
  query parameters (`?tls=`, `?sslmode=`, …) included, and the parameter-absent
  shape the read path serves — which keeps an untouched "Save" on a legacy row
  working.
  
  **Read half** (the same PR, per the card): `redactDatasourceConfig` /
  `getDatasource()` now strip credential query parameters from served URLs for
  every driver (new `redactUrlCredentials` / `redactUrlCredentialQueryParams`
  exports), `restoreRedactedConfig` mirrors the composite so an untouched
  round-trip keeps the stored token, and the credential-migration planner
  refuses a query-token row with the per-row remedy instead of planning
  `nothing-to-migrate` over cleartext.
  
  ## FROM → TO
  
  ```yaml
  # before — parsed green; JWT stored cleartext in sys_metadata, and at connect
  # it silently overrode the binder-injected secret
  driver: turso
  config:
    url: libsql://app-org.turso.io?authToken=eyJhbGciOiJFZERTQSJ9.x.y
  
  # after — rejected with the binder prescription; bind the secret instead
  driver: turso
  config:
    url: libsql://app-org.turso.io
  external:
    credentialsRef: sys_secret:01J9ZK4T2N   # or the connection form's secret field
  ```
  
  There is deliberately no automatic rewrite: moving the value requires
  encrypting it into `sys_secret` through a running secret binder, which a
  source-file transform cannot do — stripping the parameter alone would silently
  drop a live credential.
  
  <!-- adr-0087: registered datasource-config-url-query-credential-refused -->
- 90a12fb: fix(security): a mongo datasource that binds `external.credentialsRef` and authors a connection URL now connects with the bound credential instead of none (#8696)
  
  <!-- adr-0087: not-required (no-migration-prescription) One connect-time
  behaviour fix inside the driver factory. No authorable key is added, renamed,
  retired or tombstoned — `MongoConfigSchema` already declared this behaviour and
  the runtime simply did not perform it — so there is no stored shape to convert. -->
  
  `buildMongoUrl`'s DSN branch returned the authored `config.url` verbatim and
  applied `spec.secret` nowhere. A mongo datasource that bound its secret through
  `external.credentialsRef` (or the connection form's secret field) therefore
  connected with **whatever the URL itself carried** — which, since #8082 refuses
  a `user:password@` userinfo at the publish door, is **no credential at all**.
  Measured on `origin/main` @ `792524c22`, mongodb 7.5.0:
  
  ```text
  config.url 'mongodb://app@db.internal:27017/app' + a bound secret
    -> MongoClient credentials {username:'app', password:''}
  ```
  
  The connect path is fail-closed on a ref it cannot resolve, so an operator
  reasonably reads "the datasource connected" as "the bound credential was used".
  It was not: the credential was declared, resolved, injected into the factory —
  and then dropped at the last call site with no diagnostic. That is
  declared-≠-enforced (Prime Directive #10) one layer below the spec, and
  `MongoConfigSchema.url` is the contract it broke, verbatim: *"bind the secret
  (`external.credentialsRef` / the connection form's secret field) and **it is
  injected at connect time**. A bare username (`user@host1`) stays writable."*
  The arm's behaviour was decided by whether the operator happened to author a
  URL — the composed branch five lines below had honoured the secret since #4410.
  This closes the last arm of the family #7314 / #7385 / #8152 / #8875 have each
  closed one driver at a time.
  
  **The fix injects `options.auth` beside an unmodified url — it does not rewrite
  the URL.** Measured on mongodb 7.5.0 (the `MongoClient` constructor resolves
  credentials eagerly, so all of it is assertable with no server):
  
  ```text
  'mongodb://app@db.internal:27017/app'  + auth{app,BOUND} -> password BOUND
  'mongodb://app:embedded-legacy@h/app'  + auth{app,BOUND} -> password BOUND
  'mongodb://app@h1:27017,h2:27017/app'  + auth{app,BOUND} -> password BOUND
  'mongodb+srv://app@c0.example.net/app' + auth{app,BOUND} -> password BOUND
  'mongodb://app@h/app?authSource=admin' + auth{app,BOUND} -> source admin
  ```
  
  So the authored URL is handed over byte for byte, no second dialect of
  `mongodb://…` enters this repo, the multi-host and `+srv` forms ride through
  unharmed, and a bound secret **wins** over a legacy password embedded in a
  stored pre-#8082 row — the same precedence the mysql arm states, reached by a
  different mechanism because the clients merge in opposite directions. The
  userinfo **username** `auth` also requires is read through the platform's own
  DSN grammar (`urlUserinfoUsername`, #8876) and percent-decoded at the call
  site: `new URL()` cannot even parse the multi-host form this schema documents,
  and a second hand-rolled copy of those boundaries is the shape #8082's ruling
  rejects by name.
  
  **A URL that names no user gets nothing, deliberately.** `auth` is not
  constructible from a password alone, and inventing an empty username is
  measurably worse than silence: `mongodb://db.internal:27017/app` carries no
  credentials at all today, and would carry `{username:''}` — a guaranteed
  handshake failure — if the arm injected regardless. Injection happens only
  where the URL already declares authenticated intent, which is also exactly what
  the composed branch has always done with the same input. Making that
  contradictory pair (a bound `credentialsRef` beside a user-less URL) loud
  belongs at the authoring door, where both halves are visible at once; it is
  filed rather than guessed at here.
  
  **Blast radius is exactly the broken class.** A datasource that binds no secret
  reaches the client byte-for-byte as before, and the `options` passthrough keeps
  arriving verbatim — the injected `auth` is merged into it, not assigned over
  it.
  
  The pin extends `__tests__/bound-secret-dsn-branches.test.ts` (the mysql half's
  file) and asserts at the **client-construction seam**: every mongo assertion
  reads `MongoClient`'s own resolved `credentials`, never the URL string the
  factory built. That distinction is load-bearing — a test asserting
  `buildMongoUrl`'s return value would have passed throughout this defect's life,
  and the postgres arm passes the equivalent config-layer assertion while still
  being broken one layer lower.
- 72050cc: fix(service-datasource): a bound `external.credentialsRef` reaches the mysql client on the DSN branch instead of being dropped (#8696)
  
  <!-- adr-0087: not-required (no-migration-prescription) One connection-builder
  branch stops discarding an already-resolved secret. Nothing authorable is
  renamed, retired or tombstoned — `MysqlConfigSchema` is untouched, and this
  change makes the runtime honour what that schema's `url` field has declared
  since #8082 — so there is no conversion to register. -->
  
  `DatasourceConnectionService` resolves a datasource's `external.credentialsRef`
  to a cleartext secret and hands it to the driver factory as `spec.secret`. The
  mysql arm then **threw it away** whenever `config.url` was present: the DSN
  string became the whole knex `connection`, and the resolved credential reached
  nothing. Measured on `origin/main`, driver `mysql`, `config.url`
  `mysql://app@db.internal:3306/app`, secret bound:
  
  ```text
  knex connection: typeof=string  value="mysql://app@db.internal:3306/app"
  ```
  
  **This is a broken binding, not a disclosure.** Since #8082 refuses a
  `user:password@` userinfo at the publish door, a bare-username DSN plus a bound
  secret is the *only* authorable URL shape for this driver — the exact shape the
  connection form produces and the exact shape #8155's re-homing remedy tells
  operators to write. Such a datasource therefore connected **unauthenticated**,
  or failed with a driver-level auth error naming nothing about the binding, while
  its Setup page showed a credential bound and the connect path reported success.
  It is the declared-≠-enforced shape one layer below Prime Directive #10:
  `MysqlConfigSchema.url` already states the contract this code failed to keep —
  *"bind the secret … and it is injected at connect time. A bare username
  (`user@host`) stays writable."*
  
  **The fix hands mysql2 the DSN and the secret together** — `{ uri, password }`
  rather than a hand-parsed URL. mysql2 keeps owning its own DSN grammar (no URL
  parsing, no re-encoding, no second dialect of `mysql://…` in this repo), and its
  merge gives the **explicit** key precedence, so the bound credential also wins
  over a legacy password embedded in a stored pre-#8082 row — the precedence the
  postgres arm's DSN branch already declares. Measured on mysql2 3.23.1, knex
  3.3.0 and pg 8.22.0.
  
  A DSN with **nothing bound passes through unchanged**, as the bare string it has
  always been, so the entire blast radius is datasources that bind a secret — the
  ones that are broken today.
  
  Two measured findings this change deliberately does **not** act on, each filed
  on its own:
  
  - **The mongodb arm is still open.** `buildMongoUrl`'s `if (explicit) return
    explicit;` drops the bound secret the same way, so a mongo DSN datasource
    still reaches `MongoClient` with an **empty** password. The remedy is not a URL
    rewrite — `MongoClient`'s `auth` option injects beside an unmodified url, and
    it wins over an embedded userinfo password (measured on mongodb 7.5.0) — but it
    requires a username as well, and reading the url's userinfo username needs the
    platform's own DSN grammar (`new URL()` rejects the multi-host form
    `MongoConfigSchema` documents). `@objectstack/spec/data` exports the password
    half of that grammar and no username half; adding one belongs beside it rather
    than as a second copy of the userinfo boundaries here.
  - **The postgres arm passes this assertion at the config layer and is broken one
    layer below it.** `pg` merges `parse(connectionString)` **over** the explicit
    `password`, so `{connectionString, password}` resolves to the DSN's own
    (absent) password — effective `password: null`, measured on pg 8.22.0. Its
    `if (url)` branch is not fixed by symmetry with this one; the two clients merge
    in opposite directions, which is why each arm's precedence is measured rather
    than assumed.
- d70428a: A mysql datasource that declares TLS now gets it, on both branches of the arm and in the spelling `mysql2` can read (#8874).
  
  Two defects with one cause — `buildMysqlConnection` resolved the TLS option and then handed it to a client that could not use it, or to nobody at all.
  
  **A declared `ssl` was dropped on the DSN branch.** With a `config.url` present the arm returned before the resolved option could be attached, so a datasource that declared TLS **and** wrote a connection url negotiated none — declared, resolved, dropped, with no diagnostic — while the discrete-fields branch of the same arm carried it. Whether a connection was encrypted therefore depended on which branch of one arm the datasource happened to take. The postgres arm has honoured this case since #4410 with its reasoning written in-code, and the same argument holds here: `mysql2` reads a uri and the `ssl` option as separate channels, and keeps the explicit key.
  
  **`ssl: true` was never a `mysql2` value.** Measured on mysql2 3.23.1, `new ConnectionConfig({ …, ssl: true })` throws `SSL profile must be an object, instead it's a boolean` — and `true` is exactly what a declared `ssl: { enabled: true }` with no certificate material resolves to, as does the `config.ssl` shorthand, whose schema is a boolean and so has no other authorable value. The branch that appeared to honour the declaration was therefore throwing on every connection acquisition for the commonest way of writing it. The resolved `true` is now translated to the empty-options object it is already documented to be short for (`{}`, which mysql2 normalises to `{ rejectUnauthorized: true }` — its own default for an object, not a verification policy chosen here). Certificate objects, `false`, and a stored profile name pass through untouched.
  
  **What does not change.** The DSN branch returns an object instead of the bare connection string **only when a declared `ssl` actually resolved** (or a secret is bound, unchanged from #8696). A datasource that declared neither still gets the byte-identical string knex has always parsed for it. Where the switch does happen, knex's own parse of the string and mysql2's parse of the same value as `uri` were compared key-by-key (`host`/`port`/`user`/`password`/`database`/`charset`/`timezone`/`connectTimeout`/`flags`/`socketPath`/`multipleStatements`) across the bare-username, embedded-password, no-userinfo, portless, percent-encoded-username and query-parameter forms — identical in every case, and pinned as a test rather than measured once.
  
  Nothing that declared no TLS moves, so the behaviour change is confined to the datasources that were already broken: the ones connecting in cleartext against their own metadata, and the ones that could not connect at all.
- 0961065: fix(security): a bound `external.credentialsRef` reaches the postgres SERVER on the DSN branch, not just the knex config (#8873)
  
  A postgres datasource whose `config.url` is a DSN and whose credential is bound
  through `external.credentialsRef` (or the connection form's secret field) opened
  its connection **with no password at all**. Not a disclosure — a broken binding,
  of the fail-quietly kind: `DatasourceConnectionService` resolved the secret
  fail-closed, the operator saw a bound credential and a datasource reporting
  connected, and the handshake carried nothing.
  
  **This arm was the one that looked correct.** It had an explicit secret branch
  and a comment declaring the intent — *"For a DSN, a separately-supplied secret
  overrides the embedded password"* — and it emitted
  `{ connectionString: url, password: spec.secret }`, which passes any assertion
  written against the factory's own output. `pg` discarded the credential one
  layer lower:
  
  ```js
  // pg 8.22.0, lib/connection-parameters.js
  if (config.connectionString) {
    config = Object.assign({}, config, parse(config.connectionString))
  }
  ```
  
  Two independent mechanisms destroyed it, either sufficient on its own. `parse()`
  emits a `password` key for **every** url — `''` when the url carries no userinfo
  password — and `Object.assign` copies that over the injected value, after which
  `val('password', …)` falls through to `PGPASSWORD` and the defaults; and knex's
  `setHiddenProperty` has already made `password` a non-enumerable own property of
  `connectionSettings`, which `Object.assign` does not copy at all. Measured on pg
  8.22.0 + knex 3.3.0: `postgresql://app@db.internal:5432/app` with a secret bound
  resolved to password `null`, and a stored pre-#8082 url embedding
  `app:embedded-legacy@` resolved to `'embedded-legacy'` — the DSN beating the
  credential an operator deliberately bound. Since #8082 refuses a
  `user:password@` userinfo at the publish door, the credential-free DSN is the
  only authorable URL shape for this driver, so this was the shape the connection
  form produces.
  
  **The remedy is a third shape, not either sibling's.** The clients merge a DSN
  against explicit keys in opposite directions: `mysql2` lets the explicit key win
  (`{ uri, password }`, #8875) and mongodb rides in `options.auth` beside an
  untouched url (#9042), while `pg` lets the DSN win. So on the postgres DSN
  branch — and only when a secret is bound — `connectionString` is gone: the arm
  hands `pg` **pg's own parse of the url** (`pg-connection-string`, the client's
  parser, so there is no second dialect of `postgresql://…` in this repo to drift
  out of agreement) with the credential applied afterwards, where nothing
  re-parses over it. Everything else resolves exactly as before, verified
  key-by-key across the sslmode, unix-socket, `?options=`, credential-free,
  embedded-password and no-userinfo forms.
  
  The competing remedy — keep `connectionString` and splice the secret into the
  userinfo — was measured and rejected on two counts: `pg-connection-string`
  honours a `?password=` query parameter **over** userinfo, so a stored pre-#8337
  row would still lose the bound secret; and it would materialise the cleartext
  credential into a string nothing hides (`JSON.stringify` of knex's
  `connectionSettings` prints the whole DSN, while a discrete `password` stays
  hidden), re-creating at connect time the hardest-to-redact credential spelling
  that #8082 refuses to let anyone author.
  
  **What changes for an existing deployment.** A DSN datasource that binds no
  secret is byte-for-byte unaffected — it still hands `pg` the url unparsed. One
  behaviour worth knowing: a stored pre-#8082 row that embeds a password in its
  url *and* binds a credential now authenticates with the **bound** credential,
  which is the precedence this arm's own comment always claimed and both sibling
  arms already apply. A DSN naming no user still receives the credential (unlike
  the mongodb arm's deliberate no-op there): `pg` sends a password only when the
  server asks for one, so injecting cannot break a datasource that connects today.
  Finally, a url `pg`'s own parser rejects (a multi-host DSN, which node-postgres
  does not implement) is now refused when the driver is built rather than on first
  query — the same error, named and located, with the url deliberately not echoed
  because it may itself embed a credential.
- 05864fb: Datasource-admin HTTP routes now require the `manage_platform_settings` capability, not merely authentication.
  
  All eleven routes under `/api/v1/datasources` — list, read, driver catalog, remote-table
  introspection, connection probes, credential migration, create, patch and remove — answer
  `403 PERMISSION_DENIED` to a caller that resolves to an identity holding no
  `manage_platform_settings` grant. The anonymous floor is unchanged (`401 UNAUTHENTICATED`).
  
  The capability is matched to what the adjacent Setup-admin families already gate on, not
  minted: `@objectstack/service-settings`'s platform-infrastructure namespaces (`mail`,
  `storage`, `sms`, `auth`, `ai`, `knowledge`) declare it for reads and writes alike, and this
  service's own Setup nav entry already declared `requiredPermissions:
  ['manage_platform_settings']` for the console door in front of these routes. There is no
  read/write split for the same reason those namespaces have none: a datasource read returns
  stored connection configuration and live remote-schema introspection.
  
  Impact: `admin_full_access` carries `manage_platform_settings`, so platform admins are
  unaffected. A deployment that granted non-admin users access to Setup → Datasources through
  some other capability must now grant `manage_platform_settings` (or bind those users to a
  permission set carrying it).
- Updated dependencies [56656aa]
- Updated dependencies [07e630e]
- Updated dependencies [2f65b1b]
- Updated dependencies [720ee95]
- Updated dependencies [f287435]
- Updated dependencies [2782805]
- Updated dependencies [e43d63a]
- Updated dependencies [9aa8890]
- Updated dependencies [7c9c1dd]
- Updated dependencies [75b7c24]
- Updated dependencies [d5552ca]
- Updated dependencies [d9813a9]
- Updated dependencies [8640fb2]
- Updated dependencies [2420641]
- Updated dependencies [2ad91c3]
- Updated dependencies [f57fb38]
- Updated dependencies [00777a0]
- Updated dependencies [d491625]
- Updated dependencies [2d0af57]
- Updated dependencies [420804d]
- Updated dependencies [716ac9b]
- Updated dependencies [a38408a]
- Updated dependencies [62b1427]
- Updated dependencies [7ea1372]
- Updated dependencies [23abe27]
- Updated dependencies [985a9cd]
- Updated dependencies [5f5e234]
- Updated dependencies [a8189ae]
- Updated dependencies [26e70fb]
- Updated dependencies [27a567d]
- Updated dependencies [42b05af]
- Updated dependencies [2b292ce]
- Updated dependencies [abcf853]
- Updated dependencies [8b9eba5]
- Updated dependencies [d575779]
- Updated dependencies [94f7ef8]
- Updated dependencies [c5ac5e4]
- Updated dependencies [a777944]
- Updated dependencies [dd88e1c]
- Updated dependencies [856527c]
- Updated dependencies [870f710]
- Updated dependencies [79c46da]
- Updated dependencies [7ff3975]
- Updated dependencies [29d055b]
- Updated dependencies [65589d6]
- Updated dependencies [2c86fe3]
- Updated dependencies [e196c6a]
- Updated dependencies [24173e9]
- Updated dependencies [4ab7523]
- Updated dependencies [19539b4]
- Updated dependencies [f8eb736]
- Updated dependencies [11b779e]
- Updated dependencies [739fe5b]
- Updated dependencies [4bfe1a5]
- Updated dependencies [2065e31]
- Updated dependencies [b69d0f5]
- Updated dependencies [4d47afe]
- Updated dependencies [e4e5c6e]
- Updated dependencies [9a56784]
- Updated dependencies [d00d2f6]
- Updated dependencies [df0c12d]
- Updated dependencies [d31785f]
- Updated dependencies [c308a4f]
- Updated dependencies [e2899f6]
- Updated dependencies [3851f87]
- Updated dependencies [2a29caa]
- Updated dependencies [09a6eee]
- Updated dependencies [1a7f907]
- Updated dependencies [cd455c8]
- Updated dependencies [e1bb0ca]
- Updated dependencies [30d3752]
- Updated dependencies [c80e7ae]
- Updated dependencies [09a9a8a]
- Updated dependencies [07026cf]
- Updated dependencies [5d4f3d5]
- Updated dependencies [4d80e8b]
- Updated dependencies [30b1c63]
- Updated dependencies [079b457]
- Updated dependencies [e43b211]
- Updated dependencies [890b38f]
- Updated dependencies [8bee54b]
- Updated dependencies [7a537ce]
- Updated dependencies [593c4bf]
- Updated dependencies [ff08691]
- Updated dependencies [60e0f90]
- Updated dependencies [90c5285]
- Updated dependencies [402c125]
- Updated dependencies [7901b2d]
- Updated dependencies [56bca91]
- Updated dependencies [79394d7]
- Updated dependencies [730fd9a]
- Updated dependencies [44bc51d]
- Updated dependencies [bbbfcfc]
- Updated dependencies [73cfddf]
- Updated dependencies [d634e66]
  - @objectstack/spec@17.1.0
  - @objectstack/types@17.1.0
  - @objectstack/core@17.1.0

## 17.0.0

### Major Changes

- e2798fa: feat(service-datasource)!: `DRIVER_CATALOG` publishes `mongodb`, and the factory can no longer fall through to `memory` (#6345)

  **BREAKING — `DRIVER_CATALOG`'s MongoDB entry publishes `id: 'mongodb'`.** That
  field is documented as "used as `datasource.driver`" and it is literally what the
  Studio connection form writes into a datasource row, so this is the face of
  #6345's `mongo` → `mongodb` rename that reaches stored data. Rows written before
  the rename carry `mongo`; the ADR-0087 D2 conversion
  `datasource-driver-mongo-to-mongodb` converges them at every rehydration seam,
  and `mongo` remains an accepted alias so a deployment that skipped the migration
  still connects. The factory's dispatch arm renames with it (`kind === 'mongodb'`).

  **A `turso` construction arm — which the rename made mandatory, not optional.**
  `createDefaultDatasourceDriverFactory().supports()` is
  `resolveDriverId(id) !== undefined`, so the moment `turso` gained a config
  contract in `@objectstack/spec` this factory began claiming it. Before this arm,
  that claim was answered by `create()`'s trailing `memory` fall-through: a libSQL
  datasource would have been built as an ephemeral in-process store that accepts
  writes, reports success and loses everything — the #3276 silent-wrong-engine
  class with a new spelling. The arm is the same shape `mongodb` and `sqlite-wasm`
  already use (lazy import, typed not-installed error), because all three ride in
  optional packages and being an optional INSTALL has never meant lacking a
  contract.

  The CLI and standalone stack still inject their own turso factory for the
  `default` datasource (#5602's host-factory seam), and an injected factory
  replaces this one — so this arm serves every OTHER door: a runtime datasource
  created in Setup, `testConnection`, a declared non-default datasource. Those
  doors previously got `supports() === false` and degraded; they now build.

  **The fall-through itself is gone.** `memory` was the last arm's _implicit_
  position — no `if`, just the end of the function — so any `BuiltinDriverId` the
  switch did not handle silently became an in-memory store. It is now an explicit
  `kind === 'memory'` arm followed by an exhaustiveness stop typed `never`: adding
  a builtin without an arm is a compile error, and if a stale published
  `@objectstack/spec` ever reaches a newer consumer at run time, the result is a
  named refusal rather than a different engine. This is the trap the next driver
  would have inherited; turso is simply the one that found it.

  **Why `major`.** The published `DRIVER_CATALOG[].id` value changes. Any consumer
  that compares a stored `datasource.driver` against the catalog id — a form
  pre-selecting the current driver, a grouped list, an equality filter — stops
  matching pre-rename rows until the conversion has run. Nothing throws, which is
  precisely why this is not a `minor`: the failure is a dropdown that silently
  shows no selection, and a bump that lets it arrive unannounced would be the same
  class of quiet as the defect the rename fixes.

  **Not renamed, deliberately:** `SqlDialect`'s `'mongo'` member
  (`data/type-compat.ts`). That is a different vocabulary — it names the type
  system of an EXTERNAL schema being introspected, alongside `snowflake` and
  `bigquery`, and is never a `datasource.driver`. Renaming it would have been
  sympathetic magic on a matching string.

  <!-- adr-0087: registered datasource-driver-mongo-to-mongodb -->

### Minor Changes

- 48c110e: feat(datasource): a datasource that is down is visible, and says why when queried (#3827, #3828)

  #3816 made an explicitly-bound datasource that cannot connect refuse the boot. Two
  gaps survived that fix, both in the cases that still boot — a policy denial, an
  `autoConnect` datasource, or any failure the operator waved through with
  `OS_ALLOW_DRIVER_CONNECT_FAILURE`:

  - **It was invisible.** `DatasourceSummary.status` was the literal `'unvalidated'`
    for every row — the contract declared three states and the implementation only
    ever emitted one — so a dead datasource looked exactly like a healthy-untested
    one. `checkDriversHealth()` could not help either: it iterates registered
    drivers, and a datasource that never connected was never registered, so it is
    _absent_ from the probe rather than unhealthy. The only trace was a warning
    that scrolled past at boot, which made the diagnostic procedure "restart the
    server and re-read the logs".
  - **The query-time error said nothing.** `getDriver()` answered four different
    situations with one sentence, `Datasource 'x' is not registered.`: refused by
    policy, failed to connect under the escape hatch, a misspelled name, and
    `active: false`. Only the third is an authoring bug, so the other three sent
    the reader hunting for a typo that does not exist.

  Both come from the same root: `connect()` already produced a `ConnectResult` for
  every attempt and every caller threw it away.

  - **`DatasourceConnectionService` retains the last verdict per datasource**, with a
    coarse `availability` (`available` / `blocked` / `failed` / `unattempted`) beside
    the raw status. New `getConnectionState(name)` / `listConnectionStates()`.
    `disconnect()` drops it, so a removed pool stops explaining itself.
  - **`DatasourceSummary.status` tells the truth**: `ok` | `error` | `blocked` |
    `unvalidated`, with a new operator-facing `statusReason`. `blocked` is new and
    deliberate — a policy denial is a decision, not a fault, and will not clear on
    its own. Reported in **Setup → Datasources**, `GET /api/v1/datasources`, and the
    summary returned from create/update, so a "Save" whose pool failed to open is no
    longer presented as success.
  - **`ERR_DATASOURCE_UNAVAILABLE` (HTTP 503)**: new `DatasourceUnavailableError`
    from `@objectstack/objectql`, thrown by `getDriver()` when the connection layer
    recorded _why_ a declared datasource has no driver. An undeclared name keeps the
    original message — there is genuinely nothing to add. 503 rather than 500/400:
    nothing about the request is wrong, and the state may clear.
  - **A privileged/public split for the reason.** The error **never** carries the
    underlying cause — connect failures routinely contain hosts, ports and DSNs, and
    a policy's `reason` is written for operators. Those stay in the logs and the
    (admin-gated) datasource list. `DatasourceConnectDecision` gains an opt-in
    `publicReason` for hosts that want to tell tenants something specific
    (e.g. `'External datasources require the Scale plan.'`); it is the only string
    that reaches an end user.
  - **Readiness is deliberately not gated on this.** `/ready` still reflects
    registered-driver health only: an optional datasource being down must not pull an
    otherwise-working replica out of the load balancer.

  Also lands a drift guard for **#3826**, and corrects ADR-0062's status while doing
  it. The ADR claimed D1 ("exactly one definition → live driver path") as
  implemented; only the _construction_ half converged. The `default` driver is still
  registered as a `driver.*` kernel service and connected by `ObjectQLEngine.init()`,
  with its own failure verdict, pool teardown, and no connect policy. What blocks the
  merge is an input-shape mismatch, not ordering: `connect()` takes a datasource
  _definition_ and builds the driver, while `default` arrives pre-built, and routing
  it through the service would make `ObjectQLPlugin`'s boot depend on an optional
  higher-layer service. Until that is designed, `degraded-boot-parity.test.ts` pins
  both paths to the same operator-visible contract (fail-fast by default, identical
  `OS_ALLOW_DRIVER_CONNECT_FAILURE` parsing, `DEGRADED BOOT` on stderr) so a change
  to one that forgets the other fails CI — #3741 → #3758 was exactly that miss, and
  it cost three months and a second bug report.

  **Migration.** Additive. `DatasourceSummary.status` gains a `'blocked'` member: a
  consumer exhaustively switching on it needs a case (the admin UI shows it as a
  distinct state). Nothing that was `'ok'` or `'error'` changes meaning; rows that
  were reported `'unvalidated'` now report their real state. Query-time errors for a
  datasource the connection layer recorded change from a generic `Error` to
  `DatasourceUnavailableError` (503 instead of the previous catch-all status);
  matching on the old `is not registered` text still works for the undeclared-name
  case, which is the only one that was ever accurate.

- 87aca93: fix(datasource)!: a declared datasource that objects bind to must connect, or the boot fails (#3758)

  `DatasourceConnectionService.handleFailure()` fail-fasted only for an `external`
  datasource with `validation.onMismatch: 'fail'`. Everything else degraded to one
  `warn` line — including the case the D2 auto-connect gate itself flags as having
  **no fallback path**: a datasource that objects bind to explicitly via
  `object.datasource`. Those objects never fall through to the `default` driver;
  `engine.getDriver` throws `Datasource 'x' is not registered` for them.

  So an app declaring `datasource: 'analytics'` with 20 objects bound to it, booted
  against a wrong `ANALYTICS_URL`, started clean and exited zero — and then failed
  every read and write of those 20 objects with an error that reads nothing like
  _the analytics database is unreachable_. The rest of the app worked, which made it
  **harder** to locate than a total outage: it looks like "some pages are broken",
  not like a misconfigured datasource. This is the same decision #3741/#3751 fixed
  one layer up in `ObjectQLEngine.init()`; the boundary here was still drawn in the
  old place.

  - **Fail-fast is now keyed on "no fallback path", not on `onMismatch` alone.** At
    the `declared-auto` (boot) trigger, a connect failure aborts the boot when the
    datasource is `external` + `onMismatch: 'fail'` **or** when ≥1 object binds to
    it explicitly. `autoConnect: true` with nothing bound stays lenient — that is
    "connect it if you can", and nothing declares a dependency on it. The
    runtime-admin create/update and boot-rehydration triggers are unchanged and
    still always degrade: a UI action must never brick a running server.
  - **Every failure mode counts**, not just an unreachable socket: an unresolvable
    `external.credentialsRef` (D3) and an unsupported `driver` leave the bound
    objects exactly as dead, so they take the same verdict.
  - **The error names the bound objects** (up to 10, then `+N more`) alongside the
    underlying cause, so the message points at the real problem instead of just the
    datasource name. The service already receives the list for post-connect
    `syncObjectSchema`.
  - **`connectDeclared()` attempts every gated datasource before throwing**, and
    aggregates, so one failed boot reports all the misconfigured ones rather than
    one per restart — the same shape as `ObjectQLEngine.init()`'s
    `DriverConnectError`.
  - **The escape hatch is shared with the engine guard**:
    `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` now also covers this path (and covers
    `onMismatch: 'fail'`, which previously had no opt-out). The operator intent is
    identical — "I know the database is unreachable, boot anyway" — and two flags
    would only guarantee one of them gets missed. When set, boot continues and a
    `DEGRADED BOOT` banner goes to stderr as well as the logger, because `os serve`
    swallows stdout during boot. `emitDegradedBootBanner` moved to
    `@objectstack/types` so both call sites share one implementation;
    `@objectstack/objectql` re-exports it unchanged.

  ADR-0062 D5 is amended with the new criterion and the shared flag.

  **Migration.** No change for a correctly configured deployment — a datasource that
  connected before still connects. A deployment that was _silently_ booting with a
  dead, explicitly-bound datasource now fails the boot instead, naming the
  datasource, the cause, and the objects that depend on it; fix the datasource
  configuration. To keep booting without it — deliberately, knowing every request
  touching those objects will fail — set `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

- cdf4d9a: `datasource.config` is now validated against its driver's contract (#4410)

  `config` was the one authorable slot on a datasource with no gate at all. The
  schema's own comment claimed "the driver's own `configSchema` is what validates
  it" — nothing did: both bundled driver specs set `configSchema: {}`, no code read
  the field, and the per-driver zod schemas were not even exported from the
  package. So `config: { hostname: 'db.internal' }` (the key is `host`) was
  accepted in silence and the datasource connected to `localhost` while the parse,
  the save and the connection probe all reported success.

  `DatasourceSchema` now parses `config` against
  the contract for the declared driver, and `DatasourceAdminService`
  (create/update/test, the Setup wizard's path) applies the same check. Both read
  one registry in `@objectstack/spec/data`, which also projects each contract to
  JSON Schema for `DriverDefinitionSchema.configSchema` and the Studio connection
  form, so the form offers exactly the fields the validator accepts.

  New exports from `@objectstack/spec/data`: `PostgresConfigSchema`,
  `MysqlConfigSchema`, `SqliteConfigSchema`, `SqliteWasmConfigSchema`,
  `MongoConfigSchema`, `MemoryConfigSchema`, plus `resolveDriverId`,
  `getDriverConfigSchema`, `getDriverConfigJsonSchemaById` and
  `validateDriverConfig`. A driver the platform ships no contract for (a plugin's
  `com.vendor.snowflake`) keeps an unvalidated `config`.

  **Migration.** A config that was silently ignored now fails with the correction
  in the message. The renames:

  | Wrote                        | Write instead | Driver                 |
  | ---------------------------- | ------------- | ---------------------- |
  | `user`                       | `username`    | postgres, mysql, mongo |
  | `connectionString` / `dsn`   | `url`         | postgres, mysql, mongo |
  | `uri`                        | `url`         | mongo                  |
  | `file` / `path` / `database` | `filename`    | sqlite, sqlite-wasm    |
  | `hostname`                   | `host`        | postgres, mysql, mongo |
  | `searchPath`                 | `schema`      | postgres               |

  And the relocations — keys that were never driver config:

  | Wrote in `config`                                               | Write instead                                                                                                                                                               |
  | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `min` / `max` / `idleTimeoutMillis` / `connectionTimeoutMillis` | the datasource's own `pool` block                                                                                                                                           |
  | `schemaMode`                                                    | next to `driver`, on the datasource                                                                                                                                         |
  | `readOnly`                                                      | `external: { allowWrites: false }` — the enforced write gate. (This row said `capabilities: { readOnly: true }` until #4487's liveness audit found that key has no reader.) |
  | `ssl: { ca, cert, key, rejectUnauthorized }`                    | the datasource's own `ssl` block — inside `config`, `ssl` is the on/off boolean shorthand                                                                                   |

  Two memory-driver keys are **removed**: `indexes` and `maxRecordsPerObject`.
  `InMemoryDriverConfig` has no field for either — the driver keeps no indexes and
  evicts nothing — so both were inert. Drop them; for real indexing use a driver
  that indexes.

  A postgres, mysql or mongo datasource must now name a connection target
  (`database`, or a `url` that carries it). An empty `config` used to mean "the
  client's own localhost default", which is the same defect in its most complete
  form.

  **Also fixed, because the contract can only be enforced where it is honoured.**
  These keys were declared and read by nothing; they now reach the driver:

  - `datasource.pool` is honoured by every SQL driver (it was declared, carried
    into the connection spec, then overwritten with a hardcoded `{ min: 0, max: 5 }`),
    and maps onto the Mongo client's `minPoolSize` / `maxPoolSize`.
  - `datasource.schemaMode` reaches the driver. It was dropped between the
    datasource record and the connection spec, so a `schemaMode: 'external'`
    database — one ObjectStack must never run DDL against — was constructed as
    `managed`.
  - `datasource.ssl` reaches the SQL clients, certificates and all. It stopped at
    the record — nothing put it on the connection spec — so a TLS block configured
    nothing, which is exactly what its own schema comment warns about ("a TLS
    setting that never took effect looked identical to one that did").
  - postgres `schema` (knex `searchPath`), `applicationName` and `statementTimeout`.
  - mongo `password`, `authSource` and `options`. A mongo datasource carrying a
    `config.password` previously composed its URL with an **empty** password.

- aee1806: feat(spec,service-datasource): graduate the driver factory's four legacy `datasource.config` `??` fallbacks into an ADR-0087 conversion (#4456)

  `createDefaultDatasourceDriverFactory` still carried four undeclared read-side
  `??` fallbacks that predate the #4410 config gate: sqlite `file`/`database`
  (canonical `filename`), postgres/mysql `connectionString` (canonical `url`),
  postgres/mysql/mongo `user` (canonical `username`), and mongo `uri` (canonical
  `url`). They were never part of the contract — no schema, form, doc or example
  ever named them — and they kept working only because the reader was lenient
  (AGENTS.md Prime Directive #12 debt).

  **FROM → TO, applied automatically at load** by the new conversion entry
  `datasource-config-driver-key-aliases` (retired-from-load-path; replayed over
  stored `sys_metadata` rows by `applyConversionsToStoredItem` and by
  `os migrate meta`):

  - sqlite / sqlite-wasm: `config.file` / `config.database` → `config.filename`
  - postgres / mysql: `config.connectionString` → `config.url`, `config.user` → `config.username`
  - mongo: `config.uri` → `config.url`, `config.user` → `config.username`

  The mapping is driver-aware — `database` renames only under sqlite, where it
  aliased the file path; for postgres/mysql/mongo it is a canonical key and is
  untouched. A canonical key already present wins; the legacy alias is left
  shadowed (the factory's `??` precedence, preserved).

  **Behaviour change (the deletion):** the factory now reads exactly one spelling
  per key. A `DatasourceConnectionSpec` handed to the factory _directly_ with a
  legacy spelling is no longer honoured — authored metadata was already rejected
  by the per-driver zod gate with a rename hint (#4410), and stored runtime
  datasource rows are canonicalized at every rehydration seam (including the
  `sys_metadata` restore path in `DatasourceAdminServicePlugin`, which now
  replays the full conversion chain), so no supported path still produces the
  legacy shape. One-line fix for hand-built specs: use the canonical key from
  the table above.

- 63b33e6: A `datasourceMapping` rule is routing, not a hint — an object mapped to an
  unreachable datasource no longer silently reads and writes the DEFAULT store
  (#4462).

  **Observable behavior change; read this before upgrading.** Measured on `main`
  during the v17 verification: map an object to a Postgres datasource with a bad
  URL and the boot succeeds, `/ready` answers `200`, the datasource name appears in
  **zero** log lines, `POST /api/v1/data/<mapped object>` returns `201` — and the
  row is physically in the default store. The operator finds out by opening the
  database they declared and finding it empty. ADR-0062 D2's phase-1 note called a
  mapping-only datasource "decorative" to keep an example byte-for-byte unchanged;
  what that bought was a silent data-placement bug.

  The fix is a pair, and each half is what makes the other correct:

  1. **Routing stops falling through** (`@objectstack/objectql`). `getDriver` step
     2: a mapping rule that MATCHES and names a datasource with no live driver now
     throws — `DatasourceUnavailableError` when the connect layer recorded a
     verdict, otherwise an error naming the object, the datasource and the two
     remedies. `default` still resolves onward: the default driver keeps its
     natural name (#3826), so step 5 is how routing to it works.
  2. **ADR-0062 D2 grows gate (d)** (`@objectstack/service-datasource`,
     `@objectstack/runtime`). A datasource a mapping rule routes at least one
     object to is auto-connected at boot, and a boot-time connect failure is
     **fatal** with an operator-readable reason — the same call gate (b) already
     makes for an explicit `object.datasource` binding, now correct for (d)
     because half 1 removed the fallback. `OS_ALLOW_DRIVER_CONNECT_FAILURE` still
     degrades the boot instead, as for every other fatal connect.

  The mapped-object list is resolved by the boot path from the engine's own
  matcher (`ObjectQLEngine.resolveMappedDatasource`, newly public) and passed to
  `connectDeclared({ mappedObjects })`; the connection service never re-derives
  rule matching. Two matchers drifting by one clause would connect a datasource
  routing never uses, or route to one nothing connects — the defect again.

  **What to do if this breaks your boot.** It means a `datasourceMapping` rule in
  your stack points at a datasource that cannot be connected. Either fix the
  datasource configuration, or delete the rule — the second is what
  `examples/app-crm` did in this change, and it is what keeps that example's
  runtime behavior identical: its rules routed everything to an unconnected
  `:memory:` datasource, i.e. to the default store by fall-through.

- 99d7a93: fix(service-datasource): a `pool` block on a sqlite datasource is rejected, not dropped in silence (#5714)

  `datasource.pool` is declared, strict and documented, and until now it reached a
  driver only from the arms that build a pooled client: `postgres` / `mysql` hand
  `buildSqlPool(spec)` to `SqlDriver`, `mongo` maps `min`/`max` onto the client's
  `minPoolSize`/`maxPoolSize`. The `sqlite` and `sqlite-wasm` arms passed no pool
  at all — `resolveSqliteDriver` has no such option and `SqliteWasmDriver` does
  not take one — so an author who sized their pool got the driver's own single
  connection and nothing said otherwise. Measured through the real factory:

  ```text
  sqlite   + pool{min:3,max:9}   knex.client.config.pool {"createTimeoutMillis":15000}   live {min:1,max:1}
  postgres + pool{min:3,max:9}   knex config.pool {"min":3,"max":9}                      live {min:3,max:9}
  ```

  `examples/app-crm` was the live specimen: `CrmDatasource` asked for
  `{ min: 1, max: 5 }` and ran on one connection.

  **Wiring it through would be wrong, not merely more work.** Knex's
  better-sqlite3 dialect pins `{min:1,max:1}` on purpose: every pool acquire runs
  `new Database(filename)`, so two connections to `:memory:` are two separate,
  mutually invisible databases. Honouring `max: 5` there would split one
  datasource's data across five stores. Sizing a SQLite pool is not a knob the
  platform can offer, so the declaration is rejected at authoring/publish instead
  — Prime Directive #12: fix the metadata at the producer, reject it loudly, never
  tolerate it in the consumer.

  **Observable behaviour change — read this if any datasource declares `pool`.**
  A `sqlite` / `sqlite-wasm` datasource carrying a `pool` block now **fails**
  where it used to boot with the block ignored:

  - **Boot** (`DatasourceConnectionService.connectDeclared`) refuses before a
    single connection is attempted, naming every offending datasource in one
    throw. Every _declared, active_ datasource is judged, including the ones the
    ADR-0062 D2 gate leaves unconnected — a pool block on a datasource nobody
    connects is exactly as dropped as a connected one's. `active: false` is
    skipped, so switching a datasource off remains the way out.
  - **Setup → Datasources** (`createDatasource` / `updateDatasource`) rejects the
    draft before the record is stored. An update that touches neither `pool` nor
    `driver` is not re-judged, so a record written before this gate stays editable
    — including the `active: false` that takes it out of service.
  - **The driver factory** (`createDefaultDatasourceDriverFactory`) rejects it as
    the last door, for hosts that build drivers directly.

  The fix is to delete the block: `pool` is a no-op on SQLite either way, so
  removing it changes nothing about how the datasource runs.

  ```diff
   export const CrmDatasource = defineDatasource({
     name: 'crm_primary',
     driver: 'sqlite',
     config: { filename: ':memory:' },
  -  pool: { min: 1, max: 5 },
     active: true,
   });
  ```

  `pool` is unchanged and still honoured on `postgres` / `mysql` / `mongo`, and a
  plugin-contributed driver id (`com.vendor.snowflake`) is not judged at all —
  the same boundary the `datasource.config` gate draws in #4410: the platform
  validates what it can construct.

  This verdict is an **authoring** error, not a connect failure: it never goes
  through the ADR-0062 D5 degradation path, so `OS_ALLOW_DRIVER_CONNECT_FAILURE`
  does not apply to it and is not suggested. That hatch exists for a database that
  is unreachable — a fact about the world that may resolve itself. A `pool` the
  driver cannot read is a fact about the metadata.

  Hosts that inject their own driver factory can hold the same contract with the
  newly exported `assertDatasourcePoolSupported` / `driverReadsDeclaredPool` /
  `unsupportedPoolIssue` / `POOL_UNSUPPORTED_DRIVER_IDS`.

- c9d254a: feat(datasource,runtime): kernel teardown disconnects through the one datasource path — and never closes an adopted pool (#3993)

  After the #3826 connect convergence, ADR-0062 D5's "owns connect/disconnect"
  was half-true: nothing disconnected the `default` (or a declared datasource's
  pool) on graceful shutdown. `DriverPlugin` never had teardown, `ObjectQLPlugin`
  teardown never touched drivers, and the kernel's actual teardown phase is
  `destroy()` — the Plugin contract has no `stop()`, so stray `stop` methods were
  never called by anything.

  The disconnect half now mirrors the connect half:

  - **`DatasourceConnectionService.disconnect(name, { asDefault })`** resolves
    the default under its NATURAL name (the same #3826 rule that makes
    `drivers.get('default')` impossible — the old lookup could never have found
    it), and honours a new ownership discriminator recorded at connect time.
  - **`disconnectAll()`** closes exactly the pools THIS service opened —
    `'connected'` states only. `already-registered` drivers belong to whoever
    registered them (an `onEnable` bridge, the default's idempotent replay) and
    are never touched.
  - **`DatasourceDriverHandle.ownership: 'factory' | 'host'`** is the
    discriminator. `createPrebuiltDriverFactory` stamps its handles `'host'`:
    an ADOPTED instance's pool outlives the kernel (the cloud control-plane
    driver doubles as every environment kernel's proxy base; per-environment
    drivers are registry-cached across kernel rebuilds), so kernel teardown —
    including a cloud LRU eviction's `kernel.shutdown()` — clears the retained
    verdict but NEVER closes the pool. Factory-built instances disconnect as
    before there was a before.
  - **`DefaultDatasourcePlugin.destroy()`** and
    **`DatasourceAdminServicePlugin.destroy()`** wire the sweep at the kernel's
    real teardown phase, best-effort (a failed disconnect never masks shutdown).

  A welcome side effect: a file-backed `sqlite-wasm` default with
  `persist: 'on-disconnect'` now actually flushes on graceful shutdown.

  Also flips ADR-0062's status to reflect the completed convergence (#3992):
  D1 is fully implemented across both repos since cloud#915; the remaining
  `DriverPlugin` uses are documented named-auxiliary/escape-hatch cases, and the
  degraded-boot parity guard stays with its role shifted to "the escape hatches
  must not drift".

- c3bcb42: feat(runtime,datasource): the default-datasource connect seam accepts a host driver factory — adopt pre-built instances without forking the verdict (#3826)

  ADR-0062 D1's open-core convergence (#3869/#3886) left one structural question
  open: a host whose `default` needs a driver the shared factory cannot build —
  the cloud distribution's `turso`, or an instance pooled BEYOND one kernel (the
  cloud control-plane driver doubles as the proxy base of every environment
  kernel; per-environment drivers are cached across kernel rebuilds) — had only
  two options, both bad: stay on the legacy pre-built `DriverPlugin` path, whose
  connect verdict lives in `ObjectQLEngine.init()` (the second implementation
  #3826 exists to retire), or fork the connect orchestration. Either re-opens the
  #3741 → #3758 drift this whole line of work is about.

  Two additive pieces close it:

  - **`DefaultDatasourcePlugin` accepts an injected `IDatasourceDriverFactory`**
    (defaults to the shared open-core factory, byte-for-byte unchanged when
    omitted). The factory only changes what `create()` returns — the policy-free
    init connect, `bootCritical` fail-fast, `OS_ALLOW_DRIVER_CONNECT_FAILURE`
    escape hatch, and the start() replay into retained admin state are identical
    either way, and the new tests pin that (an adopted instance that cannot
    connect takes the exact same verdict).
  - **`createPrebuiltDriverFactory(driver, { driverId?, fallback? })`** in
    `@objectstack/service-datasource` — the "adopt an existing driver" seam the
    first #3826 pass found missing, landed AS a factory so it composes into the
    one connect path instead of becoming a second entry point. `create()` returns
    the SAME instance every call: construction, pooling, and reuse stay host
    concerns; only the verdict converges. Not for the common case — a `default`
    expressible as `{ driver, config }` should stay a plain definition.

  The `@objectstack/verify` dogfood harness now boots through
  `DefaultDatasourcePlugin` (declared `sqlite-wasm` definition) instead of a
  pre-built `DriverPlugin` — so the dogfood gate exercises the same declared
  -default connect path `objectstack dev`/`serve` use, which is the §Risk
  mitigation ADR-0062 promised ("behind the dogfood gate") and did not yet have.
  The degraded-boot parity guard stays: `ObjectQLEngine.init()`'s verdict is
  still live for the boot re-verification, `DriverPlugin` escape-hatch drivers,
  and the cloud compositions until they converge onto this seam.

- 19e3e6e: feat(runtime)!: the standalone `default` datasource is a declaration, connected through the one datasource path (#3826)

  ADR-0062 D1 asked for exactly one "definition → live driver" path. Construction
  converged earlier; the _connect + failure verdict_ half did not — the standalone
  `default` driver was pre-built and smuggled into the engine as a `driver.*`
  kernel service, so "what if it cannot connect" lived in `ObjectQLEngine.init()`,
  a second implementation of the policy `DatasourceConnectionService` owns for
  every other datasource. #3741 → #3758 showed what two copies cost: a fix to one
  missed the other for three months.

  - **`createStandaloneStack` now emits a datasource DEFINITION**, not a driver.
    URL→config translation and `mkdir` stay host concerns; the new
    **`DefaultDatasourcePlugin`** (exported from `@objectstack/runtime`) connects
    the definition at boot through the shared `DatasourceConnectionService` —
    same driver factory, same failure verdict, same retained state. It must be
    registered before `ObjectQLPlugin` (boot schema-sync needs the driver);
    `createStandaloneStack` orders it correctly.
  - **`sqlite-wasm` joined the shared driver factory** (`sqlite-wasm` /
    `wasm-sqlite` ids) — it was the last bespoke construction site.
  - **`bootCritical` on `ConnectableDatasource`**: the host declares a datasource
    the platform cannot run without; a boot connect failure is then fatal
    regardless of object bindings, sharing `OS_ALLOW_DRIVER_CONNECT_FAILURE` and
    the `DEGRADED BOOT` banner with the engine-level guard. A connect policy that
    denies a boot-critical datasource fails the boot loudly — the #3828 "denial is
    not a failure" boundary was drawn for optional datasources.
  - **`connect(record, { asDefault: true })`**: registers the built driver as the
    engine's default under its natural name (no `'default'` stamping — routing to
    `default` goes through the engine's default-driver fallback, and the natural
    name keeps logs/lookups byte-for-byte with the previous boot).
  - **`default` is a host-reserved name**: an app bundle declaring a datasource
    named `default` is rejected at load (`AppPlugin`), and the runtime-admin
    create rejects it too. It would shadow the host's primary datasource and, if
    it passed the auto-connect gate, silently divert every unbound object.
  - The primary DB now shows a REAL `status` in Setup → Datasources (#3827) —
    `ok` when connected, `error` + reason when the operator boots degraded.
  - `ObjectQLEngine.init()` is unchanged and keeps its fail-fast: it re-connects
    the already-connected default (every open-core driver's `connect()` is
    idempotent), which is exactly the boot verification #3741 wants.
  - `DriverPlugin` remains the escape hatch for tests and pre-built/proxy drivers
    (e.g. the CLI's `telemetry` datasource) — no longer how the standalone
    default boots. The CLI serve config-load fallback (`createStorageDriver`,
    incl. mysql/turso) still constructs directly; tracked in #3826.

  **Migration.** Boots through `createStandaloneStack` (CLI `serve`/`dev`
  artifact path, quickstarts, embedders using the stack factory) change shape but
  not behavior: same driver kinds, same URLs, same fail-fast semantics, same
  escape hatch. Embedders that composed `DriverPlugin` manually are unaffected.
  An app that declared a datasource literally named `default` now fails to load
  with a rename instruction — that name never routed correctly to begin with.

- 5cfd4d5: feat(cli): the serve storage fallback declares the default datasource instead of constructing a driver (#3826)

  The last open-core second site of "definition → live driver": when a host
  `objectstack.config.ts` supplies objects but no driver plugin, `serve` built a
  driver via `createStorageDriver` and registered it through `DriverPlugin`, with
  its connect and failure verdict landing in `ObjectQLEngine.init()` — the same
  split #3869 removed from the standalone stack.

  - **`createStorageDriver` is gone.** `resolveStorageDefinition` translates the
    driver kind + URL into `{ driverId, config }` (a pure host-side translation,
    like `standalone-stack`'s), and serve hands it to the runtime's
    `DefaultDatasourcePlugin` — same shared factory, same `bootCritical` failure
    verdict, same `OS_ALLOW_DRIVER_CONNECT_FAILURE` escape hatch, and the primary
    DB's real status in Setup → Datasources.
  - **`mysql`/`mysql2` joined the shared driver factory** (SqlDriver over
    `mysql2`; DSN or discrete fields, secret as password).
  - **Host-composition passthroughs**: the factory honours `config.autoMigrate`
    (the #2186 dev loosen-only self-heal, for the SQL kinds) and `config.persist`
    (the CLI's wasm `on-disconnect` mode). Connection builders ignore both keys.
  - **`turso`/libSQL fails loud at resolution**, same typed
    `UnsupportedDriverError`, same actionable message — nothing is constructed to
    fail later.
  - **The `telemetry` sibling datasource stays a pre-built `DriverPlugin`** — the
    documented escape hatch for named auxiliary drivers. Its provisioning now
    gates on the statically-known sqlite file path; the old coupling to the
    primary's _resolved_ engine is replaced by the telemetry provision's own
    step-down check, which already guarded the ABI-broken case.

  Verified end to end: a host-composed config (plugins + objects, no driver)
  boots through the declared fallback with the same banner labels; the artifact
  path (`dev:crm --fresh`) is table-for-table unchanged (71 tables, zero
  `no such table`).

  **Migration.** None for CLI users — same URLs, same env vars, same banner. The
  removed `createStorageDriver` was CLI-internal; `resolveDriverType`,
  `inferDriverTypeFromUrl` and `UnsupportedDriverError` are unchanged.

- ecf0bef: fix(runtime,service-datasource): a `default` libSQL datasource keeps its whole config, and one missing-package class (#7314)

  Two loaders build the libSQL/Turso driver, and which one runs is decided by
  something the author cannot see — whether the datasource happens to be the
  host's `default`. `@objectstack/runtime`'s host loader serves that one;
  `createDefaultDatasourceDriverFactory`'s `turso` arm in
  `@objectstack/service-datasource` serves every other door (a datasource created
  in Setup, `testConnection`, a declared non-default). #6268 converged the two
  HOST loaders onto one owner; it could not reach the third, one layer down, and
  the two had drifted in two ways.

  **Half the config was silently dropped for `default`.** The host loader built
  `new TursoDriver({ url, authToken })` — two keys — while the open-core arm read
  nine. `TursoConfigSchema` accepts all nine, so an encrypted or
  embedded-replica `default` lost `encryptionKey` / `syncUrl` / `sync` /
  `concurrency` / `timeout` / `mode` / `schemaMode` with no diagnostic anywhere,
  and got them back the moment the datasource was renamed. Both loaders now build
  through one exported `buildTursoDriverConfig`, whose key set is derived from a
  reader table rather than hand-listed — a corrected second copy would only have
  agreed until the next key. A `packages/cli` pin fails to compile if that builder
  and the driver's own `TursoDriverConfig` stop covering the same keys.

  The host loader also now trims the url before testing it, as the open-core arm
  always has: a whitespace-only url is refused by name instead of being handed to
  `@libsql/client`.

  **One `MissingDriverPackageError`, reachable from both sides.** The class was
  declared in `@objectstack/runtime`, which `@objectstack/service-datasource`
  cannot import (the dependency runs the other way), so the open-core arm raised a
  plain `Error` — matched by no `instanceof`, and pinnable only by message text.
  The declaration moves DOWN to `@objectstack/service-datasource`, the lowest
  package that raises it, and both loaders now throw the same class object.

  **No import changes.** `MissingDriverPackageError`, `TURSO_DRIVER_PACKAGE` and
  `TURSO_DRIVER_INSTALL_COMMAND` are still exported from `@objectstack/runtime`
  (and from `@objectstack/cli`'s `utils/storage-driver.ts` through it) — they are
  re-exports now rather than declarations. Code written against either spelling
  keeps compiling, and against the same class: `serve.ts`'s
  `e instanceof MissingDriverPackageError` fatal-boot branch depends on that
  identity, so it is asserted by object identity rather than by name or message.
  `@objectstack/service-datasource` additionally exports the class, the builder
  (`buildTursoDriverConfig`, `resolveTursoUrl`, `TURSO_DRIVER_CONFIG_KEYS`) and
  `resolveDatasourceSchemaMode` for hosts that build their own driver factory.

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 7bf5349: fix(service-datasource): the datasource-admin 503 names the service the route actually needs (#4225)

  `admin-routes.ts` registered nine service-backed routes behind one hard-coded 503:

  ```ts
  const unavailable = (res) =>
    sendError(
      res,
      503,
      "SERVICE_UNAVAILABLE",
      "The datasource-admin service is not available."
    );
  ```

  Six of those routes resolve `datasource-admin`, so the message was right. Three
  resolve `external-datasource` — `GET /:name/remote-tables`, `POST /:name/test`,
  `POST /:name/object-draft` — and answered with the same sentence. An operator
  whose federation service was unwired was told to go look at `datasource-admin`,
  which was running fine.

  The code was never the bug. `SERVICE_UNAVAILABLE` is correct for all nine:
  ADR-0112's ledger asks generic conditions to reuse the standard catalog rather
  than register a per-service 503 synonym, and this module documents that decision
  inline. Which service is down is carried by `message`, exactly as intended — the
  `message` was simply wrong on three routes.

  Rather than parameterise the 503 helper and leave the name typed out a second
  time at each call site, the lookup and the message now come from one argument.
  The two `adminService()` / `externalService()` resolvers collapse into a single
  `resolve(res, service, method)` that answers the 503 itself, naming whatever
  service it just failed to resolve:

  ```ts
  const svc = resolve(res, "external-datasource", "listRemoteTables");
  if (!svc) return;
  ```

  Fixing the three messages needed only the parameter; taking the name from the
  lookup is what stops a tenth route reintroducing the mismatch. The per-route
  capability check is preserved — a host may wire a partial implementation, so
  "the service is registered" and "this route can use it" stay separate facts.

  Wire-visible change, on those three routes only: the 503 body's `error.message`
  now reads `The external-datasource service is not available.` — the same string
  `packages/rest/src/external-datasource-routes.ts` already emits for its own
  surface. Status and `error.code` are unchanged on all nine.

  Each of the nine 503s is now pinned to the service it names, driven through the
  real `HonoHttpServer` against a context that resolves services **per name**. The
  mock every existing test used answers the same object for every lookup, which is
  why nothing could see this: it cannot tell the two services apart. One case
  covers the operator's actual situation — `datasource-admin` wired and answering
  200s, `external-datasource` absent — including `POST /:name/test`, where the
  wired admin service has a `testConnection` of its own and must not answer for the
  external route.

  Pre-existing: #3843 carried every code string over verbatim and #3973 changed no
  bytes on the wire.

- 37b82ed: fix(service-datasource): the datasource read path stops serving stored credentials in cleartext, and the "credential-stripped" comment stops lying (#8081)

  `GET /api/v1/datasources/:name` returned the driver `config` **verbatim**, while
  the method producing it carried a doc comment promising the opposite —
  "with the credential stripped", `config` described as "non-sensitive —
  credentials live in `sys_secret`, never in config". Nothing stripped anything.

  The comment was not merely stale, it was **load-bearing**: it is the reason the
  gap survived a 26-surface credential survey. A safety claim that no code performs
  is worse than no claim, because it stops the next reader from looking.

  #8078 closed the WRITE door — `config.password` / `config.authToken` are
  declared-unwritable on every driver that has them, so no new row can carry an
  inline credential. It deliberately did not touch rows already stored. Those rows
  still hold cleartext, and until now the admin read path handed it to every caller
  of that route.

  **What is redacted.** The refused-key set is DERIVED from each driver's own
  contract rather than retyped here: #8078 spells a refused inline credential as
  `z.never()`, so the schema _is_ the list, and a credential key refused tomorrow
  is covered the day it lands. Three sources feed the scrub — the derived keys, the
  pre-#8078 alias spellings (`passwd`/`pwd`/`token`/`jwt`/`auth_token`/`authtoken`,
  which a stored row can still hold verbatim because the wizard persists through
  `metadata.register` and never met the parse that would have renamed them), and
  turso's `encryptionKey`, an AES-256 key that remains writable because the secret
  binder has no slot for it. A driver the platform ships no contract for still has
  the canonical spellings hidden by name: declining to _refuse_ an unrecognised key
  is a boundary choice about authoring, while serving a key literally named
  `password` back in cleartext is a leak under any boundary.

  **URL-embedded credentials.** A `postgresql://user:pass@host/db` in `config.url`
  carries the same secret as `config.password`, and a scrub that dropped one while
  serving the other one key over would be a scrub in name only. The read path now
  redacts the **password component of a URL's userinfo**, preserving the scheme,
  the username and everything from the host onward. Refusing such a URL at the
  write door remains deliberately **unruled** (#7990) and is untouched: redacting a
  value on the way out is not the same act as refusing it on the way in.

  **The response says what it withheld.** `getDatasource()` gains
  `redactedConfigKeys`, so a caller knows a credential is being held back rather
  than inferring it from an absence — the same courtesy the existing `hasSecret`
  flag pays for the bound `sys_secret` handle.

  **A round-trip no longer destroys the credential — and no longer 400s.** The
  edit form reads this config and patches it straight back, so a scrub without an
  inverse would have turned every untouched "Save" into silent credential deletion.
  `updateDatasource` therefore carries the hidden material forward when a patch is
  round-tripping the same driver's config, after the validation gate rather than
  before it: the gate judges what the _author_ wrote, and this material is
  something the author never saw and is not asking to change. Restoring it is the
  same rule the `credentialsRef` beside it has always followed.

  This also repairs a regression that arrived with #8078 and is measured here for
  the first time: on `main` the form was served `config.password` verbatim, posted
  it back unchanged, and the write gate refused it — so **editing any legacy
  datasource through the wizard answered 400 for a value the server itself had
  just supplied**, including the `active: false` that takes a misconfigured
  datasource out of service.

  **Not changed.** The stored record is never mutated: redaction is a read-path act
  only, the connect path reads the raw record, and a legacy datasource keeps
  authenticating exactly as before. Getting cleartext _out_ of the store is a
  migration with its own decision to make and is not attempted here.

- 01faeb1: fix(service-datasource): a `pool` block on a `memory` datasource is rejected, not dropped in silence (#5931)

  #5714 made a `pool` block the driver cannot honour a loud authoring error, but
  its ruling was scoped to the two sqlite arms — `memory` kept dropping it. The
  `memory` arm hands `InMemoryDriver` nothing but `buildMemoryConfig(spec)`, which
  reads `spec.config` and never `spec.pool`, so a sized pool reached nothing and
  said nothing. Measured through the real factory:

  ```text
  memory   + pool{min:3,max:9}   driver config {"persistence":false}   pool undefined
  sqlite   + pool{min:3,max:9}   rejected (since #5714)
  postgres + pool{min:3,max:9}   knex config.pool {"min":3,"max":9}    live {min:3,max:9}
  ```

  `memory` now joins `POOL_UNSUPPORTED_DRIVER_IDS`, so the same three doors that
  already rejected sqlite reject it: the Setup wizard's create/update, the
  boot-time auto-connect pre-pass, and the driver factory itself.

  **Behaviour change.** A datasource declaring `driver: 'memory'` (or `inmemory` /
  `in-memory` / `mingo`) together with a non-empty `pool` block used to load and
  run; it now throws at whichever door it arrives through. The fix is the one edit
  the message names — delete the `pool` block. Nothing is lost by deleting it: it
  configured nothing before. An absent or empty `pool` is unchanged, and every
  `memory` datasource without one builds exactly as it did. No declaration in this
  repo, the example apps included, carried the combination.

  **Its own explanation, not SQLite's.** SQLite is rejected because a second
  connection to `:memory:` opens a separate, empty database, so sizing the pool
  would split one datasource across several stores. That reasoning is false for
  `memory`: there is no connection at all — the store is a plain data structure in
  this process — so the message says that instead. Telling an author their driver
  picked a connection strategy for them would send them looking for a knob that
  does not exist. Reasons are now keyed by driver id, which makes an arm joining
  the set without writing one a type error.

  Maintainer ruling 2026-08-07, which also set the default for the next sister
  arm: when a declared key is silently dropped on one arm and an earlier ruling
  already made it a loud authoring error on a sibling, the new arm joins the
  existing rejection set rather than queueing for a ruling of its own — unless the
  original rationale was measured to be arm-specific.

  No API surface is added — `POOL_UNSUPPORTED_DRIVER_IDS`,
  `driverReadsDeclaredPool`, `unsupportedPoolIssue`, `unsupportedPoolMessage` and
  `assertDatasourcePoolSupported` keep the signatures #5714 published, and the
  sqlite arms' rejection text is byte-for-byte unchanged.

- 2c1988c: datasource `pool`: the last two silent drops are now loud — `turso` whole-arm, and mongodb's two timeout keys by name (#7243)

  `datasource.pool` is declared, strict and documented, and #5714 / #5931 already
  made it an authoring error on the three arms that cannot honour it
  (`sqlite` / `sqlite-wasm` / `memory`). #6214's ledger pass read every remaining
  arm and found two faces the rejected set could not cover, both still dropped in
  silence. Measured on `origin/main` before this change:

  ```text
  turso   + pool{min:3,max:9,idleTimeoutMillis:30000}   the arm never references `spec.pool` at all
  mongodb + pool{max:20,idleTimeoutMillis:30000,connectionTimeoutMillis:3000}
                         → driver config: url + database + maxPoolSize:20, and nothing else
  ```

  The mongodb line is the harder of the two because it is **half**-effective: `max`
  took effect, so the author had real evidence their pool config worked, and the
  two timeouts vanished anyway.

  Maintainer ruling 2026-08-11, both halves:

  1. **`turso` joins `POOL_UNSUPPORTED_DRIVER_IDS` whole-arm**, with no fork by url
     mode. `TursoDriverConfig` has no `min` / `max`; a `file:` / `:memory:` url runs
     the same better-sqlite3 engine the set already rejects for, and a `libsql://`
     url is a remote request transport with no persistent connections, capped by
     `config.concurrency`. The arm carries its own explanation rather than
     borrowing SQLite's, because an author on the remote transport told about
     `:memory:` would be reading about somebody else's datasource.
  2. **mongodb's two unread timeout keys are rejected by name, not wired.**
     `MongoClient` does expose `maxIdleTimeMS` / `connectTimeoutMS`, so this one
     could have been implemented; with no measured consumer asking for it, wiring
     would be behaviour-surface expansion. Rejection keeps declared = enforced and
     tells the author at authoring time. It stays a one-line change on the day real
     demand appears.

  The second half is a new shape for this module: a rejection scoped to individual
  **keys** rather than the whole block, because `min` / `max` on `mongodb` are
  honoured and must keep working. It is a data table (`POOL_UNREAD_KEYS_BY_DRIVER`)
  rather than a per-arm `if`, so the next arm that half-reads the block is one line
  and inherits all three doors — the Setup wizard's create/update, the boot-time
  auto-connect pre-pass, and the driver factory's last door.

  Both rejections name the datasource, name the offending key(s), say the rejection
  is deliberate, and give the one edit that fixes it. Neither offers an escape-hatch
  env var (#5794), and the mongodb message says what SURVIVES the edit — telling a
  mongo author to "remove `pool`" would delete two keys that do take effect.

  Nothing that was honoured changes: `postgres` / `mysql` still receive all four
  keys, `mongodb` still maps `min` / `max` onto `minPoolSize` / `maxPoolSize`. New
  API surface is `POOL_UNREAD_KEYS_BY_DRIVER` / `unreadPoolKeys` /
  `unreadPoolKeysMessage`; `unsupportedPoolIssue` and `assertDatasourcePoolSupported`
  keep their signatures and now cover both gates, so an injected host factory that
  already calls them inherits this with no change.

  `@objectstack/spec` carries the ledger half: `liveness/datasource.json`'s four
  `pool.*` rows and their block note recorded both of these as "still dropped in
  silence" — the honest record #6214 left, and false the moment this lands. They now
  state the new verdicts. No schema, type or runtime behaviour changes in `spec`.

- 366105c: fix(service-datasource,rest): the last three uncovered datasource routes answer their registered refusal code (#4264)

  #4249 (fixed in #4263) gave the rest surface's two introspection routes a
  failure contract; this closes the same gap on the three sibling routes it left
  uncovered. Each had no `catch` around its service call, so a service throw was
  swallowed by the adapter and surfaced as the pre-#3675 non-envelope
  `500 { error: 'No response from handler' }` — no `success` flag, no
  `error.message`, no code to switch on, real cause lost.

  Wire-visible changes — each route now answers `400` in the declared envelope,
  under the refusal code registered (ADR-0112) for the service it dispatches to,
  with the service's own message at `error.message`:

  - `GET /api/v1/datasources` (`listDatasources` throw) →
    `400 DATASOURCE_ADMIN_ERROR` — matching its eight siblings in
    `service-datasource/admin-routes.ts`, which already answer their catches this
    way.
  - `POST /api/v1/datasources/:name/external/refresh-catalog` (`refreshCatalog`
    throw) and `POST /api/v1/datasources/:name/external/validate` (`validateAll`
    throw) → `400 EXTERNAL_DATASOURCE_ERROR` — the same code #4249 gave the two
    introspection routes one block above them.

  The issue left the code choice open (`INTERNAL_ERROR` was the alternative);
  the registered per-service codes win on consistency: every other catch in both
  modules — including pure reads — already answers 400 with the service-attributed
  code, and `refreshCatalog`'s dominant throw class (unknown datasource,
  unreachable remote, no such schema) is the one #4249 already adjudicated as a
  400 refusal on `listRemoteTables`. A 500 here would fork the failure contract
  within a module — the drift #4249 removed.

  No new codes: both were registered in the error-code ledger by #4263. The
  envelope-conformance suites and the `REFUSALS` pin table gain one row per
  route.

- d92ed03: fix(service-datasource): 未构建的工作区不再被当成「配置写错了」(#5794)

  datasource 的 fail-fast 报错原本只有一句收尾建议,不分成因:

  ```
  ✗ datasource 'default': connect failed — Cannot find module
    '…/@objectstack/driver-sql/dist/index.mjs' imported from …
    Fix the datasource configuration, or set OS_ALLOW_DRIVER_CONNECT_FAILURE=1
    to boot anyway and serve errors until it is reachable.
  ```

  对「数据库真连不上」——错的 DSN、轮换掉的密码、断掉的网络——这句话是对的。
  但对**驱动包没构建**这一个成因,两半都是有害建议:

  - **「Fix the datasource configuration」** 把读者支去改一份本来就正确的配置。
    在那里写什么都变不出一个 `dist/` 目录。
  - **「set OS_ALLOW_DRIVER_CONNECT_FAILURE=1 to boot anyway」** 比没用更糟:
    它不是绕过问题,而是**藏起**问题。半个工作区会宣称自己启动成功,然后对每个
    请求回 `ERR_DATASOURCE_UNAVAILABLE`——比诚实地拒绝启动难查得多。那个开关是
    为「数据库暂时不可达」准备的(一个关于世界的事实,可能自己好起来);缺构建产物
    是关于这份 checkout 的事实,不该有任何环境变量能启动越过它。

  而唯一有效的修法(`pnpm build`)一个字都没提。

  现在 connect 失败会按**成因**选收尾句。底层错误是模块解析失败时(ESM `import()`
  报 `err.code === 'ERR_MODULE_NOT_FOUND'`,CJS `require()` 报 `MODULE_NOT_FOUND`;
  `code` 被 re-throw 丢掉时退回 `Cannot find module` / `Cannot find package` 文本),
  消息改成:

  ```
  The driver package could not be LOADED at all — it is not installed, or its build
  output is missing. That is a build precondition, not a datasource fault: the
  configuration is fine, and no boot-time override can make a driver that does not
  exist answer a query. Run `pnpm install && pnpm build`, then start again.
  ```

  一个正确修法,只说一次,**不提**那个逃生开关——连「别用它」都不提:一个已经卡住的
  读者会去找最短的那行看起来能让他继续的话。这与 `datasource-pool-support.ts`
  (#5714 / #5931)和 `check:dev-prereqs`(#5795)是同一条消息纪律。

  判据复用 `@objectstack/types` 的 `isModuleNotFoundError`(framework#3265 起的唯一
  所有者),不另起一份;它先看结构化的 `err.code`、再退回文本,而这个结构化信号原本
  在 `handleFailure` 只收 `reason: string` 时被丢弃了,所以抛出值本身现在也一并传入。

  **纯诊断分类,零行为变化。** fail-fast 的判定、触发时机、抛出的错误类型、保留的
  连接状态,以及设了 `OS_ALLOW_DRIVER_CONNECT_FAILURE` 时的降级启动路径全部不变;
  其它成因(真连接失败、驱动不受支持、凭据解析不出)的消息逐字未动。

- a5d3aa1: Ledger the mounted datasource-admin routes, at the spelling they are mounted under.

  The ten admin CRUD routes under `/api/v1/datasources` — list, read, create, patch,
  remove, connection probe, driver catalog and schema introspection — carried no
  route-ledger entry in any of the three ledgers the platform keeps. They are mounted
  the "third way" `service-storage` and `service-i18n` grew their own ledgers for:
  `objectstack serve` builds a small plugin that resolves the `http.server` service and
  registers straight on `IHttpServer`, so neither `RouteManager` nor
  `RestServer.getRoutes()` ever sees them.

  The five `datasources` rows the REST ledger does carry are the **federation** family
  (`/api/v1/datasources/:name/external/…`), which is a different, separately mounted
  family in `@objectstack/rest` — not the admin family misspelled. Both are live, and
  no route is renamed here: the new ledger is written at the live admin spelling, and
  its conformance guard derives what it expects from the registrar rather than from a
  literal in the test, so an eleventh route fails the guard instead of silently
  reopening the gap.

  No runtime behaviour changes — this adds a package-internal ledger and its guard.

- bcf1112: fix(service-datasource,rest)!: external-datasource refusals answer their own error code (#4249)

  #4225 / #4234 fixed the 503 `message` on the three routes in
  `service-datasource/admin-routes.ts` that dispatch to `external-datasource`
  rather than `datasource-admin`. The identical mis-attribution survived one field
  over, on the 400 path — and machine-readably: one shared `badRequest` helper
  hard-coded `DATASOURCE_ADMIN_ERROR`, which the ADR-0112 ledger defines as a
  refusal _from the datasource-admin service_. So a `no such schema` raised by the
  external-datasource introspector was reported as datasource-admin's, and where
  #4225 misled a human reading prose, this misrouted a client switching on
  `error.code`.

  `EXTERNAL_DATASOURCE_ERROR` is now registered in the error-code ledger — under
  `@objectstack/service-datasource` and `@objectstack/rest`, the two packages that
  emit it; per the ledger's own rule the per-package rows are provenance, not
  identity — and `badRequest` takes the same `ServiceName` the route passed to
  `resolve` (#4234), so the code, like the 503 message, comes from the service the
  route actually dispatches to.

  Wire-visible changes:

  - **The three external-datasource routes' 400 `error.code`** —
    `GET /datasources/:name/remote-tables`, `POST /datasources/:name/test`,
    `POST /datasources/:name/object-draft` — is now `EXTERNAL_DATASOURCE_ERROR`
    (was `DATASOURCE_ADMIN_ERROR`). Status, envelope, and `error.message` are
    unchanged, as is everything on the six datasource-admin routes. No consumer
    branches on the old code (grepped both repos, all the ADR-0112 sweep forms).
  - **The rest surface's two introspection routes now have a failure contract at
    all.** `GET /datasources/:name/external/tables` and
    `POST /datasources/:name/external/tables/:remote/draft` carried no
    `try`/`catch`, so the very same service operations that answer 400 through
    the admin surface surfaced here as the adapter's non-envelope
    `500 { error: 'No response from handler' }`. They now answer
    `400 EXTERNAL_DATASOURCE_ERROR` in the declared envelope — one operation, one
    failure contract, on both paths. (`EXTERNAL_IMPORT_ERROR` on the import route
    is unchanged: a refused import is a different act from a failed
    introspection, and its name says so.)

  Why a new registered code rather than reusing one: ADR-0112's ledger asks
  _generic_ conditions to reuse the standard catalog — that argument carried
  #4225's 503, where `SERVICE_UNAVAILABLE` is correct for all nine routes and only
  the free-text `message` named the service. A refusal specific to one service is
  exactly what registered extension codes are for, and the closed `ErrorCode`
  union means correcting the attribution had to be a ledger edit. Widening
  `EXTERNAL_IMPORT_ERROR` to cover introspection was rejected because these are
  not imports; leaving the throws uncaught was rejected because the adapter's 500
  is not the declared envelope.

  The conformance rows that pinned the drift move with it, and each surface now
  pins the refusal code per route the way #4234 pinned the 503 message per route.

  Pre-existing, like #4225: #3843 carried every code string over verbatim.

- 199ec47: fix(objectql,service-datasource): bind federated objects to their remote tables whatever the boot order, and report the ones that could not be bound (#7737)

  `driver.registerExternalObject(obj)` is the only thing that installs an
  ADR-0015 federated object's read metadata — the object -> remote-table mapping
  (`external.remoteName` / `remoteSchema`), the `external.columnMap` translation
  and the coercion maps. An external object that never gets it resolves to a
  table named after the OBJECT rather than the remote table it declares, so every
  read against it fails with `no such table`, or answers from the wrong table.

  `ObjectQLPlugin`'s boot schema-sync calls it, but that call runs inside the
  engine plugin's `start()`, while the declared datasource that owns the remote
  database is auto-connected in `AppPlugin.start()` — a later `start()`. So on a
  perfectly healthy boot `getDriverForObject()` answers `undefined` for every
  federated object at that moment and the call is skipped; whether the object ends
  up bound depended on some other component re-driving it afterwards. Two cases
  where nothing did:

  - an object routed to the datasource by a **`datasourceMapping` rule** (#4462)
    rather than an explicit `object.datasource` — `DatasourceConnectionService`
    re-drove only the explicitly-bound list;
  - any deployment running with **`OS_SKIP_SCHEMA_SYNC`** — that flag is about DDL
    managed out of band, and this binding is DDL-free, but it took both
    `syncRegisteredSchemas()` calls (and the only in-plugin binding site) with it.

  **What changed**

  - `ObjectQLPlugin` now runs a federated-binding reconciliation on
    `kernel:ready`, after every plugin's `start()` has completed: it re-drives the
    binding for every registered external object (idempotent) regardless of which
    plugin connected the datasource, in which slot, or whether DDL was skipped.
    Boot order no longer decides whether federation works.
  - The same pass **reports** what it could not bind, at `error`, naming the
    objects, their datasources, the consequence and the fix. Previously the entire
    diagnosis of a broken federation was one `debug` line reading
    `No driver available for object, skipping schema sync` — invisible at any
    normal log level, and emitted on healthy boots too. A boot with nothing to
    report stays silent.
  - `DatasourceConnectionService.connect()` now re-drives `mappedObjects`
    alongside `objects` when a datasource comes up, so a mapping-routed federated
    object is also bound by a **runtime** (UI-created) datasource connect, not
    only at boot.

  No authoring surface changes; a deployment whose federated objects already
  worked behaves identically.

- 9fd9ae7: Init-time service consumption is now declared everywhere, and the declaration is enforced (#4471, ADR-0116). A new CI gate (`check:init-service-contract`) walks every plugin's `init()` call graph — including private helpers, the shape that shipped #4420 — and errors on any init-reachable `getService('X')` of a workspace-provided service that is not covered by `dependencies`, `optionalDependencies`, or `requiresServices`. Eleven previously undeclared init-time consumers (metadata, rest, cli serve plugins, and seven services) now declare `optionalDependencies` on their providers, so the kernel orders them deterministically instead of by registration luck; each still degrades on purpose when the provider is not composed. Plugin authors: a best-effort init-time `getService` must declare its provider in `optionalDependencies` (declared tolerance) — the checker never exempts it.
- 6146b67: `os migrate plan` no longer creates a database on a project that has never been started (#6743)

  `migrate plan` is a dry run, and since #3917 it has reported the boot-time
  create-table DDL and the artifact seed instead of performing them. It still
  brought the database file itself into existence, though: SQLite creates the
  file at open, so a `plan` in a fresh project left behind a 0-table
  `.objectstack/data/objectstack.db` — a write side effect from a read-only
  command, and one that erased the only signal ("no database file yet") by which
  the next command can tell a never-started project from a started one.

  A missing SQLite target is now opened as an empty in-memory database instead of
  being created. **The plan output is unchanged**, deliberately: a database with
  zero tables is exactly what a freshly created empty file is, so "every table
  needs creating" — the true and useful answer for a new project — still prints,
  and the `Database:` line still names the real target path rather than the
  in-memory stand-in.

  New driver capability, additive and off by default:
  `SqlDriverConfig.sqliteAbsentFile` (`'create'` | `'empty-in-memory'`, default
  `'create'`). Every existing caller keeps SQLite's own create-if-absent
  behaviour. It is threaded to the driver as a host-composition option
  (`createDefaultDatasourceDriverFactory`, `DefaultDatasourcePlugin`,
  `createStandaloneStack`), not as an authorable `datasource.config` key — a
  datasource must not be able to declare itself into never persisting.

  `os migrate apply` deliberately does **not** use it: it boots deferred too, but
  flushes the deferred DDL after confirmation and needs a real file to flush into.

- 974c6d4: fix(datasource): a `memory` datasource is ephemeral again, and each pool gets its own store (#4083)

  The shared driver factory built `new InMemoryDriver()` for `driver: 'memory'` with
  no config, so the pool inherited that driver's own `persistence: 'auto'` default —
  in Node, a file adapter at the **relative, process-global** path
  `.objectstack/data/memory-driver.json`. Two consequences, neither intended:

  - **It was not ephemeral.** The pool flushed its whole store into the server's
    working directory (on an unref'd 2s autosave timer, and again at teardown) and
    reloaded it on the next boot. That is the opposite of what the driver id
    promises the operator who asks for it — `OS_DATABASE_DRIVER=memory` is
    documented as _ephemeral, not real SQL_ — and it means a "throwaway" datasource
    left state in the deploy directory.
  - **Every memory pool in a process shared one destination.** The default path
    carries no per-datasource component, so two `driver: 'memory'` datasources
    loaded and saved the same file: each saw the other's tables, and the last
    teardown to flush clobbered the other's rows.

  Both were visible as an intermittent test failure. The ADR-0062 D1 federated-read
  acceptance seeds 2 rows into an auto-connected external memory datasource and
  reads them back; it returned 2 rows on a clean checkout and 2×N on the Nth run in
  the same tree — passing in CI (always run #1, always a fresh checkout) and
  failing locally for anyone who ran it twice. Whether a given run leaked depended
  on the autosave timer, which is what made it look flaky rather than wrong.

  - The factory now builds the memory pool with **`persistence: false` by default**.
  - It also **honors the datasource's own `config`**, which was previously dropped
    entirely: `initialData` and `strictMode` never reached the driver.
  - When an author _does_ opt into persistence (`config.persistence`), the default
    destination is **scoped to the datasource** —
    `.objectstack/data/memory-<name>.json` / `objectstack:memory-db:<name>` — so
    pools stay independent. An explicit `path`/`key`, or a custom `adapter`, is
    left exactly as written.
  - The dev-only sqlite step-down's last-resort in-memory driver
    (`resolveSqliteDriver`, #2229) is built the same way, making its own
    "not persistent" contract true.

  `InMemoryDriver`'s documented defaults are unchanged — constructing one directly
  still auto-detects persistence. Only the datasource-scoped pools this factory
  builds changed.

  **Migration.** A deployment relying on `driver: 'memory'` state surviving a
  restart was relying on a bug, and should declare it: set
  `config: { persistence: 'file' }` on the datasource (now written to a
  per-datasource file), or use a real driver — `sqlite`/`sqlite-wasm` give durable
  storage with real SQL. Existing `.objectstack/data/memory-driver.json` files are
  no longer read; delete them.

- 2a6c279: feat(spec): per-type metadata read-path redaction seam in `kernel`, and ONE definition of "what is a credential key" in `data` (#8300)

  Two additions to `@objectstack/spec`, both enabling #8154's security invariant
  (stored credentials must never serve cleartext on the metadata read path):

  - **`kernel/metadata-type-redaction.ts`** — `registerMetadataTypeRedactor` /
    `getMetadataTypeRedactor` / `listMetadataTypeRedactorTypes`, the same
    built-in-map + runtime-overlay registry pattern as its siblings
    `registerMetadataTypeSchema` and `registerMetadataTypeActions`. The
    `datasource` redactor is wired as a **built-in** (present the moment the
    module loads), because registering it from the opt-in datasource-admin
    plugin is measured fail-open: `sys_metadata` rows and the `/meta` read exits
    exist without that plugin.
  - **`data/datasource-credential-redaction.ts`** — the credential-key
    derivation and read-path redaction previously in
    `@objectstack/service-datasource` (`refusedCredentialKeys`,
    `redactableConfigKeys`, `redactUrlPassword`, `redactDatasourceConfig`,
    `RedactedDatasourceConfig`), moved here so the datasource-admin read path
    and the metadata read path share one security list. The key set is derived
    from each driver's own `z.never()` contract plus the pre-#8078 alias list
    and turso's still-writable `encryptionKey` — byte-equal to what the
    service-datasource original derived, pinned by test.

  `@objectstack/service-datasource` re-exports the moved names from
  `@objectstack/spec/data` (existing imports keep compiling; behaviour
  unchanged) and keeps `restoreRedactedConfig`, the admin service's write-path
  inverse.

  <!-- adr-0087: not-required (no-migration-prescription) additive new exports plus a same-name re-export move; no authorable key, stored shape, or consumer-visible behaviour changes, so there is nothing for an upgrader to migrate -->

- b948a41: The `sqlite-wasm` and `mongodb` arms of the shared datasource driver factory now tell you how to install the optional driver package they are missing (#7385)

  All three of `sqlite-wasm`, `mongodb` and `turso` are built from OPTIONAL packages, so all three have to answer "the package is not here". After #7314 fixed the libSQL arm, the other two still answered with the fault and nothing else:

  ```text
  sqlite-wasm driver requested but @objectstack/driver-sqlite-wasm is not installed (…).
  mongodb driver requested but @objectstack/driver-mongodb is not installed (…).
  ```

  No install command, no statement of what happens next, and not even the name of the datasource that failed — while the `turso` arm beside them stated all three. An admin who added a mongo datasource in Setup and one who added a libSQL datasource hit the same class of problem and got two different qualities of answer, decided by nothing but which driver they picked.

  Both arms now answer through a shared builder, keeping the two discipline points #7384 landed under: the message NAMES THE DATASOURCE (several may be declared and only one of them is this engine), and it names exactly one fix with no escape hatch — no `OS_ALLOW_DRIVER_CONNECT_FAILURE` (it would only hide a package that does not exist) and no `OS_DATABASE_URL` / `--database` (they select the HOST's `default` datasource and can do nothing for the one that failed). The underlying import error is still interpolated in full, which is what keeps `isUnbuiltWorkspaceFailure` able to recognise a half-built checkout from these arms and re-route the remedy to `pnpm install && pnpm build`.

  The consequence sentence is per-engine rather than copied. Mongo, like libSQL, is a server this process connects to, so a silent fallback would open a local database while the real server stayed untouched. `sqlite-wasm` has no remote to shadow, so it states its own truth instead: stepping down to the in-process memory driver would accept every write and drop it at shutdown, leaving the configured file empty, and stepping down to native `better-sqlite3` would need exactly the native addon a WASM datasource is chosen to avoid.

  New exports, mirroring the libSQL pair, so a host that renders its own remedy reads one declaration instead of re-typing a command: `SQLITE_WASM_DRIVER_PACKAGE`, `SQLITE_WASM_DRIVER_INSTALL_COMMAND`, `missingSqliteWasmDriverMessage`, `MONGODB_DRIVER_PACKAGE`, `MONGODB_DRIVER_INSTALL_COMMAND`, `missingMongodbDriverMessage`.

- be7360c: chore(plugins,services): declare `providesServices` on the 20 remaining init-time service providers (ADR-0116 follow-up, #4131)

  ADR-0116 gave the kernel a declared ordering contract, but only
  `ObjectQLPlugin` and `MetadataPlugin` had declared what their `init()`
  registers. The pre-Phase-1 ordering check can only _name a provider_ for
  services someone declared, so its coverage was two plugins wide.

  An audit of every plugin's `init()` body (brace-matched, comments stripped,
  each call classified by whether it sits inside a `try`/`if`) found 20 plugins
  that register a service on every path without declaring it. All 20 now
  declare `providesServices`. Purely additive: no ordering changes, no new
  failure modes — a `providesServices` entry only lets the kernel say _who_
  provides a service when it reports a misordering, and enriches the Phase-1
  `getService` miss diagnostic.

  Three needed a closer read before declaring, because they register the same
  service from several branches (`cache`, `queue`, `job`): each early-return
  branch plus the fallback registers it, so every path does — the declaration
  is honest. ADR-0116's rule that a _conditionally_ registered service must
  never be declared is unchanged and was applied throughout.

  The same audit found 12 plugins that hard-resolve a service during `init()`
  (11 of them `manifest`) without declaring `requiresServices`. None is a live
  exposure — every one already declares a hard `dependencies` entry on the
  provider, so the kernel orders them correctly today. Those are tracked
  separately: with a hard dependency in place, `requiresServices` mostly
  restates what the kernel already enforces, and its real value is on
  _soft_-dependency consumers, of which `AppPlugin` is currently the only one.

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

- 477195c: fix(service-datasource): the admin `remote-tables` route honours `?schema=` instead of dropping it (#7955)

  `IExternalDatasourceService.listRemoteTables` is reachable through two live
  routes, and only one of them read the query:

  - `GET /api/v1/datasources/:name/external/tables` (federation, `packages/rest`)
    forwards `?schema=` to the service.
  - `GET /api/v1/datasources/:name/remote-tables` (admin, this package) never
    touched `req.query`, so `?schema=public` came back as the UNFILTERED listing —
    not the filtered set, and not a refusal either.

  Wire-visible change, on the admin spelling only: `?schema=<name>` now narrows the
  listing to that remote schema, exactly as the federation twin already did. A
  request with no `?schema=` is unchanged — it still returns the full listing, so
  every existing caller (none of which can have been passing the parameter
  meaningfully) sees the same bytes as before.

  The coercion is copied from the federation route rather than reinvented, down to
  its treatment of a non-string: a repeated `?schema=a&schema=b` reaches the
  handler as an array and both spellings drop it to "no filter". No refusal, no
  warning, no deprecation is added here — whether an unusable query parameter
  should be REFUSED is the global ingress-policy question tracked by #7606, and
  honouring the parameter is correct under either answer it reaches, so the twins
  can move together then.

  This finishes on the REQUEST path what #4249 did for the failure path ("one
  operation, one failure contract now, on both paths"). The equivalence is pinned
  across the two packages by
  `packages/rest/src/remote-tables-twin.equivalence.test.ts`, which drives the same
  query at BOTH spellings against one service and compares the answers — a test
  that exercised only the fixed route could not fail if the twins drift apart
  again. `@objectstack/rest` gains two dev-only workspace dependencies so that test
  can mount both registrars; its published surface is unchanged.

- 0931185: fix(rest,service-settings,service-datasource)!: four more route modules emit the declared envelope, and the guard is now shared (#3843)

  #3675 and #3689 moved `service-storage` and `service-i18n` onto the declared
  response envelope (`BaseResponseSchema` + `ApiErrorSchema`). Each scoped itself
  to one service, and neither asked whether the same drift existed elsewhere. It
  did — in four more modules, and in two of them it was the _older_ shape, the one
  #3675 had already declared wrong:

  | Module                                | before                                                         | now           |
  | ------------------------------------- | -------------------------------------------------------------- | ------------- |
  | `service-settings/settings-routes.ts` | nested `error`, no `success` on any of 5 bodies                | full envelope |
  | `service-datasource/admin-routes.ts`  | `{ error: '<string>' }`, `message` a **sibling**               | full envelope |
  | `rest/external-datasource-routes.ts`  | `{ error: '<string>' }` + a private `ok`                       | full envelope |
  | `rest/package-routes.ts`              | 3 of 16 bodies had `success`, 2 failures had no `error` at all | full envelope |

  ## Breaking: where to read things now

  **Success payloads move under `data`.** The keys are unchanged — only their
  depth. `unwrapResponse` in `ObjectStackClient` returns `body.data` when the flag
  is present, so every SDK method (`packages.list()`, `datasources.external.*`)
  resolves to exactly the object it always did. Raw `fetch` callers must add one
  hop:

  ```
  GET  /api/v1/datasources            body.datasources     → body.data.datasources
  GET  /api/v1/datasources/drivers    body.drivers         → body.data.drivers
  GET  /api/v1/datasources/:name      body.datasource      → body.data.datasource
  GET  /api/v1/packages               body.packages        → body.data.packages
  GET  /api/v1/packages/:id           body.package         → body.data.package
  GET  /api/settings                  body.manifests       → body.data.manifests
  GET  /api/settings/:ns              body.manifest/.values → body.data.manifest/.values
  POST /…/external/validate           body.ok, body.results → body.data.ok, body.data.results
  ```

  `SettingsNamespacePayloadSchema` and friends still describe those payloads
  exactly; they now describe the envelope's `data` rather than the whole body.

  **Error bodies stop being a string.** `{ error: 'datasource_admin_error',
message }` → `{ success: false, error: { code: 'datasource_admin_error',
message } }`. Read `body.error.message`, not `body.message`; read
  `body.error.code`, not `body.error`. This is the asymmetry #3675 opened on: a
  caller reading `body.error.message` previously got the real message from the
  dispatcher and `undefined` from these routes.

  **Two failures that never said why now do.** `DELETE /api/v1/packages/:id`
  answered a bare `{ success: false }` and a bare
  `{ success: false, failed, cleanups }`. They are now `PACKAGE_DELETE_FAILED` and
  `PACKAGE_DELETE_PARTIAL`, with the per-item `failed` / `cleanups` arrays under
  `error.details`.

  **Codes follow ADR-0112.** #3841 settled the vocabulary while this was in review:
  `error.code` is SCREAMING_SNAKE and `ApiErrorSchema.code` is now the closed
  `ErrorCode` union, so an unregistered code fails schema parse. Generic conditions
  reuse the STANDARD catalog rather than becoming registered synonyms of it, per the
  ledger's own guidance:

  ```
  datasource_admin_unavailable  → SERVICE_UNAVAILABLE      (standard)
  external_service_unavailable  → SERVICE_UNAVAILABLE      (standard)
  not_found / PACKAGE_NOT_FOUND → RESOURCE_NOT_FOUND       (standard)
  PUBLISH_FIELDS_MISSING        → MISSING_REQUIRED_FIELD   (standard)
  INTERNAL                      → INTERNAL_ERROR           (standard)
  datasource_admin_error        → DATASOURCE_ADMIN_ERROR   (registered)
  external_import_error         → EXTERNAL_IMPORT_ERROR    (registered)
  PUBLISH_MANIFEST_INVALID      → PACKAGE_MANIFEST_INVALID (registered)
  PUBLISH_FAILED                → PACKAGE_PUBLISH_FAILED   (registered)
  PACKAGE_DELETE_PARTIAL / PACKAGE_DELETE_FAILED / SETTINGS_ACTION_FAILED (registered)
  ```

  Which service is unavailable is carried by `message`. The seven registered codes are
  added to `ERROR_CODE_LEDGER` under their owning packages — including a new
  `@objectstack/service-datasource` entry.

  **`POST /external/validate` keeps its `ok`.** Unlike the `{ ok: true, key }`
  #3689 retired from storage — a private second word for `success` — this `ok` is a
  computed verdict over the federated objects (`results.every(r => r.ok)`). The
  request can succeed while the verdict is false, so the two flags are not the same
  field; `ok` moves inside `data` rather than being dropped.

  Consumers were taught both shapes first, so the two repos are not coupled by
  merge order: objectui's `packages` readers were already tolerant
  (`payload?.data ?? payload`), and its datasource page plus the generic
  `type: 'api'` action runner now unwrap the envelope and read `error.message`
  (the latter previously toasted `[object Object]` for any nested error).

  ## The guard is shared now, not copied

  `scripts/check-route-envelope.mjs` + `pnpm check:route-envelope`, wired into
  `lint.yml` alongside the nine sibling `check:*` guards. Its load-bearing assertion
  is structural rather than per-route: **it counts the response write sites per
  module.** When every body goes through the `sendOk` / `sendError` pair that count
  is fixed at two and does not grow with the route list — so a _future_ route that
  hand-rolls a body fails the guard. That is the coverage a driven-body test can
  never give, since it can only drive the routes that existed the day it was
  written.

  This existed three times already as an open-coded regex block (storage error,
  storage success, i18n error). Lifting it did more than deduplicate: a per-package
  scan **structurally cannot notice a module nobody thought to convert**, and going
  repo-wide found two the moment it ran — neither is in #3843's hand-written survey:

  - `plugin-sharing/share-link-routes.ts` — the fifth drifting module. No body
    carries `success`, and one answers `{ ok: true }`, the private second word #3689
    retired from storage. Filed as #3983 and pinned by the guard; converting it is
    breaking for share-link consumers and needs its own sweep.
  - `metadata/routes/hmr-routes.ts` — declared **exempt** with a reason (dev-only
    SSE endpoint, not on the SDK surface), not skipped. Three states, deliberately —
    conformant / ratcheted / exempt — because that is the honest classification
    ADR-0049 asks for. A route module the scan finds but the table does not declare
    is an **error**, never a default: applying `2 / 1 / 1` to an unknown module would
    let a new one pass by coincidence.

  It also drops the regex for the TypeScript AST, fixing two real bugs the copies
  had. They stripped comments with `String.replace`, whose line-comment pattern also
  ate `//` inside string literals and truncated the rest of that line — response
  writes included. And `.json(` does not mean "write a response": `hmr-routes.ts`
  calls `c.req.json()` twice to READ a request body, which a textual count reports as
  two unenveloped responses. Comments and literals are not AST tokens, and
  request-vs-response is a property of the callee, so both disappear. The script
  carries a `--self-test` pinning each case — the nine sibling guards have none, but
  both of these bugs survived a review of the regex version.

  **The i18n ratchet, stated rather than hidden.** `i18n-service-plugin.ts` is
  declared at `responses: 5, ok: 4, err: 1` with a ratchet pointing at #3973. Its
  error half _is_ consolidated (#3675), but each of its four read routes builds
  `{ success: true, data }` inline. Those bodies are correct — that is not envelope
  drift — but an unconsolidated builder is a weaker guard: a fifth read route could
  get the shape wrong and only a driven test would notice. The numbers pin today's
  structure exactly (a new inline body fails) and drop to the conformant `2 / 1 / 1`
  when #3973 lands.

- cba7454: fix(service-datasource): give this package's vitest run a 60s `testTimeout` — close the #4856 coverage hole that let the merge queue evict unrelated PRs (#6044)

  `packages/services/service-datasource` had no `vitest.config.ts` at all, so
  every case ran under vitest's **5000ms** default. #4856 fixed this class of
  flake by setting per-package timeouts in each package's own `vitest.config.ts`
  — a structure that cannot reach a package with no config file to carry it.

  The cases that build a REAL driver pay a one-time `@objectstack/driver-sql`
  (knex) import inside the first case that reaches it. In
  `datasource-pool-support.test.ts` the pool rejections throw before that import,
  so "sqlite WITHOUT a pool still builds exactly as before" is the first case
  through it: measured idle it runs ~1.1s while its neighbours run 0-2ms (the
  postgres/mysql cases ride the module cache at 31/82ms). ~4.6x headroom against
  5000ms holds on a PR branch and not on a merge-queue runner building several
  PRs' batches at once — the observed signature: intermittent reds only in queue
  full builds, evicting PRs that never touched this package (#5999 twice, #5973
  once, 2026-08-06).

  `testTimeout: 60_000` reuses #4856's value rather than inventing a new number,
  set at the config layer so future cases are covered on arrival. Isolation was
  reviewed rather than assumed (the #6044 triage forbade a timeout-only closure):
  the flaky case builds `:memory:`, unprobed on the production path, never opens
  a connection or loads the native addon, and every factory-door case destroys
  its knex handle; the boot and wizard doors run on per-case fakes. No temp
  files, no ports, no shared mutable state across cases — the red was load
  variance on a real one-time import, not a leak.

  No runtime, schema or public API change — test configuration only.

- d5749d7: refactor(types,rest,services,plugin-sharing): one shared writer for the response envelope, and `error.code` is enforced at compile time (#3973)

  `BaseResponseSchema` declares one envelope for every REST body the platform
  emits. It declared it once; the code that _wrote_ it was copied per route
  module. After #3843 and #3983 converted the last drifting one, seven modules
  each carried their own two-line `sendOk` / `sendError` pair — so the envelope's
  shape lived in fourteen places rather than one.

  `pnpm check:route-envelope` proved those seven copies agreed, which is why this
  is a cleanup rather than a bug fix. But a guard proves agreement; it does not
  create it. An eighth module starts by copying the pair again — not
  hypothetically: `share-link-routes.ts` was found already drifting by the
  repo-wide scan, and its drift had broken `client.shareLinks.create()` and
  `.list()` through `unwrapResponse` (#3983).

  ## What moved

  `sendOk` / `sendError` now live once, in `@objectstack/types`
  (`response-envelope.ts`), and all seven modules import them:

  | Module                                |
  | ------------------------------------- |
  | `service-storage/storage-routes.ts`   |
  | `service-settings/settings-routes.ts` |
  | `service-datasource/admin-routes.ts`  |
  | `rest/external-datasource-routes.ts`  |
  | `rest/package-routes.ts`              |
  | `service-i18n/i18n-service-plugin.ts` |
  | `plugin-sharing/share-link-routes.ts` |

  Placement was the open question in #3973, not design. `packages/spec` is
  schemas-only (Prime Directive #2), and the callers span `rest`, four
  `services/*` and one `plugins/*`, which rules out anything depending on them.
  `@objectstack/types` depends on nothing but `@objectstack/spec`, so every caller
  can reach it, and it is already where the repo puts a helper the HTTP boundaries
  share — `looksLikeInternalErrorLeak` (#3867) sits one file over and made the
  same argument first.

  The builders take a structural `{ status(n), json(body) }`, so the package
  imports no HTTP contract at all: `IHttpResponse` satisfies it, and so does the
  `any`-typed `res` the older modules carry.

  ## `error.code` is now checked by the compiler

  All seven copies typed the parameter `code: string`. ADR-0112 (#3841) closed the
  vocabulary — `ErrorCode` is `StandardErrorCode ∪ ERROR_CODE_LEDGER` — but an
  invented code was still caught only at runtime, by a conformance suite parsing a
  driven body, i.e. only on routes some test happened to drive.

  The shared `sendError` types `code` as `ErrorCode`, so an unregistered code now
  fails to compile, at every call site at once:

  ```ts
  sendError(res, 400, "NOT_A_REGISTERED_CODE", "invented");
  // Argument of type '"NOT_A_REGISTERED_CODE"' is not assignable to parameter of type 'ErrorCode'.
  ```

  This cost no call-site churn: every code the seven modules emit was already
  registered.

  ## `extra` is closed at the same place

  `sendError`'s last parameter is `Pick<ApiError, 'category' | 'httpStatus' |
'details' | 'requestId'>` — exactly what `ApiErrorSchema` declares beside `code`
  and `message`.

  It was `Record<string, unknown>` while `settings-routes` still hung `namespace` /
  `key` / `reason` / `fields` beside `code`. Those bodies passed every gate anyway:
  `ApiErrorSchema` is a plain `z.object`, so unknown keys were STRIPPED rather than
  rejected, and `envelopeViolations` inspects only the body's top level —
  conformant _by stripping_ rather than by declaration. #4224 moved that module
  onto `details`, which is what lets the parameter close here. Closing it at the
  shared builder is the part that lasts: an undeclared sibling is now a compile
  error in every module at once, rather than a key that quietly evaporates in
  whichever module reintroduces it.

  ## Nothing changes on the wire

  The seven pairs were identical modulo the optional `status` and `extra`
  parameters this one unions, and each module's driven conformance suite still
  parses its real bodies against the real spec schemas. One internal call site was
  rewritten: `package-routes` passed `details` positionally and now passes
  `{ details }`, producing the same `error.details` it always did.

  ## The guard got stronger

  `scripts/check-route-envelope.mjs` counts response write sites per module. A
  module that routes everything through the shared pair builds **none** itself, so
  the seven now declare `0 / 0 / 0` where they used to declare `2 / 1 / 1`, and the
  shared pair is pinned separately at `2 / 1 / 1` so the invariant stays total for
  the surface rather than per-module. What the count asserts is no longer "your two
  builders are the enveloped ones" but "you have no builders" — and a new route
  that hand-rolls a body still moves it off zero and fails.

- 43f37e1: fix(service-datasource): read a turso datasource's bound secret into `authToken` (#8152)

  A turso datasource created after #8078 could not be authenticated by any route
  an author has. #7990/#8078 made `config.authToken` a refused inline credential
  (`z.never()`) at every authoring door, exactly like the SQL drivers'
  `config.password`, and diverted the author to the secret binder:
  bind the credential, keep only `external.credentialsRef` on the record. The
  connect path resolves that ref and hands the cleartext to the driver factory as
  `spec.secret` — and **nothing on the turso path read it**.
  `buildTursoDriverConfig` consulted `config.authToken` alone, so the resolved
  secret was dropped and the connection was attempted unauthenticated:

  ```
  buildTursoDriverConfig({driver: 'turso', config: {url: 'libsql://my-db.turso.io'},
                          secret: 'THE-BOUND-JWT', external: {credentialsRef: 'sys_secret:abc'}})
    →  { url: 'libsql://my-db.turso.io' }        // no authToken
  ```

  `authToken` now reads `spec.secret` first and falls back to `config`, which is
  **exact parity with the postgres / mysql / mongodb arms** in the same package
  (`spec.secret ? { password: spec.secret } : cfg.password ? { password: cfg.password } : {}`).
  No new mechanism, no spec change, no second binder slot: the credential was
  already reaching the builder on the spec it is handed, and this restores the
  one slot turso already has.

  Nothing that worked before changes. `config.authToken` stays readable, and the
  fallback matters beyond legacy rows: the CLI and standalone hosts translate
  `OS_DATABASE_AUTH_TOKEN` / `TURSO_AUTH_TOKEN` into a `config` they construct
  themselves, which never meets the authoring schema that refuses the key. An
  empty `spec.secret` is treated as unset and falls through to `config`, matching
  this builder's existing rule for string keys.

  The gap was invisible because it broke nothing already running — a stored row
  bypasses the parse and still connects, so only NEW authoring was dead — and
  because `turso-driver-config.test.ts` had no `secret` case at all. It has one
  now, plus an end-to-end pin that authors a datasource through the real admin
  door, binds the secret, resolves it through the real connect path, and asserts
  the credential arrives (`turso-bound-secret-authoring.test.ts`).

  #8078's refusal of the inline key is untouched and pinned in both places.
  `encryptionKey` is deliberately out of scope: it is a different secret, the
  binder has one slot, and whether it needs a second is a separate decision.

- b0c16a5: fix(service-datasource): the open-core libSQL arm tells you how to install the driver it is missing (#7314)

  `@objectstack/driver-turso` is an OPTIONAL install — it drags `@libsql/client`
  and its native bindings — so both loaders that can build a libSQL datasource
  have to answer "the package is not here". Until now they answered it very
  differently.

  The HOST loader (`@objectstack/runtime`'s `loadTursoDriverFactory`, the single
  owner since #6268) raises `MissingDriverPackageError` carrying the install
  command as data, plus a message naming the command, the consequence, and why the
  boot refuses instead of quietly opening a SQLite file. The shared open-core
  factory's `turso` arm — the one that serves **every other door**: a datasource
  added in Setup, `testConnection`, a declared non-default datasource — said only:

  ```text
  turso driver requested but @objectstack/driver-turso is not installed (…).
  ```

  The fault and nothing else. Same missing package, and whether you were told how
  to fix it depended on whether your datasource happened to be named `default`.

  That arm now answers with the same quality of remedy:

  ```text
  datasource 'warehouse': a libSQL/Turso datasource was requested, but the driver
  package @objectstack/driver-turso is not installed. Install it next to the
  server that opens this datasource:

      npm install @objectstack/driver-turso

  (pnpm add … / yarn add ….) It is an OPTIONAL package, so a default install stays
  free of @libsql/client and its native bindings. This refuses rather than falling
  back to another engine: a silent fallback would open an empty local database
  that accepts writes while your libSQL data stays untouched, and every write
  would land in the wrong database. Import error: …
  ```

  Two deliberate differences from the host loader's wording, because this arm
  serves different doors. It **names the datasource** — here there may be several
  and only one of them is libSQL. And it names **no** `OS_DATABASE_URL` /
  `--database` / `OS_ALLOW_DRIVER_CONNECT_FAILURE`: those select or bypass the
  HOST's `default` datasource and can do nothing for the datasource that actually
  failed, and pointing a stuck reader at a knob that cannot affect their problem
  is the failure `connect-failure-remedy.ts` was written to end (#5794). One fix,
  stated once, no escape hatch named.

  The original import error is still interpolated in full, which is load-bearing
  rather than context: this re-throw drops the error's `code`, so the
  unbuilt-workspace classifier can only recognise a half-built checkout from the
  `Cannot find package` text the message carries.

  `TURSO_DRIVER_PACKAGE`, `TURSO_DRIVER_INSTALL_COMMAND` and
  `missingTursoDriverMessage` are exported, so a host that renders the remedy
  itself reads one declaration instead of re-typing a sentence.

  Behaviour is otherwise unchanged: the same failure at the same moment, still a
  refusal and never a fallback to a different engine. Only the message differs.

- Updated dependencies [50616d9]
- Updated dependencies [430dcc2]
- Updated dependencies [690ccf2]
- Updated dependencies [6a67d7a]
- Updated dependencies [333a374]
- Updated dependencies [9fe9c1d]
- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [08b5a3d]
- Updated dependencies [e027b3e]
- Updated dependencies [e6ac4bd]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [d99aeb3]
- Updated dependencies [f6609e6]
- Updated dependencies [4727eb8]
- Updated dependencies [a70358a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [d4e0809]
- Updated dependencies [80334c7]
- Updated dependencies [f63cd09]
- Updated dependencies [97e7e3c]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [5823d59]
- Updated dependencies [3140f9c]
- Updated dependencies [9500ba4]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [8828b9e]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [a8940e4]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [f724f69]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [28ad90e]
- Updated dependencies [76d74ec]
- Updated dependencies [201b31f]
- Updated dependencies [e6b1b69]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [05154a1]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [840ee4b]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [587fc91]
- Updated dependencies [de70b42]
- Updated dependencies [9b6fe7c]
- Updated dependencies [64cd010]
- Updated dependencies [fb3d99b]
- Updated dependencies [1986594]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [cdfbee2]
- Updated dependencies [ad4af62]
- Updated dependencies [debe2f6]
- Updated dependencies [d44dbfa]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [ad047d2]
- Updated dependencies [8c711fb]
- Updated dependencies [f1cc3a3]
- Updated dependencies [09e4547]
- Updated dependencies [97b0798]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [2826d1e]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [5a84d41]
- Updated dependencies [84e7be9]
- Updated dependencies [91f4c78]
- Updated dependencies [ddc2527]
- Updated dependencies [820eff9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [553a47f]
- Updated dependencies [43a7a8d]
- Updated dependencies [a98085f]
- Updated dependencies [20b1a9e]
- Updated dependencies [344a22a]
- Updated dependencies [4827e91]
- Updated dependencies [8d895ff]
- Updated dependencies [86f7a20]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [203a449]
- Updated dependencies [8f9689f]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [f6472d7]
- Updated dependencies [57a3bb3]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [9c82146]
- Updated dependencies [5f9a987]
- Updated dependencies [744b8f5]
- Updated dependencies [9f5cc79]
- Updated dependencies [ac37fc6]
- Updated dependencies [2f3e793]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [78caf51]
- Updated dependencies [7d21581]
- Updated dependencies [37785ed]
- Updated dependencies [62a789b]
- Updated dependencies [2e284b2]
- Updated dependencies [d8e8d9c]
- Updated dependencies [789ad63]
- Updated dependencies [f2445c9]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [1b49eaf]
- Updated dependencies [ae31a19]
- Updated dependencies [2e836de]
- Updated dependencies [e0f300b]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [db02d47]
- Updated dependencies [b5bdf48]
- Updated dependencies [23338c3]
- Updated dependencies [12a19a8]
- Updated dependencies [5b843fb]
- Updated dependencies [62b6a2f]
- Updated dependencies [7e5af5c]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [9d1d9c7]
- Updated dependencies [8140915]
- Updated dependencies [a019e52]
- Updated dependencies [e8f8f6c]
- Updated dependencies [41dcda3]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [b4487aa]
- Updated dependencies [1007379]
- Updated dependencies [65ca83a]
- Updated dependencies [0bfdf46]
- Updated dependencies [947d4f9]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e5bd2f6]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [67bf2e2]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [c6d1cb4]
- Updated dependencies [6513c17]
- Updated dependencies [36030ff]
- Updated dependencies [79228cd]
- Updated dependencies [6117f7b]
- Updated dependencies [87aca93]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [2c1988c]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [c8124e5]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [376a061]
- Updated dependencies [c142ced]
- Updated dependencies [211abdb]
- Updated dependencies [b3363e9]
- Updated dependencies [eda599e]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [7c7e246]
- Updated dependencies [2ef1807]
- Updated dependencies [f35cdc5]
- Updated dependencies [d03fe25]
- Updated dependencies [2a37694]
- Updated dependencies [217e2e6]
- Updated dependencies [2672f85]
- Updated dependencies [20bc357]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [86a71d1]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [9ea2bc5]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [d4df105]
- Updated dependencies [4615a18]
- Updated dependencies [f505689]
- Updated dependencies [d9fa683]
- Updated dependencies [32d3800]
- Updated dependencies [606d577]
- Updated dependencies [4384921]
- Updated dependencies [e2798fa]
- Updated dependencies [3c628ce]
- Updated dependencies [c2d9098]
- Updated dependencies [0fd8556]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [e906126]
- Updated dependencies [ce92674]
- Updated dependencies [08363a0]
- Updated dependencies [444de5b]
- Updated dependencies [a227ed7]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [9613396]
- Updated dependencies [3f7b4ff]
- Updated dependencies [74155c7]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [58a03d2]
- Updated dependencies [2bacd1a]
- Updated dependencies [e47b342]
- Updated dependencies [4c54037]
- Updated dependencies [dc530b4]
- Updated dependencies [9f601e8]
- Updated dependencies [6a9dec6]
- Updated dependencies [0f7157b]
- Updated dependencies [4dc1c7d]
- Updated dependencies [d9bef45]
- Updated dependencies [f598aa8]
- Updated dependencies [4dfd002]
- Updated dependencies [f549a0d]
- Updated dependencies [51c5227]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [77be690]
- Updated dependencies [4ed7ed4]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [e59786e]
- Updated dependencies [2fa4ca1]
- Updated dependencies [bcf1112]
- Updated dependencies [baeb4f0]
- Updated dependencies [29488cc]
- Updated dependencies [881a3cc]
- Updated dependencies [f5a2320]
- Updated dependencies [ad6317b]
- Updated dependencies [811c30c]
- Updated dependencies [a4a85c8]
- Updated dependencies [859cb83]
- Updated dependencies [07a4e26]
- Updated dependencies [9774b78]
- Updated dependencies [8a88885]
- Updated dependencies [deb538f]
- Updated dependencies [b49ccfd]
- Updated dependencies [5b89711]
- Updated dependencies [85d95e7]
- Updated dependencies [08cd163]
- Updated dependencies [0c8a22f]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [763931e]
- Updated dependencies [ec975f1]
- Updated dependencies [168f60f]
- Updated dependencies [b07d829]
- Updated dependencies [de9af8a]
- Updated dependencies [eb4204b]
- Updated dependencies [a80302a]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [474f131]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [e8d0c21]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [c4df271]
- Updated dependencies [c8d6f6e]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [7dc1067]
- Updated dependencies [4f13be2]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [61cc079]
- Updated dependencies [45dc446]
- Updated dependencies [0e96e46]
- Updated dependencies [c1d44f7]
- Updated dependencies [59b794f]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [fc3a36a]
- Updated dependencies [ab9fb5c]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [b25a116]
- Updated dependencies [02dc076]
- Updated dependencies [f985b3f]
- Updated dependencies [795b6e1]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [175d789]
- Updated dependencies [f549a0d]
- Updated dependencies [427344c]
- Updated dependencies [8af76ae]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [b85cc54]
- Updated dependencies [a36db28]
- Updated dependencies [7a8476f]
- Updated dependencies [518ca7a]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9a4932a]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [9e2caf3]
- Updated dependencies [4856789]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [c3f4916]
- Updated dependencies [55dbbba]
- Updated dependencies [33e0385]
- Updated dependencies [dac6a08]
- Updated dependencies [72c3c86]
- Updated dependencies [2d8dba3]
- Updated dependencies [7f1a635]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [f9fc874]
- Updated dependencies [d62f8eb]
- Updated dependencies [d0a5ceb]
- Updated dependencies [a7586cd]
- Updated dependencies [4c5e80e]
- Updated dependencies [4b5702a]
- Updated dependencies [011b386]
- Updated dependencies [e18a162]
- Updated dependencies [394b7a1]
- Updated dependencies [ce92674]
- Updated dependencies [0f2fdcd]
- Updated dependencies [d6d1a50]
- Updated dependencies [cf2c9b7]
- Updated dependencies [8ffa8b9]
- Updated dependencies [d127ff0]
- Updated dependencies [674ac99]
- Updated dependencies [833b512]
- Updated dependencies [9881074]
- Updated dependencies [36d90fc]
- Updated dependencies [7777e8f]
- Updated dependencies [9b86cf6]
- Updated dependencies [d063a96]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [677b591]
- Updated dependencies [cf7c694]
- Updated dependencies [ddd0f06]
- Updated dependencies [d77d1b7]
- Updated dependencies [0f9faa2]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [5b79a34]
- Updated dependencies [502564d]
- Updated dependencies [603cab8]
- Updated dependencies [c757854]
- Updated dependencies [471839d]
- Updated dependencies [507b92a]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [df95346]
- Updated dependencies [3dede58]
- Updated dependencies [c6b6bb4]
- Updated dependencies [594508e]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [0045682]
- Updated dependencies [7309c81]
- Updated dependencies [2f59da0]
- Updated dependencies [d56012f]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [9051802]
- Updated dependencies [20bc1ec]
- Updated dependencies [1c625ca]
- Updated dependencies [2f8328c]
- Updated dependencies [2a6c279]
- Updated dependencies [9319586]
- Updated dependencies [8c8f0df]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [90c2b15]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [08863dd]
- Updated dependencies [39eb01b]
- Updated dependencies [071d0dc]
- Updated dependencies [f293d45]
- Updated dependencies [56664f5]
- Updated dependencies [71f205d]
- Updated dependencies [f067930]
- Updated dependencies [414395b]
- Updated dependencies [42eeb7d]
- Updated dependencies [31cbe90]
- Updated dependencies [6b7129a]
- Updated dependencies [c5adfe1]
- Updated dependencies [97ace2a]
- Updated dependencies [26e1029]
- Updated dependencies [0a936ea]
- Updated dependencies [90bbf25]
- Updated dependencies [023c00b]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [01e124d]
- Updated dependencies [ef7b5ef]
- Updated dependencies [9514767]
- Updated dependencies [8f20201]
- Updated dependencies [155507e]
- Updated dependencies [643b7c7]
- Updated dependencies [7bba90b]
- Updated dependencies [8813b90]
- Updated dependencies [108ba8d]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [030125b]
- Updated dependencies [7ce02eb]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [7e05d8e]
- Updated dependencies [8f1851e]
- Updated dependencies [b4b2c7d]
- Updated dependencies [61ea810]
- Updated dependencies [2233a85]
- Updated dependencies [67452d1]
- Updated dependencies [089767f]
- Updated dependencies [a13827e]
- Updated dependencies [66d99ec]
- Updated dependencies [cb43296]
- Updated dependencies [b61afc1]
- Updated dependencies [79021fc]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [62dd69a]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [0fc6219]
- Updated dependencies [061406d]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [4cc4fb7]
- Updated dependencies [97b6658]
- Updated dependencies [28d1eb7]
- Updated dependencies [06770c0]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [27358d5]
- Updated dependencies [1c3da1f]
- Updated dependencies [c1f344b]
- Updated dependencies [3eb1b2b]
- Updated dependencies [9c93465]
- Updated dependencies [a34fd2e]
- Updated dependencies [ebb209c]
- Updated dependencies [76bcb83]
- Updated dependencies [59b85c0]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [78f0be8]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [35f7fb4]
- Updated dependencies [0410522]
- Updated dependencies [63b33e6]
- Updated dependencies [f163028]
- Updated dependencies [814db6d]
- Updated dependencies [a5302c7]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [2a44c1d]
- Updated dependencies [7084313]
- Updated dependencies [f07808c]
- Updated dependencies [91cefb8]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [62f8017]
- Updated dependencies [32ff033]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [5ac93d4]
- Updated dependencies [695cfbd]
- Updated dependencies [0e043d8]
- Updated dependencies [93f267f]
- Updated dependencies [7445149]
- Updated dependencies [ec796d5]
- Updated dependencies [071d0dc]
- Updated dependencies [0024abf]
- Updated dependencies [8dd98bf]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [dadd1ad]
- Updated dependencies [acbf364]
- Updated dependencies [3ca34c1]
- Updated dependencies [7adc841]
- Updated dependencies [239c3a3]
- Updated dependencies [b8b3c64]
- Updated dependencies [2f2e63c]
- Updated dependencies [4845f85]
- Updated dependencies [486d526]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [8a9c079]
- Updated dependencies [7b005b4]
- Updated dependencies [cc3555e]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [89d7b35]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [ea936f3]
- Updated dependencies [0c0fbd9]
- Updated dependencies [667b83e]
- Updated dependencies [f3141d8]
- Updated dependencies [7687f7b]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [85ec26d]
- Updated dependencies [73e576f]
- Updated dependencies [f6476fc]
- Updated dependencies [69ac82c]
- Updated dependencies [4ac12ef]
- Updated dependencies [833ed84]
- Updated dependencies [a18abf3]
- Updated dependencies [c6a4eeb]
- Updated dependencies [1659072]
- Updated dependencies [f450ae7]
- Updated dependencies [abceb0d]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [c5a5996]
- Updated dependencies [0c302a7]
- Updated dependencies [b88f5e8]
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [6633337]
- Updated dependencies [21676eb]
- Updated dependencies [e9cb9ab]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [d5749d7]
- Updated dependencies [f00d8d4]
- Updated dependencies [5326b36]
- Updated dependencies [aa4b90d]
- Updated dependencies [ccd9397]
- Updated dependencies [503be86]
- Updated dependencies [54299ca]
- Updated dependencies [ae490ef]
- Updated dependencies [e124711]
- Updated dependencies [dc61def]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [251e888]
- Updated dependencies [07f1822]
- Updated dependencies [e336549]
- Updated dependencies [3bb9340]
- Updated dependencies [1e604c4]
- Updated dependencies [04fab5e]
- Updated dependencies [183b4c4]
- Updated dependencies [7f713b6]
- Updated dependencies [d40f43a]
- Updated dependencies [2fdb36e]
- Updated dependencies [6f23667]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [20526f5]
- Updated dependencies [efedd28]
- Updated dependencies [5d21a48]
- Updated dependencies [5278e11]
- Updated dependencies [c5eef1d]
- Updated dependencies [e5e7ee0]
- Updated dependencies [23dba62]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [c960170]
- Updated dependencies [19365b7]
- Updated dependencies [ba98e26]
- Updated dependencies [b7ed26d]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [9d4dfc4]
- Updated dependencies [1059965]
- Updated dependencies [def5919]
- Updated dependencies [ee264b2]
- Updated dependencies [60b672e]
- Updated dependencies [6b441a8]
- Updated dependencies [ce0cfe9]
- Updated dependencies [04f1182]
- Updated dependencies [be87153]
- Updated dependencies [dd0f681]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [fc5f536]
- Updated dependencies [5647006]
- Updated dependencies [e654bfd]
- Updated dependencies [01a7337]
- Updated dependencies [b45c71e]
- Updated dependencies [f8cfbb4]
- Updated dependencies [6e6c872]
- Updated dependencies [2598216]
- Updated dependencies [11949fc]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb95d97]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [1363084]
- Updated dependencies [fa5758e]
- Updated dependencies [38f7e4f]
- Updated dependencies [eb7613c]
- Updated dependencies [c57f3cf]
- Updated dependencies [ecc9110]
- Updated dependencies [e4c2dc8]
- Updated dependencies [97faca3]
- Updated dependencies [57bab76]
- Updated dependencies [c89d18c]
- Updated dependencies [1bd2795]
- Updated dependencies [f7bd4e2]
- Updated dependencies [694c350]
- Updated dependencies [361bd5b]
- Updated dependencies [aac90a5]
- Updated dependencies [3da3da5]
- Updated dependencies [1e6ab15]
- Updated dependencies [b90086a]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [8b50cb3]
- Updated dependencies [a0fdc56]
- Updated dependencies [b95577a]
- Updated dependencies [0dcbc11]
- Updated dependencies [d88f3e9]
- Updated dependencies [ad5fe25]
- Updated dependencies [c183a12]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [b9f930b]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [ea90179]
- Updated dependencies [1818998]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [8064b07]
- Updated dependencies [09ee21c]
- Updated dependencies [4a56dbd]
- Updated dependencies [289d04a]
- Updated dependencies [f549a0d]
- Updated dependencies [48fbacb]
- Updated dependencies [06df4fa]
- Updated dependencies [3fc2e48]
- Updated dependencies [c9b809f]
- Updated dependencies [e8f435c]
- Updated dependencies [32386f8]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
- Updated dependencies [41610f6]
- Updated dependencies [69f1dfd]
- Updated dependencies [bbe05de]
- Updated dependencies [355e951]
- Updated dependencies [a1dd1e4]
- Updated dependencies [dadb43f]
- Updated dependencies [3556b67]
  - @objectstack/spec@17.0.0
  - @objectstack/core@17.0.0
  - @objectstack/types@17.0.0

## 17.0.0-rc.6

### Major Changes

- e2798fa: feat(service-datasource)!: `DRIVER_CATALOG` publishes `mongodb`, and the factory can no longer fall through to `memory` (#6345)

  **BREAKING — `DRIVER_CATALOG`'s MongoDB entry publishes `id: 'mongodb'`.** That
  field is documented as "used as `datasource.driver`" and it is literally what the
  Studio connection form writes into a datasource row, so this is the face of
  #6345's `mongo` → `mongodb` rename that reaches stored data. Rows written before
  the rename carry `mongo`; the ADR-0087 D2 conversion
  `datasource-driver-mongo-to-mongodb` converges them at every rehydration seam,
  and `mongo` remains an accepted alias so a deployment that skipped the migration
  still connects. The factory's dispatch arm renames with it (`kind === 'mongodb'`).

  **A `turso` construction arm — which the rename made mandatory, not optional.**
  `createDefaultDatasourceDriverFactory().supports()` is
  `resolveDriverId(id) !== undefined`, so the moment `turso` gained a config
  contract in `@objectstack/spec` this factory began claiming it. Before this arm,
  that claim was answered by `create()`'s trailing `memory` fall-through: a libSQL
  datasource would have been built as an ephemeral in-process store that accepts
  writes, reports success and loses everything — the #3276 silent-wrong-engine
  class with a new spelling. The arm is the same shape `mongodb` and `sqlite-wasm`
  already use (lazy import, typed not-installed error), because all three ride in
  optional packages and being an optional INSTALL has never meant lacking a
  contract.

  The CLI and standalone stack still inject their own turso factory for the
  `default` datasource (#5602's host-factory seam), and an injected factory
  replaces this one — so this arm serves every OTHER door: a runtime datasource
  created in Setup, `testConnection`, a declared non-default datasource. Those
  doors previously got `supports() === false` and degraded; they now build.

  **The fall-through itself is gone.** `memory` was the last arm's _implicit_
  position — no `if`, just the end of the function — so any `BuiltinDriverId` the
  switch did not handle silently became an in-memory store. It is now an explicit
  `kind === 'memory'` arm followed by an exhaustiveness stop typed `never`: adding
  a builtin without an arm is a compile error, and if a stale published
  `@objectstack/spec` ever reaches a newer consumer at run time, the result is a
  named refusal rather than a different engine. This is the trap the next driver
  would have inherited; turso is simply the one that found it.

  **Why `major`.** The published `DRIVER_CATALOG[].id` value changes. Any consumer
  that compares a stored `datasource.driver` against the catalog id — a form
  pre-selecting the current driver, a grouped list, an equality filter — stops
  matching pre-rename rows until the conversion has run. Nothing throws, which is
  precisely why this is not a `minor`: the failure is a dropdown that silently
  shows no selection, and a bump that lets it arrive unannounced would be the same
  class of quiet as the defect the rename fixes.

  **Not renamed, deliberately:** `SqlDialect`'s `'mongo'` member
  (`data/type-compat.ts`). That is a different vocabulary — it names the type
  system of an EXTERNAL schema being introspected, alongside `snowflake` and
  `bigquery`, and is never a `datasource.driver`. Renaming it would have been
  sympathetic magic on a matching string.

  <!-- adr-0087: registered datasource-driver-mongo-to-mongodb -->

### Patch Changes

- 01faeb1: fix(service-datasource): a `pool` block on a `memory` datasource is rejected, not dropped in silence (#5931)

  #5714 made a `pool` block the driver cannot honour a loud authoring error, but
  its ruling was scoped to the two sqlite arms — `memory` kept dropping it. The
  `memory` arm hands `InMemoryDriver` nothing but `buildMemoryConfig(spec)`, which
  reads `spec.config` and never `spec.pool`, so a sized pool reached nothing and
  said nothing. Measured through the real factory:

  ```text
  memory   + pool{min:3,max:9}   driver config {"persistence":false}   pool undefined
  sqlite   + pool{min:3,max:9}   rejected (since #5714)
  postgres + pool{min:3,max:9}   knex config.pool {"min":3,"max":9}    live {min:3,max:9}
  ```

  `memory` now joins `POOL_UNSUPPORTED_DRIVER_IDS`, so the same three doors that
  already rejected sqlite reject it: the Setup wizard's create/update, the
  boot-time auto-connect pre-pass, and the driver factory itself.

  **Behaviour change.** A datasource declaring `driver: 'memory'` (or `inmemory` /
  `in-memory` / `mingo`) together with a non-empty `pool` block used to load and
  run; it now throws at whichever door it arrives through. The fix is the one edit
  the message names — delete the `pool` block. Nothing is lost by deleting it: it
  configured nothing before. An absent or empty `pool` is unchanged, and every
  `memory` datasource without one builds exactly as it did. No declaration in this
  repo, the example apps included, carried the combination.

  **Its own explanation, not SQLite's.** SQLite is rejected because a second
  connection to `:memory:` opens a separate, empty database, so sizing the pool
  would split one datasource across several stores. That reasoning is false for
  `memory`: there is no connection at all — the store is a plain data structure in
  this process — so the message says that instead. Telling an author their driver
  picked a connection strategy for them would send them looking for a knob that
  does not exist. Reasons are now keyed by driver id, which makes an arm joining
  the set without writing one a type error.

  Maintainer ruling 2026-08-07, which also set the default for the next sister
  arm: when a declared key is silently dropped on one arm and an earlier ruling
  already made it a loud authoring error on a sibling, the new arm joins the
  existing rejection set rather than queueing for a ruling of its own — unless the
  original rationale was measured to be arm-specific.

  No API surface is added — `POOL_UNSUPPORTED_DRIVER_IDS`,
  `driverReadsDeclaredPool`, `unsupportedPoolIssue`, `unsupportedPoolMessage` and
  `assertDatasourcePoolSupported` keep the signatures #5714 published, and the
  sqlite arms' rejection text is byte-for-byte unchanged.

- d92ed03: fix(service-datasource): 未构建的工作区不再被当成「配置写错了」(#5794)

  datasource 的 fail-fast 报错原本只有一句收尾建议,不分成因:

  ```
  ✗ datasource 'default': connect failed — Cannot find module
    '…/@objectstack/driver-sql/dist/index.mjs' imported from …
    Fix the datasource configuration, or set OS_ALLOW_DRIVER_CONNECT_FAILURE=1
    to boot anyway and serve errors until it is reachable.
  ```

  对「数据库真连不上」——错的 DSN、轮换掉的密码、断掉的网络——这句话是对的。
  但对**驱动包没构建**这一个成因,两半都是有害建议:

  - **「Fix the datasource configuration」** 把读者支去改一份本来就正确的配置。
    在那里写什么都变不出一个 `dist/` 目录。
  - **「set OS_ALLOW_DRIVER_CONNECT_FAILURE=1 to boot anyway」** 比没用更糟:
    它不是绕过问题,而是**藏起**问题。半个工作区会宣称自己启动成功,然后对每个
    请求回 `ERR_DATASOURCE_UNAVAILABLE`——比诚实地拒绝启动难查得多。那个开关是
    为「数据库暂时不可达」准备的(一个关于世界的事实,可能自己好起来);缺构建产物
    是关于这份 checkout 的事实,不该有任何环境变量能启动越过它。

  而唯一有效的修法(`pnpm build`)一个字都没提。

  现在 connect 失败会按**成因**选收尾句。底层错误是模块解析失败时(ESM `import()`
  报 `err.code === 'ERR_MODULE_NOT_FOUND'`,CJS `require()` 报 `MODULE_NOT_FOUND`;
  `code` 被 re-throw 丢掉时退回 `Cannot find module` / `Cannot find package` 文本),
  消息改成:

  ```
  The driver package could not be LOADED at all — it is not installed, or its build
  output is missing. That is a build precondition, not a datasource fault: the
  configuration is fine, and no boot-time override can make a driver that does not
  exist answer a query. Run `pnpm install && pnpm build`, then start again.
  ```

  一个正确修法,只说一次,**不提**那个逃生开关——连「别用它」都不提:一个已经卡住的
  读者会去找最短的那行看起来能让他继续的话。这与 `datasource-pool-support.ts`
  (#5714 / #5931)和 `check:dev-prereqs`(#5795)是同一条消息纪律。

  判据复用 `@objectstack/types` 的 `isModuleNotFoundError`(framework#3265 起的唯一
  所有者),不另起一份;它先看结构化的 `err.code`、再退回文本,而这个结构化信号原本
  在 `handleFailure` 只收 `reason: string` 时被丢弃了,所以抛出值本身现在也一并传入。

  **纯诊断分类,零行为变化。** fail-fast 的判定、触发时机、抛出的错误类型、保留的
  连接状态,以及设了 `OS_ALLOW_DRIVER_CONNECT_FAILURE` 时的降级启动路径全部不变;
  其它成因(真连接失败、驱动不受支持、凭据解析不出)的消息逐字未动。

- 6146b67: `os migrate plan` no longer creates a database on a project that has never been started (#6743)

  `migrate plan` is a dry run, and since #3917 it has reported the boot-time
  create-table DDL and the artifact seed instead of performing them. It still
  brought the database file itself into existence, though: SQLite creates the
  file at open, so a `plan` in a fresh project left behind a 0-table
  `.objectstack/data/objectstack.db` — a write side effect from a read-only
  command, and one that erased the only signal ("no database file yet") by which
  the next command can tell a never-started project from a started one.

  A missing SQLite target is now opened as an empty in-memory database instead of
  being created. **The plan output is unchanged**, deliberately: a database with
  zero tables is exactly what a freshly created empty file is, so "every table
  needs creating" — the true and useful answer for a new project — still prints,
  and the `Database:` line still names the real target path rather than the
  in-memory stand-in.

  New driver capability, additive and off by default:
  `SqlDriverConfig.sqliteAbsentFile` (`'create'` | `'empty-in-memory'`, default
  `'create'`). Every existing caller keeps SQLite's own create-if-absent
  behaviour. It is threaded to the driver as a host-composition option
  (`createDefaultDatasourceDriverFactory`, `DefaultDatasourcePlugin`,
  `createStandaloneStack`), not as an authorable `datasource.config` key — a
  datasource must not be able to declare itself into never persisting.

  `os migrate apply` deliberately does **not** use it: it boots deferred too, but
  flushes the deferred DDL after confirmation and needs a real file to flush into.

- b948a41: The `sqlite-wasm` and `mongodb` arms of the shared datasource driver factory now tell you how to install the optional driver package they are missing (#7385)

  All three of `sqlite-wasm`, `mongodb` and `turso` are built from OPTIONAL packages, so all three have to answer "the package is not here". After #7314 fixed the libSQL arm, the other two still answered with the fault and nothing else:

  ```text
  sqlite-wasm driver requested but @objectstack/driver-sqlite-wasm is not installed (…).
  mongodb driver requested but @objectstack/driver-mongodb is not installed (…).
  ```

  No install command, no statement of what happens next, and not even the name of the datasource that failed — while the `turso` arm beside them stated all three. An admin who added a mongo datasource in Setup and one who added a libSQL datasource hit the same class of problem and got two different qualities of answer, decided by nothing but which driver they picked.

  Both arms now answer through a shared builder, keeping the two discipline points #7384 landed under: the message NAMES THE DATASOURCE (several may be declared and only one of them is this engine), and it names exactly one fix with no escape hatch — no `OS_ALLOW_DRIVER_CONNECT_FAILURE` (it would only hide a package that does not exist) and no `OS_DATABASE_URL` / `--database` (they select the HOST's `default` datasource and can do nothing for the one that failed). The underlying import error is still interpolated in full, which is what keeps `isUnbuiltWorkspaceFailure` able to recognise a half-built checkout from these arms and re-route the remedy to `pnpm install && pnpm build`.

  The consequence sentence is per-engine rather than copied. Mongo, like libSQL, is a server this process connects to, so a silent fallback would open a local database while the real server stayed untouched. `sqlite-wasm` has no remote to shadow, so it states its own truth instead: stepping down to the in-process memory driver would accept every write and drop it at shutdown, leaving the configured file empty, and stepping down to native `better-sqlite3` would need exactly the native addon a WASM datasource is chosen to avoid.

  New exports, mirroring the libSQL pair, so a host that renders its own remedy reads one declaration instead of re-typing a command: `SQLITE_WASM_DRIVER_PACKAGE`, `SQLITE_WASM_DRIVER_INSTALL_COMMAND`, `missingSqliteWasmDriverMessage`, `MONGODB_DRIVER_PACKAGE`, `MONGODB_DRIVER_INSTALL_COMMAND`, `missingMongodbDriverMessage`.

- b0c16a5: fix(service-datasource): the open-core libSQL arm tells you how to install the driver it is missing (#7314)

  `@objectstack/driver-turso` is an OPTIONAL install — it drags `@libsql/client`
  and its native bindings — so both loaders that can build a libSQL datasource
  have to answer "the package is not here". Until now they answered it very
  differently.

  The HOST loader (`@objectstack/runtime`'s `loadTursoDriverFactory`, the single
  owner since #6268) raises `MissingDriverPackageError` carrying the install
  command as data, plus a message naming the command, the consequence, and why the
  boot refuses instead of quietly opening a SQLite file. The shared open-core
  factory's `turso` arm — the one that serves **every other door**: a datasource
  added in Setup, `testConnection`, a declared non-default datasource — said only:

  ```text
  turso driver requested but @objectstack/driver-turso is not installed (…).
  ```

  The fault and nothing else. Same missing package, and whether you were told how
  to fix it depended on whether your datasource happened to be named `default`.

  That arm now answers with the same quality of remedy:

  ```text
  datasource 'warehouse': a libSQL/Turso datasource was requested, but the driver
  package @objectstack/driver-turso is not installed. Install it next to the
  server that opens this datasource:

      npm install @objectstack/driver-turso

  (pnpm add … / yarn add ….) It is an OPTIONAL package, so a default install stays
  free of @libsql/client and its native bindings. This refuses rather than falling
  back to another engine: a silent fallback would open an empty local database
  that accepts writes while your libSQL data stays untouched, and every write
  would land in the wrong database. Import error: …
  ```

  Two deliberate differences from the host loader's wording, because this arm
  serves different doors. It **names the datasource** — here there may be several
  and only one of them is libSQL. And it names **no** `OS_DATABASE_URL` /
  `--database` / `OS_ALLOW_DRIVER_CONNECT_FAILURE`: those select or bypass the
  HOST's `default` datasource and can do nothing for the datasource that actually
  failed, and pointing a stuck reader at a knob that cannot affect their problem
  is the failure `connect-failure-remedy.ts` was written to end (#5794). One fix,
  stated once, no escape hatch named.

  The original import error is still interpolated in full, which is load-bearing
  rather than context: this re-throw drops the error's `code`, so the
  unbuilt-workspace classifier can only recognise a half-built checkout from the
  `Cannot find package` text the message carries.

  `TURSO_DRIVER_PACKAGE`, `TURSO_DRIVER_INSTALL_COMMAND` and
  `missingTursoDriverMessage` are exported, so a host that renders the remedy
  itself reads one declaration instead of re-typing a sentence.

  Behaviour is otherwise unchanged: the same failure at the same moment, still a
  refusal and never a fallback to a different engine. Only the message differs.

- Updated dependencies [3d5c090]
- Updated dependencies [e5bd768]
- Updated dependencies [e027b3e]
- Updated dependencies [c2429b0]
- Updated dependencies [445a0c2]
- Updated dependencies [f6609e6]
- Updated dependencies [a70358a]
- Updated dependencies [97e7e3c]
- Updated dependencies [8828b9e]
- Updated dependencies [53068c1]
- Updated dependencies [ee58392]
- Updated dependencies [f16e54e]
- Updated dependencies [06be54e]
- Updated dependencies [259459d]
- Updated dependencies [3f7f14e]
- Updated dependencies [6968885]
- Updated dependencies [eaed61f]
- Updated dependencies [debe2f6]
- Updated dependencies [97b0798]
- Updated dependencies [43a7a8d]
- Updated dependencies [73f69dc]
- Updated dependencies [04c56aa]
- Updated dependencies [b3efeb7]
- Updated dependencies [ddd075a]
- Updated dependencies [88154be]
- Updated dependencies [e8dc61e]
- Updated dependencies [2f3e793]
- Updated dependencies [d8e8d9c]
- Updated dependencies [94e749b]
- Updated dependencies [ea1d916]
- Updated dependencies [ae31a19]
- Updated dependencies [e0f300b]
- Updated dependencies [62b6a2f]
- Updated dependencies [5b4780b]
- Updated dependencies [a933452]
- Updated dependencies [8140915]
- Updated dependencies [7b48cf9]
- Updated dependencies [b5404f4]
- Updated dependencies [f764691]
- Updated dependencies [e120a5a]
- Updated dependencies [e650d67]
- Updated dependencies [04476e7]
- Updated dependencies [79228cd]
- Updated dependencies [b3363e9]
- Updated dependencies [2ef1807]
- Updated dependencies [d03fe25]
- Updated dependencies [2672f85]
- Updated dependencies [11066f6]
- Updated dependencies [916af17]
- Updated dependencies [84c86fb]
- Updated dependencies [2a2a9fb]
- Updated dependencies [a2e157c]
- Updated dependencies [95c4227]
- Updated dependencies [2a61116]
- Updated dependencies [d4df105]
- Updated dependencies [e2798fa]
- Updated dependencies [0fd8556]
- Updated dependencies [74155c7]
- Updated dependencies [6908830]
- Updated dependencies [8b06bba]
- Updated dependencies [4c54037]
- Updated dependencies [0f7157b]
- Updated dependencies [d9bef45]
- Updated dependencies [f549a0d]
- Updated dependencies [82da264]
- Updated dependencies [f586f1a]
- Updated dependencies [9b9b70f]
- Updated dependencies [f5a9bc2]
- Updated dependencies [881a3cc]
- Updated dependencies [ad6317b]
- Updated dependencies [8a88885]
- Updated dependencies [5f7669e]
- Updated dependencies [becbe53]
- Updated dependencies [b127c8b]
- Updated dependencies [a80302a]
- Updated dependencies [474f131]
- Updated dependencies [050cd82]
- Updated dependencies [4d552af]
- Updated dependencies [44d677c]
- Updated dependencies [c32944d]
- Updated dependencies [1dd780f]
- Updated dependencies [c8d6f6e]
- Updated dependencies [92a67f2]
- Updated dependencies [9136327]
- Updated dependencies [bf0ae99]
- Updated dependencies [cb3b6cd]
- Updated dependencies [73b7234]
- Updated dependencies [d2b97c3]
- Updated dependencies [59b794f]
- Updated dependencies [fc3a36a]
- Updated dependencies [69787f0]
- Updated dependencies [5d022a1]
- Updated dependencies [042b9ee]
- Updated dependencies [f549a0d]
- Updated dependencies [a36db28]
- Updated dependencies [3f8817a]
- Updated dependencies [a2443e3]
- Updated dependencies [e1554b1]
- Updated dependencies [4856789]
- Updated dependencies [c3f4916]
- Updated dependencies [33e0385]
- Updated dependencies [2205363]
- Updated dependencies [09fe58d]
- Updated dependencies [d0a5ceb]
- Updated dependencies [e18a162]
- Updated dependencies [d6d1a50]
- Updated dependencies [d127ff0]
- Updated dependencies [9b86cf6]
- Updated dependencies [8825a06]
- Updated dependencies [5087ac6]
- Updated dependencies [2d1ddf0]
- Updated dependencies [354b00f]
- Updated dependencies [3de535b]
- Updated dependencies [fe2e15a]
- Updated dependencies [c6b6bb4]
- Updated dependencies [2f59da0]
- Updated dependencies [8ad609c]
- Updated dependencies [bbee302]
- Updated dependencies [08863dd]
- Updated dependencies [56664f5]
- Updated dependencies [31cbe90]
- Updated dependencies [90bbf25]
- Updated dependencies [eb91eba]
- Updated dependencies [42da73d]
- Updated dependencies [643b7c7]
- Updated dependencies [d0d5205]
- Updated dependencies [1a15893]
- Updated dependencies [b70e534]
- Updated dependencies [2233a85]
- Updated dependencies [62dd69a]
- Updated dependencies [e15e679]
- Updated dependencies [2ab1257]
- Updated dependencies [4cc4fb7]
- Updated dependencies [28d1eb7]
- Updated dependencies [2c26040]
- Updated dependencies [f758cec]
- Updated dependencies [78f0be8]
- Updated dependencies [35f7fb4]
- Updated dependencies [a5302c7]
- Updated dependencies [7084313]
- Updated dependencies [91cefb8]
- Updated dependencies [0e043d8]
- Updated dependencies [dadd1ad]
- Updated dependencies [2f2e63c]
- Updated dependencies [486d526]
- Updated dependencies [89d7b35]
- Updated dependencies [85ec26d]
- Updated dependencies [f6476fc]
- Updated dependencies [4ac12ef]
- Updated dependencies [b88f5e8]
- Updated dependencies [42cc219]
- Updated dependencies [d7e0b42]
- Updated dependencies [3510e4a]
- Updated dependencies [aa4b90d]
- Updated dependencies [54299ca]
- Updated dependencies [dc61def]
- Updated dependencies [251e888]
- Updated dependencies [183b4c4]
- Updated dependencies [2fdb36e]
- Updated dependencies [20526f5]
- Updated dependencies [c5eef1d]
- Updated dependencies [e0f300b]
- Updated dependencies [761a0ba]
- Updated dependencies [be87153]
- Updated dependencies [60f0dd8]
- Updated dependencies [a87c5cd]
- Updated dependencies [a47f338]
- Updated dependencies [2598216]
- Updated dependencies [2c7e62d]
- Updated dependencies [eb7613c]
- Updated dependencies [ecc9110]
- Updated dependencies [f7bd4e2]
- Updated dependencies [361bd5b]
- Updated dependencies [129b378]
- Updated dependencies [88f9d94]
- Updated dependencies [1818998]
- Updated dependencies [09ee21c]
- Updated dependencies [f549a0d]
- Updated dependencies [3fc2e48]
- Updated dependencies [e8f435c]
- Updated dependencies [41610f6]
  - @objectstack/spec@17.0.0-rc.6
  - @objectstack/core@17.0.0-rc.6
  - @objectstack/types@17.0.0-rc.6

## 17.0.0-rc.5

### Patch Changes

- Updated dependencies [e8f8f6c]
- Updated dependencies [7f713b6]
- Updated dependencies [c960170]
- Updated dependencies [def5919]
- Updated dependencies [ce0cfe9]
- Updated dependencies [1363084]
  - @objectstack/spec@17.0.0-rc.5
  - @objectstack/core@17.0.0-rc.5
  - @objectstack/types@17.0.0-rc.5

## 17.0.0-rc.4

### Minor Changes

- 99d7a93: fix(service-datasource): a `pool` block on a sqlite datasource is rejected, not dropped in silence (#5714)

  `datasource.pool` is declared, strict and documented, and until now it reached a
  driver only from the arms that build a pooled client: `postgres` / `mysql` hand
  `buildSqlPool(spec)` to `SqlDriver`, `mongo` maps `min`/`max` onto the client's
  `minPoolSize`/`maxPoolSize`. The `sqlite` and `sqlite-wasm` arms passed no pool
  at all — `resolveSqliteDriver` has no such option and `SqliteWasmDriver` does
  not take one — so an author who sized their pool got the driver's own single
  connection and nothing said otherwise. Measured through the real factory:

  ```text
  sqlite   + pool{min:3,max:9}   knex.client.config.pool {"createTimeoutMillis":15000}   live {min:1,max:1}
  postgres + pool{min:3,max:9}   knex config.pool {"min":3,"max":9}                      live {min:3,max:9}
  ```

  `examples/app-crm` was the live specimen: `CrmDatasource` asked for
  `{ min: 1, max: 5 }` and ran on one connection.

  **Wiring it through would be wrong, not merely more work.** Knex's
  better-sqlite3 dialect pins `{min:1,max:1}` on purpose: every pool acquire runs
  `new Database(filename)`, so two connections to `:memory:` are two separate,
  mutually invisible databases. Honouring `max: 5` there would split one
  datasource's data across five stores. Sizing a SQLite pool is not a knob the
  platform can offer, so the declaration is rejected at authoring/publish instead
  — Prime Directive #12: fix the metadata at the producer, reject it loudly, never
  tolerate it in the consumer.

  **Observable behaviour change — read this if any datasource declares `pool`.**
  A `sqlite` / `sqlite-wasm` datasource carrying a `pool` block now **fails**
  where it used to boot with the block ignored:

  - **Boot** (`DatasourceConnectionService.connectDeclared`) refuses before a
    single connection is attempted, naming every offending datasource in one
    throw. Every _declared, active_ datasource is judged, including the ones the
    ADR-0062 D2 gate leaves unconnected — a pool block on a datasource nobody
    connects is exactly as dropped as a connected one's. `active: false` is
    skipped, so switching a datasource off remains the way out.
  - **Setup → Datasources** (`createDatasource` / `updateDatasource`) rejects the
    draft before the record is stored. An update that touches neither `pool` nor
    `driver` is not re-judged, so a record written before this gate stays editable
    — including the `active: false` that takes it out of service.
  - **The driver factory** (`createDefaultDatasourceDriverFactory`) rejects it as
    the last door, for hosts that build drivers directly.

  The fix is to delete the block: `pool` is a no-op on SQLite either way, so
  removing it changes nothing about how the datasource runs.

  ```diff
   export const CrmDatasource = defineDatasource({
     name: 'crm_primary',
     driver: 'sqlite',
     config: { filename: ':memory:' },
  -  pool: { min: 1, max: 5 },
     active: true,
   });
  ```

  `pool` is unchanged and still honoured on `postgres` / `mysql` / `mongo`, and a
  plugin-contributed driver id (`com.vendor.snowflake`) is not judged at all —
  the same boundary the `datasource.config` gate draws in #4410: the platform
  validates what it can construct.

  This verdict is an **authoring** error, not a connect failure: it never goes
  through the ADR-0062 D5 degradation path, so `OS_ALLOW_DRIVER_CONNECT_FAILURE`
  does not apply to it and is not suggested. That hatch exists for a database that
  is unreachable — a fact about the world that may resolve itself. A `pool` the
  driver cannot read is a fact about the metadata.

  Hosts that inject their own driver factory can hold the same contract with the
  newly exported `assertDatasourcePoolSupported` / `driverReadsDeclaredPool` /
  `unsupportedPoolIssue` / `POOL_UNSUPPORTED_DRIVER_IDS`.

### Patch Changes

- cba7454: fix(service-datasource): give this package's vitest run a 60s `testTimeout` — close the #4856 coverage hole that let the merge queue evict unrelated PRs (#6044)

  `packages/services/service-datasource` had no `vitest.config.ts` at all, so
  every case ran under vitest's **5000ms** default. #4856 fixed this class of
  flake by setting per-package timeouts in each package's own `vitest.config.ts`
  — a structure that cannot reach a package with no config file to carry it.

  The cases that build a REAL driver pay a one-time `@objectstack/driver-sql`
  (knex) import inside the first case that reaches it. In
  `datasource-pool-support.test.ts` the pool rejections throw before that import,
  so "sqlite WITHOUT a pool still builds exactly as before" is the first case
  through it: measured idle it runs ~1.1s while its neighbours run 0-2ms (the
  postgres/mysql cases ride the module cache at 31/82ms). ~4.6x headroom against
  5000ms holds on a PR branch and not on a merge-queue runner building several
  PRs' batches at once — the observed signature: intermittent reds only in queue
  full builds, evicting PRs that never touched this package (#5999 twice, #5973
  once, 2026-08-06).

  `testTimeout: 60_000` reuses #4856's value rather than inventing a new number,
  set at the config layer so future cases are covered on arrival. Isolation was
  reviewed rather than assumed (the #6044 triage forbade a timeout-only closure):
  the flaky case builds `:memory:`, unprobed on the production path, never opens
  a connection or loads the native addon, and every factory-door case destroys
  its knex handle; the boot and wizard doors run on per-case fakes. No temp
  files, no ports, no shared mutable state across cases — the red was load
  variance on a real one-time import, not a leak.

  No runtime, schema or public API change — test configuration only.

- Updated dependencies [9fe9c1d]
- Updated dependencies [d4e0809]
- Updated dependencies [f724f69]
- Updated dependencies [28ad90e]
- Updated dependencies [f8644c7]
- Updated dependencies [306ca50]
- Updated dependencies [978fed2]
- Updated dependencies [cfc293f]
- Updated dependencies [de70b42]
- Updated dependencies [64cd010]
- Updated dependencies [fb3d99b]
- Updated dependencies [cdfbee2]
- Updated dependencies [29c6c9d]
- Updated dependencies [d21c001]
- Updated dependencies [f1cc3a3]
- Updated dependencies [ddc2527]
- Updated dependencies [553a47f]
- Updated dependencies [a3a884d]
- Updated dependencies [cfed092]
- Updated dependencies [2e284b2]
- Updated dependencies [1b49eaf]
- Updated dependencies [0161c7f]
- Updated dependencies [e900015]
- Updated dependencies [b5bdf48]
- Updated dependencies [a019e52]
- Updated dependencies [64fc6d5]
- Updated dependencies [b746aa0]
- Updated dependencies [947d4f9]
- Updated dependencies [eaaf03c]
- Updated dependencies [d17df80]
- Updated dependencies [7d0e7b5]
- Updated dependencies [6513c17]
- Updated dependencies [c142ced]
- Updated dependencies [eda599e]
- Updated dependencies [c001422]
- Updated dependencies [77022a9]
- Updated dependencies [52760bf]
- Updated dependencies [5543020]
- Updated dependencies [880d343]
- Updated dependencies [6e82972]
- Updated dependencies [4615a18]
- Updated dependencies [7f62706]
- Updated dependencies [667fa44]
- Updated dependencies [37e38d1]
- Updated dependencies [1eb13a0]
- Updated dependencies [c52e608]
- Updated dependencies [4dfd002]
- Updated dependencies [77be690]
- Updated dependencies [811c30c]
- Updated dependencies [b49ccfd]
- Updated dependencies [85d95e7]
- Updated dependencies [168f60f]
- Updated dependencies [244ca86]
- Updated dependencies [546ab3c]
- Updated dependencies [0b51bb6]
- Updated dependencies [08f93bc]
- Updated dependencies [d9971d3]
- Updated dependencies [eb3e650]
- Updated dependencies [abeb375]
- Updated dependencies [ef4efa8]
- Updated dependencies [cbb6a5c]
- Updated dependencies [02dc076]
- Updated dependencies [795b6e1]
- Updated dependencies [175d789]
- Updated dependencies [55dbbba]
- Updated dependencies [72c3c86]
- Updated dependencies [7f1a635]
- Updated dependencies [0f2fdcd]
- Updated dependencies [8ffa8b9]
- Updated dependencies [674ac99]
- Updated dependencies [502564d]
- Updated dependencies [471839d]
- Updated dependencies [46365ab]
- Updated dependencies [b508244]
- Updated dependencies [594508e]
- Updated dependencies [1c625ca]
- Updated dependencies [71f205d]
- Updated dependencies [414395b]
- Updated dependencies [c5adfe1]
- Updated dependencies [26e1029]
- Updated dependencies [108ba8d]
- Updated dependencies [b4ad984]
- Updated dependencies [a9f32df]
- Updated dependencies [aeb9b27]
- Updated dependencies [7d27da0]
- Updated dependencies [089767f]
- Updated dependencies [e4c8b6c]
- Updated dependencies [acb10f6]
- Updated dependencies [1c3da1f]
- Updated dependencies [a34fd2e]
- Updated dependencies [889ae47]
- Updated dependencies [4f4c3fb]
- Updated dependencies [7adc841]
- Updated dependencies [4845f85]
- Updated dependencies [7b005b4]
- Updated dependencies [94f7b6a]
- Updated dependencies [5c94f83]
- Updated dependencies [73e576f]
- Updated dependencies [c5a5996]
- Updated dependencies [ae490ef]
- Updated dependencies [f61c8cf]
- Updated dependencies [e3ef52b]
- Updated dependencies [07f1822]
- Updated dependencies [04fab5e]
- Updated dependencies [efedd28]
- Updated dependencies [5278e11]
- Updated dependencies [23dba62]
- Updated dependencies [ba98e26]
- Updated dependencies [fc5f536]
- Updated dependencies [f8cfbb4]
- Updated dependencies [c89d18c]
- Updated dependencies [aac90a5]
- Updated dependencies [1e6ab15]
- Updated dependencies [c87ef70]
- Updated dependencies [3cb0618]
- Updated dependencies [32a0874]
- Updated dependencies [7055c22]
- Updated dependencies [785a748]
- Updated dependencies [3af0354]
- Updated dependencies [866ff16]
- Updated dependencies [5a85e67]
- Updated dependencies [c183a12]
- Updated dependencies [8064b07]
- Updated dependencies [4a56dbd]
- Updated dependencies [06df4fa]
  - @objectstack/spec@17.0.0-rc.4
  - @objectstack/types@17.0.0-rc.4
  - @objectstack/core@17.0.0-rc.4

## 17.0.0-rc.2

### Minor Changes

- cdf4d9a: `datasource.config` is now validated against its driver's contract (#4410)

  `config` was the one authorable slot on a datasource with no gate at all. The
  schema's own comment claimed "the driver's own `configSchema` is what validates
  it" — nothing did: both bundled driver specs set `configSchema: {}`, no code read
  the field, and the per-driver zod schemas were not even exported from the
  package. So `config: { hostname: 'db.internal' }` (the key is `host`) was
  accepted in silence and the datasource connected to `localhost` while the parse,
  the save and the connection probe all reported success.

  `DatasourceSchema` now parses `config` against
  the contract for the declared driver, and `DatasourceAdminService`
  (create/update/test, the Setup wizard's path) applies the same check. Both read
  one registry in `@objectstack/spec/data`, which also projects each contract to
  JSON Schema for `DriverDefinitionSchema.configSchema` and the Studio connection
  form, so the form offers exactly the fields the validator accepts.

  New exports from `@objectstack/spec/data`: `PostgresConfigSchema`,
  `MysqlConfigSchema`, `SqliteConfigSchema`, `SqliteWasmConfigSchema`,
  `MongoConfigSchema`, `MemoryConfigSchema`, plus `resolveDriverId`,
  `getDriverConfigSchema`, `getDriverConfigJsonSchemaById` and
  `validateDriverConfig`. A driver the platform ships no contract for (a plugin's
  `com.vendor.snowflake`) keeps an unvalidated `config`.

  **Migration.** A config that was silently ignored now fails with the correction
  in the message. The renames:

  | Wrote                        | Write instead | Driver                 |
  | ---------------------------- | ------------- | ---------------------- |
  | `user`                       | `username`    | postgres, mysql, mongo |
  | `connectionString` / `dsn`   | `url`         | postgres, mysql, mongo |
  | `uri`                        | `url`         | mongo                  |
  | `file` / `path` / `database` | `filename`    | sqlite, sqlite-wasm    |
  | `hostname`                   | `host`        | postgres, mysql, mongo |
  | `searchPath`                 | `schema`      | postgres               |

  And the relocations — keys that were never driver config:

  | Wrote in `config`                                               | Write instead                                                                                                                                                               |
  | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `min` / `max` / `idleTimeoutMillis` / `connectionTimeoutMillis` | the datasource's own `pool` block                                                                                                                                           |
  | `schemaMode`                                                    | next to `driver`, on the datasource                                                                                                                                         |
  | `readOnly`                                                      | `external: { allowWrites: false }` — the enforced write gate. (This row said `capabilities: { readOnly: true }` until #4487's liveness audit found that key has no reader.) |
  | `ssl: { ca, cert, key, rejectUnauthorized }`                    | the datasource's own `ssl` block — inside `config`, `ssl` is the on/off boolean shorthand                                                                                   |

  Two memory-driver keys are **removed**: `indexes` and `maxRecordsPerObject`.
  `InMemoryDriverConfig` has no field for either — the driver keeps no indexes and
  evicts nothing — so both were inert. Drop them; for real indexing use a driver
  that indexes.

  A postgres, mysql or mongo datasource must now name a connection target
  (`database`, or a `url` that carries it). An empty `config` used to mean "the
  client's own localhost default", which is the same defect in its most complete
  form.

  **Also fixed, because the contract can only be enforced where it is honoured.**
  These keys were declared and read by nothing; they now reach the driver:

  - `datasource.pool` is honoured by every SQL driver (it was declared, carried
    into the connection spec, then overwritten with a hardcoded `{ min: 0, max: 5 }`),
    and maps onto the Mongo client's `minPoolSize` / `maxPoolSize`.
  - `datasource.schemaMode` reaches the driver. It was dropped between the
    datasource record and the connection spec, so a `schemaMode: 'external'`
    database — one ObjectStack must never run DDL against — was constructed as
    `managed`.
  - `datasource.ssl` reaches the SQL clients, certificates and all. It stopped at
    the record — nothing put it on the connection spec — so a TLS block configured
    nothing, which is exactly what its own schema comment warns about ("a TLS
    setting that never took effect looked identical to one that did").
  - postgres `schema` (knex `searchPath`), `applicationName` and `statementTimeout`.
  - mongo `password`, `authSource` and `options`. A mongo datasource carrying a
    `config.password` previously composed its URL with an **empty** password.

- aee1806: feat(spec,service-datasource): graduate the driver factory's four legacy `datasource.config` `??` fallbacks into an ADR-0087 conversion (#4456)

  `createDefaultDatasourceDriverFactory` still carried four undeclared read-side
  `??` fallbacks that predate the #4410 config gate: sqlite `file`/`database`
  (canonical `filename`), postgres/mysql `connectionString` (canonical `url`),
  postgres/mysql/mongo `user` (canonical `username`), and mongo `uri` (canonical
  `url`). They were never part of the contract — no schema, form, doc or example
  ever named them — and they kept working only because the reader was lenient
  (AGENTS.md Prime Directive #12 debt).

  **FROM → TO, applied automatically at load** by the new conversion entry
  `datasource-config-driver-key-aliases` (retired-from-load-path; replayed over
  stored `sys_metadata` rows by `applyConversionsToStoredItem` and by
  `os migrate meta`):

  - sqlite / sqlite-wasm: `config.file` / `config.database` → `config.filename`
  - postgres / mysql: `config.connectionString` → `config.url`, `config.user` → `config.username`
  - mongo: `config.uri` → `config.url`, `config.user` → `config.username`

  The mapping is driver-aware — `database` renames only under sqlite, where it
  aliased the file path; for postgres/mysql/mongo it is a canonical key and is
  untouched. A canonical key already present wins; the legacy alias is left
  shadowed (the factory's `??` precedence, preserved).

  **Behaviour change (the deletion):** the factory now reads exactly one spelling
  per key. A `DatasourceConnectionSpec` handed to the factory _directly_ with a
  legacy spelling is no longer honoured — authored metadata was already rejected
  by the per-driver zod gate with a rename hint (#4410), and stored runtime
  datasource rows are canonicalized at every rehydration seam (including the
  `sys_metadata` restore path in `DatasourceAdminServicePlugin`, which now
  replays the full conversion chain), so no supported path still produces the
  legacy shape. One-line fix for hand-built specs: use the canonical key from
  the table above.

- 63b33e6: A `datasourceMapping` rule is routing, not a hint — an object mapped to an
  unreachable datasource no longer silently reads and writes the DEFAULT store
  (#4462).

  **Observable behavior change; read this before upgrading.** Measured on `main`
  during the v17 verification: map an object to a Postgres datasource with a bad
  URL and the boot succeeds, `/ready` answers `200`, the datasource name appears in
  **zero** log lines, `POST /api/v1/data/<mapped object>` returns `201` — and the
  row is physically in the default store. The operator finds out by opening the
  database they declared and finding it empty. ADR-0062 D2's phase-1 note called a
  mapping-only datasource "decorative" to keep an example byte-for-byte unchanged;
  what that bought was a silent data-placement bug.

  The fix is a pair, and each half is what makes the other correct:

  1. **Routing stops falling through** (`@objectstack/objectql`). `getDriver` step
     2: a mapping rule that MATCHES and names a datasource with no live driver now
     throws — `DatasourceUnavailableError` when the connect layer recorded a
     verdict, otherwise an error naming the object, the datasource and the two
     remedies. `default` still resolves onward: the default driver keeps its
     natural name (#3826), so step 5 is how routing to it works.
  2. **ADR-0062 D2 grows gate (d)** (`@objectstack/service-datasource`,
     `@objectstack/runtime`). A datasource a mapping rule routes at least one
     object to is auto-connected at boot, and a boot-time connect failure is
     **fatal** with an operator-readable reason — the same call gate (b) already
     makes for an explicit `object.datasource` binding, now correct for (d)
     because half 1 removed the fallback. `OS_ALLOW_DRIVER_CONNECT_FAILURE` still
     degrades the boot instead, as for every other fatal connect.

  The mapped-object list is resolved by the boot path from the engine's own
  matcher (`ObjectQLEngine.resolveMappedDatasource`, newly public) and passed to
  `connectDeclared({ mappedObjects })`; the connection service never re-derives
  rule matching. Two matchers drifting by one clause would connect a datasource
  routing never uses, or route to one nothing connects — the defect again.

  **What to do if this breaks your boot.** It means a `datasourceMapping` rule in
  your stack points at a datasource that cannot be connected. Either fix the
  datasource configuration, or delete the rule — the second is what
  `examples/app-crm` did in this change, and it is what keeps that example's
  runtime behavior identical: its rules routed everything to an unconnected
  `:memory:` datasource, i.e. to the default store by fall-through.

### Patch Changes

- 9fd9ae7: Init-time service consumption is now declared everywhere, and the declaration is enforced (#4471, ADR-0116). A new CI gate (`check:init-service-contract`) walks every plugin's `init()` call graph — including private helpers, the shape that shipped #4420 — and errors on any init-reachable `getService('X')` of a workspace-provided service that is not covered by `dependencies`, `optionalDependencies`, or `requiresServices`. Eleven previously undeclared init-time consumers (metadata, rest, cli serve plugins, and seven services) now declare `optionalDependencies` on their providers, so the kernel orders them deterministically instead of by registration luck; each still degrades on purpose when the provider is not composed. Plugin authors: a best-effort init-time `getService` must declare its provider in `optionalDependencies` (declared tolerance) — the checker never exempts it.
- Updated dependencies [430dcc2]
- Updated dependencies [e6ac4bd]
- Updated dependencies [80334c7]
- Updated dependencies [ce5242c]
- Updated dependencies [a7163ea]
- Updated dependencies [e6e9379]
- Updated dependencies [98877c9]
- Updated dependencies [98877c9]
- Updated dependencies [e6b1b69]
- Updated dependencies [ad047d2]
- Updated dependencies [2826d1e]
- Updated dependencies [5a84d41]
- Updated dependencies [20b1a9e]
- Updated dependencies [203a449]
- Updated dependencies [ac37fc6]
- Updated dependencies [4820f55]
- Updated dependencies [462d9c4]
- Updated dependencies [7d21581]
- Updated dependencies [f2445c9]
- Updated dependencies [23338c3]
- Updated dependencies [5b843fb]
- Updated dependencies [b4487aa]
- Updated dependencies [65ca83a]
- Updated dependencies [67bf2e2]
- Updated dependencies [c6d1cb4]
- Updated dependencies [36030ff]
- Updated dependencies [6117f7b]
- Updated dependencies [e533b0b]
- Updated dependencies [cdf4d9a]
- Updated dependencies [aee1806]
- Updated dependencies [c13350b]
- Updated dependencies [c13350b]
- Updated dependencies [9ca2d85]
- Updated dependencies [c13350b]
- Updated dependencies [891d345]
- Updated dependencies [a52e2ef]
- Updated dependencies [5293114]
- Updated dependencies [20bc357]
- Updated dependencies [5966c2a]
- Updated dependencies [2382580]
- Updated dependencies [d9fa683]
- Updated dependencies [3c7bcc0]
- Updated dependencies [4b6cac7]
- Updated dependencies [7631964]
- Updated dependencies [ac471a0]
- Updated dependencies [60ae58e]
- Updated dependencies [ce92674]
- Updated dependencies [9f601e8]
- Updated dependencies [51c5227]
- Updated dependencies [a4a85c8]
- Updated dependencies [07a4e26]
- Updated dependencies [ec975f1]
- Updated dependencies [eb4204b]
- Updated dependencies [4f13be2]
- Updated dependencies [61cc079]
- Updated dependencies [0e96e46]
- Updated dependencies [b25a116]
- Updated dependencies [d52d4fe]
- Updated dependencies [742cebb]
- Updated dependencies [ce92674]
- Updated dependencies [cf2c9b7]
- Updated dependencies [833b512]
- Updated dependencies [0f9faa2]
- Updated dependencies [7cf42fe]
- Updated dependencies [5966c2a]
- Updated dependencies [f78dd83]
- Updated dependencies [a2cd18a]
- Updated dependencies [4638aaa]
- Updated dependencies [0222d3c]
- Updated dependencies [071d0dc]
- Updated dependencies [0a936ea]
- Updated dependencies [023c00b]
- Updated dependencies [155507e]
- Updated dependencies [7bba90b]
- Updated dependencies [7e05d8e]
- Updated dependencies [061406d]
- Updated dependencies [c1f344b]
- Updated dependencies [9c93465]
- Updated dependencies [ebb209c]
- Updated dependencies [63b33e6]
- Updated dependencies [2a44c1d]
- Updated dependencies [695cfbd]
- Updated dependencies [7445149]
- Updated dependencies [071d0dc]
- Updated dependencies [0848bea]
- Updated dependencies [d51bed2]
- Updated dependencies [b8b3c64]
- Updated dependencies [0c0fbd9]
- Updated dependencies [f3141d8]
- Updated dependencies [5a84d41]
- Updated dependencies [fd3013a]
- Updated dependencies [21676eb]
- Updated dependencies [e336549]
- Updated dependencies [d40f43a]
- Updated dependencies [e5e7ee0]
- Updated dependencies [a2ebea2]
- Updated dependencies [800bdb0]
- Updated dependencies [04f1182]
- Updated dependencies [5647006]
- Updated dependencies [38f7e4f]
- Updated dependencies [c57f3cf]
- Updated dependencies [97faca3]
- Updated dependencies [ad5fe25]
- Updated dependencies [ea90179]
- Updated dependencies [ce92674]
- Updated dependencies [5ef0b5b]
- Updated dependencies [48fbacb]
- Updated dependencies [355e951]
- Updated dependencies [dadb43f]
  - @objectstack/spec@17.0.0-rc.2
  - @objectstack/core@17.0.0-rc.2
  - @objectstack/types@17.0.0-rc.2

## 17.0.0-rc.1

### Minor Changes

- c9d254a: feat(datasource,runtime): kernel teardown disconnects through the one datasource path — and never closes an adopted pool (#3993)

  After the #3826 connect convergence, ADR-0062 D5's "owns connect/disconnect"
  was half-true: nothing disconnected the `default` (or a declared datasource's
  pool) on graceful shutdown. `DriverPlugin` never had teardown, `ObjectQLPlugin`
  teardown never touched drivers, and the kernel's actual teardown phase is
  `destroy()` — the Plugin contract has no `stop()`, so stray `stop` methods were
  never called by anything.

  The disconnect half now mirrors the connect half:

  - **`DatasourceConnectionService.disconnect(name, { asDefault })`** resolves
    the default under its NATURAL name (the same #3826 rule that makes
    `drivers.get('default')` impossible — the old lookup could never have found
    it), and honours a new ownership discriminator recorded at connect time.
  - **`disconnectAll()`** closes exactly the pools THIS service opened —
    `'connected'` states only. `already-registered` drivers belong to whoever
    registered them (an `onEnable` bridge, the default's idempotent replay) and
    are never touched.
  - **`DatasourceDriverHandle.ownership: 'factory' | 'host'`** is the
    discriminator. `createPrebuiltDriverFactory` stamps its handles `'host'`:
    an ADOPTED instance's pool outlives the kernel (the cloud control-plane
    driver doubles as every environment kernel's proxy base; per-environment
    drivers are registry-cached across kernel rebuilds), so kernel teardown —
    including a cloud LRU eviction's `kernel.shutdown()` — clears the retained
    verdict but NEVER closes the pool. Factory-built instances disconnect as
    before there was a before.
  - **`DefaultDatasourcePlugin.destroy()`** and
    **`DatasourceAdminServicePlugin.destroy()`** wire the sweep at the kernel's
    real teardown phase, best-effort (a failed disconnect never masks shutdown).

  A welcome side effect: a file-backed `sqlite-wasm` default with
  `persist: 'on-disconnect'` now actually flushes on graceful shutdown.

  Also flips ADR-0062's status to reflect the completed convergence (#3992):
  D1 is fully implemented across both repos since cloud#915; the remaining
  `DriverPlugin` uses are documented named-auxiliary/escape-hatch cases, and the
  degraded-boot parity guard stays with its role shifted to "the escape hatches
  must not drift".

- c3bcb42: feat(runtime,datasource): the default-datasource connect seam accepts a host driver factory — adopt pre-built instances without forking the verdict (#3826)

  ADR-0062 D1's open-core convergence (#3869/#3886) left one structural question
  open: a host whose `default` needs a driver the shared factory cannot build —
  the cloud distribution's `turso`, or an instance pooled BEYOND one kernel (the
  cloud control-plane driver doubles as the proxy base of every environment
  kernel; per-environment drivers are cached across kernel rebuilds) — had only
  two options, both bad: stay on the legacy pre-built `DriverPlugin` path, whose
  connect verdict lives in `ObjectQLEngine.init()` (the second implementation
  #3826 exists to retire), or fork the connect orchestration. Either re-opens the
  #3741 → #3758 drift this whole line of work is about.

  Two additive pieces close it:

  - **`DefaultDatasourcePlugin` accepts an injected `IDatasourceDriverFactory`**
    (defaults to the shared open-core factory, byte-for-byte unchanged when
    omitted). The factory only changes what `create()` returns — the policy-free
    init connect, `bootCritical` fail-fast, `OS_ALLOW_DRIVER_CONNECT_FAILURE`
    escape hatch, and the start() replay into retained admin state are identical
    either way, and the new tests pin that (an adopted instance that cannot
    connect takes the exact same verdict).
  - **`createPrebuiltDriverFactory(driver, { driverId?, fallback? })`** in
    `@objectstack/service-datasource` — the "adopt an existing driver" seam the
    first #3826 pass found missing, landed AS a factory so it composes into the
    one connect path instead of becoming a second entry point. `create()` returns
    the SAME instance every call: construction, pooling, and reuse stay host
    concerns; only the verdict converges. Not for the common case — a `default`
    expressible as `{ driver, config }` should stay a plain definition.

  The `@objectstack/verify` dogfood harness now boots through
  `DefaultDatasourcePlugin` (declared `sqlite-wasm` definition) instead of a
  pre-built `DriverPlugin` — so the dogfood gate exercises the same declared
  -default connect path `objectstack dev`/`serve` use, which is the §Risk
  mitigation ADR-0062 promised ("behind the dogfood gate") and did not yet have.
  The degraded-boot parity guard stays: `ObjectQLEngine.init()`'s verdict is
  still live for the boot re-verification, `DriverPlugin` escape-hatch drivers,
  and the cloud compositions until they converge onto this seam.

### Patch Changes

- 2e836de: chore(packaging): CHANGELOG.md ships in every npm tarball (#4261)

  The AGENTS.md post-task checklist requires breaking changesets to carry their
  FROM → TO migration because "this text ships to consumers as `CHANGELOG.md`
  inside the npm package and is what an upgrading agent greps after the tombstone
  error." That delivery path was severed for 68 of the 69 publishable packages:
  npm packs `package.json` / `README*` / `LICENSE*` unconditionally but — unlike
  older npm versions — not `CHANGELOG.md`, and the canonical
  `"files": ["dist", "README.md"]` whitelist never named it. Measured on npm
  10.9.7: `npm pack --dry-run` on `@objectstack/types` shipped 3 files while its
  70KB `CHANGELOG.md` stayed behind. Only `@objectstack/spec` listed it
  explicitly.

  The tombstone-error scenario is precisely the one where the repo is out of
  reach — the upgrading agent has `node_modules` and nothing else — so the
  migration text has to ride in the tarball. Every publishable package now
  declares `CHANGELOG.md` in `files`, and the canonical whitelist is
  `["dist", "README.md", "CHANGELOG.md"]`.

  The other half is the gate: `check:published-files` gains a fifth invariant,
  COMPLETE — a whitelist that fails to cover `CHANGELOG.md` fails the
  always-required lint job, so the next package cannot silently sever the path
  again. `@objectstack/spec`'s per-package EXTRA_ENTRIES exemption dissolves
  into the canonical set.

  Consumer-visible change: one more file per install (the package's changelog,
  e.g. 70.8KB for `@objectstack/types`), and `grep -r "removed key"
node_modules/@objectstack/*/CHANGELOG.md` now finds the migration it was
  promised.

- 7bf5349: fix(service-datasource): the datasource-admin 503 names the service the route actually needs (#4225)

  `admin-routes.ts` registered nine service-backed routes behind one hard-coded 503:

  ```ts
  const unavailable = (res) =>
    sendError(
      res,
      503,
      "SERVICE_UNAVAILABLE",
      "The datasource-admin service is not available."
    );
  ```

  Six of those routes resolve `datasource-admin`, so the message was right. Three
  resolve `external-datasource` — `GET /:name/remote-tables`, `POST /:name/test`,
  `POST /:name/object-draft` — and answered with the same sentence. An operator
  whose federation service was unwired was told to go look at `datasource-admin`,
  which was running fine.

  The code was never the bug. `SERVICE_UNAVAILABLE` is correct for all nine:
  ADR-0112's ledger asks generic conditions to reuse the standard catalog rather
  than register a per-service 503 synonym, and this module documents that decision
  inline. Which service is down is carried by `message`, exactly as intended — the
  `message` was simply wrong on three routes.

  Rather than parameterise the 503 helper and leave the name typed out a second
  time at each call site, the lookup and the message now come from one argument.
  The two `adminService()` / `externalService()` resolvers collapse into a single
  `resolve(res, service, method)` that answers the 503 itself, naming whatever
  service it just failed to resolve:

  ```ts
  const svc = resolve(res, "external-datasource", "listRemoteTables");
  if (!svc) return;
  ```

  Fixing the three messages needed only the parameter; taking the name from the
  lookup is what stops a tenth route reintroducing the mismatch. The per-route
  capability check is preserved — a host may wire a partial implementation, so
  "the service is registered" and "this route can use it" stay separate facts.

  Wire-visible change, on those three routes only: the 503 body's `error.message`
  now reads `The external-datasource service is not available.` — the same string
  `packages/rest/src/external-datasource-routes.ts` already emits for its own
  surface. Status and `error.code` are unchanged on all nine.

  Each of the nine 503s is now pinned to the service it names, driven through the
  real `HonoHttpServer` against a context that resolves services **per name**. The
  mock every existing test used answers the same object for every lookup, which is
  why nothing could see this: it cannot tell the two services apart. One case
  covers the operator's actual situation — `datasource-admin` wired and answering
  200s, `external-datasource` absent — including `POST /:name/test`, where the
  wired admin service has a `testConnection` of its own and must not answer for the
  external route.

  Pre-existing: #3843 carried every code string over verbatim and #3973 changed no
  bytes on the wire.

- 366105c: fix(service-datasource,rest): the last three uncovered datasource routes answer their registered refusal code (#4264)

  #4249 (fixed in #4263) gave the rest surface's two introspection routes a
  failure contract; this closes the same gap on the three sibling routes it left
  uncovered. Each had no `catch` around its service call, so a service throw was
  swallowed by the adapter and surfaced as the pre-#3675 non-envelope
  `500 { error: 'No response from handler' }` — no `success` flag, no
  `error.message`, no code to switch on, real cause lost.

  Wire-visible changes — each route now answers `400` in the declared envelope,
  under the refusal code registered (ADR-0112) for the service it dispatches to,
  with the service's own message at `error.message`:

  - `GET /api/v1/datasources` (`listDatasources` throw) →
    `400 DATASOURCE_ADMIN_ERROR` — matching its eight siblings in
    `service-datasource/admin-routes.ts`, which already answer their catches this
    way.
  - `POST /api/v1/datasources/:name/external/refresh-catalog` (`refreshCatalog`
    throw) and `POST /api/v1/datasources/:name/external/validate` (`validateAll`
    throw) → `400 EXTERNAL_DATASOURCE_ERROR` — the same code #4249 gave the two
    introspection routes one block above them.

  The issue left the code choice open (`INTERNAL_ERROR` was the alternative);
  the registered per-service codes win on consistency: every other catch in both
  modules — including pure reads — already answers 400 with the service-attributed
  code, and `refreshCatalog`'s dominant throw class (unknown datasource,
  unreachable remote, no such schema) is the one #4249 already adjudicated as a
  400 refusal on `listRemoteTables`. A 500 here would fork the failure contract
  within a module — the drift #4249 removed.

  No new codes: both were registered in the error-code ledger by #4263. The
  envelope-conformance suites and the `REFUSALS` pin table gain one row per
  route.

- bcf1112: fix(service-datasource,rest)!: external-datasource refusals answer their own error code (#4249)

  #4225 / #4234 fixed the 503 `message` on the three routes in
  `service-datasource/admin-routes.ts` that dispatch to `external-datasource`
  rather than `datasource-admin`. The identical mis-attribution survived one field
  over, on the 400 path — and machine-readably: one shared `badRequest` helper
  hard-coded `DATASOURCE_ADMIN_ERROR`, which the ADR-0112 ledger defines as a
  refusal _from the datasource-admin service_. So a `no such schema` raised by the
  external-datasource introspector was reported as datasource-admin's, and where
  #4225 misled a human reading prose, this misrouted a client switching on
  `error.code`.

  `EXTERNAL_DATASOURCE_ERROR` is now registered in the error-code ledger — under
  `@objectstack/service-datasource` and `@objectstack/rest`, the two packages that
  emit it; per the ledger's own rule the per-package rows are provenance, not
  identity — and `badRequest` takes the same `ServiceName` the route passed to
  `resolve` (#4234), so the code, like the 503 message, comes from the service the
  route actually dispatches to.

  Wire-visible changes:

  - **The three external-datasource routes' 400 `error.code`** —
    `GET /datasources/:name/remote-tables`, `POST /datasources/:name/test`,
    `POST /datasources/:name/object-draft` — is now `EXTERNAL_DATASOURCE_ERROR`
    (was `DATASOURCE_ADMIN_ERROR`). Status, envelope, and `error.message` are
    unchanged, as is everything on the six datasource-admin routes. No consumer
    branches on the old code (grepped both repos, all the ADR-0112 sweep forms).
  - **The rest surface's two introspection routes now have a failure contract at
    all.** `GET /datasources/:name/external/tables` and
    `POST /datasources/:name/external/tables/:remote/draft` carried no
    `try`/`catch`, so the very same service operations that answer 400 through
    the admin surface surfaced here as the adapter's non-envelope
    `500 { error: 'No response from handler' }`. They now answer
    `400 EXTERNAL_DATASOURCE_ERROR` in the declared envelope — one operation, one
    failure contract, on both paths. (`EXTERNAL_IMPORT_ERROR` on the import route
    is unchanged: a refused import is a different act from a failed
    introspection, and its name says so.)

  Why a new registered code rather than reusing one: ADR-0112's ledger asks
  _generic_ conditions to reuse the standard catalog — that argument carried
  #4225's 503, where `SERVICE_UNAVAILABLE` is correct for all nine routes and only
  the free-text `message` named the service. A refusal specific to one service is
  exactly what registered extension codes are for, and the closed `ErrorCode`
  union means correcting the attribution had to be a ledger edit. Widening
  `EXTERNAL_IMPORT_ERROR` to cover introspection was rejected because these are
  not imports; leaving the throws uncaught was rejected because the adapter's 500
  is not the declared envelope.

  The conformance rows that pinned the drift move with it, and each surface now
  pins the refusal code per route the way #4234 pinned the 503 message per route.

  Pre-existing, like #4225: #3843 carried every code string over verbatim.

- 974c6d4: fix(datasource): a `memory` datasource is ephemeral again, and each pool gets its own store (#4083)

  The shared driver factory built `new InMemoryDriver()` for `driver: 'memory'` with
  no config, so the pool inherited that driver's own `persistence: 'auto'` default —
  in Node, a file adapter at the **relative, process-global** path
  `.objectstack/data/memory-driver.json`. Two consequences, neither intended:

  - **It was not ephemeral.** The pool flushed its whole store into the server's
    working directory (on an unref'd 2s autosave timer, and again at teardown) and
    reloaded it on the next boot. That is the opposite of what the driver id
    promises the operator who asks for it — `OS_DATABASE_DRIVER=memory` is
    documented as _ephemeral, not real SQL_ — and it means a "throwaway" datasource
    left state in the deploy directory.
  - **Every memory pool in a process shared one destination.** The default path
    carries no per-datasource component, so two `driver: 'memory'` datasources
    loaded and saved the same file: each saw the other's tables, and the last
    teardown to flush clobbered the other's rows.

  Both were visible as an intermittent test failure. The ADR-0062 D1 federated-read
  acceptance seeds 2 rows into an auto-connected external memory datasource and
  reads them back; it returned 2 rows on a clean checkout and 2×N on the Nth run in
  the same tree — passing in CI (always run #1, always a fresh checkout) and
  failing locally for anyone who ran it twice. Whether a given run leaked depended
  on the autosave timer, which is what made it look flaky rather than wrong.

  - The factory now builds the memory pool with **`persistence: false` by default**.
  - It also **honors the datasource's own `config`**, which was previously dropped
    entirely: `initialData` and `strictMode` never reached the driver.
  - When an author _does_ opt into persistence (`config.persistence`), the default
    destination is **scoped to the datasource** —
    `.objectstack/data/memory-<name>.json` / `objectstack:memory-db:<name>` — so
    pools stay independent. An explicit `path`/`key`, or a custom `adapter`, is
    left exactly as written.
  - The dev-only sqlite step-down's last-resort in-memory driver
    (`resolveSqliteDriver`, #2229) is built the same way, making its own
    "not persistent" contract true.

  `InMemoryDriver`'s documented defaults are unchanged — constructing one directly
  still auto-detects persistence. Only the datasource-scoped pools this factory
  builds changed.

  **Migration.** A deployment relying on `driver: 'memory'` state surviving a
  restart was relying on a bug, and should declare it: set
  `config: { persistence: 'file' }` on the datasource (now written to a
  per-datasource file), or use a real driver — `sqlite`/`sqlite-wasm` give durable
  storage with real SQL. Existing `.objectstack/data/memory-driver.json` files are
  no longer read; delete them.

- be7360c: chore(plugins,services): declare `providesServices` on the 20 remaining init-time service providers (ADR-0116 follow-up, #4131)

  ADR-0116 gave the kernel a declared ordering contract, but only
  `ObjectQLPlugin` and `MetadataPlugin` had declared what their `init()`
  registers. The pre-Phase-1 ordering check can only _name a provider_ for
  services someone declared, so its coverage was two plugins wide.

  An audit of every plugin's `init()` body (brace-matched, comments stripped,
  each call classified by whether it sits inside a `try`/`if`) found 20 plugins
  that register a service on every path without declaring it. All 20 now
  declare `providesServices`. Purely additive: no ordering changes, no new
  failure modes — a `providesServices` entry only lets the kernel say _who_
  provides a service when it reports a misordering, and enriches the Phase-1
  `getService` miss diagnostic.

  Three needed a closer read before declaring, because they register the same
  service from several branches (`cache`, `queue`, `job`): each early-return
  branch plus the fallback registers it, so every path does — the declaration
  is honest. ADR-0116's rule that a _conditionally_ registered service must
  never be declared is unchanged and was applied throughout.

  The same audit found 12 plugins that hard-resolve a service during `init()`
  (11 of them `manifest`) without declaring `requiresServices`. None is a live
  exposure — every one already declares a hard `dependencies` entry on the
  provider, so the kernel orders them correctly today. Those are tracked
  separately: with a hard dependency in place, `requiresServices` mostly
  restates what the kernel already enforces, and its real value is on
  _soft_-dependency consumers, of which `AppPlugin` is currently the only one.

- cc2de0e: chore(packaging): 20 packages stop publishing their sources, tests and build tooling (#4248)

  These 20 packages declared no `files` field, so npm fell back to packing the
  whole package directory. `npm pack --dry-run` on `@objectstack/plugin-webhooks`
  listed **21 files** — 15 under `src/`, three of them unit tests
  (`auto-enqueuer.test.ts`, `bootstrap-declared-webhooks.test.ts`, …), plus the
  build-time `scripts/i18n-extract.config.ts`. `dist/` lands on top of that at
  publish time rather than instead of it, so consumers were installing the
  TypeScript sources and the test suite alongside the artifact they asked for.

  Each now declares `"files": ["dist", "README.md"]`, matching the 29 packages
  that already did. Nothing a consumer imports moves: every `main` / `types` /
  `exports` target in all 20 already resolved inside `dist/`, which the new
  `check:published-files` guard verifies rather than assumes. The visible change
  is a smaller install and a smaller dependency-scanning surface — `npm pack` on
  `@objectstack/plugin-webhooks` now yields 2 files plus `dist/`.

  The other half of the fix is the gate. Half the packages declaring `files` and
  half not was the #3786 shape — a hand-copied convention with nothing enforcing
  it, where whoever forgets the line gets no signal at all. `check:published-files`
  (new, wired into the always-required `lint` job) holds every non-private
  workspace package to four invariants: `files` is **declared**; it is
  **sufficient** (covers every entry point, so tightening a whitelist cannot ship
  a package that fails to resolve); it is **minimal** (admits no test, test-harness
  config or build script); and anything beyond `dist` + `README.md` is
  **registered** with a reason, reconciled in both directions so a stale exemption
  is an error rather than dead text. `@objectstack/spec` is the one package with
  registered extras — its `.zod.ts` sources, JSON Schemas, liveness ledgers and
  `CHANGELOG.md` are product, not build input.

  This also closes an assumption #4206 was resting on. Excluding `<pkg>/scripts/**`
  from the docs-drift implementation test is sound only while no package publishes
  `scripts/` as runtime code; that held, but it held because someone read all three
  offenders by hand. It is now checked on every PR.

- 0931185: fix(rest,service-settings,service-datasource)!: four more route modules emit the declared envelope, and the guard is now shared (#3843)

  #3675 and #3689 moved `service-storage` and `service-i18n` onto the declared
  response envelope (`BaseResponseSchema` + `ApiErrorSchema`). Each scoped itself
  to one service, and neither asked whether the same drift existed elsewhere. It
  did — in four more modules, and in two of them it was the _older_ shape, the one
  #3675 had already declared wrong:

  | Module                                | before                                                         | now           |
  | ------------------------------------- | -------------------------------------------------------------- | ------------- |
  | `service-settings/settings-routes.ts` | nested `error`, no `success` on any of 5 bodies                | full envelope |
  | `service-datasource/admin-routes.ts`  | `{ error: '<string>' }`, `message` a **sibling**               | full envelope |
  | `rest/external-datasource-routes.ts`  | `{ error: '<string>' }` + a private `ok`                       | full envelope |
  | `rest/package-routes.ts`              | 3 of 16 bodies had `success`, 2 failures had no `error` at all | full envelope |

  ## Breaking: where to read things now

  **Success payloads move under `data`.** The keys are unchanged — only their
  depth. `unwrapResponse` in `ObjectStackClient` returns `body.data` when the flag
  is present, so every SDK method (`packages.list()`, `datasources.external.*`)
  resolves to exactly the object it always did. Raw `fetch` callers must add one
  hop:

  ```
  GET  /api/v1/datasources            body.datasources     → body.data.datasources
  GET  /api/v1/datasources/drivers    body.drivers         → body.data.drivers
  GET  /api/v1/datasources/:name      body.datasource      → body.data.datasource
  GET  /api/v1/packages               body.packages        → body.data.packages
  GET  /api/v1/packages/:id           body.package         → body.data.package
  GET  /api/settings                  body.manifests       → body.data.manifests
  GET  /api/settings/:ns              body.manifest/.values → body.data.manifest/.values
  POST /…/external/validate           body.ok, body.results → body.data.ok, body.data.results
  ```

  `SettingsNamespacePayloadSchema` and friends still describe those payloads
  exactly; they now describe the envelope's `data` rather than the whole body.

  **Error bodies stop being a string.** `{ error: 'datasource_admin_error',
message }` → `{ success: false, error: { code: 'datasource_admin_error',
message } }`. Read `body.error.message`, not `body.message`; read
  `body.error.code`, not `body.error`. This is the asymmetry #3675 opened on: a
  caller reading `body.error.message` previously got the real message from the
  dispatcher and `undefined` from these routes.

  **Two failures that never said why now do.** `DELETE /api/v1/packages/:id`
  answered a bare `{ success: false }` and a bare
  `{ success: false, failed, cleanups }`. They are now `PACKAGE_DELETE_FAILED` and
  `PACKAGE_DELETE_PARTIAL`, with the per-item `failed` / `cleanups` arrays under
  `error.details`.

  **Codes follow ADR-0112.** #3841 settled the vocabulary while this was in review:
  `error.code` is SCREAMING_SNAKE and `ApiErrorSchema.code` is now the closed
  `ErrorCode` union, so an unregistered code fails schema parse. Generic conditions
  reuse the STANDARD catalog rather than becoming registered synonyms of it, per the
  ledger's own guidance:

  ```
  datasource_admin_unavailable  → SERVICE_UNAVAILABLE      (standard)
  external_service_unavailable  → SERVICE_UNAVAILABLE      (standard)
  not_found / PACKAGE_NOT_FOUND → RESOURCE_NOT_FOUND       (standard)
  PUBLISH_FIELDS_MISSING        → MISSING_REQUIRED_FIELD   (standard)
  INTERNAL                      → INTERNAL_ERROR           (standard)
  datasource_admin_error        → DATASOURCE_ADMIN_ERROR   (registered)
  external_import_error         → EXTERNAL_IMPORT_ERROR    (registered)
  PUBLISH_MANIFEST_INVALID      → PACKAGE_MANIFEST_INVALID (registered)
  PUBLISH_FAILED                → PACKAGE_PUBLISH_FAILED   (registered)
  PACKAGE_DELETE_PARTIAL / PACKAGE_DELETE_FAILED / SETTINGS_ACTION_FAILED (registered)
  ```

  Which service is unavailable is carried by `message`. The seven registered codes are
  added to `ERROR_CODE_LEDGER` under their owning packages — including a new
  `@objectstack/service-datasource` entry.

  **`POST /external/validate` keeps its `ok`.** Unlike the `{ ok: true, key }`
  #3689 retired from storage — a private second word for `success` — this `ok` is a
  computed verdict over the federated objects (`results.every(r => r.ok)`). The
  request can succeed while the verdict is false, so the two flags are not the same
  field; `ok` moves inside `data` rather than being dropped.

  Consumers were taught both shapes first, so the two repos are not coupled by
  merge order: objectui's `packages` readers were already tolerant
  (`payload?.data ?? payload`), and its datasource page plus the generic
  `type: 'api'` action runner now unwrap the envelope and read `error.message`
  (the latter previously toasted `[object Object]` for any nested error).

  ## The guard is shared now, not copied

  `scripts/check-route-envelope.mjs` + `pnpm check:route-envelope`, wired into
  `lint.yml` alongside the nine sibling `check:*` guards. Its load-bearing assertion
  is structural rather than per-route: **it counts the response write sites per
  module.** When every body goes through the `sendOk` / `sendError` pair that count
  is fixed at two and does not grow with the route list — so a _future_ route that
  hand-rolls a body fails the guard. That is the coverage a driven-body test can
  never give, since it can only drive the routes that existed the day it was
  written.

  This existed three times already as an open-coded regex block (storage error,
  storage success, i18n error). Lifting it did more than deduplicate: a per-package
  scan **structurally cannot notice a module nobody thought to convert**, and going
  repo-wide found two the moment it ran — neither is in #3843's hand-written survey:

  - `plugin-sharing/share-link-routes.ts` — the fifth drifting module. No body
    carries `success`, and one answers `{ ok: true }`, the private second word #3689
    retired from storage. Filed as #3983 and pinned by the guard; converting it is
    breaking for share-link consumers and needs its own sweep.
  - `metadata/routes/hmr-routes.ts` — declared **exempt** with a reason (dev-only
    SSE endpoint, not on the SDK surface), not skipped. Three states, deliberately —
    conformant / ratcheted / exempt — because that is the honest classification
    ADR-0049 asks for. A route module the scan finds but the table does not declare
    is an **error**, never a default: applying `2 / 1 / 1` to an unknown module would
    let a new one pass by coincidence.

  It also drops the regex for the TypeScript AST, fixing two real bugs the copies
  had. They stripped comments with `String.replace`, whose line-comment pattern also
  ate `//` inside string literals and truncated the rest of that line — response
  writes included. And `.json(` does not mean "write a response": `hmr-routes.ts`
  calls `c.req.json()` twice to READ a request body, which a textual count reports as
  two unenveloped responses. Comments and literals are not AST tokens, and
  request-vs-response is a property of the callee, so both disappear. The script
  carries a `--self-test` pinning each case — the nine sibling guards have none, but
  both of these bugs survived a review of the regex version.

  **The i18n ratchet, stated rather than hidden.** `i18n-service-plugin.ts` is
  declared at `responses: 5, ok: 4, err: 1` with a ratchet pointing at #3973. Its
  error half _is_ consolidated (#3675), but each of its four read routes builds
  `{ success: true, data }` inline. Those bodies are correct — that is not envelope
  drift — but an unconsolidated builder is a weaker guard: a fifth read route could
  get the shape wrong and only a driven test would notice. The numbers pin today's
  structure exactly (a new inline body fails) and drop to the conformant `2 / 1 / 1`
  when #3973 lands.

- d5749d7: refactor(types,rest,services,plugin-sharing): one shared writer for the response envelope, and `error.code` is enforced at compile time (#3973)

  `BaseResponseSchema` declares one envelope for every REST body the platform
  emits. It declared it once; the code that _wrote_ it was copied per route
  module. After #3843 and #3983 converted the last drifting one, seven modules
  each carried their own two-line `sendOk` / `sendError` pair — so the envelope's
  shape lived in fourteen places rather than one.

  `pnpm check:route-envelope` proved those seven copies agreed, which is why this
  is a cleanup rather than a bug fix. But a guard proves agreement; it does not
  create it. An eighth module starts by copying the pair again — not
  hypothetically: `share-link-routes.ts` was found already drifting by the
  repo-wide scan, and its drift had broken `client.shareLinks.create()` and
  `.list()` through `unwrapResponse` (#3983).

  ## What moved

  `sendOk` / `sendError` now live once, in `@objectstack/types`
  (`response-envelope.ts`), and all seven modules import them:

  | Module                                |
  | ------------------------------------- |
  | `service-storage/storage-routes.ts`   |
  | `service-settings/settings-routes.ts` |
  | `service-datasource/admin-routes.ts`  |
  | `rest/external-datasource-routes.ts`  |
  | `rest/package-routes.ts`              |
  | `service-i18n/i18n-service-plugin.ts` |
  | `plugin-sharing/share-link-routes.ts` |

  Placement was the open question in #3973, not design. `packages/spec` is
  schemas-only (Prime Directive #2), and the callers span `rest`, four
  `services/*` and one `plugins/*`, which rules out anything depending on them.
  `@objectstack/types` depends on nothing but `@objectstack/spec`, so every caller
  can reach it, and it is already where the repo puts a helper the HTTP boundaries
  share — `looksLikeInternalErrorLeak` (#3867) sits one file over and made the
  same argument first.

  The builders take a structural `{ status(n), json(body) }`, so the package
  imports no HTTP contract at all: `IHttpResponse` satisfies it, and so does the
  `any`-typed `res` the older modules carry.

  ## `error.code` is now checked by the compiler

  All seven copies typed the parameter `code: string`. ADR-0112 (#3841) closed the
  vocabulary — `ErrorCode` is `StandardErrorCode ∪ ERROR_CODE_LEDGER` — but an
  invented code was still caught only at runtime, by a conformance suite parsing a
  driven body, i.e. only on routes some test happened to drive.

  The shared `sendError` types `code` as `ErrorCode`, so an unregistered code now
  fails to compile, at every call site at once:

  ```ts
  sendError(res, 400, "NOT_A_REGISTERED_CODE", "invented");
  // Argument of type '"NOT_A_REGISTERED_CODE"' is not assignable to parameter of type 'ErrorCode'.
  ```

  This cost no call-site churn: every code the seven modules emit was already
  registered.

  ## `extra` is closed at the same place

  `sendError`'s last parameter is `Pick<ApiError, 'category' | 'httpStatus' |
'details' | 'requestId'>` — exactly what `ApiErrorSchema` declares beside `code`
  and `message`.

  It was `Record<string, unknown>` while `settings-routes` still hung `namespace` /
  `key` / `reason` / `fields` beside `code`. Those bodies passed every gate anyway:
  `ApiErrorSchema` is a plain `z.object`, so unknown keys were STRIPPED rather than
  rejected, and `envelopeViolations` inspects only the body's top level —
  conformant _by stripping_ rather than by declaration. #4224 moved that module
  onto `details`, which is what lets the parameter close here. Closing it at the
  shared builder is the part that lasts: an undeclared sibling is now a compile
  error in every module at once, rather than a key that quietly evaporates in
  whichever module reintroduces it.

  ## Nothing changes on the wire

  The seven pairs were identical modulo the optional `status` and `extra`
  parameters this one unions, and each module's driven conformance suite still
  parses its real bodies against the real spec schemas. One internal call site was
  rewritten: `package-routes` passed `details` positionally and now passes
  `{ details }`, producing the same `error.details` it always did.

  ## The guard got stronger

  `scripts/check-route-envelope.mjs` counts response write sites per module. A
  module that routes everything through the shared pair builds **none** itself, so
  the seven now declare `0 / 0 / 0` where they used to declare `2 / 1 / 1`, and the
  shared pair is pinned separately at `2 / 1 / 1` so the invariant stays total for
  the surface rather than per-module. What the count asserts is no longer "your two
  builders are the enveloped ones" but "you have no builders" — and a new route
  that hand-rolls a body still moves it off zero and fails.

- Updated dependencies [6a67d7a]
- Updated dependencies [0ecc656]
- Updated dependencies [06772eb]
- Updated dependencies [270650f]
- Updated dependencies [3aef718]
- Updated dependencies [1ea6bce]
- Updated dependencies [c1dcacd]
- Updated dependencies [ad303ed]
- Updated dependencies [32ccb23]
- Updated dependencies [f5a4ef0]
- Updated dependencies [2d3e255]
- Updated dependencies [7d7521f]
- Updated dependencies [5dc4d02]
- Updated dependencies [05154a1]
- Updated dependencies [9b6fe7c]
- Updated dependencies [8c711fb]
- Updated dependencies [09e4547]
- Updated dependencies [91f4c78]
- Updated dependencies [820eff9]
- Updated dependencies [8d895ff]
- Updated dependencies [f6472d7]
- Updated dependencies [78caf51]
- Updated dependencies [62a789b]
- Updated dependencies [789ad63]
- Updated dependencies [2af1988]
- Updated dependencies [0af50a3]
- Updated dependencies [2e836de]
- Updated dependencies [12a19a8]
- Updated dependencies [41dcda3]
- Updated dependencies [c8124e5]
- Updated dependencies [a1a4140]
- Updated dependencies [c20b875]
- Updated dependencies [2a37694]
- Updated dependencies [217e2e6]
- Updated dependencies [86a71d1]
- Updated dependencies [d5c75e2]
- Updated dependencies [03d26f7]
- Updated dependencies [4384921]
- Updated dependencies [3c628ce]
- Updated dependencies [7cb922e]
- Updated dependencies [1d22114]
- Updated dependencies [b5f9397]
- Updated dependencies [ed77493]
- Updated dependencies [58a03d2]
- Updated dependencies [dc530b4]
- Updated dependencies [e59786e]
- Updated dependencies [bcf1112]
- Updated dependencies [9774b78]
- Updated dependencies [b07d829]
- Updated dependencies [a648e96]
- Updated dependencies [a47ac06]
- Updated dependencies [e4c61a7]
- Updated dependencies [cc60165]
- Updated dependencies [081aa6f]
- Updated dependencies [91f4c78]
- Updated dependencies [e8d0c21]
- Updated dependencies [45dc446]
- Updated dependencies [c1d44f7]
- Updated dependencies [ab9fb5c]
- Updated dependencies [f985b3f]
- Updated dependencies [9a4932a]
- Updated dependencies [f9fc874]
- Updated dependencies [011b386]
- Updated dependencies [9881074]
- Updated dependencies [7777e8f]
- Updated dependencies [507b92a]
- Updated dependencies [7309c81]
- Updated dependencies [20bc1ec]
- Updated dependencies [90c2b15]
- Updated dependencies [39eb01b]
- Updated dependencies [42eeb7d]
- Updated dependencies [01e124d]
- Updated dependencies [7ce02eb]
- Updated dependencies [a13827e]
- Updated dependencies [7733604]
- Updated dependencies [40e420f]
- Updated dependencies [d13004a]
- Updated dependencies [be7360c]
- Updated dependencies [5b47ab5]
- Updated dependencies [b09d8d9]
- Updated dependencies [b09d8d9]
- Updated dependencies [8675db6]
- Updated dependencies [b09d8d9]
- Updated dependencies [3eb1b2b]
- Updated dependencies [59b85c0]
- Updated dependencies [6e357ed]
- Updated dependencies [d6938bf]
- Updated dependencies [31e0be9]
- Updated dependencies [4bfd455]
- Updated dependencies [ffd2ce2]
- Updated dependencies [62f8017]
- Updated dependencies [a831df1]
- Updated dependencies [f752ee3]
- Updated dependencies [a1b61e0]
- Updated dependencies [cd6b9f2]
- Updated dependencies [2cb6d3c]
- Updated dependencies [af2a095]
- Updated dependencies [ec796d5]
- Updated dependencies [e87fea1]
- Updated dependencies [c65e529]
- Updated dependencies [3ca34c1]
- Updated dependencies [239c3a3]
- Updated dependencies [94a0bbc]
- Updated dependencies [d6bfb3d]
- Updated dependencies [a2266a6]
- Updated dependencies [d25a0ec]
- Updated dependencies [667b83e]
- Updated dependencies [627b188]
- Updated dependencies [8d4eae7]
- Updated dependencies [857a6cf]
- Updated dependencies [65a3a84]
- Updated dependencies [d5749d7]
- Updated dependencies [ccd9397]
- Updated dependencies [bca935b]
- Updated dependencies [d92c72d]
- Updated dependencies [c54c822]
- Updated dependencies [8dcc0f5]
- Updated dependencies [75b9e51]
- Updated dependencies [0a2f233]
- Updated dependencies [8621cdd]
- Updated dependencies [6f23667]
- Updated dependencies [5d21a48]
- Updated dependencies [19365b7]
- Updated dependencies [b7ed26d]
- Updated dependencies [b3a3d83]
- Updated dependencies [7a55913]
- Updated dependencies [35accbf]
- Updated dependencies [6038de7]
- Updated dependencies [eb95d97]
- Updated dependencies [e4c2dc8]
- Updated dependencies [1bd2795]
- Updated dependencies [8186a70]
- Updated dependencies [a329cca]
- Updated dependencies [6eec18c]
- Updated dependencies [4d7bebf]
- Updated dependencies [821ac7a]
- Updated dependencies [8f81731]
- Updated dependencies [8b50cb3]
- Updated dependencies [8c2db68]
- Updated dependencies [22b5e54]
- Updated dependencies [0166bd5]
- Updated dependencies [9b702dc]
- Updated dependencies [ab16331]
  - @objectstack/spec@17.0.0-rc.1
  - @objectstack/core@17.0.0-rc.1
  - @objectstack/types@17.0.0-rc.1

## 17.0.0-rc.0

### Minor Changes

- 48c110e: feat(datasource): a datasource that is down is visible, and says why when queried (#3827, #3828)

  #3816 made an explicitly-bound datasource that cannot connect refuse the boot. Two
  gaps survived that fix, both in the cases that still boot — a policy denial, an
  `autoConnect` datasource, or any failure the operator waved through with
  `OS_ALLOW_DRIVER_CONNECT_FAILURE`:

  - **It was invisible.** `DatasourceSummary.status` was the literal `'unvalidated'`
    for every row — the contract declared three states and the implementation only
    ever emitted one — so a dead datasource looked exactly like a healthy-untested
    one. `checkDriversHealth()` could not help either: it iterates registered
    drivers, and a datasource that never connected was never registered, so it is
    _absent_ from the probe rather than unhealthy. The only trace was a warning
    that scrolled past at boot, which made the diagnostic procedure "restart the
    server and re-read the logs".
  - **The query-time error said nothing.** `getDriver()` answered four different
    situations with one sentence, `Datasource 'x' is not registered.`: refused by
    policy, failed to connect under the escape hatch, a misspelled name, and
    `active: false`. Only the third is an authoring bug, so the other three sent
    the reader hunting for a typo that does not exist.

  Both come from the same root: `connect()` already produced a `ConnectResult` for
  every attempt and every caller threw it away.

  - **`DatasourceConnectionService` retains the last verdict per datasource**, with a
    coarse `availability` (`available` / `blocked` / `failed` / `unattempted`) beside
    the raw status. New `getConnectionState(name)` / `listConnectionStates()`.
    `disconnect()` drops it, so a removed pool stops explaining itself.
  - **`DatasourceSummary.status` tells the truth**: `ok` | `error` | `blocked` |
    `unvalidated`, with a new operator-facing `statusReason`. `blocked` is new and
    deliberate — a policy denial is a decision, not a fault, and will not clear on
    its own. Reported in **Setup → Datasources**, `GET /api/v1/datasources`, and the
    summary returned from create/update, so a "Save" whose pool failed to open is no
    longer presented as success.
  - **`ERR_DATASOURCE_UNAVAILABLE` (HTTP 503)**: new `DatasourceUnavailableError`
    from `@objectstack/objectql`, thrown by `getDriver()` when the connection layer
    recorded _why_ a declared datasource has no driver. An undeclared name keeps the
    original message — there is genuinely nothing to add. 503 rather than 500/400:
    nothing about the request is wrong, and the state may clear.
  - **A privileged/public split for the reason.** The error **never** carries the
    underlying cause — connect failures routinely contain hosts, ports and DSNs, and
    a policy's `reason` is written for operators. Those stay in the logs and the
    (admin-gated) datasource list. `DatasourceConnectDecision` gains an opt-in
    `publicReason` for hosts that want to tell tenants something specific
    (e.g. `'External datasources require the Scale plan.'`); it is the only string
    that reaches an end user.
  - **Readiness is deliberately not gated on this.** `/ready` still reflects
    registered-driver health only: an optional datasource being down must not pull an
    otherwise-working replica out of the load balancer.

  Also lands a drift guard for **#3826**, and corrects ADR-0062's status while doing
  it. The ADR claimed D1 ("exactly one definition → live driver path") as
  implemented; only the _construction_ half converged. The `default` driver is still
  registered as a `driver.*` kernel service and connected by `ObjectQLEngine.init()`,
  with its own failure verdict, pool teardown, and no connect policy. What blocks the
  merge is an input-shape mismatch, not ordering: `connect()` takes a datasource
  _definition_ and builds the driver, while `default` arrives pre-built, and routing
  it through the service would make `ObjectQLPlugin`'s boot depend on an optional
  higher-layer service. Until that is designed, `degraded-boot-parity.test.ts` pins
  both paths to the same operator-visible contract (fail-fast by default, identical
  `OS_ALLOW_DRIVER_CONNECT_FAILURE` parsing, `DEGRADED BOOT` on stderr) so a change
  to one that forgets the other fails CI — #3741 → #3758 was exactly that miss, and
  it cost three months and a second bug report.

  **Migration.** Additive. `DatasourceSummary.status` gains a `'blocked'` member: a
  consumer exhaustively switching on it needs a case (the admin UI shows it as a
  distinct state). Nothing that was `'ok'` or `'error'` changes meaning; rows that
  were reported `'unvalidated'` now report their real state. Query-time errors for a
  datasource the connection layer recorded change from a generic `Error` to
  `DatasourceUnavailableError` (503 instead of the previous catch-all status);
  matching on the old `is not registered` text still works for the undeclared-name
  case, which is the only one that was ever accurate.

- 87aca93: fix(datasource)!: a declared datasource that objects bind to must connect, or the boot fails (#3758)

  `DatasourceConnectionService.handleFailure()` fail-fasted only for an `external`
  datasource with `validation.onMismatch: 'fail'`. Everything else degraded to one
  `warn` line — including the case the D2 auto-connect gate itself flags as having
  **no fallback path**: a datasource that objects bind to explicitly via
  `object.datasource`. Those objects never fall through to the `default` driver;
  `engine.getDriver` throws `Datasource 'x' is not registered` for them.

  So an app declaring `datasource: 'analytics'` with 20 objects bound to it, booted
  against a wrong `ANALYTICS_URL`, started clean and exited zero — and then failed
  every read and write of those 20 objects with an error that reads nothing like
  _the analytics database is unreachable_. The rest of the app worked, which made it
  **harder** to locate than a total outage: it looks like "some pages are broken",
  not like a misconfigured datasource. This is the same decision #3741/#3751 fixed
  one layer up in `ObjectQLEngine.init()`; the boundary here was still drawn in the
  old place.

  - **Fail-fast is now keyed on "no fallback path", not on `onMismatch` alone.** At
    the `declared-auto` (boot) trigger, a connect failure aborts the boot when the
    datasource is `external` + `onMismatch: 'fail'` **or** when ≥1 object binds to
    it explicitly. `autoConnect: true` with nothing bound stays lenient — that is
    "connect it if you can", and nothing declares a dependency on it. The
    runtime-admin create/update and boot-rehydration triggers are unchanged and
    still always degrade: a UI action must never brick a running server.
  - **Every failure mode counts**, not just an unreachable socket: an unresolvable
    `external.credentialsRef` (D3) and an unsupported `driver` leave the bound
    objects exactly as dead, so they take the same verdict.
  - **The error names the bound objects** (up to 10, then `+N more`) alongside the
    underlying cause, so the message points at the real problem instead of just the
    datasource name. The service already receives the list for post-connect
    `syncObjectSchema`.
  - **`connectDeclared()` attempts every gated datasource before throwing**, and
    aggregates, so one failed boot reports all the misconfigured ones rather than
    one per restart — the same shape as `ObjectQLEngine.init()`'s
    `DriverConnectError`.
  - **The escape hatch is shared with the engine guard**:
    `OS_ALLOW_DRIVER_CONNECT_FAILURE=1` now also covers this path (and covers
    `onMismatch: 'fail'`, which previously had no opt-out). The operator intent is
    identical — "I know the database is unreachable, boot anyway" — and two flags
    would only guarantee one of them gets missed. When set, boot continues and a
    `DEGRADED BOOT` banner goes to stderr as well as the logger, because `os serve`
    swallows stdout during boot. `emitDegradedBootBanner` moved to
    `@objectstack/types` so both call sites share one implementation;
    `@objectstack/objectql` re-exports it unchanged.

  ADR-0062 D5 is amended with the new criterion and the shared flag.

  **Migration.** No change for a correctly configured deployment — a datasource that
  connected before still connects. A deployment that was _silently_ booting with a
  dead, explicitly-bound datasource now fails the boot instead, naming the
  datasource, the cause, and the objects that depend on it; fix the datasource
  configuration. To keep booting without it — deliberately, knowing every request
  touching those objects will fail — set `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`.

- 19e3e6e: feat(runtime)!: the standalone `default` datasource is a declaration, connected through the one datasource path (#3826)

  ADR-0062 D1 asked for exactly one "definition → live driver" path. Construction
  converged earlier; the _connect + failure verdict_ half did not — the standalone
  `default` driver was pre-built and smuggled into the engine as a `driver.*`
  kernel service, so "what if it cannot connect" lived in `ObjectQLEngine.init()`,
  a second implementation of the policy `DatasourceConnectionService` owns for
  every other datasource. #3741 → #3758 showed what two copies cost: a fix to one
  missed the other for three months.

  - **`createStandaloneStack` now emits a datasource DEFINITION**, not a driver.
    URL→config translation and `mkdir` stay host concerns; the new
    **`DefaultDatasourcePlugin`** (exported from `@objectstack/runtime`) connects
    the definition at boot through the shared `DatasourceConnectionService` —
    same driver factory, same failure verdict, same retained state. It must be
    registered before `ObjectQLPlugin` (boot schema-sync needs the driver);
    `createStandaloneStack` orders it correctly.
  - **`sqlite-wasm` joined the shared driver factory** (`sqlite-wasm` /
    `wasm-sqlite` ids) — it was the last bespoke construction site.
  - **`bootCritical` on `ConnectableDatasource`**: the host declares a datasource
    the platform cannot run without; a boot connect failure is then fatal
    regardless of object bindings, sharing `OS_ALLOW_DRIVER_CONNECT_FAILURE` and
    the `DEGRADED BOOT` banner with the engine-level guard. A connect policy that
    denies a boot-critical datasource fails the boot loudly — the #3828 "denial is
    not a failure" boundary was drawn for optional datasources.
  - **`connect(record, { asDefault: true })`**: registers the built driver as the
    engine's default under its natural name (no `'default'` stamping — routing to
    `default` goes through the engine's default-driver fallback, and the natural
    name keeps logs/lookups byte-for-byte with the previous boot).
  - **`default` is a host-reserved name**: an app bundle declaring a datasource
    named `default` is rejected at load (`AppPlugin`), and the runtime-admin
    create rejects it too. It would shadow the host's primary datasource and, if
    it passed the auto-connect gate, silently divert every unbound object.
  - The primary DB now shows a REAL `status` in Setup → Datasources (#3827) —
    `ok` when connected, `error` + reason when the operator boots degraded.
  - `ObjectQLEngine.init()` is unchanged and keeps its fail-fast: it re-connects
    the already-connected default (every open-core driver's `connect()` is
    idempotent), which is exactly the boot verification #3741 wants.
  - `DriverPlugin` remains the escape hatch for tests and pre-built/proxy drivers
    (e.g. the CLI's `telemetry` datasource) — no longer how the standalone
    default boots. The CLI serve config-load fallback (`createStorageDriver`,
    incl. mysql/turso) still constructs directly; tracked in #3826.

  **Migration.** Boots through `createStandaloneStack` (CLI `serve`/`dev`
  artifact path, quickstarts, embedders using the stack factory) change shape but
  not behavior: same driver kinds, same URLs, same fail-fast semantics, same
  escape hatch. Embedders that composed `DriverPlugin` manually are unaffected.
  An app that declared a datasource literally named `default` now fails to load
  with a rename instruction — that name never routed correctly to begin with.

- 5cfd4d5: feat(cli): the serve storage fallback declares the default datasource instead of constructing a driver (#3826)

  The last open-core second site of "definition → live driver": when a host
  `objectstack.config.ts` supplies objects but no driver plugin, `serve` built a
  driver via `createStorageDriver` and registered it through `DriverPlugin`, with
  its connect and failure verdict landing in `ObjectQLEngine.init()` — the same
  split #3869 removed from the standalone stack.

  - **`createStorageDriver` is gone.** `resolveStorageDefinition` translates the
    driver kind + URL into `{ driverId, config }` (a pure host-side translation,
    like `standalone-stack`'s), and serve hands it to the runtime's
    `DefaultDatasourcePlugin` — same shared factory, same `bootCritical` failure
    verdict, same `OS_ALLOW_DRIVER_CONNECT_FAILURE` escape hatch, and the primary
    DB's real status in Setup → Datasources.
  - **`mysql`/`mysql2` joined the shared driver factory** (SqlDriver over
    `mysql2`; DSN or discrete fields, secret as password).
  - **Host-composition passthroughs**: the factory honours `config.autoMigrate`
    (the #2186 dev loosen-only self-heal, for the SQL kinds) and `config.persist`
    (the CLI's wasm `on-disconnect` mode). Connection builders ignore both keys.
  - **`turso`/libSQL fails loud at resolution**, same typed
    `UnsupportedDriverError`, same actionable message — nothing is constructed to
    fail later.
  - **The `telemetry` sibling datasource stays a pre-built `DriverPlugin`** — the
    documented escape hatch for named auxiliary drivers. Its provisioning now
    gates on the statically-known sqlite file path; the old coupling to the
    primary's _resolved_ engine is replaced by the telemetry provision's own
    step-down check, which already guarded the ABI-broken case.

  Verified end to end: a host-composed config (plugins + objects, no driver)
  boots through the declared fallback with the same banner labels; the artifact
  path (`dev:crm --fresh`) is table-for-table unchanged (71 tables, zero
  `no such table`).

  **Migration.** None for CLI users — same URLs, same env vars, same banner. The
  removed `createStorageDriver` was CLI-internal; `resolveDriverType`,
  `inferDriverTypeFromUrl` and `UnsupportedDriverError` are unchanged.

### Patch Changes

- Updated dependencies [50616d9]
- Updated dependencies [08b5a3d]
- Updated dependencies [d99aeb3]
- Updated dependencies [4727eb8]
- Updated dependencies [f63cd09]
- Updated dependencies [fa3d0cf]
- Updated dependencies [af5a224]
- Updated dependencies [71f76e1]
- Updated dependencies [37b1346]
- Updated dependencies [99736a0]
- Updated dependencies [fe67e34]
- Updated dependencies [fdb4f50]
- Updated dependencies [1bd5652]
- Updated dependencies [14252d3]
- Updated dependencies [7fb436c]
- Updated dependencies [879ea13]
- Updated dependencies [201b31f]
- Updated dependencies [e2616e0]
- Updated dependencies [6fdc5c6]
- Updated dependencies [8b9d71e]
- Updated dependencies [33f5e23]
- Updated dependencies [259af21]
- Updated dependencies [840ee4b]
- Updated dependencies [587fc91]
- Updated dependencies [1986594]
- Updated dependencies [ad4af62]
- Updated dependencies [d44dbfa]
- Updated dependencies [474fe39]
- Updated dependencies [0bc685a]
- Updated dependencies [b949059]
- Updated dependencies [be1c52c]
- Updated dependencies [c5ff96d]
- Updated dependencies [84e7be9]
- Updated dependencies [a6c3f38]
- Updated dependencies [debc23a]
- Updated dependencies [0f8ad09]
- Updated dependencies [8f9689f]
- Updated dependencies [57a3bb3]
- Updated dependencies [5f9a987]
- Updated dependencies [db02d47]
- Updated dependencies [0bfdf46]
- Updated dependencies [87aca93]
- Updated dependencies [376a061]
- Updated dependencies [7c7e246]
- Updated dependencies [f35cdc5]
- Updated dependencies [9ea2bc5]
- Updated dependencies [32d3800]
- Updated dependencies [c2d9098]
- Updated dependencies [a227ed7]
- Updated dependencies [9613396]
- Updated dependencies [e47b342]
- Updated dependencies [4ed7ed4]
- Updated dependencies [2fa4ca1]
- Updated dependencies [f5a2320]
- Updated dependencies [deb538f]
- Updated dependencies [5b89711]
- Updated dependencies [0c8a22f]
- Updated dependencies [763931e]
- Updated dependencies [de9af8a]
- Updated dependencies [c4df271]
- Updated dependencies [a41ba5c]
- Updated dependencies [189854c]
- Updated dependencies [0e3a226]
- Updated dependencies [1d4756e]
- Updated dependencies [720c5ad]
- Updated dependencies [a8d1e24]
- Updated dependencies [41642b0]
- Updated dependencies [4cca74c]
- Updated dependencies [88ef03e]
- Updated dependencies [9e2caf3]
- Updated dependencies [81ce41a]
- Updated dependencies [85e1e4e]
- Updated dependencies [dac6a08]
- Updated dependencies [394b7a1]
- Updated dependencies [677b591]
- Updated dependencies [d77d1b7]
- Updated dependencies [5b79a34]
- Updated dependencies [c757854]
- Updated dependencies [0045682]
- Updated dependencies [2a5f04a]
- Updated dependencies [4f740b0]
- Updated dependencies [030125b]
- Updated dependencies [67452d1]
- Updated dependencies [0fc6219]
- Updated dependencies [605e190]
- Updated dependencies [c6c59f1]
- Updated dependencies [b0e78a8]
- Updated dependencies [f31cc8d]
- Updated dependencies [f343dc4]
- Updated dependencies [8269e32]
- Updated dependencies [74f7339]
- Updated dependencies [a6c35a2]
- Updated dependencies [c2f1002]
- Updated dependencies [f163028]
- Updated dependencies [f07808c]
- Updated dependencies [7ffc3d3]
- Updated dependencies [88346ba]
- Updated dependencies [4631592]
- Updated dependencies [32ff033]
- Updated dependencies [5ac93d4]
- Updated dependencies [93f267f]
- Updated dependencies [0024abf]
- Updated dependencies [acbf364]
- Updated dependencies [7687f7b]
- Updated dependencies [1659072]
- Updated dependencies [abceb0d]
- Updated dependencies [0c302a7]
- Updated dependencies [6633337]
- Updated dependencies [f00d8d4]
- Updated dependencies [503be86]
- Updated dependencies [cde1975]
- Updated dependencies [0bc685a]
- Updated dependencies [11949fc]
- Updated dependencies [b098b0e]
- Updated dependencies [4d00b13]
- Updated dependencies [57bab76]
- Updated dependencies [b90086a]
- Updated dependencies [b95577a]
- Updated dependencies [83c161f]
- Updated dependencies [d8c4957]
- Updated dependencies [f24cb83]
- Updated dependencies [5dbbb92]
- Updated dependencies [69f1dfd]
  - @objectstack/spec@17.0.0-rc.0
  - @objectstack/core@17.0.0-rc.0
  - @objectstack/types@17.0.0-rc.0

## 16.1.0

### Patch Changes

- Updated dependencies [9e45b63]
- Updated dependencies [b20201f]
  - @objectstack/spec@16.1.0
  - @objectstack/core@16.1.0

## 16.0.0

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [6289ec3]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [8efa395]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [bfa3c3f]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [62a2117]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [06ff734]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
- Updated dependencies [8ff9210]
  - @objectstack/spec@16.0.0
  - @objectstack/core@16.0.0

## 16.0.0-rc.1

### Patch Changes

- Updated dependencies [6289ec3]
- Updated dependencies [8efa395]
- Updated dependencies [bfa3c3f]
- Updated dependencies [62a2117]
- Updated dependencies [06ff734]
  - @objectstack/spec@16.0.0-rc.1
  - @objectstack/core@16.0.0-rc.1

## 16.0.0-rc.0

### Patch Changes

- Updated dependencies [f972574]
- Updated dependencies [22013aa]
- Updated dependencies [3ad3dd5]
- Updated dependencies [3a18b60]
- Updated dependencies [a8aa34c]
- Updated dependencies [e057f42]
- Updated dependencies [a3823b2]
- Updated dependencies [43a3efb]
- Updated dependencies [524696a]
- Updated dependencies [5e3301d]
- Updated dependencies [dd9f223]
- Updated dependencies [46e876c]
- Updated dependencies [5f05de2]
- Updated dependencies [021ba4c]
- Updated dependencies [158aa14]
- Updated dependencies [d2723e2]
- Updated dependencies [fefcd54]
- Updated dependencies [beaf2de]
- Updated dependencies [369eb6e]
- Updated dependencies [b659111]
- Updated dependencies [5754a23]
- Updated dependencies [6c270a6]
- Updated dependencies [290e2f0]
- Updated dependencies [668dd17]
- Updated dependencies [8abf133]
- Updated dependencies [e0859b1]
- Updated dependencies [04ecd4e]
- Updated dependencies [4d5a892]
- Updated dependencies [16cebeb]
- Updated dependencies [86d30af]
- Updated dependencies [8923843]
- Updated dependencies [a2795f6]
- Updated dependencies [f16b492]
- Updated dependencies [4b6fde8]
- Updated dependencies [2018df9]
- Updated dependencies [fc5a3a2]
  - @objectstack/spec@16.0.0-rc.0
  - @objectstack/core@16.0.0-rc.0

## 15.1.1

### Patch Changes

- @objectstack/spec@15.1.1
- @objectstack/core@15.1.1

## 15.1.0

### Patch Changes

- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [3fe9df1]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [4109153]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [627f225]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
- Updated dependencies [f531a26]
  - @objectstack/spec@15.1.0
  - @objectstack/core@15.1.0

## 15.0.0

### Patch Changes

- Updated dependencies [28b7c28]
- Updated dependencies [13749ec]
- Updated dependencies [e62c233]
- Updated dependencies [ed61c9b]
- Updated dependencies [31d04d4]
  - @objectstack/spec@15.0.0
  - @objectstack/core@15.0.0

## 14.8.0

### Patch Changes

- Updated dependencies [16b4bf6]
- Updated dependencies [16b4bf6]
- Updated dependencies [10e8983]
- Updated dependencies [607aaf4]
- Updated dependencies [bb71321]
  - @objectstack/spec@14.8.0
  - @objectstack/core@14.8.0

## 14.7.0

### Patch Changes

- Updated dependencies [d6a72eb]
  - @objectstack/spec@14.7.0
  - @objectstack/core@14.7.0

## 14.6.0

### Patch Changes

- Updated dependencies [609cb13]
- Updated dependencies [ce6d151]
  - @objectstack/spec@14.6.0
  - @objectstack/core@14.6.0

## 14.5.0

### Patch Changes

- Updated dependencies [526805e]
- Updated dependencies [d79ca07]
- Updated dependencies [33ebd34]
- Updated dependencies [c044f08]
- Updated dependencies [01274eb]
  - @objectstack/spec@14.5.0
  - @objectstack/core@14.5.0

## 14.4.0

### Patch Changes

- Updated dependencies [7953832]
- Updated dependencies [82e745e]
- Updated dependencies [f3035bd]
- Updated dependencies [82c0d94]
- Updated dependencies [7449476]
  - @objectstack/spec@14.4.0
  - @objectstack/core@14.4.0

## 14.3.0

### Patch Changes

- Updated dependencies [2a71f48]
- Updated dependencies [02f6af4]
- Updated dependencies [c1064f1]
  - @objectstack/spec@14.3.0
  - @objectstack/core@14.3.0

## 14.2.0

### Patch Changes

- Updated dependencies [ac8f029]
- Updated dependencies [4ab9958]
  - @objectstack/spec@14.2.0
  - @objectstack/core@14.2.0

## 14.1.0

### Patch Changes

- Updated dependencies [5a8465f]
- Updated dependencies [7f8620b]
- Updated dependencies [82ba3a6]
  - @objectstack/spec@14.1.0
  - @objectstack/core@14.1.0

## 14.0.0

### Patch Changes

- Updated dependencies [0a8e685]
- Updated dependencies [afa8115]
- Updated dependencies [80f12ca]
- Updated dependencies [e2fa074]
- Updated dependencies [23c8668]
- Updated dependencies [29f017d]
- Updated dependencies [216fa9a]
- Updated dependencies [6c22b12]
  - @objectstack/spec@14.0.0
  - @objectstack/core@14.0.0

## 13.0.0

### Patch Changes

- Updated dependencies [6d83431]
- Updated dependencies [01917c2]
- Updated dependencies [b271691]
- Updated dependencies [a5a1e41]
- Updated dependencies [466adf6]
- Updated dependencies [5be00c3]
- Updated dependencies [466adf6]
- Updated dependencies [2bee609]
- Updated dependencies [fc7e7f7]
  - @objectstack/spec@13.0.0
  - @objectstack/core@13.0.0

## 12.6.0

### Patch Changes

- Updated dependencies [6cebf22]
- Updated dependencies [21420d9]
  - @objectstack/spec@12.6.0
  - @objectstack/core@12.6.0

## 12.5.0

### Patch Changes

- Updated dependencies [8b3d363]
  - @objectstack/spec@12.5.0
  - @objectstack/core@12.5.0

## 12.4.0

### Patch Changes

- Updated dependencies [60dc3ba]
  - @objectstack/spec@12.4.0
  - @objectstack/core@12.4.0

## 12.3.0

### Patch Changes

- Updated dependencies [e7eceec]
  - @objectstack/spec@12.3.0
  - @objectstack/core@12.3.0

## 12.2.0

### Patch Changes

- Updated dependencies [fce8ff4]
- Updated dependencies [3962023]
- Updated dependencies [2bb193d]
- Updated dependencies [0426d27]
- Updated dependencies [da807f7]
- Updated dependencies [4f5b791]
  - @objectstack/spec@12.2.0
  - @objectstack/core@12.2.0

## 12.1.0

### Patch Changes

- Updated dependencies [93e6d02]
  - @objectstack/spec@12.1.0
  - @objectstack/core@12.1.0

## 12.0.0

### Patch Changes

- Updated dependencies [a8df396]
- Updated dependencies [e695fe0]
- Updated dependencies [7c09621]
- Updated dependencies [7709db4]
- Updated dependencies [2082109]
- Updated dependencies [7c09621]
- Updated dependencies [9860de4]
- Updated dependencies [069c205]
  - @objectstack/spec@12.0.0
  - @objectstack/core@12.0.0

## 11.10.0

### Patch Changes

- Updated dependencies [6a9397e]
- Updated dependencies [c0efe5d]
  - @objectstack/spec@11.10.0
  - @objectstack/core@11.10.0

## 11.9.0

### Patch Changes

- Updated dependencies [d3595d9]
  - @objectstack/spec@11.9.0
  - @objectstack/core@11.9.0

## 11.8.0

### Patch Changes

- @objectstack/spec@11.8.0
- @objectstack/core@11.8.0

## 11.7.0

### Patch Changes

- Updated dependencies [5178906]
  - @objectstack/spec@11.7.0
  - @objectstack/core@11.7.0

## 11.6.0

### Patch Changes

- @objectstack/spec@11.6.0
- @objectstack/core@11.6.0

## 11.5.0

### Patch Changes

- Updated dependencies [6ee4f04]
- Updated dependencies [c1e3a65]
  - @objectstack/spec@11.5.0
  - @objectstack/core@11.5.0

## 11.4.0

### Patch Changes

- Updated dependencies [5821c51]
- Updated dependencies [a0fce3f]
  - @objectstack/spec@11.4.0
  - @objectstack/core@11.4.0

## 11.3.0

### Patch Changes

- Updated dependencies [58e8e31]
- Updated dependencies [b4a5df0]
  - @objectstack/spec@11.3.0
  - @objectstack/core@11.3.0

## 11.2.0

### Patch Changes

- Updated dependencies [d0f4b13]
- Updated dependencies [302bdab]
  - @objectstack/spec@11.2.0
  - @objectstack/core@11.2.0

## 11.1.0

### Patch Changes

- Updated dependencies [ce0b4f6]
- Updated dependencies [9ccfcd6]
- Updated dependencies [ecf193f]
- Updated dependencies [51bec81]
- Updated dependencies [3e593a7]
- Updated dependencies [63d5403]
  - @objectstack/core@11.1.0
  - @objectstack/spec@11.1.0

## 11.0.0

### Patch Changes

- Updated dependencies [ab5718a]
- Updated dependencies [4845c12]
- Updated dependencies [c1a754a]
- Updated dependencies [6fbe91f]
- Updated dependencies [715d667]
- Updated dependencies [5eef4cf]
- Updated dependencies [72759e1]
- Updated dependencies [6c4fbd9]
- Updated dependencies [ef3ed67]
- Updated dependencies [cd51229]
- Updated dependencies [7697a0e]
- Updated dependencies [e7e04f1]
- Updated dependencies [cfd5ac4]
- Updated dependencies [2be5c1f]
- Updated dependencies [ad143ce]
- Updated dependencies [5c4a8c8]
- Updated dependencies [3afaeed]
- Updated dependencies [8801c02]
- Updated dependencies [3d04e06]
- Updated dependencies [4a84c98]
- Updated dependencies [c715d25]
- Updated dependencies [aa33b02]
- Updated dependencies [d980f0d]
- Updated dependencies [a658523]
- Updated dependencies [82ff91c]
- Updated dependencies [638f472]
  - @objectstack/spec@11.0.0
  - @objectstack/core@11.0.0

## 10.3.0

### Patch Changes

- f2063f3: fix(cli): extend native better-sqlite3 → wasm SQLite auto-fallback to the persistent-file / `--artifact` dev path (#2229)

  The native-`better-sqlite3` → wasm SQLite → in-memory step-down previously only
  guarded the zero-config `:memory:` dev branch of `serve`. A normal
  `objectstack dev` run never reaches it — `dev` injects a persistent `file:` DB
  (so AI-authored data survives restarts) and `--artifact` boots resolve sqlite
  through the datasource factory — both of which constructed
  `better-sqlite3` directly with no probe and no fallback. An ABI mismatch (e.g.
  a cached prebuilt binary built for a different Node version) was therefore not
  caught at boot and surfaced later as a runtime `Find operation failed` on the
  first query.

  The probe-by-connect + step-down is now hoisted into a shared
  `resolveSqliteDriver` helper (`@objectstack/service-datasource`) and applied to
  both previously-unguarded sqlite construction sites: the explicit `sqlite` /
  `file:` branch in `serve.ts` and the sqlite branch of the default datasource
  driver factory. better-sqlite3 loads its native addon lazily (first query), so
  the helper forces the load with a `SELECT 1` and, **in dev only**, steps down to
  wasm SQLite (real SQL + on-disk persistence — the same `file:` keeps working)
  then to the in-memory driver as a last resort, emitting the existing
  `⚠ native better-sqlite3 unavailable …` warning. In production the native driver
  is returned unprobed so a load failure surfaces loudly (fail-closed) rather than
  silently degrading to a different engine.

  - @objectstack/spec@10.3.0
  - @objectstack/core@10.3.0

## 10.2.0

### Patch Changes

- Updated dependencies [b496498]
  - @objectstack/spec@10.2.0
  - @objectstack/core@10.2.0

## 10.1.0

### Minor Changes

- 49da36e: feat(datasource): fail-closed credential resolution at connect (ADR-0062 Phase 2, D3)

  `DatasourceConnectionService` now treats a declared `external.credentialsRef` as
  **fail-closed**: the credential must resolve to a cleartext secret (via the
  host's `SecretBinder` over `ICryptoProvider`) _before_ the driver is built. An
  absent secret store, or a ref that cannot be resolved/decrypted (missing
  `sys_secret` row, rotated key, or a throwing resolver), leaves the datasource
  **unconnected with a clear message** — never a silent build-without-secret that
  would connect with no/wrong auth or fail later with a confusing driver error.

  The same policy as connect failures applies: a code-defined `external` datasource
  with `validation.onMismatch: 'fail'` auto-connected at boot fails fast (bricks
  boot); runtime-admin create/update + boot rehydration degrade-with-warning. Code-
  and runtime-origin secrets converge on the one connection path (the same
  `SecretBinder` is threaded through the shared service). New `failed-credentials`
  connect status.

- ac79f16: feat(datasource): auto-connect declared external datasources (ADR-0062 Phase 1, D1/D2/D5)

  A declared external datasource is now connected to a live ObjectQL driver and its
  federated objects are queryable **with zero app code** — no `onEnable` driver
  wiring. Implements ADR-0062 Phase 1.

  - **D1 — one connect path.** New `DatasourceConnectionService` in
    `@objectstack/service-datasource` owns the single "definition → live driver"
    path: build via the injected driver factory → resolve `external.credentialsRef`
    via the `SecretBinder` → connect → `engine.registerDriver` under the datasource
    name → register the datasource def → sync each bound federated object's read
    metadata (DDL-free). Both origins converge on it: the runtime-admin
    `registerPool` now delegates here, and `AppPlugin` auto-connects code-defined
    datasources. Exposed as the `'datasource-connection'` kernel service.
  - **D2 — opt-in-safe gate.** A declared datasource auto-connects only when it is
    `external`, an object **explicitly** binds to it via `object.datasource`, or it
    sets the new `autoConnect: true` flag. A managed datasource that nothing
    explicitly binds (incl. ones referenced only by a `datasourceMapping` rule, e.g.
    `examples/app-crm`'s `:memory:` datasources) stays metadata-only — existing apps
    are byte-for-byte unchanged. See the ADR-0062 D2 implementation note.
  - **D5 — lifecycle, ordering & policy.** Connect happens in `AppPlugin.start()`
    (before the `kernel:ready` validation gate, relying on the kernel's
    init-all-then-start-all ordering). Fail-fast for a declared `external` datasource
    with `validation.onMismatch: 'fail'`; degrade-with-warning otherwise (and always
    for runtime-admin/rehydrate, so a UI action or replica blip never bricks the
    server). Adds a host-injectable `DatasourceConnectPolicy` (open-core default
    allows; a multi-tenant host binds a stricter fail-closed policy for egress
    isolation) consulted before every connect — one connect path, no cloud fork.

  Adds `datasource.autoConnect` to the spec. The legacy `onEnable` +
  `ctx.drivers.register` bridge remains supported as an escape hatch (idempotent vs.
  auto-connect). No behavior change for managed apps.

### Patch Changes

- Updated dependencies [49da36e]
- Updated dependencies [ac79f16]
  - @objectstack/spec@10.1.0
  - @objectstack/core@10.1.0

## 10.0.0

### Patch Changes

- Updated dependencies [d7ff626]
- Updated dependencies [2a1b16b]
- Updated dependencies [e16f2a8]
- Updated dependencies [e411a82]
- Updated dependencies [a581385]
- Updated dependencies [d5f6d29]
- Updated dependencies [220ce5b]
- Updated dependencies [3efe334]
- Updated dependencies [feead7e]
- Updated dependencies [6ca20b3]
- Updated dependencies [5f875fe]
- Updated dependencies [b469950]
  - @objectstack/spec@10.0.0
  - @objectstack/core@10.0.0

## 9.11.0

### Patch Changes

- Updated dependencies [e7f6539]
- Updated dependencies [2365d07]
- Updated dependencies [6595b53]
- Updated dependencies [fa8964d]
- Updated dependencies [36138c7]
- Updated dependencies [a8e4f3b]
- Updated dependencies [4c213c2]
- Updated dependencies [2afb612]
  - @objectstack/spec@9.11.0
  - @objectstack/core@9.11.0

## 9.10.0

### Patch Changes

- Updated dependencies [db02bd5]
- Updated dependencies [641675d]
- Updated dependencies [94e9040]
- Updated dependencies [1f88fd9]
- Updated dependencies [1f88fd9]
  - @objectstack/spec@9.10.0
  - @objectstack/core@9.10.0

## 9.9.1

### Patch Changes

- @objectstack/spec@9.9.1
- @objectstack/core@9.9.1

## 9.9.0

### Patch Changes

- Updated dependencies [84249a4]
- Updated dependencies [11af299]
- Updated dependencies [d5774b5]
- Updated dependencies [134043a]
- Updated dependencies [90108e0]
- Updated dependencies [9afeb2d]
- Updated dependencies [6bec07e]
- Updated dependencies [601cc11]
- Updated dependencies [575448d]
  - @objectstack/spec@9.9.0
  - @objectstack/core@9.9.0

## 9.8.0

### Patch Changes

- Updated dependencies [97c55b3]
- Updated dependencies [1b1f490]
  - @objectstack/spec@9.8.0
  - @objectstack/core@9.8.0

## 9.7.0

### Patch Changes

- @objectstack/spec@9.7.0
- @objectstack/core@9.7.0

## 9.6.0

### Patch Changes

- Updated dependencies [d1e930a]
- Updated dependencies [71578f2]
- Updated dependencies [5e3a301]
- Updated dependencies [5db2742]
  - @objectstack/spec@9.6.0
  - @objectstack/core@9.6.0

## 9.5.1

### Patch Changes

- Updated dependencies [ee72aae]
  - @objectstack/spec@9.5.1
  - @objectstack/core@9.5.1

## 9.5.0

### Patch Changes

- Updated dependencies [d08551c]
- Updated dependencies [707aeed]
- Updated dependencies [7a103d4]
- Updated dependencies [4b01250]
  - @objectstack/spec@9.5.0
  - @objectstack/core@9.5.0

## 9.4.0

### Patch Changes

- Updated dependencies [060467a]
- Updated dependencies [0856476]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
- Updated dependencies [b678d8c]
  - @objectstack/spec@9.4.0
  - @objectstack/core@9.4.0

## 9.3.0

### Patch Changes

- Updated dependencies [1ada658]
- Updated dependencies [3219191]
- Updated dependencies [290f631]
- Updated dependencies [50b7b47]
- Updated dependencies [f15d6f6]
- Updated dependencies [f8684ea]
- Updated dependencies [b4765be]
  - @objectstack/spec@9.3.0
  - @objectstack/core@9.3.0

## 9.2.0

### Patch Changes

- Updated dependencies [2f57b75]
- Updated dependencies [2f57b75]
  - @objectstack/spec@9.2.0
  - @objectstack/core@9.2.0

## 9.1.0

### Patch Changes

- Updated dependencies [b9062c9]
  - @objectstack/spec@9.1.0
  - @objectstack/core@9.1.0

## 9.0.1

### Patch Changes

- Updated dependencies [1817845]
  - @objectstack/spec@9.0.1
  - @objectstack/core@9.0.1

## 9.0.0

### Patch Changes

- Updated dependencies [4c3f693]
- Updated dependencies [0bf39f1]
- Updated dependencies [f533f42]
- Updated dependencies [1c83ee8]
  - @objectstack/spec@9.0.0
  - @objectstack/core@9.0.0

## 8.0.1

### Patch Changes

- @objectstack/spec@8.0.1
- @objectstack/core@8.0.1

## 8.0.0

### Patch Changes

- Updated dependencies [a46c017]
- Updated dependencies [b990b89]
- Updated dependencies [99111ec]
- Updated dependencies [d5a8161]
- Updated dependencies [5cf1f1b]
- Updated dependencies [9ef89d4]
- Updated dependencies [3306d2f]
- Updated dependencies [c262301]
- Updated dependencies [bc44195]
- Updated dependencies [9e2e229]
  - @objectstack/spec@8.0.0
  - @objectstack/core@8.0.0

## 7.9.0

### Patch Changes

- @objectstack/spec@7.9.0
- @objectstack/core@7.9.0

## 7.8.0

### Patch Changes

- Updated dependencies [06f2bbb]
- Updated dependencies [36719db]
- Updated dependencies [424ab26]
  - @objectstack/spec@7.8.0
  - @objectstack/core@7.8.0

## 7.7.0

### Patch Changes

- Updated dependencies [b391955]
- Updated dependencies [f06b64e]
- Updated dependencies [023bf93]
  - @objectstack/spec@7.7.0
  - @objectstack/core@7.7.0

## 7.6.0

### Patch Changes

- bb04824: fix(build): don't bundle lazily-imported optional drivers (fixes build break from #1524).

  After moving optional internal `@objectstack/*` peerDependencies off `peer` (to
  stop the changesets fixed-group major cascade), tsup no longer auto-externalized
  them and began bundling the lazily `await import()`-ed driver packages — pulling
  in their optional native clients (`mysql` / `oracledb` via knex) and failing the
  build. Fix: `service-datasource` externalizes `@objectstack/driver-*` in tsup
  (kept as devDeps for tests); `plugin-dev` moves its framework packages to
  `dependencies` (auto-externalized; it's a dev-only plugin). Full build green.

- 3377e38: fix(release): stop the fixed-group major cascade caused by internal `@objectstack/*` peerDependencies.

  These packages declared workspace peerDependencies on other framework packages
  in the changesets `fixed` group. Inside a fixed group, changesets rewrites those
  peer ranges on every release and treats a peer-range change as breaking → major,
  which cascaded to **all 69 packages → 8.0.0** on _any_ minor changeset. Required
  internal peers are now regular `dependencies`; optional ones move to
  `devDependencies` (kept for in-workspace tests, no longer a published peer edge).
  Releases now bump correctly (patch/minor) instead of a spurious major.

- Updated dependencies [955d4c8]
- Updated dependencies [c4a4cbd]
- Updated dependencies [b046ec2]
- Updated dependencies [2170ad9]
- Updated dependencies [02d6359]
- Updated dependencies [7648242]
- Updated dependencies [8fa1e7f]
- Updated dependencies [55866f5]
- Updated dependencies [60f9c45]
  - @objectstack/spec@7.6.0
  - @objectstack/core@7.6.0

## 7.5.0

### Patch Changes

- @objectstack/spec@7.5.0
- @objectstack/core@7.5.0

## 7.4.1

### Patch Changes

- @objectstack/spec@7.4.1
- @objectstack/core@7.4.1

## 7.4.0

### Minor Changes

- 2faf9f2: External Datasource Federation (ADR-0015) — Phase 2 (service core).

  Adds the federation service contract, the type-compatibility matrix, and a
  new service package that introspects, drafts, and validates federated
  objects:

  - `@objectstack/spec`:
    - `data/type-compat.ts` — dialect-aware SQL↔field-type matrix
      (`canonicalizeSqlType`, `suggestFieldType`, `isCompatible`) for
      postgres/mysql/sqlite/snowflake/bigquery/mongo.
    - `contracts/external-datasource-service.ts` — `IExternalDatasourceService`
      plus `RemoteTable`, `GenerateDraftOpts`, `ObjectDraft`,
      `SchemaValidationResult`/`Report`.
  - `@objectstack/service-external-datasource` (new): implements the service —
    `listRemoteTables`, `generateObjectDraft` (renders a reviewable
    `*.object.ts` with `// REVIEW:` markers), `validateObject`/`validateAll`
    (structured `SchemaDiffEntry` diffs), and `refreshCatalog`. Decoupled from
    the kernel via injected I/O; kernel plugin registers it as the
    `external-datasource` service.

  REST routes and the `os datasource` CLI commands follow in a subsequent
  slice.

### Patch Changes

- Updated dependencies [23c7107]
- Updated dependencies [c72daad]
- Updated dependencies [f115182]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [2faf9f2]
- Updated dependencies [58b450b]
- Updated dependencies [82eb6cf]
- Updated dependencies [13d8653]
- Updated dependencies [ff3d006]
- Updated dependencies [5e831de]
  - @objectstack/spec@7.4.0
  - @objectstack/core@7.4.0
