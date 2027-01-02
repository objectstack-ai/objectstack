# @objectstack/driver-turso

Turso/libSQL driver for ObjectStack — edge-first SQLite with embedded replicas and cloud-only remote mode.

## Architecture

`TursoDriver` implements a **dual-transport architecture**:

- **Local/Replica modes:** Extends `SqlDriver` from `@objectstack/driver-sql`. All CRUD, schema, filtering, aggregation, window functions, introspection, and transactions are **inherited** via Knex + better-sqlite3.
- **Remote mode:** Sends CRUD, bulk writes, `aggregate`, raw `execute`, schema sync and `dropTable` to `RemoteTransport`, which uses the `@libsql/client` SDK directly (HTTP/WebSocket). Ordinary transactions and the other calls listed under [What remote mode refuses](#what-remote-mode-refuses) are refused instead; one save can use a [short transaction](#short-transactions-in-remote-mode).

```
TursoDriver extends SqlDriver (dual transport)
├── Transport: local/replica (via Knex + better-sqlite3)
│   ├── Inherited: find, findOne, create, update, delete, count, upsert
│   ├── Inherited: bulkCreate, bulkUpdate, bulkDelete, updateMany, deleteMany
│   ├── Inherited: syncSchema, dropTable, introspectSchema
│   ├── Inherited: aggregate, distinct, findWithWindowFunctions
│   ├── Inherited: beginTransaction, commit, rollback
│   └── Inherited: applyFilters (MongoDB-style)
├── Transport: remote (via @libsql/client)
│   ├── RemoteTransport: find, findOne, create, update, delete, count, upsert
│   ├── RemoteTransport: bulkCreate, bulkUpdate, bulkDelete, updateMany, deleteMany
│   ├── RemoteTransport: syncSchema, dropTable
│   ├── RemoteTransport: execute (raw SQL)
│   ├── Added: beginShortTransaction, ended by commit or rollback
│   └── Refused, NOT_IMPLEMENTED / 501: beginTransaction, and commit and rollback of any
│       other transaction, setDeferredDdl(true), detectManagedDrift, planMediaColumnMove
├── Override:  name, version, supports (Turso-specific capabilities)
├── Override:  connect / disconnect (transport-aware lifecycle)
├── Added:     transportMode ('local' | 'replica' | 'remote')
├── Added:     sync() — Embedded replica sync via @libsql/client
└── Added:     TursoDriverConfig (url, authToken, syncUrl, mode, client)
```

## Installation

```bash
pnpm add @objectstack/driver-turso
```

### Dependencies by Mode

The `driver-turso` package has different dependency requirements based on the connection mode:

| Mode | Required Dependencies | Notes |
|:---|:---|:---|
| **Remote** | `@libsql/client` only | ✅ Vercel/Edge compatible — no native dependencies |
| **Local** | `@libsql/client` + `better-sqlite3` | Requires `better-sqlite3` for local SQLite access |
| **Replica** | `@libsql/client` + `better-sqlite3` | Requires `better-sqlite3` for local SQLite + sync |

**For Vercel/Edge deployments (remote mode only):**
```bash
pnpm add @objectstack/driver-turso
# better-sqlite3 is NOT required
```

**For local/replica modes:**
```bash
pnpm add @objectstack/driver-turso better-sqlite3
```

The `better-sqlite3` package is an **optional peer dependency**. If you're only using remote mode (e.g., on Vercel), you don't need to install it. npm/pnpm will show a warning that can be safely ignored.

## Connection Modes

### Local File (Embedded SQLite)

```typescript
import { TursoDriver } from '@objectstack/driver-turso';

const driver = new TursoDriver({
  url: 'file:./data/app.db',
});
await driver.connect();
```

### In-Memory (Testing)

```typescript
const driver = new TursoDriver({
  url: ':memory:',
});
await driver.connect();
```

### Embedded Replica (Hybrid)

Local SQLite file + automatic sync from Turso cloud:

```typescript
const driver = new TursoDriver({
  url: 'file:./data/replica.db',
  syncUrl: 'libsql://my-db-orgname.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN,
  sync: {
    intervalSeconds: 60, // sync every 60 seconds
    onConnect: true,     // sync on initial connect
  },
});
await driver.connect();

// Manual sync
await driver.sync();
```

### Remote (Cloud-Only)

Pure remote queries via `@libsql/client` — no local SQLite needed.
Ideal for Vercel, Cloudflare Workers, and other serverless/edge runtimes:

```typescript
const driver = new TursoDriver({
  url: 'libsql://my-db-orgname.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN,
});
await driver.connect();

// The CRUD methods are the same as in local mode; some calls are refused (below)
const users = await driver.find('users', { where: { active: true } });
```

`create()`, `update()` and `upsert()` send the write and the read of the stored
row as one libSQL `write` batch: one round trip and one transaction. A `client`
you pass in therefore has to serve `batch()` as well as `execute()`, which every
`@libsql/client` client does.

`bulkCreate()` sends all its rows that way, in one batch: the rows are stored
together or not at all, and come back in the order given. A batch of more than
500 rows, or of more than 4 MB of row data, is sent as several, because a libSQL
server refuses an answer above 10 MB by default and the stored rows are the
answer. Each of those is still stored whole or not at all, but the batch as a
whole is not: when a later one is refused, the rows of the ones before it stay.
Send at most 500 rows and 4 MB per call where that matters. Each record number
the driver issues is a round trip of its own, before the batch.

#### What remote mode refuses

Each call below is refused in remote mode with `code: 'NOT_IMPLEMENTED'` and
`status: 501`: the call is valid, and the remote transport does not have the
capability. The check runs before the call reads or writes anything. Every other
public `SqlDriver` method is answered in remote mode; the section after the
table lists the ones that answer differently from local mode.

| Operation | Refused call | Use instead |
|:---|:---|:---|
| Transactions | `beginTransaction()`. With a handle that is not one of this driver's [short transactions](#short-transactions-in-remote-mode): `commit()`, `rollback()` (and their deprecated aliases `commitTransaction()` and `rollbackTransaction()`), and `options.transaction` passed to any `RemoteTransport` method in the tree above, to `aggregate()` or to `syncSchemasBatch()` | For one save with all its data at hand, a short transaction. Otherwise the local or embedded-replica transport, which run Knex transactions and honour `options.transaction` |
| Deferring schema DDL | `setDeferredDdl(true)`, which `os migrate plan` calls. `setDeferredDdl(false)` is accepted | Run the command against a local SQLite copy of the database (a `file:` URL) |
| Schema drift detection | `detectManagedDrift()` | `os migrate plan` against a local SQLite copy of the database (a `file:` URL) |
| Planning the ADR-0104 media column move | `planMediaColumnMove()`, the column step of `os migrate files-to-references` | The local or embedded-replica transport, which plan it |
| Applying drift entries | `applyMigrationEntries()`, with or without entries | An ordinary boot against the datasource (`os serve` / `os start`) performs the additive schema sync |
| Schema introspection | `introspectSchema()`, which the datasource connection test and the federation validation sweep call | A datasource pointed at a local SQLite copy of the database (a `file:` URL) or at an embedded replica |
| Window-function reads | `findWithWindowFunctions()` | The local or embedded-replica transport, or the window statement sent through `execute()` |
| Query plans | `explain()`, `analyzeQuery()` | The same query against the local or embedded-replica transport |
| Shard rotation (ADR-0057) | `rotateShards()` | The local or embedded-replica transport. In remote mode the lifecycle service enforces the same window with an age-based reap (see below) |
| The Knex instance | `getKnex()`: remote mode builds Knex with no connection | `execute()`, or the libSQL client from `getLibsqlClient()` |
| Tenant-scoped distinct values | `distinct()` with `options.tenantId` on an object that has a tenant column | The same call without `tenantId`, or the local or embedded-replica transport |

- **Transactions.** Remote mode declares `supports.transactionsUnsupported: true`.
  When the remote driver is the engine's default datasource, `engine.transaction()`
  reads that and does not call `beginTransaction()`: it runs the callback with
  no transaction and logs a warning once per datasource, or, called with
  `require: true`, throws `TransactionUnsupportedError` before the callback runs.
  With [`shortTransactions: true`](#saves-of-an-app) three kinds of save run in a
  short transaction instead.
- **Aggregation.** `aggregate()` called on the driver directly also refuses,
  with the same code, a `groupBy` entry that has a `dateGranularity`, and an
  `aggregations` entry with a non-empty `filter`. `engine.aggregate()` never
  sends either one to this driver: it fetches the rows and computes both in
  memory. The local transport also refuses a per-aggregation `filter`.

#### Short transactions in remote mode

`beginShortTransaction()` opens one write transaction on the remote database for
one save: a document with its lines, its stock and its totals is stored whole or
not at all.

```typescript
const unit = await driver.beginShortTransaction({ maxWaitMs: 3000 });
try {
  await driver.create('orders', order, { transaction: unit });
  await driver.bulkCreate('order_lines', lines, { transaction: unit });
  await driver.commit(unit);
} catch (error) {
  await driver.rollback(unit);
  throw error;
}
```

A libSQL database has one write lock. A short transaction holds it from its
first statement to its end, and every other write of every process waits
meanwhile. That is why `beginTransaction()` stays refused, and why
`engine.transaction()` does not use this door: collect the data first, and ⛔ never
wait for a person or another service inside.

##### Saves of an app

`new TursoDriver({ url, authToken, shortTransactions: true })` lets the engine
open one by itself, for `POST /batch`, for `POST /data/:object/batch` with
`options.atomic`, and for `ctx.api.transaction()` in an action, hook or job. It is
off by default: those batches are then refused with 501, and
`ctx.api.transaction()` runs without a transaction. Everything else, such as
sign-in, publishing an app or a plugin that calls `engine.transaction()`, stays as
described above, and so do `updateMany` and `deleteMany` with `options.atomic`.
A save waits at most 8 seconds for its turn. The option also bounds how many
other writes wait at the database at once, so that reads still get through.

With the option on, the driver declares `supports.lockRowsInShortTransaction`, and a
read with `lockRows` is answered inside an open short transaction: no other writer
changes anything from its first statement to its end. Outside one it is refused with
501. So is one in the `before*` hook of a record saved alone, also when the hook calls
`ctx.api.transaction()` itself, because that transaction ends before the record is
written. Measured on `sqld` 0.24.32; that Turso Cloud does the same is inferred.

`onShortTransaction: (reading) => …` is called when one has ended, for the host's log:
`waitedMs` for the database's first answer, `heldMs` from there until the driver ended
it, while every other write waited, the number of `requests`, and the `outcome`:
`committed`, `rolled-back`, or the `reason` from the table below for which it ended
before its caller was done.

- **Limits.** The transaction ends by itself 5 seconds after its first answer;
  `maxHoldMs` can shorten that. One that held the lock for more than a second is
  named in the log. `maxWaitMs` refuses the caller when the lock was not free in
  that time; without it there is no limit.
- **The same read once.** A read that the same short transaction has already
  made is answered from memory: it holds the write lock, so only its own writes
  can change the rows, and a write forgets what it may have changed. The reads it
  forgets are asked again in the request of that write, up to a limit, so a save
  that reads its parent record around every line does not wait for each read. In a
  database with a trigger, a view, a virtual table, a foreign key or an
  `AUTOINCREMENT` column a write forgets everything, and nothing is asked again.
  A read that depends on the clock or on a random number is always sent.
- **One at a time.** The short transactions of one driver take turns before they
  reach the database. Ten may wait; one more is refused at once with `wait`.
- **What runs in it.** Every read and write of rows, record numbers included.
  `execute()` takes `SELECT`, `INSERT`, `UPDATE`, `DELETE`, `REPLACE`, `WITH` and
  `VALUES`. Schema calls and any other raw statement are refused, and the
  transaction goes on. `bulkCreate()` and `bulkUpdate()` keep all their rows or
  none.
- **A refused statement** (a unique value that is taken, a missing column) leaves
  nothing behind, and the transaction goes on. `unit.transaction(async (part) => …)`
  runs a part of its own: undone when the function throws, kept when it does not.
  Undoing it takes no other write along: what other code asks for meanwhile waits
  until the part has ended, or has sent nothing for a second. A part undone over
  a write it let in that way costs the whole: `commit()` is refused, and nothing is
  stored.
- **A lost connection, or a transaction that the database ended,** ends it. Every
  later call is refused, and nothing is stored.

A refusal of the transaction itself is a `RemoteUnitError`. Its `reason` says what happened:

| `reason` | `code` / `status` | Stored |
|:---|:---|:---|
| `cap`: it held the lock for too long | `ERR_TRANSACTION_TIME_LIMIT` / 409 | Nothing |
| `wait`: the lock was not free within `maxWaitMs`, or ten already waited | `ERR_TRANSACTION_BUSY` / 409 | Nothing |
| `ended`: it is over, the database ended it, or undoing a part took another write along | `ERR_TRANSACTION_ENDED` / 409 | Nothing, unless the message says that it was committed |
| `transport`: a request failed, and no answer shows that it is still open | `ERR_TRANSACTION_ENDED` / 409 | Nothing |
| `not-in-a-unit`: this call cannot run in it | `INVALID_QUERY` / 400 | The transaction goes on |
| `commit-unknown`: the answer to `COMMIT` was lost, and the database could not be asked either | `ERR_TRANSACTION_OUTCOME_UNKNOWN` / 500 | ⚠️ Not known. Look for the records before you save them again |
| `key-reused`: a save with other content is stored under the caller's key | `ERR_IDEMPOTENCY_KEY_REUSED` / 422 | Nothing |

`rollback()` after an unknown `COMMIT` throws the same error again.

##### Receipts

With `shortTransactions: true` every short transaction stores a row in
`sys_write_receipt` together with the save. When the answer to `COMMIT` is lost,
the driver asks that row for at most 15 seconds and `commit()` tells the truth:
it resolves when the save is stored, and throws `ERR_TRANSACTION_ENDED` when it is
not. The next short transaction of the process begins after that.

`beginShortTransaction({ receipt: { id, fingerprint, records } })` stores one save
per `id`. It throws, as a rule before anything runs, when that save is stored already: a
`SaveAlreadyStoredError` with the records of the first one, or
`ERR_IDEMPOTENCY_KEY_REUSED` when `fingerprint` differs.

The table belongs to the platform objects and is made by the schema sync. While it
is missing, `supports.shortTransactions` is not set, and an error is logged. Rows
are deleted after 7 days. A receipt costs no extra request; one with the caller's
own `id` costs one.

Over HTTP the `id` comes from the `Idempotency-Key` header of `POST /batch` and of
`POST /data/:object/batch` with `options.atomic`. Discovery reports it as
`capabilities.idempotentBatch`.

#### Changing a number by an amount in remote mode

`incrementById()`, and `engine.update()` with `increment`, work in remote mode:
the amount, the bounds and the write are one statement on the remote database,
and no stock is sold twice, with one server process or several. Remote mode has
no ordinary transaction to lock the row in, so the engine has the statement compare the
number with the one it judged. A caller whose number another writer moved in
between gets `409 CONCURRENT_UPDATE` with nothing written, and repeating the
call helps. To make that rare, calls with `increment` on the same record in one
server process wait for each other first, each at most 10 seconds. Other server
processes, and writes without `increment`, are not waited for. A system log
object written inside a transaction of another datasource does not wait either.

#### Record numbers in remote mode

An `autonumber` field a row leaves empty (`undefined`, `null` or `''`) is
filled in remote mode as it is in local and embedded-replica mode: `create()`,
`bulkCreate()` and `upsert()` issue the next value from the persistent
`_objectstack_sequences` counter, rendered with the field's `autonumberFormat`
(or `format`) and scoped per organization, per date token and per `{field}`
token exactly as `SqlDriver` scopes it. The counter moves in one statement over
the connection (`UPDATE … RETURNING`; on a cold counter, a bootstrap from the
table's highest existing value followed by `INSERT … ON CONFLICT DO UPDATE …
RETURNING`), so two processes writing to one database never draw the same
number. A row that already carries a value keeps it (a seed replay or an
import); an `upsert()` that merges into an existing row keeps the number
already in the row. A `_objectstack_sequences` table in the legacy shape
(created by a local-mode driver older than the `key_hash` column) is refused
with `code: 'DATABASE_ERROR'` / `status: 500` and the remedy in the message;
remote mode does not migrate it.

When the counter is behind the numbers in the table (rows were imported with
numbers of their own), the insert is refused, the counter is set from the table,
and the row is sent again with a new number. `bulkCreate()` does the same for
the whole batch. The refused batch stored nothing, so no row is stored twice.

Answered in remote mode, differently from local mode:

- **`distinct()`** runs a `SELECT DISTINCT` on the remote database and answers
  the values local mode answers for the same rows: the same filter, the same
  presentation (a declared boolean reads back as `true` / `false`), and an
  unknown column refused with `INVALID_FIELD` / 400. A tenant-scoped call is
  refused (table above), because no remote read applies the tenant scope.
- **`reclaimSpace()`** reads `PRAGMA freelist_count` from the remote database
  and, when there are free pages, runs the statement local mode issues,
  `PRAGMA incremental_vacuum`, to completion there (through the client's
  `executeMultiple()`). It returns free pages only on a database whose
  `auto_vacuum` mode is `INCREMENTAL`: local mode sets that mode when it
  connects, and remote mode does not. A server that refuses either statement
  answers `DATABASE_ERROR` / 500.
- **`supportsRotation`** is `false`. The lifecycle service reads it, and for an
  object that declares `lifecycle.storage.strategy: 'rotation'` it then takes the
  path it has for a driver that cannot shard: an age-based reap bounded by the
  same `shards` × `unit` window, instead of rotating shard tables.
- **`setFileColumnsMovedResolver()`** returns `false` ("not taken"). Remote
  mode writes media columns in the JSON encoding and never asks the resolver.
- **`getSchemaSyncStats()`** answers `{ created: 0, existing: 0 }`, which the
  `IDataDriver` contract reads as "cannot say": remote schema sync does not
  count the tables it creates.

### Storage checks after a remote schema sync

After a remote schema sync the driver checks how the stored dates, times, json and
booleans are spelled, so that filters on those columns can use an index. The checks read
each table whole, and the sync waits for them. `storageChecksDelayMs: 15_000` runs them
that long after the sync has answered instead, for a host whose first visitor waits for
the sync. Answers are the same before and after them.

### Auto-Detection

Transport mode is automatically detected from the URL:

| URL Pattern | Mode | Engine |
|:---|:---|:---|
| `file:./data/app.db` | `local` | Knex + better-sqlite3 |
| `:memory:` | `local` | Knex + better-sqlite3 |
| `file:...` + `syncUrl` | `replica` | Knex + @libsql/client sync |
| `libsql://...` | `remote` | @libsql/client only |
| `https://...` | `remote` | @libsql/client only |

`http://`, `wss://` and `ws://` are remote too. A scheme matches in any letter
case, as it does in `@libsql/client`: `LIBSQL://...` is remote and `FILE:...` is
a local file. A path to a local database file needs the `file:` prefix. A bare
path such as `./data/app.db` is not a url, and `@libsql/client` refuses it too.

An embedded replica is a local **file** kept in sync with a remote. The local and
replica modes run every read and write through the local SQLite engine, which
can open only a `file:` url or `:memory:`, and a replica needs a file for the
sync to land in. The constructor therefore refuses (`VALIDATION_ERROR` / 400):

- in a local or replica mode (auto-detected, with or without `syncUrl`, or
  forced), a `url` that is none of `file:`, `:memory:` or a remote url, such as
  a bare path or an unsupported scheme. The fix for a local database file is
  `url: 'file:./data/app.db'`;
- a remote url (`libsql://`, `https://`, `http://`, `wss://`, `ws://`, in any
  letter case) beside `syncUrl`, or under a forced `mode: 'local'` / `'replica'`;
- a replica on an in-memory url (`:memory:`, `file::memory:`). That covers a
  replica auto-detected from a `:memory:` or `file:` url beside `syncUrl`, and
  one forced with `mode: 'replica'`.

In each case the engine would otherwise run on a private in-memory database
whose writes read back and then vanish on restart, and `@libsql/client` builds
no embedded replica for a remote url anyway. For a remote database, drop
`syncUrl` and any forced `mode`. For an embedded replica, use
`url: 'file:./data/replica.db'` beside `syncUrl`. A forced `mode: 'remote'` runs
no local engine, so its url is not judged here: `@libsql/client` refuses a
url it cannot open when the driver connects.

The constructor also refuses (`VALIDATION_ERROR` / 400) four sync settings
that nothing would honour, each with the message `@objectstack/spec`'s
`TursoConfigSchema` gives at authoring:

- `syncUrl` under a forced `mode: 'remote'`, where the remote client never
  receives it. For a remote database, drop `syncUrl` (and `sync`);
- `sync` with no `syncUrl` (or an empty one), in any mode, where nothing reads
  it. Set `syncUrl`, or remove `sync`;
- a forced `mode: 'replica'` with no `syncUrl` (or an empty one), which would
  never sync and would run as a plain local database. Name the remote in
  `syncUrl` beside the `file:` url, or drop `mode` for a local database;
- a forced `mode: 'local'` beside a non-empty `syncUrl`, which would still be
  synced with that remote as an embedded replica, so the declared local mode
  would be ignored. Drop `mode` for an embedded replica, or drop `syncUrl` (and
  `sync`) for a plain local database.

It refuses (`VALIDATION_ERROR` / 400) any `encryptionKey`, in every mode, in
the same message the spec contract gives at authoring: the key was removed in
18 because it never encrypted anything. A local or replica file is read and
written through better-sqlite3, which has no encryption codec, and the driver
never handed the key to a remote database. Delete the key; put a local file on
an encrypted disk or volume if it must be encrypted at rest, or use a remote
Turso database, whose storage encryption the server configures.

You can also force a specific mode:

```typescript
const driver = new TursoDriver({
  url: 'libsql://my-db.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN,
  mode: 'remote', // Force remote mode
});
```

### Custom Client

Pass a pre-configured `@libsql/client` instance for advanced use cases
(custom caching, connection pooling, testing):

```typescript
import { createClient } from '@libsql/client';

const client = createClient({
  url: 'libsql://my-db.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const driver = new TursoDriver({
  url: 'libsql://my-db.turso.io',
  client, // Inject pre-configured client
});
await driver.connect();
```

In **remote** mode a pre-configured client may not be combined with a non-zero
`timeout`: the driver installs that window as the `fetch` it hands
`@libsql/client` while creating the client, so it has no way to apply it to one
you built yourself, and the constructor refuses the pair
(`VALIDATION_ERROR` / 400) instead of accepting a bound it cannot deliver. Build
the bound into your own client if you need both:

```typescript
const client = createClient({
  url: 'libsql://my-db.turso.io',
  authToken: process.env.TURSO_AUTH_TOKEN,
  fetch: (input: RequestInfo | URL, init?: RequestInit) =>
    fetch(input, { ...init, signal: AbortSignal.timeout(30_000) }),
});
```

Replica mode is unaffected — `sync()`, the one remote operation on that arm, is
bounded by `timeout` whatever client is in use.

In **remote** mode, create the client with `intMode: 'bigint'` when a table's
integers may pass 2^53, as snowflake ids do. `intMode` is fixed when a client is
created, and on the default a read that meets such an integer fails. The driver
sets it on the client it creates. Either way the driver answers a JavaScript
number, or a string of the digits past 2^53, never a `bigint`.

## Multi-Tenant Routing

**Not shipped by this package.** Database-per-tenant routing on top of
`TursoDriver` is a cloud product capability and lives in the closed
`objectstack-ai/cloud` repository (objectstack#4645 decision 2). This package
ships the driver; a router that maps a tenant to a `TursoDriver` instance is
layered above it and is not part of the open Apache-2.0 surface.

## Configuration

```typescript
interface TursoDriverConfig {
  /**
   * Database URL.
   * - file:./data/local.db → local mode
   * - :memory: → local mode (ephemeral)
   * - libsql://my-db.turso.io → remote mode
   * - https://my-db.turso.io → remote mode
   * Schemes match in any letter case. In a local or replica mode any other
   * url (a bare path, an unsupported scheme) is refused at construction
   * (VALIDATION_ERROR / 400): spell a local file as file:./data/app.db.
   */
  url: string;

  /** JWT auth token for the remote Turso database */
  authToken?: string;

  /**
   * Maximum concurrent requests to the remote database.
   * Effective in replica and remote modes.
   * Default: 20
   */
  concurrency?: number;

  /** Remote sync URL for embedded replica mode (libsql:// or https://); the replica is the local file: named by `url` */
  syncUrl?: string;

  /** Sync configuration (requires syncUrl) */
  sync?: {
    intervalSeconds?: number; // Default: 60
    onConnect?: boolean;      // Default: true
  };

  /**
   * Operation timeout in milliseconds for remote operations.
   * Effective in replica and remote modes; 0 or unset = no bound.
   * - Remote mode over HTTP (libsql:// / https:// / http://): every request the
   *   client makes is aborted once the window elapses, and the operation fails
   *   as TIMEOUT / 504 instead of hanging — when THIS driver creates the
   *   client. Two remote compositions cannot carry the window, and both are
   *   REFUSED at construction (VALIDATION_ERROR / 400) rather than accepted and
   *   never delivered:
   *   - a wss:// or ws:// URL, which uses the WebSocket transport and has no
   *     such seam: drop the key, or use a libsql:// / https:// URL;
   *   - a pre-configured `client`, which arrives with its transport already
   *     built: drop `client`, or drop `timeout` and build the bound into that
   *     client yourself.
   * - Replica mode: bounds sync(), the one remote operation on that arm. A
   *   sync still running when the window closes rejects with the same
   *   envelope; the native binding's own sync is not cancelled, only no longer
   *   awaited.
   * Not the libSQL busy timeout (`Config.timeout`), which is a local-file
   * lock-contention setting that remote clients ignore.
   */
  timeout?: number;

  /**
   * Force a specific transport mode.
   * If not set, mode is auto-detected from the URL.
   */
  mode?: 'local' | 'replica' | 'remote';

  /**
   * Pre-configured @libsql/client instance.
   * Useful for custom caching, connection pooling, or testing.
   * In REMOTE mode it may not be combined with a non-zero `timeout` — the
   * constructor refuses that pair (VALIDATION_ERROR / 400), because the window
   * is installed while creating the client and a client the driver did not
   * create cannot carry it. Replica mode is unaffected: sync() is bounded
   * whatever client is in use.
   * In remote mode, create it with `intMode: 'bigint'` when integers may pass
   * 2^53: on the default, a read that meets one fails.
   */
  client?: Client;

  /**
   * Who owns the tables. On 'external' or 'validate-only' the driver runs no
   * schema change in any mode, and refuses a call that asks for one
   * (EXTERNAL_SCHEMA_MODE_VIOLATION / 403).
   * Default: 'managed'
   */
  schemaMode?: 'managed' | 'external' | 'validate-only';
}
```

## Capabilities

The capabilities TursoDriver declares are its `supports` getter, and it
declares only the flags the engine acts on: everything `SqlDriver` declares,
plus `batchSchemaSync: true`. Remote mode also declares
`transactionsUnsupported: true`, `aggregationFilter: false`, `lockRows: false`
and no native date bucketing (`queryDateGranularity: {}`). Remote and
embedded-replica mode declare `skipLockedRows: false`. It declares nothing about
the SQLite features in the table below. That table records what each mode was
measured to do; the engine does not read it.

| Feature | Local and embedded replica | Remote |
|:---|:---:|:---:|
| FTS5, JSON1 and common table expressions, through `execute()` | ✅ | ✅ |
| Declared indexes (`indexes`, and a field's `unique`) | ✅ | ✅ |
| Savepoints inside a transaction | ✅ (Knex transactions) | ✅ in a short transaction (`handle.transaction()`) |
| Raw `SAVEPOINT` statements through `execute()` | ✅ | ✅ through a `file:` client; not measured against a server |
| Window functions | ✅ (`findWithWindowFunctions()`, or `execute()`) | Through `execute()` only |
| Schema introspection (`introspectSchema()`) | ✅ | ❌ (refused) |
| Embedded replica sync | ✅ (replica) | — |
| No native module (serverless / edge) | — | ✅ |

The remote column was measured through a libSQL `file:` client, which runs
the same SQLite engine as a Turso server but not its network protocol.

## Plugin Registration

```typescript
import tursoPlugin from '@objectstack/driver-turso';

// Via plugin system
await kernel.enablePlugin(tursoPlugin, {
  url: 'file:./data/app.db',
});
```

## Testing

```bash
pnpm test        # Run all tests
```

Tests run against in-memory SQLite (`:memory:`) — no external services required.

## License

Apache-2.0. See [LICENSING.md](../../../LICENSING.md).
