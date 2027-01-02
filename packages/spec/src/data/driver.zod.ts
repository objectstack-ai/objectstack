// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import { z } from 'zod';
import { QuerySchema, DateGranularity } from '../data/query.zod';
import { IsolationLevelEnum } from '../shared/enums.zod';
import { retiredKey } from '../shared/retired-key';
import { FIXED_READ_LEAF_NAMES } from './fixed-read-leaf';

/**
 * Common Driver Options
 * Passed to most driver methods to control behavior (transactions, timeouts, etc.)
 *
 * A closed contract at the engine → driver hop: the ObjectQL engine hands a
 * driver the keys declared here and nothing else (retired tombstones aside),
 * whatever else rode in the caller's engine option bag. A key a driver needs is
 * declared here first.
 */
import { lazySchema } from '../shared/lazy-schema';
export const DriverOptionsSchema = lazySchema(() => z.object({
  /**
   * Transaction handle/identifier.
   * If provided, the operation must run within this transaction.
   */
  transaction: z.unknown().optional().describe('Transaction handle'),

  /**
   * Operation timeout in milliseconds.
   *
   * Renamed from `timeout` (#14478): the unit lived only in the description.
   * Tombstoned rather than deleted because this shape is not `.strict()` — a
   * plain deletion would strip the old key in silence.
   */
  timeoutMs: z.number().optional().describe('Operation timeout in milliseconds'),
  timeout: retiredKey(
    '`DriverOptions.timeout` was removed in @objectstack/spec 17 — its unit (milliseconds) ' +
    'lived only in the description. Rename the key to `timeoutMs`; the value (milliseconds) is unchanged.',
  ),

  /**
   * Whether to bypass cache and force a fresh read.
   */
  skipCache: z.boolean().optional().describe('Bypass cache'),

  /**
   * Distributed Tracing Context.
   * Used for passing OpenTelemetry span context or request IDs for observability.
   */
  traceContext: z.record(z.string(), z.string()).optional().describe('OpenTelemetry context or request ID'),

  /**
   * Tenant Identifier.
   * For multi-tenant databases (row-level security or schema-per-tenant).
   */
  tenantId: z.string().optional().describe('Tenant Isolation identifier'),

  /**
   * [ADR-0105 D2 / #3623] Tenant access SET for union-scoped postures.
   *
   * Under the `group` tenancy posture a caller's read reach is every
   * organization they hold a membership in (`organization_id IN (...)`), not
   * just the active one. The engine threads `ExecutionContext.accessible_org_ids`
   * here so the driver's NATIVE tenant scoping widens to the same union the
   * Layer 0 authorization wall enforces — otherwise the driver's
   * `organization_id = tenantId` equality ANDs under the union and collapses
   * group reads back to active-org reach.
   *
   * Semantics for drivers that implement native scoping:
   * - non-empty array → scope reads/updates/deletes/aggregates with `IN`,
   *   and nothing else — no NULL arm, exactly as the equality path
   *   (ADR-0131 D8);
   * - absent or empty → fall back to `tenantId` equality (fail toward
   *   isolation, never toward exposure);
   * - insert-side tenant injection ALWAYS uses `tenantId` (the active
   *   organization is the write target — ADR-0105 D5).
   */
  tenantIds: z.array(z.string()).optional().describe('Union tenant access set (group posture): native read scoping widens to organization_id IN (...); inserts still stamp from tenantId'),

  /**
   * Business reference timezone (IANA name, e.g. `Asia/Shanghai`) for the
   * request, threaded from `ExecutionContext.timezone` (ADR-0053). Drivers that
   * generate date-dependent values — notably `autonumber` date tokens
   * (`{YYYYMMDD}`) — resolve the calendar day in this zone, falling back to UTC.
   */
  timezone: z.string().optional().describe('Business reference timezone (IANA) for date-dependent generation, e.g. autonumber date tokens'),

  /**
   * Preserve a caller-supplied `updated_at` on the UPDATE path instead of
   * force-advancing it to `now` (#3493). Threaded from
   * `ExecutionContext.preserveAudit` — set only for an opt-in "historical" data
   * import that reinstates the original timeline. When true AND the row carries
   * an explicit `updated_at`, the driver keeps it; otherwise it stamps `now` as
   * usual. A normal update leaves this unset, so `updated_at` always advances.
   */
  preserveAudit: z.boolean().optional().describe('Historical import: keep a supplied updated_at instead of force-stamping now (from ExecutionContext.preserveAudit)'),

  /**
   * Silence the tenant-audit warning a driver emits when it writes to a
   * tenant-scoped object without a `tenantId` — the write is deliberately
   * global, not an isolation bug.
   *
   * This key was live long before it was declared (#4311): `SqlDriver` reads it
   * (`bypassTenantAudit === true` → skip the warning) and its own warning text
   * tells callers to set it, the ObjectQL engine sets it for system-context
   * calls, and `service-settings` / `service-datasource` pass it on every
   * global-scope write. Only the schema never heard of it, so every driver read
   * went through an `as any` and every caller through an untyped options object.
   * Nothing type-checked either side, so the gap stayed invisible.
   *
   * A driver MAY warn on a tenant-scoped write that carries neither `tenantId`
   * nor this flag; it MUST NOT change what the write does. Suppressing an audit
   * warning is not a permission — it does not widen, narrow, or re-target the
   * rows a write touches.
   */
  bypassTenantAudit: z.boolean().optional().describe('Suppress the driver tenant-audit warning for a deliberately global write on a tenant-scoped object (diagnostics only — never changes what the write touches)'),

  /**
   * Lock the rows a read returns against concurrent writers until the
   * `transaction` it runs in ends (SQL `SELECT … FOR UPDATE`; on PostgreSQL
   * `FOR NO KEY UPDATE`, which lets a foreign key check through).
   *
   * A request on the rows a read returns (`find()`, `findOne()`), and only
   * with `transaction` set: a read outside a transaction has nothing to hold
   * the lock to. A driver honours it only when it declares
   * `DriverCapabilities.lockRows`. The engine never answers a request it
   * cannot honour as if the rows were locked: no query takes the key (a caller
   * asks through a read's trailing options, `ReadLockOptions`), and a bag that
   * carries it to the engine -> driver hop where it cannot hold is refused
   * there, before any driver runs:
   * `NOT_IMPLEMENTED` (501) when the object's driver lacks the bit or the
   * object is on a datasource no engine transaction covers,
   * `PRECONDITION_REQUIRED` (428) when no transaction reaches that driver.
   * A driver without row locks may declare
   * `DriverCapabilities.lockRowsInShortTransaction` instead: the request is then
   * kept inside an open short transaction and refused (501) anywhere else.
   *
   * The engine sends it for a caller's held read, and on its own account for
   * the rows of some writes: `DriverCapabilities.lockRows` lists them. One
   * such is a predicate delete whose target is referenced by delete-family
   * lookups: it reads the matched ids, walks the cascade, then deletes those
   * rows by id. Under the lock a concurrent writer cannot move a matched row
   * out of the caller's predicate between that read and the delete and still
   * see the row deleted, so a guard such as "delete only if still pending"
   * holds for the whole unit of work.
   */
  lockRows: z.boolean().optional().describe('find() inside a transaction: lock the returned rows against concurrent writers until the transaction ends (a SQL row lock); honoured only by a driver declaring supports.lockRows'),

  /**
   * With `lockRows`: do not wait for a row another transaction holds. Leave it
   * out of the answer, and lock and return the rest (a
   * SQL row lock with `SKIP LOCKED`).
   *
   * It changes only what a locked read does when it meets a held row, so it is
   * a request beside `lockRows` and never without it, and it needs the
   * `transaction` that `lockRows` needs. A driver honours it only when it
   * declares `DriverCapabilities.skipLockedRows`. A request that cannot be kept
   * is refused, never answered by waiting: `NOT_IMPLEMENTED` (501) when the
   * database or the server behind the driver cannot skip a row,
   * `PRECONDITION_REQUIRED` (428) without `lockRows` or without a transaction.
   *
   * For code that calls a driver's `find()` itself. The engine takes the key on
   * no verb and refuses it before any driver runs, `NOT_IMPLEMENTED` (501),
   * whatever the driver declares: its own writes read their rows under a lock,
   * and a held row left out there would pass for a row that is gone.
   *
   * How to read the answer. A held row is missing, and nothing says so. Ask for
   * rows by id and compare: an id that did not come back is held, or is gone,
   * or no longer matches the rest of `where`, and a plain read tells which. Ask
   * without a `limit`: a limited read fills up with other rows past the held
   * ones.
   *
   * It skips ROW locks. A lock on the whole table (a schema change) is still
   * waited for.
   */
  skipLockedRows: z.boolean().optional().describe('With lockRows: leave out a row another transaction holds instead of waiting for it (a SQL row lock with SKIP LOCKED); refused without lockRows, and honoured only by a driver declaring supports.skipLockedRows'),
}));

/**
 * Shared builder for the 31 capability-bit tombstones below (#4634).
 *
 * Kept per-key so each prescription can name the mechanism that ACTUALLY
 * decides the behaviour — a prescription naming the wrong mechanism is worse
 * than none (the #4001 lesson, restated by the datasource `capabilities`
 * tombstones in `datasource.zod.ts`). No `os migrate meta` line on any of
 * them: a driver is CODE, never stack metadata, so there is no source for the
 * conversion chain to rewrite (the #4484 `findStream` precedent) — the D3
 * record is the semantic migration `driver-capabilities-inert-bits-removed`.
 */
const capRemoved = (key: string, mechanism: string) =>
  `\`DriverCapabilities.${key}\` was removed in @objectstack/spec 17.0.0 (ADR-0049 ` +
  `enforce-or-remove) — no code in any repository ever read it, so its value never changed ` +
  `which code path ran. ${mechanism} Delete the key.`;

/**
 * Driver Capabilities Schema
 *
 * Feature flags a driver ADVERTISES so the ObjectQL engine can pick a code
 * path it cannot infer from the driver contract itself.
 *
 * [#4634, ADR-0049 / ADR-0078] This record once declared 34 bits; a two-repo
 * liveness audit (objectstack + cloud, with objectui confirmed clean) found
 * THREE with a decision-making reader and thirty-one that no engine, planner,
 * REST layer or renderer ever consulted — self-description whose `.describe()`
 * strings promised engine adaptation ("if false, ObjectQL will …") that never
 * existed: the ADR-0078 false-affordance shape. The thirty-one are tombstoned
 * below; each prescription names the mechanism that really decides the
 * behaviour.
 *
 * The surviving contract — a capability bit exists here ONLY where method
 * presence on the driver cannot carry the signal:
 *
 * - `queryDateGranularity` — modulates HOW `aggregate()` is planned, per
 *   granularity (engine aggregate dispatch; `checkDateBucketParity`).
 * - `autonumber` — modulates `create()`/`bulkCreate()`: the engine defers
 *   autonumber generation to the driver when set.
 * - `batchSchemaSync` — opt-in for `syncSchemasBatch()` even where a base
 *   class inherits the method; the engine ANDs it with method presence.
 * - `transactionsUnsupported` — opt-OUT of `beginTransaction()` for a
 *   transport that inherits the method from a base class it cannot honour;
 *   the engine ANDs its negation with method presence.
 * - `shortTransactions` — opt-IN for `beginShortTransaction()`: the engine
 *   opens one for the cross-object batch, `batchData` with `atomic` and
 *   `ctx.api.transaction` when the bit is set and the driver has no ordinary
 *   transaction. A bit and not method presence, because it is switched on per
 *   database.
 * - `aggregationFilter` — opt-IN for a per-measure `aggregations[].filter` on
 *   `aggregate()`: the engine ANDs it with method presence, because a driver
 *   can carry `aggregate()` without compiling that key (and a subclass can
 *   inherit a compiler its own transport refuses).
 * - `lockRows` — opt-IN for `DriverOptions.lockRows` on `find()`: the engine
 *   sends the lock request, for a caller's held read and for the reads of its
 *   own writes that `DriverCapabilities.lockRows` lists, only when the bit is
 *   set and the read runs inside a transaction.
 * - `lockRowsInShortTransaction` — opt-IN for the same request on a driver that
 *   has no row locks and only short transactions: the engine sends a caller's
 *   held read when the bit is set and a short transaction is open, and none of
 *   its own locked reads. A bit of its own, because `shortTransactions` says only
 *   that one can be opened, not what it holds.
 * - `skipLockedRows` — opt-IN for `DriverOptions.skipLockedRows`: code that
 *   calls a driver's `find()` itself reads it first. The engine passes the
 *   request on to no driver, and reads the bit to say in its refusal whether
 *   the driver could keep it. A bit of its own, because a driver can hold a row
 *   lock and still have no way to skip one.
 * - `atomicIncrement` — opt-IN for `incrementById()`: the engine sends an
 *   update's `increment` option there when the bit is set, and refuses it
 *   (`NOT_IMPLEMENTED` / 501) when it is not. A bit and not method presence,
 *   because one class serves databases that can and databases that cannot.
 * - `zonedDateBucketing` — opt-IN for a non-UTC reference zone on a date
 *   bucket of `aggregate()` (ADR-0053 Phase 2 D2 as amended): the engine ANDs
 *   it with method presence, because one driver class serves dialects with
 *   and without a tz database.
 * - `readableIdsLeaf` — opt-IN for a nested-relation condition on a read
 *   verb: the engine plans it as a composed `ReadableIds` leaf (ADR-0139) on
 *   a driver that declares it, and refuses it up front (`INVALID_FILTER` /
 *   400) on one that does not, before any related read runs. The analytics
 *   relation group join reads the same bit for a dimension through a lookup
 *   (`INVALID_QUERY` / 400 without it).
 * - `fixedReadLeaves` — the fixed-read leaves (ADR-0155 D4) the filter
 *   compiler evaluates, by name: the engine's executor seam hands such a leaf
 *   to a driver that lists its name and refuses it (`INTERNAL_ERROR` / 500)
 *   before calling one that does not. A list, not a bit, because one key
 *   covers every fixed-read leaf; separate from `readableIdsLeaf`, because a
 *   `ReadableIds` leaf is not one.
 * - `phoneDigitsMatch` — opt-IN for a `PhoneDigits` comparand of `$icontains`:
 *   the `$search` expansion writes it on a `phone` field for a driver that
 *   declares the bit, and plain text on one that does not.
 *
 * Everything else IS the method: aggregate pushdown gates on
 * `typeof driver.aggregate === 'function'`, schema sync on
 * `typeof driver.syncSchema === 'function'`, and the REQUIRED CRUD/bulk
 * methods are called unconditionally. Do not add a boolean here for behaviour
 * that a method's presence — or a caller that does not exist yet — already
 * decides; that is how thirty-one dead bits accumulated.
 *
 * ⭐ The reverse of that last sentence is the bar a NEW bit has to clear, and
 * it is the bar `transactionsUnsupported` cleared: a bit arrives WITH the
 * engine reader that dispatches on it, in the same change. Adding one to
 * "document" a transport is the ADR-0078 false affordance this record was
 * pruned for; adding one because method presence provably lies — a subclass
 * inherits a door its own transport cannot open — is what the three survivors
 * above already are.
 */
export const DriverCapabilitiesSchema = lazySchema(() => z.object({
  // ============================================================================
  // Live capability bits — each one has a named reader (see the TSDoc above)
  // ============================================================================

  /**
   * Per-granularity native SQL date bucketing support.
   *
   * Drivers that can emit `DATE_TRUNC` / `DATE_FORMAT` / `strftime` / `$dateTrunc`
   * for `groupBy` items shaped as `{ field, dateGranularity }` should advertise
   * the granularities they handle here, e.g. `{ day: true, week: false }` for a
   * SQLite build whose `strftime` lacks ISO week (`%V`).
   *
   * When omitted (or a granularity is falsy), the engine falls back to fetching
   * raw rows and bucketing in-memory (`applyInMemoryAggregation`), which is
   * always correct but loads the full row set into Node.
   *
   * **Output contract** (CRITICAL): the native SQL expression MUST produce the
   * same string label as `bucketDateValue()` in `@objectstack/objectql` —
   * `YYYY` / `YYYY-MM` / `YYYY-MM-DD` / `YYYY-Q[1-4]` / `YYYY-W[01-53]` (ISO-8601,
   * weeks start Monday). Any drift will misalign drill `groupKey` filters
   * between the two paths.
   *
   * The EMPTY bucket is part of that contract: a row with no instant MUST key as
   * `null`, never a sentinel string (#3839). Propagating NULL through the bucket
   * expression — what `strftime` / `date_trunc` / `to_char` already do — is the
   * whole of it; a driver only breaks this by going out of its way to COALESCE.
   * The same rule holds for a plain (non-date) `groupBy` column: a NULL value
   * keys as `null`. `checkDateBucketParity` (`@objectstack/verify`) probes it.
   */
  queryDateGranularity: z.record(DateGranularity, z.boolean()).optional()
    .describe('Per-granularity native date bucketing (day/week/month/quarter/year). Missing keys fall back to in-memory bucketing.'),

  /**
   * Whether the driver natively generates persistent autonumber / sequence
   * values inside `create()` / `bulkCreate()` / `upsert()` (e.g. a DB-backed
   * `_objectstack_sequences` table that survives restarts and is atomic across
   * concurrent writers / instances).
   *
   * When true, the ObjectQL engine MUST NOT pre-fill `autonumber` fields with
   * its own in-memory counter — the driver owns generation as the single,
   * persistent source of truth, and required-validation exempts the field
   * because the value is assigned after validation. When false/absent (memory,
   * mongodb), the engine falls back to its in-memory generator.
   *
   * Optional so existing driver capability objects need not be updated.
   */
  autonumber: z.boolean().optional().describe('Driver natively generates persistent autonumber/sequence values'),

  /**
   * Whether the driver supports batching multiple schema sync operations
   * into a single (or fewer) round-trips for the DDL phase. When true,
   * the engine may call `syncSchemasBatch()` instead of calling
   * `syncSchema()` per object, reducing network round-trips for remote drivers.
   *
   * This is the one bit the engine ANDs with method presence
   * (`typeof driver.syncSchemasBatch === 'function' && supports.batchSchemaSync`):
   * a base class can inherit the METHOD while a transport genuinely cannot
   * batch, so presence alone cannot carry the signal.
   *
   * Optional since 17.0.0 (#4634): absence means `false`, exactly as both
   * readers (`engine.ts` / `plugin.ts`) already treated it — the previous
   * `.default(false)` forced every capability object to spell out a bit whose
   * absence says the same thing.
   */
  batchSchemaSync: z.boolean().optional().describe('Supports batched schema sync to reduce schema DDL round-trips (absence = false)'),

  /**
   * This transport has NO transactions — refuse rather than pretend.
   *
   * The mirror image of `batchSchemaSync`, and it exists for the same reason:
   * a base class can publish `beginTransaction()` while the transport the
   * subclass actually speaks cannot carry a transaction at all, so method
   * presence lies. `batchSchemaSync` is the opt-IN for that shape; this is the
   * opt-OUT. The engine reads it as `presence AND NOT this bit` — a driver
   * with no `beginTransaction` is unaffected, and a driver that declares
   * nothing is unaffected.
   *
   * Set it when handing back a handle would be a FALSE SUCCESS rather than a
   * missing feature: the caller gets a handle, the writes execute and are
   * already durable, `rollback()` resolves and undoes nothing. The libSQL
   * remote transport is the measured instance — its data methods take no
   * `options` argument at all, so a handle cannot reach the statement that
   * would have to join it.
   *
   * What the engine does with it: `engine.transaction()` takes the DECLARED
   * non-transactional path (ADR-0119 D1) instead of opening one — the
   * degrade warns once per datasource, and a caller that passes
   * `require: true` gets `TransactionUnsupportedError` BEFORE the callback
   * writes anything. Both are the exact answers a driver with no
   * `beginTransaction` already gets; this bit is only how a driver that
   * INHERITED the method joins them.
   *
   * ⛔ Not a way to say "transactions are off right now". It describes the
   * transport, is read at dispatch time, and a driver whose answer can change
   * per call should not be answering here at all.
   *
   * Optional; absence means `false`, exactly like `batchSchemaSync` — the
   * whole point is that a driver which declares nothing keeps the behaviour it
   * has today.
   */
  transactionsUnsupported: z.boolean().optional().describe('Transport cannot honour transactions even though `beginTransaction` is inherited (absence = false)'),

  /**
   * This driver opens a SHORT write transaction for one save
   * (`IDataDriver.beginShortTransaction`), beside `transactionsUnsupported`.
   *
   * It is not the ordinary transaction and does not answer
   * `driverSupportsTransactions()`: it holds the database's one write lock and
   * ends by itself after a few seconds. The engine opens it for three callers
   * only, each of which has all its data at hand (ADR-0119 D4): the
   * cross-object batch, `batchData` with `atomic`, and
   * `ctx.api.transaction`. Everything else keeps the answer of
   * `transactionsUnsupported`.
   *
   * Read through `driverSupportsShortTransactions()`, which ANDs it with method
   * presence. Optional; absence means `false`.
   */
  shortTransactions: z.boolean().optional().describe('Driver opens a short write transaction for one save where it has no ordinary ones (absence = false)'),

  /**
   * This driver's `aggregate()` evaluates a per-measure filter
   * (`aggregations[].filter`, `AggregationNodeSchema.filter`) itself.
   *
   * The promise: for every filter the engine admits at that position, the
   * driver's `aggregate()` reads, for each measure, exactly the rows of each
   * group its filter selects (SQL `FILTER (WHERE …)` semantics: sibling
   * measures keep the whole group, and a filter that selects no row of a group
   * answers that function's empty-group value, `emptyGroupValueFor`), with the
   * same answer as the engine's in-memory aggregation over the rows `find()`
   * returns for the same `where`. The read scope and the tenant wall are the
   * statement's `where` and stay on the whole statement; the measure filter
   * only narrows inside it.
   *
   * The latitude the promise inherits rather than closes: TEXT comparison in
   * a measure filter is the backend collation's, as it is for a `where` on the
   * same datasource. A measure filter answers what its `where` twin answers
   * there, not what the in-memory path answers, which compares text exactly,
   * by UTF-16 code units. Concretely:
   *
   * - ordering a NON-temporal text column (`$gt` / `$gte` / `$lt` / `$lte` /
   *   `$between` on text) follows the collation on every backend; it is not
   *   promised in any case (the comparison-operator text in `filter.zod.ts`);
   * - equality and membership on text (`$eq`, implicit equality, `$ne`, `$in`,
   *   `$nin`) follow the collation too, so on a case- or accent-insensitive
   *   collation `stage $eq 'won'` also selects `Won`, exactly as the `where`
   *   of the same datasource does.
   *
   * Measured (in-memory path against driver-sql's where compiler, 119
   * filters): SQLite, and PostgreSQL 16 with a `C.UTF-8` database collation,
   * answer alike on every operator; PostgreSQL 16 with an ICU `en-US` database
   * collation differs only in text ordering. NOT measured: MySQL, SQL Server
   * and Oracle. Numbers, booleans, dates, datetimes and times answer alike
   * wherever measured.
   *
   * On the MySQL family the collation is the platform's for the tables it
   * creates: on a `utf8mb4` database a new table takes a binary NO PAD
   * collation (`utf8mb4_0900_bin` on MySQL 8.0.17 and later,
   * `utf8mb4_nopad_bin` on MariaDB), so equality and membership on its text
   * columns are exact, as on SQLite, and so are a unique text field and a
   * grouping by text; ordering its text is code-point order. A table created
   * before that keeps the collation it was created with until the operator
   * converts it (`os migrate plan` and the dev/serve boot name it with the
   * statement; nothing converts it unasked). The database's collation is also
   * kept on a database that is not `utf8mb4`, over a connection configured
   * with another character set, on a MySQL older than 8.0.17, a MariaDB older
   * than 10.2.2, TiDB, a server that does not list the collation, and a table
   * the platform does not create (an external datasource). The MySQL and SQL
   * Server default collations fold case and accents, so equality and
   * membership on text fold on those tables.
   *
   * What the engine does with it: `engine.aggregate` sends an aggregate whose
   * measures carry a filter to `driver.aggregate` only when this bit is `true`
   * AND the driver has the method; otherwise it asks `find()` for the rows and
   * aggregates them in memory (`applyInMemoryAggregation`), which is always
   * correct and loads the scoped row set into the process. A driver without the
   * bit keeps that path, so declaring nothing changes nothing.
   *
   * Why a bit and not method presence: `aggregate()` predates this key, and a
   * driver can implement it without compiling a measure filter (the faces that
   * do not compile it refuse it loudly, NOT_IMPLEMENTED / 501, when reached
   * directly). And a subclass can inherit a compiler its own transport cannot
   * run: the libSQL remote transport answers 501 for the key, so
   * `TursoDriver` turns the bit off in remote mode.
   *
   * ⛔ Not a way to say "this filter, today". It describes the driver, is read
   * at dispatch time, and a driver that could compile only some filters should
   * not declare it.
   *
   * Optional; absence means `false`, like `batchSchemaSync`.
   */
  aggregationFilter: z.boolean().optional().describe('`aggregate()` evaluates a per-measure `aggregations[].filter` itself, with the engine\'s in-memory answer, except that text compares by the backend collation as in `where` (absence = false: the engine aggregates filtered measures in memory)'),

  /**
   * This driver's `find()` honours `DriverOptions.lockRows` inside a
   * transaction.
   *
   * The promise: when `find()` runs with both `transaction` and `lockRows`
   * set, no other writer changes a row that read returned behind the
   * transaction's back. Either the writer waits until the transaction ends,
   * or one of the two fails loudly; a writer's commit is never followed by a
   * successful write of the transaction over the changed row.
   *
   * Measured for `driver-sql` on three dialects. PostgreSQL 16 and MySQL 8.0
   * take row locks (`FOR NO KEY UPDATE` and `FOR UPDATE`): the writer waits. SQLite has no row locks
   * and needs none: `driver-sql`'s pool holds one connection, so a second
   * writer through the same driver waits for it, and a writer on another
   * connection meets the database lock: in WAL mode (the file default) it
   * commits and the transaction's own next write fails `SQLITE_BUSY_SNAPSHOT`;
   * under a rollback journal the writer fails `SQLITE_BUSY`. NOT measured: SQL
   * Server and Oracle, where `driver-sql` declares the bit too.
   *
   * A locking read needs more than read access to the table. PostgreSQL wants
   * the `UPDATE` privilege on at least one of its columns: a role holding only
   * `SELECT` and `DELETE` (a federated object's remote role, say) has the read
   * refused, `permission denied for table`, so the predicate delete described
   * below fails there. MySQL wants `DELETE` or `UPDATE` beside `SELECT`.
   *
   * What the engine does with it. With the bit set, and only inside a
   * transaction, it sends these reads with `lockRows`:
   *
   * - A caller's held read: `find()` or `findOne()` with `lockRows` in its
   *   trailing options (`ReadLockOptions`).
   * - A predicate delete on an object that delete-family lookups reference.
   *   It reads the matched ids inside the unit of work, walks the cascade, and
   *   deletes those rows by id, so the caller's predicate cannot stop holding
   *   for a matched row before the delete. A delete by id under an `expect`
   *   condition reads its row the same way before such a walk. Where the
   *   driver answers `IDataDriver.rowHoldFor` for the object, the engine holds
   *   the rows through that member instead.
   * - A predicate (`multi: true`) update or delete that matched several rows
   *   of an object with `after*` hooks. It reads the ids that still match
   *   again, in id order, and writes those rows, so the hooks run for the rows
   *   it wrote.
   * - An update that stores an expression (a field with a column and an
   *   `expression`), by id or by predicate. It reads its rows again after the
   *   `beforeUpdate` hooks and works the value out from what it read.
   * - An update with `increment`. It reads the row again and judges the
   *   bounds on it (`atomicIncrement` below).
   * - `updateEach`. It reads the rows its entries match in id order, all
   *   entries together.
   *
   * Without the bit, or where no transaction reaches the driver (the
   * `'split'` cascade plan, or a driver with no transactions), none of these
   * reads takes a lock. The held read is refused. The cascade delete does not
   * see a concurrent commit between its read and the delete: the memory,
   * MongoDB and OData drivers keep that window. A predicate write that wrote
   * any row runs its hooks for every row it read. The stored expression is
   * worked out from a second read that takes no lock. The `increment` hands
   * the number it read to `incrementById()` as a condition. `updateEach` runs
   * its entries one by one. On a federated object the predicate write and the
   * stored expression take no lock either, since its remote role may hold no
   * privilege to lock.
   *
   * Why a bit and not the option alone: an option a driver silently ignores is
   * a lock the engine believes it holds and does not. The bit is the driver's
   * promise; the engine ANDs it with the open transaction.
   *
   * A driver that does not declare the bit ignores the key when it is called
   * directly, outside the engine: its `find()` answers the rows unlocked and
   * says nothing (the memory, MongoDB and OData drivers read the key nowhere).
   * A direct caller reads this bit before it relies on a lock. The platform's
   * own direct callers are the version check of the cross-object batch route,
   * the version check of a record write that names `expectedVersion`, and the
   * sharing rules that grant to a business unit, which send `skipLockedRows`
   * with it.
   *
   * Optional; absence means `false`, like `batchSchemaSync`.
   */
  lockRows: z.boolean().optional().describe('`find()` honours `DriverOptions.lockRows` inside a transaction: no other writer changes a returned row behind the transaction (it waits, or one side fails) (absence = false: the engine sends no lock request)'),

  /**
   * An open short transaction (`beginShortTransaction()`) of this driver holds
   * what its `find()` reads, although the driver has no row locks.
   *
   * Declared only beside `shortTransactions`, and only by a driver that leaves
   * `lockRows` off. The promise: from the first statement of the short
   * transaction until it ends, no other writer changes anything in the
   * database, and a `find()` inside it answers the latest committed rows. So
   * the rows a read returns are held, together with every other row.
   *
   * What the promise does not say:
   *
   * - It starts with the transaction's first statement, not when
   *   `beginShortTransaction()` returns. A value read before that may be out of
   *   date. Read it again inside, with `lockRows`.
   * - It can end early: at the driver's time limit (5 seconds on the libSQL
   *   remote transport), or when the server drops the transaction. Every later
   *   statement and the commit are refused then, and nothing is stored. A call
   *   to another service made meanwhile is not undone.
   * - It does not include `skipLockedRows`. With one lock for the whole
   *   database, nothing tells which row another writer holds.
   *
   * What the engine does with it: a caller's held read (`ReadLockOptions`) is
   * answered when a transaction that covers the object's driver is open.
   * Otherwise it is refused, `NOT_IMPLEMENTED` (501). So is one in a transaction
   * that a `before*` write hook opened itself, because that transaction ends
   * before the hook's save is written. The locked reads the engine makes on its
   * own account read `lockRows` and stay off: most of them also run where no
   * short transaction is open.
   *
   * Measured for `driver-turso` in remote mode against `sqld` 0.24.32: a second
   * writer, of the row that was read or of another one, waited until the
   * transaction ended. That Turso Cloud does the same is inferred, not measured.
   *
   * Optional; absence means `false`, like `batchSchemaSync`.
   */
  lockRowsInShortTransaction: z.boolean().optional().describe('An open short transaction holds what `find()` reads, with the rest of the database, on a driver without row locks; declared only beside `shortTransactions` (absence = false: a held read is refused)'),

  /**
   * This driver's `find()` honours `DriverOptions.skipLockedRows` beside
   * `lockRows` inside a transaction.
   *
   * The promise: the read does not wait for a row another transaction holds. It
   * leaves that row out, and every row it does answer is locked as `lockRows`
   * promises, with the values last committed. The transaction can go on after
   * it, also when nothing came back. A read that could not keep this is
   * refused: it neither waits nor answers rows it did not lock.
   *
   * Measured for `driver-sql` (MariaDB by hand, the others by its tests):
   *
   * - PostgreSQL 16, MySQL 8.0, MariaDB 10.6: `SKIP LOCKED`, row by row. On
   *   MySQL and MariaDB another transaction's foreign key check on a row holds
   *   it too, so that row is left out; on PostgreSQL it is not.
   * - SQLite has one write lock for the whole file. The read takes it first,
   *   without waiting: while another connection is writing ANY row, everything
   *   counts as held and the answer is empty. A transaction that read before
   *   another connection's commit cannot lock anything any more (WAL mode): it
   *   is refused, `LOCK_CONFLICT` (409), and has to start anew.
   *
   * SQL Server, Oracle and SQLite through `node-sqlite3` do not declare it.
   *
   * On MySQL the bit speaks for the driver, not for the server behind it, which
   * a driver knows only once connected. The first such read asks the server for
   * its version, and one that cannot do it (MySQL before 8.0.1, MariaDB before
   * 10.6, TiDB) is refused `NOT_IMPLEMENTED` (501), as every later one is.
   *
   * A driver without the bit ignores the key when it is called directly, as
   * with `lockRows`: a direct caller reads this bit first.
   *
   * Optional; absence means `false`, like `batchSchemaSync`.
   */
  skipLockedRows: z.boolean().optional().describe('`find()` honours `DriverOptions.skipLockedRows` beside `lockRows` inside a transaction: a row another transaction holds is left out instead of waited for, and every answered row is locked (absence = false: a direct caller must not send it; the engine passes it to no driver)'),

  /**
   * This driver's `incrementById()` changes a number by an amount, and checks
   * the bounds, as ONE atomic change: no other writer comes in between.
   *
   * The bit speaks for the member alone. For an update's `increment` the engine
   * also keeps the number that hooks and rules judge the one that is stored. It
   * locks the row where the driver declares {@link lockRows} and a transaction
   * reaches it, the caller's or one the engine opens. Elsewhere it hands the
   * judged number to `incrementById()` as a `where`, so the member must compare
   * and write in the same atomic change.
   *
   * ⛔ Not a way to say "the method exists": a class that serves several
   * databases inherits the method where it refuses (SQL Server and Oracle on
   * `SqlDriver`, the libSQL remote transport on `TursoDriver`). Declare it only
   * where the change was measured under concurrent writers.
   *
   * Optional; absence means `false`: an update carrying `increment` is refused,
   * never turned into a read and a write.
   */
  atomicIncrement: z.boolean().optional().describe('`incrementById()` changes a number by an amount, with bounds and a condition, as one atomic change. The engine locks the row as well where `lockRows` and a transaction allow it, and otherwise compares (absence = false: an update with `increment` is refused, NOT_IMPLEMENTED / 501)'),

  /**
   * `aggregate()` buckets a date `groupBy` item on the calendar of a named
   * IANA zone, DST-correct, when the query it receives carries one
   * (`DriverAggregateQuery.timezone`, `contracts/data-driver.ts`) — ADR-0053
   * Phase 2 D2 as amended for #33697.
   *
   * What the engine does with it: `engine.aggregate` resolves the request's
   * reference `timezone` through the runtime first (the `resolvedOptions()`
   * name of an `Intl.DateTimeFormat`). A zone that resolves to `UTC` takes
   * the UTC path every driver already serves. A zone that resolves to an
   * area/location name (one containing `/`, such as `Asia/Taipei`, or
   * `America/Chicago` for `CST`) is sent down WITH that resolved name when
   * this bit is `true` and the driver has `aggregate()`; every other case
   * (no bit, a name the runtime cannot resolve, an offset such as `+08:00`,
   * an abbreviation that resolves to itself such as `EST5EDT`) keeps the
   * in-memory aggregate (`applyInMemoryAggregation`), which answers it as it
   * always has. The raw string never reaches a driver. Which spelling
   * resolves to what is the runtime's tz data (the examples are as Node 22
   * resolves them); the rule is the resolution, not the list.
   *
   * What a driver that declares it owes: its buckets equal the in-memory
   * buckets (`bucketDateKey` in `@objectstack/core`) for that zone, on both
   * sides of a DST change; the labels stay the `queryDateGranularity` output
   * contract above; a `Field.date` (a timezone-naive calendar day) is never
   * zone-shifted; the zone is a bound value, never SQL text; and a zone it
   * cannot bucket is refused loudly, never read as UTC.
   *
   * Why a bit and not method presence: one driver class can serve dialects
   * that differ here. `SqlDriver` declares it on PostgreSQL (`AT TIME ZONE`
   * over the server's tz database) and not on SQLite, which has no tz
   * database, nor on MySQL, SQL Server or Oracle.
   *
   * Optional; absence means `false`, like `aggregationFilter`.
   */
  zonedDateBucketing: z.boolean().optional().describe('`aggregate()` buckets a date groupBy on the calendar of the resolved IANA zone the engine sends (DriverAggregateQuery.timezone), DST-correct, equal to the in-memory buckets (absence = false: the engine buckets a non-UTC zone in memory)'),

  /**
   * This driver compiles (or, in process, evaluates) a composed `ReadableIds`
   * leaf (ADR-0139 D1/D3): `field IN (SELECT id FROM <related> WHERE <scope>
   * AND <tenant wall>)` as one statement on the SQL family, a read of the
   * related rows then a member test in `driver-memory`.
   *
   * What the engine does with it: a nested-relation condition on a read verb
   * (`{ account: { region: 'NA' } }` on `find`, `findOne`, `count`,
   * `aggregate`) beneath a single-valued relation is planned as that leaf
   * when this bit is `true`; when it is absent the engine REFUSES the
   * condition before planning or reading anything, `INVALID_FILTER` / 400,
   * naming the driver and the two-step route (read the related object, then
   * match the relation field against its ids). An analytics dimension
   * through a lookup is refused on such a driver the same way, before any
   * read (`INVALID_QUERY` / 400). The same bit decides both.
   *
   * Why a bit and not method presence: no driver method says whether the
   * filter compiler understands the leaf — every driver has `find()`. Before
   * the bit, the engine chose by driver NAME, and a driver outside that name
   * set (MongoDB, OData) got a capped id read instead: the related ids read
   * first, served up to 1,000 matches and refused `INVALID_FILTER` / 400
   * past them. A name decides nothing a third-party driver can declare.
   *
   * ⛔ Not a way to say "this condition, today". It describes the driver's
   * filter compiler, is read at dispatch time, and a driver whose transport
   * compiles the leaf only sometimes should not declare it.
   *
   * Optional; absence means `false`, like `batchSchemaSync`.
   */
  readableIdsLeaf: z.boolean().optional().describe('The filter compiler compiles (or, in process, evaluates) a composed `ReadableIds` semi-join leaf (absence = false: the engine refuses a nested-relation condition on a read verb up front, INVALID_FILTER / 400). A `ReadableIds` leaf is not a fixed-read leaf, so `fixedReadLeaves` neither implies nor is implied by this bit'),

  /**
   * This driver's filter compiler answers a `PhoneDigits` comparand
   * (`./phone-digits.ts`): `{ phone: { $icontains: PhoneDigits.of('2025550133') } }`
   * selects a row whose column holds those digits in a row once its ordinary
   * spaces (U+0020), hyphens, brackets, dots and plus signs are left out.
   *
   * What the engine does with it: the `$search` expansion writes that comparand
   * for a `phone` field on a driver that declares the bit, so a number is found
   * whatever signs it was typed or stored with. On a driver without it the
   * field is matched as plain text, sign by sign.
   *
   * Why a bit and not method presence: every driver has `find()`, and a filter
   * compiler that does not know the comparand refuses it as one that is not a
   * string, which would refuse the whole search.
   *
   * Optional; absence means `false`, like `readableIdsLeaf`.
   */
  phoneDigitsMatch: z.boolean().optional().describe('The filter compiler answers a `PhoneDigits` comparand of `$icontains`: the digits in a row, whatever ordinary spaces, hyphens, brackets, dots and plus signs the stored telephone number holds (absence = false: `$search` matches a `phone` field as plain text)'),

  /**
   * [ADR-0155 D4, O1 as ruled] The fixed-read leaves this driver's filter
   * compiler evaluates exactly, by name (`FIXED_READ_LEAF_NAMES`,
   * `./fixed-read-leaf.ts`): `SharedRecordIds` and `UnitSharedRecordIds`
   * (ADR-0170 D3) today, and ADR-0147's leaf on the card that adds it. A fixed-read leaf is a branded `$in` comparand that
   * arrives composed and denotes `field IN (SELECT column FROM table WHERE
   * <bound predicates> AND column IS NOT NULL AND column <> '')` under system
   * authority (`fixedInnerReadOf`).
   *
   * What the engine does with it: its executor seam, after the position,
   * verb and recipient checks, hands a fixed-read leaf to the driver as it
   * stands only when this list holds the leaf's name; when it does not, the
   * engine REFUSES the operation before any driver is called, `INTERNAL_ERROR`
   * / 500, naming the driver, the leaf and the remedy (ADR-0155 Q2: R1, and
   * the declaration R2 reads up front). ⛔ No list fallback: the engine never
   * substitutes an id list for a leaf a driver does not name.
   *
   * Why a list and not a bit: one key covers every fixed-read leaf, as the
   * comparand door admits them through one option that names its brands
   * (`admitFixedReadLeaves`), so ADR-0147's leaf joins by adding a name, never
   * a second key. Why a name and not the brand: a capability is declared data,
   * and a `unique symbol` cannot be one.
   *
   * How it relates to `readableIdsLeaf`: the two stay separate. A
   * `ReadableIds` leaf is composed by the engine from the caller's read scope
   * and compiles to a subquery over that scope; a fixed-read leaf arrives
   * composed and compiles to a fixed inner read of one platform table, and
   * `isFixedReadLeaf` does not admit a `ReadableIds` leaf. A driver that
   * evaluates both declares both: a fixed-read leaf inside a composed
   * `ReadableIds` scope needs both, because a driver without
   * `readableIdsLeaf` refuses the composed leaf that carries it (ADR-0139 D3).
   *
   * ⛔ Not a way to say "this leaf, today": it describes the driver's filter
   * compiler, is read at dispatch time, and a driver whose transport
   * evaluates a leaf only sometimes does not list it.
   *
   * Optional; absence means none, like `readableIdsLeaf`'s `false`.
   */
  fixedReadLeaves: z.array(z.enum(FIXED_READ_LEAF_NAMES)).optional().describe('The fixed-read leaves (ADR-0155 D4) the filter compiler evaluates exactly, by name, e.g. ["SharedRecordIds"] (absence = none: the engine refuses an operation carrying such a leaf before calling the driver, INTERNAL_ERROR / 500). Separate from `readableIdsLeaf`: a `ReadableIds` leaf is not a fixed-read leaf'),

  // ============================================================================
  // Retired capability bits (#4634, ADR-0049 enforce-or-remove) — 17.0.0
  // ============================================================================
  //
  // Tombstoned, not deleted: this schema is not `.strict()`, so a plain delete
  // would let Zod silently STRIP the key — an author (or driver vendor) who
  // kept writing it would get a clean parse and a bit that never existed,
  // which is the very defect the removal closes. `retiredKey()` keeps each
  // key authored-unwritable: tsc rejects it at the authoring site (the class
  // literal of every driver that `implements IDataDriver`), and a parse
  // rejects it with the prescription below. Tombstones age out one major
  // after the removal (see shared/retired-key.ts; #25767) — these are 17.x
  // retirements, so they leave when 19 is cut.

  create: retiredKey(capRemoved('create',
    'CRUD is not optional for a driver: `create`/`find`/`findOne`/`update`/`delete` are '
    + 'REQUIRED `IDataDriver` methods and the engine calls them unconditionally.')),
  read: retiredKey(capRemoved('read',
    'CRUD is not optional for a driver: reads go through the REQUIRED `find`/`findOne`/`count` '
    + 'methods, called unconditionally.')),
  update: retiredKey(capRemoved('update',
    'CRUD is not optional for a driver: `update`/`upsert` are REQUIRED `IDataDriver` methods, '
    + 'called unconditionally.')),
  delete: retiredKey(capRemoved('delete',
    'CRUD is not optional for a driver: `delete` is a REQUIRED `IDataDriver` method, called '
    + 'unconditionally.')),

  bulkCreate: retiredKey(capRemoved('bulkCreate',
    'The bulk methods (`bulkCreate`/`bulkUpdate`/`bulkDelete`) are REQUIRED `IDataDriver` '
    + 'methods and the engine calls them directly; wire-level batch capability is advertised '
    + 'by REST discovery as its `transactionalBatch` bit, derived from the live composition so '
    + 'a client negotiates instead of probing, never from this record.')),
  bulkUpdate: retiredKey(capRemoved('bulkUpdate',
    'The bulk methods are REQUIRED `IDataDriver` methods and the engine calls them directly; '
    + 'wire-level batch capability is advertised by REST discovery as its `transactionalBatch` '
    + 'bit, derived from the live composition so a client negotiates instead of probing, never '
    + 'from this record.')),
  bulkDelete: retiredKey(capRemoved('bulkDelete',
    'The bulk methods are REQUIRED `IDataDriver` methods and the engine calls them directly; '
    + 'wire-level batch capability is advertised by REST discovery as its `transactionalBatch` '
    + 'bit, derived from the live composition so a client negotiates instead of probing, never '
    + 'from this record.')),

  transactions: retiredKey(capRemoved('transactions',
    'Transaction use is gated on the DRIVER\'S DECLARATION, no longer on METHOD PRESENCE '
    + 'alone: `engine.transaction()` asks `driverSupportsTransactions(driver)` — '
    + '`driver.beginTransaction` present AND `transactionsUnsupported` not set (ADR-0034 '
    + 'ambient transactions, ADR-0119 D1). A driver without the method — or a transport '
    + 'that declares that live bit — gets the non-transactional fallback, whatever this '
    + 'bit claimed. Discovery\'s '
    + '`transactionalBatch` capability is likewise derived from `engine.transaction` plus the '
    + 'mounted batch route, never from this bit. The live `transactionsUnsupported` bit is NOT '
    + 'this key restored and is not its opposite spelled differently: this one CLAIMED support '
    + 'nothing checked, that one DENIES support the engine does check, and it is written only by '
    + 'a transport that inherits `beginTransaction` from a base class it cannot honour. A driver '
    + 'with real transactions declares nothing.')),
  savepoints: retiredKey(capRemoved('savepoints',
    'No savepoint code path exists in the engine — a capability bit for a feature the '
    + 'platform does not call is a false affordance, not documentation.')),
  isolationLevels: retiredKey(capRemoved('isolationLevels',
    'Isolation is requested per transaction via `beginTransaction({ isolationLevel })`; no '
    + 'planner ever consulted this list to decide anything.')),

  queryFilters: retiredKey(capRemoved('queryFilters',
    '`find()` receives the full QueryAST (`where`/`orderBy`/`limit`/`offset`) and MUST '
    + 'execute all of it — the "ObjectQL will filter in memory" fallback this bit\'s '
    + 'description promised was never built.')),
  querySorting: retiredKey(capRemoved('querySorting',
    '`find()` receives the full QueryAST and MUST execute all of it — the "ObjectQL will '
    + 'sort in memory" fallback this bit\'s description promised was never built.')),
  queryPagination: retiredKey(capRemoved('queryPagination',
    '`find()` receives the full QueryAST and MUST execute all of it — the "ObjectQL will '
    + 'paginate in memory" fallback this bit\'s description promised was never built.')),
  queryAggregations: retiredKey(capRemoved('queryAggregations',
    'Aggregate pushdown is decided by `typeof driver.aggregate === \'function\'` plus '
    + '`queryDateGranularity` (engine aggregate dispatch) — never by this bit.')),
  queryWindowFunctions: retiredKey(capRemoved('queryWindowFunctions',
    'ObjectQL never plans window functions through a driver, so there was nothing for the '
    + 'bit to switch on.')),
  querySubqueries: retiredKey(capRemoved('querySubqueries',
    'ObjectQL never plans subqueries through a driver, so there was nothing for the bit to '
    + 'switch on.')),
  queryCTE: retiredKey(capRemoved('queryCTE',
    'ObjectQL never plans Common Table Expressions through a driver, so there was nothing '
    + 'for the bit to switch on.')),
  joins: retiredKey(capRemoved('joins',
    'Related data is resolved by the engine (lookup expansion over `find()`), not by '
    + 'driver-side JOIN planning — no code consulted the bit.')),

  fullTextSearch: retiredKey(capRemoved('fullTextSearch',
    '`$search` is compiled by the engine into an `$or` of `$icontains` predicates over the '
    + 'searchable fields (ADR-0061) and removed from the AST before the driver sees it — no '
    + 'driver-side full-text path exists. The operator is `$icontains`, NOT `$contains`: '
    + 'textual search is case-insensitive by ruling, while `$contains` itself stays '
    + 'case-sensitive.')),
  jsonQuery: retiredKey(capRemoved('jsonQuery',
    'No engine path ever branched on driver-side JSON querying.')),
  geospatialQuery: retiredKey(capRemoved('geospatialQuery',
    'No geospatial query path exists in the platform — declaring the bit advertised a '
    + 'capability nothing delivers.')),
  streaming: retiredKey(
    '`DriverCapabilities.streaming` was removed in @objectstack/spec 17.0.0 (ADR-0049 '
    + 'enforce-or-remove) — no code in any repository ever read it, and `findStream`, the only '
    + 'read this bit could describe, was itself removed in 17.0.0: nothing ever called '
    + 'it, and two of its three implementations materialised the entire result set before '
    + 'yielding. The bit carried the same defect one level up (`SqlDriver` implemented '
    + '`findStream` yet declared `streaming: false`; `InMemoryDriver` declared `true` over a '
    + 'full-table read) — which is what zero readers makes inevitable. Page large reads '
    + 'through `find()` with `limit`/`offset`. Delete the key.'),
  jsonFields: retiredKey(capRemoved('jsonFields',
    'Field-type handling is negotiated per object at `syncSchema` time by the driver itself '
    + '(e.g. `SqlDriver`\'s per-object JSON/date column tracking); no engine path consulted '
    + 'the bit.')),
  arrayFields: retiredKey(capRemoved('arrayFields',
    'Field-type handling is negotiated per object at `syncSchema` time by the driver itself; '
    + 'no engine path consulted the bit.')),
  vectorSearch: retiredKey(capRemoved('vectorSearch',
    'No vector read path routes through `IDataDriver`. When one exists it should arrive '
    + 'WITH its caller and its capability bit together (the honest order under '
    + 'enforce-or-remove), not as a dangling boolean.')),

  schemaSync: retiredKey(capRemoved('schemaSync',
    'Schema sync is gated on METHOD PRESENCE — `typeof driver.syncSchema === \'function\'` '
    + '(engine and ObjectQL plugin init).')),
  migrations: retiredKey(capRemoved('migrations',
    'No migration engine ever consulted it.')),
  indexes: retiredKey(capRemoved('indexes',
    'Declared indexes are materialised by the driver itself during schema sync '
    + '(`SqlDriver.syncDeclaredIndexes`); no engine path consulted the bit.')),

  connectionPooling: retiredKey(capRemoved('connectionPooling',
    'Pooling is configured via `poolConfig` and owned by the driver; `getPoolStats` is '
    + 'duck-typed where monitoring wants it. Nothing consulted the bit.')),
  preparedStatements: retiredKey(capRemoved('preparedStatements',
    'Parameterised execution is an implementation detail of the driver '
    + '(`execute(command, parameters)`); nothing consulted the bit.')),
  queryCache: retiredKey(capRemoved('queryCache',
    'No query-cache layer keyed off it exists; `DriverOptions.skipCache` is a per-call hint '
    + 'to the driver, not a switch on this bit.')),
}));

/**
 * Unified Database Driver Interface
 * 
 * This is the contract that all storage adapters (Postgres, Mongo, Excel, Salesforce) must implement.
 * It abstracts the underlying engine, enabling ObjectStack to be "Database Agnostic".
 */
export const DriverInterfaceSchema = lazySchema(() => z.object({
  /**
   * Driver name (e.g., 'postgresql', 'mongodb', 'rest_api').
   */
  name: z.string().describe('Driver unique name'),

  /**
   * Driver version.
   */
  version: z.string().describe('Driver version'),

  /**
   * Capabilities descriptor.
   */
  supports: DriverCapabilitiesSchema,

  // ============================================================================
  // Lifecycle Management
  // ============================================================================

  /**
   * Initialize connection pool or authenticate.
   */
  connect: z.function()
    .input(z.tuple([]))
    .output(z.promise(z.void()))
    .describe('Establish connection'),

  /**
   * Close connections and cleanup resources.
   */
  disconnect: z.function()
    .input(z.tuple([]))
    .output(z.promise(z.void()))
    .describe('Close connection'),

  /**
   * Check connection health.
   * @returns true if healthy, false otherwise.
   */
  checkHealth: z.function()
    .input(z.tuple([]))
    .output(z.promise(z.boolean()))
    .describe('Health check'),
  
  /**
   * Get Connection Pool Statistics.
   * Useful for monitoring database load.
   */
  getPoolStats: z.function()
    .input(z.tuple([]))
    .output(z.object({
      total: z.number(),
      idle: z.number(),
      active: z.number(),
      waiting: z.number(),
    }).optional())
    .optional()
    .describe('Get connection pool statistics'),

  // ============================================================================
  // Raw Execution (Escape Hatch)
  // ============================================================================

  /**
   * Execute a raw command/query native to the driver.
   * Useful for complex reports, stored procedures, or DDL not covered by standard sync.
   * 
   * @param command - The raw command (e.g., SQL string, shell command, or remote API payload).
   * @param parameters - Optional array of bound parameters for safe execution (prevention of injection).
   * @param options - Driver options (transaction context, timeout).
   * @returns Promise resolving to the raw result from the driver.
   * 
   * @example
   * // SQL Driver
   * await driver.execute('SELECT * FROM complex_view WHERE id = ?', [123]);
   * 
   * // Mongo Driver
   * await driver.execute({ aggregate: 'orders', pipeline: [...] });
   */
  execute: z.function()
    .input(z.tuple([z.unknown(), z.array(z.unknown()).optional(), DriverOptionsSchema.optional()]))
    .output(z.promise(z.unknown()))
    .describe('Execute raw command'),

  // ============================================================================
  // CRUD Operations
  // ============================================================================

  /**
   * Find multiple records matching the structured query.
   * Parsing the QueryAST is the responsibility of the driver implementation.
   * 
   * @param object - The name of the object/table to query (e.g. 'account').
   * @param query - The structured QueryAST (where, orderBy, fields, pagination).
   * @param options - Driver options.
   *
   * @example
   * // The engine hands drivers CANONICAL QueryAST keys only — wire spellings
   * // (`filters`/`sort`/`top`) are folded away before this layer (#4371).
   * await driver.find('account', {
   *   where: { status: 'active', amount: { $gt: 500 } },
   *   orderBy: [{ field: 'created_at', order: 'desc' }],
   *   limit: 10
   * });
   * @returns Array of records.
   *          MUST return `id` as string. MUST NOT return implementation details like `_id`.
   */
  find: z.function()
    .input(z.tuple([z.string(), QuerySchema, DriverOptionsSchema.optional()]))
    .output(z.promise(z.array(z.record(z.string(), z.unknown()))))
    .describe('Find records'),

  // `findStream` was removed in 17.0.0 (#4484, ADR-0049 enforce-or-remove) — see the
  // matching note on `IDataDriver` in `contracts/data-driver.ts`. Nothing ever called
  // it, and two of the three drivers implementing it materialised the whole result set
  // before yielding, inverting the memory guarantee it was declared for. Page through
  // `find()` with `limit`/`offset` instead.

  /**
   * Find a single record by query.
   * Similar to find(), but returns only the first match or null.
   * 
   * @param object - The name of the object.
   * @param query - QueryAST.
   * @param options - Driver options.
   * @returns The record or null.
   *          MUST return `id` as string. MUST NOT return implementation details like `_id`.
   */
  findOne: z.function()
    .input(z.tuple([z.string(), QuerySchema, DriverOptionsSchema.optional()]))
    .output(z.promise(z.record(z.string(), z.unknown()).nullable()))
    .describe('Find one record'),

  /**
   * Create a new record.
   * 
   * @param object - The object name.
   * @param data - Key-value map of field data.
   * @param options - Driver options.
   * @returns The created record, including server-generated fields (id, created_at, etc.).
   *          MUST return `id` as string. MUST NOT return implementation details like `_id`.
   */
  create: z.function()
    .input(z.tuple([z.string(), z.record(z.string(), z.unknown()), DriverOptionsSchema.optional()]))
    .output(z.promise(z.record(z.string(), z.unknown())))
    .describe('Create record'),

  /**
   * Update an existing record by ID.
   * 
   * @param object - The object name.
   * @param id - The unique identifier of the record.
   * @param data - The fields to update.
   * @param options - Driver options.
   * @returns The updated record, or `null` if no record with that id exists
   *          (a driver configured to throw on missing records throws instead).
   *          MUST return `id` as string. MUST NOT return implementation details like `_id`.
   */
  update: z.function()
    .input(z.tuple([z.string(), z.string().or(z.number()), z.record(z.string(), z.unknown()), DriverOptionsSchema.optional()]))
    .output(z.promise(z.record(z.string(), z.unknown()).nullable()))
    .describe('Update record'),

  /**
   * Upsert (Update or Insert) a record.
   * 
   * @param object - The object name.
   * @param data - The data to upsert.
   * @param conflictKeys - Fields to check for conflict (uniqueness).
   * @param options - Driver options.
   * @returns The created or updated record.
   */
  upsert: z.function()
    .input(z.tuple([z.string(), z.record(z.string(), z.unknown()), z.array(z.string()).optional(), DriverOptionsSchema.optional()]))
    .output(z.promise(z.record(z.string(), z.unknown())))
    .describe('Upsert record'),

  /**
   * Delete a record by ID.
   * 
   * @param object - The object name.
   * @param id - The unique identifier of the record.
   * @param options - Driver options.
   * @returns True if deleted, false if not found.
   */
  delete: z.function()
    .input(z.tuple([z.string(), z.string().or(z.number()), DriverOptionsSchema.optional()]))
    .output(z.promise(z.boolean()))
    .describe('Delete record'),

  /**
   * Count records matching a query.
   * 
   * @param object - The object name.
   * @param query - Optional filtering criteria.
   * @param options - Driver options.
   * @returns Total count.
   */
  count: z.function()
    .input(z.tuple([z.string(), QuerySchema.optional(), DriverOptionsSchema.optional()]))
    .output(z.promise(z.number()))
    .describe('Count records'),

  // ============================================================================
  // Bulk Operations
  // ============================================================================

  /**
   * Create multiple records in a single batch.
   * Optimized for performance.
   * 
   * @param object - The object name.
   * @param dataArray - Array of record data.
   * @returns Array of created records.
   */
  bulkCreate: z.function()
    .input(z.tuple([z.string(), z.array(z.record(z.string(), z.unknown())), DriverOptionsSchema.optional()]))
    .output(z.promise(z.array(z.record(z.string(), z.unknown())))),

  /**
   * Update multiple records in a single batch.
   * 
   * @param object - The object name.
   * @param updates - Array of objects containing {id, data}.
   * @returns Array of updated records.
   */
  bulkUpdate: z.function()
    .input(z.tuple([z.string(), z.array(z.object({ id: z.string().or(z.number()), data: z.record(z.string(), z.unknown()) })), DriverOptionsSchema.optional()]))
    .output(z.promise(z.array(z.record(z.string(), z.unknown())))),

  /**
   * Delete multiple records in a single batch.
   * 
   * @param object - The object name.
   * @param ids - Array of record IDs.
   */
  bulkDelete: z.function()
    .input(z.tuple([z.string(), z.array(z.string().or(z.number())), DriverOptionsSchema.optional()]))
    .output(z.promise(z.void())),

  /**
   * Update multiple records matching a query.
   * Direct database push-down. DOES NOT trigger per-record hooks.
   * 
   * @param object - The object name.
   * @param query - The filtering criteria.
   * @param data - The data to update.
   * @returns Count of modified records.
   */
  updateMany: z.function()
    .input(z.tuple([z.string(), QuerySchema, z.record(z.string(), z.unknown()), DriverOptionsSchema.optional()]))
    .output(z.promise(z.number()))
    .optional(),

  /**
   * Delete multiple records matching a query.
   * Direct database push-down. DOES NOT trigger per-record hooks.
   * 
   * @param object - The object name.
   * @param query - The filtering criteria.
   * @returns Count of deleted records.
   */
  deleteMany: z.function()
    .input(z.tuple([z.string(), QuerySchema, DriverOptionsSchema.optional()]))
    .output(z.promise(z.number()))
    .optional(),

  // ============================================================================
  // Transaction Management
  // ============================================================================

  /**
   * Begin a new database transaction.
   *
   * ⛔ Declaring this member is not a claim that the transport honours a
   * handle — a subclass inherits it. A transport whose data methods cannot
   * receive `options.transaction` declares `transactionsUnsupported` above,
   * and the engine never calls this on it.
   *
   * @param options - `isolationLevel`: the level the transaction runs at, or a
   *   stricter one where the database has only that. A level the driver cannot
   *   give is refused (`NOT_IMPLEMENTED`), never replaced by a weaker one.
   *   Without it the database's own default applies.
   * @returns A transaction handle to be passed to subsequent operations via `options.transaction`.
   */
  beginTransaction: z.function()
    .input(z.tuple([z.object({
      isolationLevel: IsolationLevelEnum.optional()
    }).optional()]))
    .output(z.promise(z.unknown()))
    .describe('Start transaction'),

  /**
   * Commit the transaction.
   * @param transaction - The transaction handle.
   */
  commit: z.function()
    .input(z.tuple([z.unknown()]))
    .output(z.promise(z.void()))
    .describe('Commit transaction'),

  /**
   * Rollback the transaction.
   * @param transaction - The transaction handle.
   */
  rollback: z.function()
    .input(z.tuple([z.unknown()]))
    .output(z.promise(z.void()))
    .describe('Rollback transaction'),

  // ============================================================================
  // Schema Management
  // ============================================================================

  /**
   * Synchronize the database schema with the Object definition.
   * This is an idempotent operation: it should create tables if missing, 
   * add columns if missing, and update indexes.
   * 
   * @param object - The object name.
   * @param schema - The full Object Schema (fields, indexes, etc).
   * @param options - Driver options.
   */
  syncSchema: z.function()
    .input(z.tuple([z.string(), z.unknown(), DriverOptionsSchema.optional()]))
    .output(z.promise(z.void()))
    .describe('Sync object schema to DB'),

  /**
   * Batch-synchronize multiple object schemas with fewer round-trips.
   *
   * Drivers that advertise `supports.batchSchemaSync = true` MUST implement
   * this method.  The engine will call it once with every
   * `{ object, schema }` pair instead of calling `syncSchema()` N times.
   *
   * @param schemas - Array of `{ object: string; schema: unknown }` pairs.
   * @param options - Driver options.
   */
  syncSchemasBatch: z.function()
    .input(z.tuple([
      z.array(z.object({ object: z.string(), schema: z.unknown() })),
      DriverOptionsSchema.optional(),
    ]))
    .output(z.promise(z.void()))
    .optional()
    .describe('Batch sync multiple schemas in one round-trip'),
  
  /**
   * Drop the underlying table or collection for an object.
   * WARNING: Destructive operation.
   * 
   * @param object - The object name.
   */
  dropTable: z.function()
    .input(z.tuple([z.string(), DriverOptionsSchema.optional()]))
    .output(z.promise(z.void())),

  /**
   * Analyze query performance.
   * Returns execution plan without executing the query (where possible).
   * 
   * @param object - The object name.
   * @param query - The query to explain.
   * @returns The execution plan details.
   */
  explain: z.function()
    .input(z.tuple([z.string(), QuerySchema, DriverOptionsSchema.optional()]))
    .output(z.promise(z.unknown()))
    .optional(),
}));

/**
 * Connection Pool Configuration Schema
 * Manages database connection pooling for performance
 */
export const PoolConfigSchema = lazySchema(() => z.object({
  min: z.number().min(0).default(2).describe('Minimum number of connections in pool'),
  max: z.number().min(1).default(10).describe('Maximum number of connections in pool'),
  idleTimeoutMillis: z.number().min(0).default(30000).describe('Time in ms before idle connection is closed'),
  connectionTimeoutMillis: z.number().min(0).default(5000).describe('Time in ms to wait for available connection'),
}));

/**
 * Driver Configuration Schema
 * Base configuration for database drivers
 */
export const DriverConfigSchema = lazySchema(() => z.object({
  name: z.string().describe('Driver instance name'),
  type: z.enum(['sql', 'nosql', 'cache', 'search', 'graph', 'timeseries']).describe('Driver type category'),
  capabilities: DriverCapabilitiesSchema.describe('Driver capability flags'),
  connectionString: z.string().optional().describe('Database connection string (driver-specific format)'),
  poolConfig: PoolConfigSchema.optional().describe('Connection pool configuration'),
}));

/**
 * TypeScript types
 */
export type DriverOptions = z.input<typeof DriverOptionsSchema>;
export type DriverCapabilities = z.input<typeof DriverCapabilitiesSchema>;
export type DriverInterface = z.input<typeof DriverInterfaceSchema>;
/** Post-parse shape of {@link DriverInterface} — defaults applied, transforms run (ADR-0122). */
export type DriverInterfaceParsed = z.infer<typeof DriverInterfaceSchema>;
export type DriverConfig = z.input<typeof DriverConfigSchema>;
/** Post-parse shape of {@link DriverConfig} — defaults applied, transforms run (ADR-0122). */
export type DriverConfigParsed = z.infer<typeof DriverConfigSchema>;
export type PoolConfig = z.input<typeof PoolConfigSchema>;
/** Post-parse shape of {@link PoolConfig} — defaults applied, transforms run (ADR-0122). */
export type PoolConfigParsed = z.infer<typeof PoolConfigSchema>;

/**
 * Can the engine open a transaction on this driver?
 *
 * ONE definition of the invariant, in the package that declares it, so the
 * engine's three transaction entrances cannot drift apart — the same shape
 * `isMultiValueField` holds for `FieldSchema.multiple`. Every caller that used
 * to write `typeof driver.beginTransaction === 'function'` asks this instead.
 *
 * Two clauses, and they answer different questions:
 *
 *  1. **The method is there.** A driver with no `beginTransaction` (a test
 *     double, a foreign engine) has nothing to open. The in-memory driver is
 *     not one: it implements `beginTransaction` / `rollback` by snapshotting
 *     its whole store and restoring the snapshot. This clause is unchanged
 *     from the pre-`transactionsUnsupported` gate and is why the bit's
 *     absence keeps every existing driver exactly as it was.
 *  2. **The transport did not deny it.** `supports.transactionsUnsupported`
 *     is how a subclass that INHERITED the method says its own transport
 *     cannot honour it. Without this clause a class cannot opt out of a door
 *     it did not open — which is the whole reason a declaration exists here
 *     rather than a second method-presence test.
 *
 * ⛔ The answer is NOT a promise that a `beginTransaction()` call will
 * succeed — a live transport can still fail. It is the dispatch question:
 * should the engine take the transactional path at all, or the DECLARED
 * non-transactional one (ADR-0119 D1)?
 */
export function driverSupportsTransactions(
  driver:
    | {
        beginTransaction?: unknown;
        supports?: { transactionsUnsupported?: boolean | undefined } | undefined;
      }
    | null
    | undefined,
): boolean {
  if (typeof driver?.beginTransaction !== 'function') return false;
  return driver.supports?.transactionsUnsupported !== true;
}

/**
 * Can the engine open a SHORT write transaction on this driver, for one save?
 *
 * The sibling of {@link driverSupportsTransactions}, and never a substitute for
 * it: a driver may answer `false` there and `true` here. Only the three callers
 * of ADR-0119 D4 ask this.
 */
export function driverSupportsShortTransactions(
  driver:
    | {
        beginShortTransaction?: unknown;
        supports?: { shortTransactions?: boolean | undefined } | undefined;
      }
    | null
    | undefined,
): boolean {
  return typeof driver?.beginShortTransaction === 'function' && driver.supports?.shortTransactions === true;
}
