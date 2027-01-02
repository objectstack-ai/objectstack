// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { DriverOptions, DriverCapabilities } from '../data/driver.zod.js';
import type { QueryAST } from '../data/query.zod.js';
import type { IsolationLevel } from '../shared/enums.zod.js';
import type { IntrospectedSchema } from './schema-diff-service.js';

/**
 * DriverQuery — the query AST as a **driver** receives it: {@link QueryAST}
 * minus its top-level `object`.
 *
 * Every {@link IDataDriver} method that takes a query already takes the object
 * name as its FIRST argument, so requiring the AST to carry it again asked the
 * caller to state one fact twice — and gave that fact two places to disagree.
 * Both layers above the driver already pay for the ambiguity: the engine orders
 * its keys deliberately (`{ ...query, object }`, objectql `engine.ts`) so a
 * stray `query.object` cannot overwrite the resolved name, and the wire layer
 * refuses a mismatch with a named 400 (`QUERY_OBJECT_MISMATCH`,
 * metadata-protocol `protocol.ts`). Below the driver boundary the redundancy
 * was paid for in blanket casts instead: a direct caller holding only a `where`
 * could not name a type for it, reached for `as any`, and lost `where`'s type
 * checking along with the object name — which is how an operator the filter
 * dialect did not have (`$like`, undeclared then; #7536 has since made it a
 * real one) survived compilation and reached the runtime
 * (objectstack#5181, cloud#1053, cloud#1030).
 *
 * What this deliberately does NOT drop is the `object` inside an `expand`
 * entry: those values stay full `QueryAST`, and there the key names the
 * RELATED object — a fact no argument carries, so it is not redundant.
 *
 * Compatibility runs in both directions, and neither side is forced to move:
 * - **Callers** may still hand over a whole `QueryAST` value. It carries every
 *   property this type requires, and TypeScript admits the extra one on any
 *   value that is not a fresh literal. What is newly rejected is precisely the
 *   redundancy: a literal written inline at the call site that spells `object`.
 * - **Implementations** that still declare `query: QueryAST` keep compiling,
 *   because method parameters are compared bivariantly. What they may no
 *   longer do is READ `query.object` — a caller is now free to omit it, so the
 *   declaration would be lying about a value that is `undefined` at runtime.
 *   No driver in this repository reads it; the object name arrives as argument
 *   one, which is the whole point.
 *
 * [#8220] **Provenance crosses this boundary ON the `where` tree, not beside
 * it.** A `where` subtree may carry the filter-subtree provenance mark
 * (`data/filter-subtree-provenance.ts`) under its declared symbol key, stamped
 * by a read-scope merge boundary to say who authored that subtree. This type
 * deliberately grows no `provenance` slot for it: the merge produces one tree
 * whose ARMS differ in provenance, so a positional slot out here would break
 * the moment any layer re-shaped the filter — while the in-tree mark travels
 * by reference and is dropped by exactly the operations (copy, serialize,
 * rewrite) after which no attestation could be trusted anyway. A driver that
 * consumes it MUST fail closed: unmarked or ambiguous reads as policy-authored
 * (withhold), never as the author's.
 */
export type DriverQuery = Omit<QueryAST, 'object'>;

/**
 * DriverAggregateQuery — what {@link IDataDriver.aggregate} receives: a
 * {@link DriverQuery} plus the one key only that verb reads.
 *
 * `timezone` is the reference zone a date `groupBy` item is bucketed on
 * (ADR-0053 Phase 2 D2 as amended for #33697). The engine sets it only on a
 * driver that declares `supports.zonedDateBucketing` (`DriverCapabilities`),
 * and only to the zone's RESOLVED IANA area/location name (the
 * `resolvedOptions().timeZone` of an `Intl.DateTimeFormat`, e.g.
 * `America/Chicago` for `CST`) — never the raw request string, never `UTC`,
 * which is the bucket a driver answers when the key is absent. A driver that
 * reads it buckets an instant column on that zone's calendar, DST-correct,
 * keeps a `Field.date` on its own calendar day, and refuses a zone it cannot
 * bucket rather than reading it as UTC. A driver that does NOT declare the bit
 * is never sent the key by the engine; handed one by a direct caller, it
 * refuses the zone the same way (driver-sql on every dialect but PostgreSQL,
 * and driver-mongodb: `NOT_IMPLEMENTED` / 501) rather than answering the UTC
 * bucket.
 *
 * Kept off {@link DriverQuery} on purpose: `find()` / `count()` take that type
 * and no zone means anything to them, so a key they would silently drop is not
 * declared where they read.
 */
export type DriverAggregateQuery = DriverQuery & {
  /** Resolved IANA area/location zone to bucket dates on; absent = UTC. */
  timezone?: string;
};

/**
 * One field's change in {@link IDataDriver.incrementById}: add `by` to the stored
 * number, and write only if the result stays inside the bounds given.
 */
export interface DriverIncrement {
  /** The amount to add. Negative takes away. A finite number, never 0. */
  by: number;
  /** The lowest result allowed, inclusive. */
  min?: number;
  /** The highest result allowed, inclusive. */
  max?: number;
}

/**
 * How firmly {@link IDataDriver.rowHoldFor} holds a row until the transaction
 * ends.
 *
 * - `keep`: the row stays. Any number of transactions hold it so at the same
 *   time, and an update of the row goes on beside them; a delete of it waits.
 *   An update that changes a value under a unique index may wait like a delete.
 *   On MySQL only a delete that took `remove` first waits, not one sent alone.
 * - `change`: this transaction updates the row later. Another update, `change`
 *   and `remove` wait; `keep` does not.
 * - `remove`: this transaction is about to delete the row. Everything waits,
 *   `keep` too.
 *
 * A driver may bound how many locks one transaction takes for this, and past the
 * bound a `keep` and a `remove` do not wait for each other. On MySQL it is 4,096
 * lock rows for `remove`, and as many for `keep` and `change` together.
 */
export type DriverRowHold = 'keep' | 'change' | 'remove';

/**
 * How {@link IDataDriver.objectLockFor} takes the lock of an object. Any number
 * of transactions hold it `shared` at the same time. `exclusive` is held alone:
 * it waits for every other holder, and every other request waits for it.
 */
export type DriverObjectLockMode = 'shared' | 'exclusive';

/** One request for the lock of an object. */
export interface DriverObjectLockRequest {
  mode: DriverObjectLockMode;
  /** The open transaction that takes the lock and holds it to its end. */
  transaction: unknown;
  /**
   * How long to wait for the lock, in milliseconds. `0` asks without waiting, and
   * the answer may then be that it was not had. Any other wait that ends without
   * the lock throws `LOCK_CONFLICT` (409). On PostgreSQL that is a refused
   * statement: the transaction takes no further one until it is rolled back,
   * wholly or to a savepoint. So wait inside a unit or a savepoint that is then
   * undone, and send the whole operation again.
   */
  waitMs: number;
}

/**
 * The answer to a {@link DriverObjectLockRequest}.
 *
 * - `held`: the transaction holds the lock. `isolationLevel` is the level it
 *   runs at. What another holder committed before is seen by a later statement
 *   of this transaction at `read_committed` alone, so a caller that reads after
 *   the lock must look at it.
 * - `not-needed`: this database keeps the writers in order without a lock, and
 *   none was taken. A driver may answer so only where a transaction that wrote,
 *   or read with a lock, keeps every other writer out to its end, as SQLite's
 *   does. Where a caller cannot take that lock first, answer `undefined`.
 * - `not-had`: somebody else holds it, or waits for it. Only for `waitMs: 0`.
 */
export type DriverObjectLockAnswer =
  | { readonly lock: 'held'; readonly isolationLevel: IsolationLevel }
  | { readonly lock: 'not-needed' }
  | { readonly lock: 'not-had' };

/** What {@link IDataDriver.incrementById} writes on one row, in one statement. */
export interface DriverIncrementChange {
  /** The number fields to change, each by its amount. At least one. */
  increment: Readonly<Record<string, DriverIncrement>>;
  /** Ordinary values written beside them, as `update()` writes them. Names no field of `increment`, and not `id`. */
  set?: Record<string, unknown>;
  /** A condition the stored row must also meet, in the form `updateMany()` takes. */
  where?: DriverQuery['where'];
}

/** One record a save has written: which one, and what was done to it. No field values. */
export interface StoredSaveRecord {
  object: string;
  id: string;
  action: string;
}

/**
 * [ADR-0119 D4] What a save that may be sent twice hands to
 * {@link IDataDriver.beginShortTransaction}.
 */
export interface SaveReceipt {
  /** Stands for the caller's key. Two saves with the same `id` are one save. */
  id: string;
  /** Stands for the content. The same `id` with another fingerprint is refused. */
  fingerprint: string;
  /** Read just before COMMIT, for the answer to a save that comes again. */
  records?(): readonly StoredSaveRecord[];
}

/**
 * IDataDriver - Comprehensive Database Driver Interface
 * 
 * Pure TypeScript interface for all storage adapters (Postgres, Mongo, Excel, Salesforce).
 * Mirrors the capabilities described in `data/driver.zod.ts` (DriverInterfaceSchema) but
 * expressed as a TypeScript interface for type-safe implementation contracts.
 * 
 * This is the contract that all ObjectStack database drivers MUST implement.
 * Use `DriverCapabilitiesSchema` / `DriverConfigSchema` from `data/driver.zod.ts` for
 * runtime capability detection and configuration validation.
 * 
 * @see DriverCapabilitiesSchema for runtime capability flags
 * @see DriverConfigSchema for driver configuration validation
 */
export interface IDataDriver {
  /** Driver unique name (e.g., 'postgresql', 'sqlite', 'rest_api') */
  readonly name: string;

  /** Driver version */
  readonly version: string;

  /** Capabilities descriptor */
  readonly supports: DriverCapabilities;

  // ===========================================================================
  // Lifecycle Management
  // ===========================================================================

  /** Initialize connection pool or authenticate */
  connect(): Promise<void>;

  /** Close connections and cleanup resources */
  disconnect(): Promise<void>;

  /** Check connection health */
  checkHealth(): Promise<boolean>;

  /** Get connection pool statistics (optional) */
  getPoolStats?(): { total: number; idle: number; active: number; waiting: number } | undefined;

  // ===========================================================================
  // Raw Execution (Escape Hatch)
  // ===========================================================================

  /**
   * Execute a raw command/query native to the driver.
   * 
   * @param command - Raw command (SQL string, shell command, or API payload)
   * @param parameters - Bound parameters for safe execution
   * @param options - Driver options (transaction context, timeout)
   * @returns Raw result from the driver
   */
  execute(command: unknown, parameters?: unknown[], options?: DriverOptions): Promise<unknown>;

  // ===========================================================================
  // CRUD Operations
  // ===========================================================================

  /**
   * Find multiple records matching the structured query.
   * MUST return `id` as string. MUST NOT return implementation details like `_id`.
   *
   * **Paged reads MUST be deterministic.** Whenever `limit`/`offset` are used
   * to walk the result set, the driver MUST produce a total order — reading
   * page after page visits every matching row exactly once. The obligation
   * covers a paged read whatever its `orderBy`, including none at all, and it
   * holds across the whole walk rather than within one response.
   *
   * Two shapes break it, and they are the same defect at different strengths:
   *
   * - **A sort key that does not identify a row** (`orderBy: status`). No
   *   backend promises rows with equal keys keep the same relative arrangement
   *   between two queries — on MongoDB, `sort` + `skip`/`limit` on a non-unique
   *   key may return one document twice and never return another.
   * - **No `orderBy` at all**, which is the degenerate case of the first: every
   *   row ties with every other, so the *entire* page boundary is arbitrary.
   *   SQL leaves row order to the plan, and MongoDB's natural order moves when
   *   a document does.
   *
   * Drivers close both by ordering on a unique column of their own — appended
   * to a requested `orderBy`, or standing alone when there is none. Which
   * column, and whether the table has one at all, is the driver's knowledge,
   * which is why the obligation sits here and not in the query engine. A driver
   * that cannot name one is not free to reshuffle: it must return rows in an
   * order its own storage holds steady between reads (`driver-memory`), or the
   * guarantee is simply unavailable on that table and the driver says so.
   *
   * The failure this rules out is invisible in any single response: every page
   * is full, every row is real and belongs, and the duplicate sits several
   * screens away from the omission. Checked by the shared `PAGINATION_CASES`
   * and `PAGINATION_UNORDERED_CASES` fixtures
   * (`data/pagination-conformance.ts`) — a driver ships with those cases
   * running against it.
   *
   * Deliberately NOT covered: an **unpaged** read with no `orderBy`. Nothing is
   * being sliced, so no caller can be shown a partial view of the set, and
   * imposing an order there would change plan selection for the majority of
   * reads to buy nothing (objectstack#4363).
   */
  find(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown>[]>;

  // `findStream` was removed in 17.0.0 (#4484, ADR-0049 enforce-or-remove). It was a
  // REQUIRED method promising reads "optimized for large datasets to avoid memory
  // overflow" that nothing in either repository ever called — and two of its three
  // implementations awaited `find()` in full before yielding, so the one guarantee it
  // existed to make was the one it inverted. Large reads go through `find()` with
  // `limit`/`offset`, whose paged-read determinism IS enforced (see above and
  // `data/pagination-conformance.ts`). A real cursor-based read should be
  // reintroduced with the caller that needs it, not ahead of one.

  /**
   * Find a single record by query.
   * MUST return `id` as string. MUST NOT return implementation details like `_id`.
   *
   * The paged-read guarantee on {@link find} does **not** extend here, and the
   * distinction is deliberate rather than an oversight. This method promises
   * *a* matching record, never a position in a sequence, so there is no
   * partition for a second call to be inconsistent with. Engines reach a driver
   * with `limit: 1`, which is shaped exactly like page one of a walk — and a
   * driver that read it that way would impose an ORDER BY on the single hottest
   * read in the system, for which `ORDER BY <key> LIMIT 1` is the classic shape
   * that makes a planner abandon the predicate's own index. A driver that wants
   * a deterministic single-row read should be handed an `orderBy`, which is a
   * thing the caller can express (objectstack#4363).
   */
  findOne(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown> | null>;

  /**
   * Create a new record.
   * MUST return `id` as string. MUST NOT return implementation details like `_id`.
   */
  create(object: string, data: Record<string, unknown>, options?: DriverOptions): Promise<Record<string, unknown>>;

  /**
   * Update an existing record by ID.
   * MUST return `id` as string. MUST NOT return implementation details like `_id`.
   * @returns The updated record, or `null` if no record with that id exists —
   * the same "addressed one row, which may not exist" shape as {@link findOne},
   * and the not-found vocabulary {@link delete} already carries (`false`). A
   * driver configured to throw on missing records (`strictMode`) throws
   * instead of returning `null`.
   */
  update(object: string, id: string | number, data: Record<string, unknown>, options?: DriverOptions): Promise<Record<string, unknown> | null>;

  /**
   * Upsert (Update or Insert) a record.
   */
  upsert(object: string, data: Record<string, unknown>, conflictKeys?: string[], options?: DriverOptions): Promise<Record<string, unknown>>;

  /**
   * Delete a record by ID.
   * @returns True if deleted, false if not found.
   */
  delete(object: string, id: string | number, options?: DriverOptions): Promise<boolean>;

  /**
   * Count records matching a query.
   */
  count(object: string, query?: DriverQuery, options?: DriverOptions): Promise<number>;

  /**
   * Native aggregation pushdown: execute `query.groupBy` / `query.aggregations`
   * inside the store and return the ALREADY-GROUPED rows.
   *
   * What the engine passes (objectql `engine.ts`, `ObjectQL.aggregate`): the
   * object name; the full query AST it built for the read (`where`, `groupBy`,
   * `aggregations`, `orderBy`, `limit`, ...) — the same {@link DriverQuery}
   * `find()` receives, so a value that satisfies `find` satisfies this; and the
   * per-call {@link DriverOptions}. Presence IS the capability test: the engine
   * dispatches on `typeof driver.aggregate === 'function'` — the rule
   * `data/driver.zod.ts` states for `DriverCapabilities`, and why there is
   * deliberately no `queryAggregations` bit — and otherwise falls back to
   * `find()` plus in-memory grouping. Two things the engine keeps for itself
   * even when it dispatches here: `having` is applied AFTER this call, over the
   * returned rows (#4286); and a non-UTC `timezone` with date bucketing
   * (ADR-0053 Phase 2 D2 as amended) reaches this method only on a driver that
   * declares `supports.zonedDateBucketing`, as the resolved zone name in
   * {@link DriverAggregateQuery.timezone}; on every other driver it forces the
   * in-memory path, so such a driver never sees a zone here.
   * `aggregations[].filter` (#10576) reaches this method only on a driver
   * that declares `supports.aggregationFilter` (#33698, `DriverCapabilities`),
   * which then evaluates each measure's filter with the in-memory path's
   * answers except where `DriverCapabilities.aggregationFilter` states a
   * latitude (text compares by the backend collation, as in `where`); on every
   * other driver it forces the in-memory path.
   *
   * What a driver returns: one row per group, keyed by the `groupBy` field
   * names and by each aggregation's `alias`, with the per-function value
   * semantics `data/aggregation-conformance.ts` pins for every face that
   * lowers this vocabulary. The engine's `having` filter reads exactly those
   * keys, so a mis-keyed row does not error — it silently fails to match.
   *
   * Declared for the reason `introspectSchema` gives below: the engine reached
   * this verb by duck-typing with no signature to mis-match against, so
   * `aggregate(query, object)` with the arguments swapped, or a non-row
   * result, compiled clean and surfaced only downstream of `having`. Optional,
   * matching the presence test — a driver without native aggregation
   * (driver-rest today) omits the member and stays conformant, served by the
   * fallback. A wider parameter union (driver-memory also accepts a raw
   * pipeline) or a looser return type stays assignable; what is refused is a
   * wrong argument order or a non-array result.
   */
  aggregate?(object: string, query: DriverAggregateQuery, options?: DriverOptions): Promise<Record<string, unknown>[]>;

  // ===========================================================================
  // Bulk Operations
  // ===========================================================================

  /** Create multiple records in a single batch */
  bulkCreate(object: string, dataArray: Record<string, unknown>[], options?: DriverOptions): Promise<Record<string, unknown>[]>;

  /** Update multiple records in a single batch */
  bulkUpdate(object: string, updates: Array<{ id: string | number; data: Record<string, unknown> }>, options?: DriverOptions): Promise<Record<string, unknown>[]>;

  /** Delete multiple records in a single batch */
  bulkDelete(object: string, ids: Array<string | number>, options?: DriverOptions): Promise<void>;

  /** Update multiple records matching a query (optional) */
  updateMany?(object: string, query: DriverQuery, data: Record<string, unknown>, options?: DriverOptions): Promise<number>;

  /**
   * Change number fields of one row by an amount, as ONE atomic change (optional).
   *
   * Reading a number, adding to it and writing it back loses changes: two
   * buyers of the last unit both read 1 and both write 0. Here no other writer
   * comes between the check and the write, so of many concurrent calls exactly
   * as many succeed as the bound allows.
   *
   * - **All or nothing.** Every field of `increment` and `set` is written, or
   *   none is. `updated_at` is stamped as `update()` stamps it.
   * - **Answers the row it wrote**, as `update()` presents it. The numbers are
   *   this call's own result, not those of a writer that came after it.
   * - **Answers `null` when nothing was written**: no such row (or none in the
   *   caller's tenant scope), a result outside a bound, an empty (null) field,
   *   or a `where` the row does not meet. An empty field is never read as 0.
   *   Which of these it was is the caller's to ask. A call that wrote never
   *   answers `null`: `id` in the change is refused (a `TypeError`), and a
   *   written row that cannot be read back throws.
   * - **Decimals are decimal.** Taking 0.1 three times from 0.3 leaves 0 and
   *   passes `min: 0`. A database that stores a float (SQLite) is exact while
   *   the stored number, the amount and the result have at most 15 digits,
   *   counted at the longer scale: 12.5 less 0.0000001 has 9.
   * - **A change is not rounded away unseen.** A driver refuses a column
   *   whose type it finds would do that (`NOT_IMPLEMENTED` / 501), such as a
   *   4-byte float, which stores 20000000 less 1 as 20000000. Past 2^53
   *   (9007199254740992) a JavaScript number, and an 8-byte float column, no
   *   longer hold every whole number, so an amount can be lost there: adding 1
   *   changes nothing on SQLite and still answers the row.
   * - **No other writer in between.** A driver that cannot keep that omits the
   *   member, or refuses the call (`NOT_IMPLEMENTED` / 501) where one class
   *   serves a backend that can and one that cannot. A read followed by a
   *   separate write does not keep it.
   *
   * Field rules are not judged here: whether the field may be changed, and what
   * its declaration allows, is the caller's to settle before the call.
   */
  incrementById?(object: string, id: string | number, change: DriverIncrementChange, options?: DriverOptions): Promise<Record<string, unknown> | null>;

  /**
   * A read of `object` that also holds the rows it returns until
   * `options.transaction` ends, as firmly as `hold` says ({@link DriverRowHold}).
   *
   * A delete looks for the records that refer to it and then removes the
   * record; a save checks that the records its links name exist and then
   * writes. Without a hold the one can pass between the look and the write of
   * the other, and a link to a deleted record is stored. So the engine takes
   * `remove` before a delete looks, and `keep` before a save writes, each in the
   * transaction of its own write.
   *
   * - **Inside a transaction only.** The read refuses options that carry none
   *   (`PRECONDITION_REQUIRED` / 428): nothing would end the hold.
   * - **Waits, then answers what is there.** A read that meets a hold it cannot
   *   stand beside waits for that transaction to end. A row that was deleted by
   *   then is not in the answer.
   * - **A wait that fails throws**, and never answers without the rows: the
   *   engine reads a missing row as a deleted record. A deadlock, or a lock that
   *   is not free in time, is `LOCK_CONFLICT` (409); any other end of the wait,
   *   such as a statement timeout, is the read's own fault. The engine ends the
   *   transaction and does not try again; the caller sends the operation again.
   * - **Assumes `READ COMMITTED`**: a later statement of the same transaction
   *   sees what the transaction it waited for has committed. The delete relies
   *   on it, because it looks for referring records after the wait. In a
   *   transaction at `REPEATABLE READ` or `SERIALIZABLE` the hold is taken all
   *   the same, but the look reads the older state and can miss the record that
   *   a save has just committed.
   * - **Answers `undefined`** when it cannot promise the hold for this object:
   *   a database without such a lock, a table that is a view over parts, a MySQL
   *   server whose lock table is not ready. Ask again for each operation. The
   *   member itself is optional for the same reason. The engine then goes on
   *   with the statements it would send without it, and the two can pass each
   *   other as described above.
   *
   * `DriverOptions.lockRows` cannot say this: it is a yes or no, and its lock
   * is the one of `change`.
   *
   * With `DriverOptions.skipLockedRows` in its options the read does not wait: it
   * leaves out the rows its own hold would wait for. On SQLite it takes the
   * file's write lock, for `keep` too, so there it answers every row or none.
   * Only a direct caller can ask for that; the engine sends the option to no
   * driver.
   */
  rowHoldFor?(
    object: string,
    hold: DriverRowHold,
  ): ((query: DriverQuery, options: DriverOptions) => Promise<Record<string, unknown>[]>) | undefined;

  /**
   * A lock that is named by `object` and held by a transaction to its end, to
   * keep two kinds of writers in order where no row stands for both (ADR-0172
   * D2). A record write takes it `shared` before it reads the sharing rules of
   * its object, and a write of such a rule takes it `exclusive`. When both have
   * committed, one of them has seen the other.
   *
   * It locks no row and no table: a writer that does not ask is not stopped. The
   * name is all that counts, and every process on one database, of whatever
   * release, must make the same lock of the same name.
   *
   * - **Inside a transaction only.** A request without one is refused
   *   (`PRECONDITION_REQUIRED` / 428). Rolling back a savepoint in which it was
   *   taken may give it up or keep it, depending on the database.
   * - **Served in turn.** A request waits for the holders and for those that
   *   asked before it, and for none that asks later, so a stream of `shared`
   *   requests does not keep an `exclusive` one waiting for good. A transaction
   *   that holds the lock has it again at once.
   * - **Two statements.** What the lock protects is read in a statement sent
   *   after the answer. Asked for in one statement with the lock, a read answers
   *   from before the wait.
   *
   * **`undefined`, or no such member, means that this database cannot keep the
   * order**, and the caller must not serve what depends on it. A database that
   * keeps it without a lock says so in its answer (`not-needed`).
   */
  objectLockFor?(object: string): ((request: DriverObjectLockRequest) => Promise<DriverObjectLockAnswer>) | undefined;

  /** Delete multiple records matching a query (optional) */
  deleteMany?(object: string, query: DriverQuery, options?: DriverOptions): Promise<number>;

  // ===========================================================================
  // Record Numbers (`autonumber`, #25073)
  // ===========================================================================

  /**
   * Issue the record numbers of rows the caller is about to insert, ahead of
   * the write — the public form of a driver that owns its `autonumber`
   * counter (`supports.autonumber: true`).
   *
   * Such a driver fills an empty `autonumber` slot inside `create()` /
   * `bulkCreate()`, the last moment before the row is stored, so a value
   * computed FROM the number (a stored field whose `expression` reads it) was
   * computed before the number existed. Through this member the engine asks
   * for the numbers after validation, computes what reads them, and hands
   * `create()` / `bulkCreate()` a row that already carries its number: one
   * write, no transaction, and the driver stays the one owner of the counter
   * (ADR-0034 §3).
   *
   * **Issue** (no `afterCollision`): fill every `autonumber` field a row
   * leaves empty (`undefined`, `null` or `''`) from the driver's own counter,
   * in place, exactly as `create()` would have filled it; a field the row
   * already carries is the caller's and is left alone. Answers, index-aligned
   * with `rows`, the names of the fields filled on each row. A row whose
   * number cannot be issued (an interpolated `{field}` token is empty) is
   * refused by a throw, as `create()` refuses it.
   *
   * **After a collision** (`afterCollision` is the error a `create()` /
   * `bulkCreate()` of exactly these row objects raised, after an issue call
   * filled them): decide whether that error is a unique violation on a number
   * this member issued to them. If it is, re-seed each counter the collision
   * proves stale, EMPTY the slots on these rows that drew from it, and answer
   * those field names per row; the caller then issues again and recomputes
   * what reads the numbers. Otherwise answer an empty list for every row and
   * change nothing: the error is the caller's to see (a duplicate on a value
   * the caller typed; a collision inside a caller's transaction, which cannot
   * be retried on the same handle). `rows` must be the very objects the issue
   * call filled, because the driver may recognise its own numbers by them.
   *
   * Optional: a driver that leaves the number to the engine (no
   * `supports.autonumber`) omits it, and so may a driver that owns its counter
   * but cannot issue ahead of the write; the engine then leaves the number to
   * `create()` and says once that a stored expression reading it cannot see it.
   */
  issueAutonumbers?(
    object: string,
    rows: Record<string, unknown>[],
    options?: DriverOptions,
    afterCollision?: unknown,
  ): Promise<string[][]>;

  /**
   * Whether the database makes the key of a new row of `object` that is sent
   * without an `id`, so that no key the caller makes up would be stored: an
   * identity or auto-increment column, a `serial`, SQLite's
   * `INTEGER PRIMARY KEY`. It answers what `create()` does with such a row.
   *
   * A bulk writer asks before it writes. Where the answer is `false` it may
   * name each row itself, and after a lost answer ask by that name which rows
   * were stored. Where it is `true` nothing tells its row from another's, so
   * it must not send the row a second time.
   *
   * Optional: a driver that omits it takes the caller's key on every object it
   * serves, and callers read "absent" as `false`.
   */
  databaseMakesKey?(object: string, options?: DriverOptions): Promise<boolean>;

  /**
   * New keys for `count` rows of `object`, each of the form `create()` gives a
   * row sent without an `id`, so that the key column holds it: an external
   * table may key on a text too short for a UUID, or on a UUID column that
   * takes nothing else. Nothing is reserved or written.
   *
   * A bulk writer that names its rows before the write takes the names from
   * here. `undefined` says that the driver has no form to ask for: the database
   * makes the key ({@link databaseMakesKey}), or the platform made the table
   * and its key column holds any id a caller makes up.
   *
   * Optional: callers read "absent" as `undefined`.
   */
  makeKeys?(object: string, count: number, options?: DriverOptions): Promise<string[] | undefined>;

  // ===========================================================================
  // Temporal Storage Convention (ADR-0053 D-A1/D-A2, #3912)
  // ===========================================================================
  //
  // A driver is the single source of truth for how a `Field.date` /
  // `Field.datetime` / `Field.time` value is physically stored on its
  // dialect. Any surface
  // that builds queries OUTSIDE the driver's own find()/filter path — the
  // analytics native-SQL strategy today, any future raw-query strategy — must
  // route its temporal comparands AND its column references through these two
  // hooks rather than re-deriving the storage form from the value's textual
  // shape (the drift that produced #3912).
  //
  // The two hooks are a pair on purpose: #3912's lesson is that coercing the
  // comparand alone is NOT sufficient on a dialect whose stored form can
  // diverge from the bound form — the column side of the comparison has to be
  // normalised by the same authority. A driver that implements one without
  // the other reintroduces half the bug, so implement both or neither.
  //
  // Both are optional with identity semantics: a driver whose storage form IS
  // the wire form (memory, mongo) simply omits them, and callers treat
  // "absent" exactly like "returns the input unchanged".

  /**
   * Coerce a filter comparand to the on-disk storage form of `field` on
   * `objectName` — e.g. an ISO instant for a canonical-text datetime column,
   * `YYYY-MM-DD` text for a `Field.date`, canonical `HH:MM:SS[.fff]` text
   * for a `Field.time` (#3994), a dialect-spelled datetime literal
   * where the dialect cannot parse ISO-8601. Non-temporal fields and
   * uninterpretable values are returned unchanged.
   */
  temporalFilterValue?(objectName: string, field: string, value: unknown): unknown;

  /**
   * The companion for the LEFT side of the same comparison: given the SQL the
   * caller was going to emit for the column (an already-quoted, possibly
   * qualified reference), return the SQL it must emit instead so the column
   * reads in the same storage form {@link temporalFilterValue} coerces the
   * comparand into. Returns `columnSql` verbatim for every column that needs
   * no normalisation — which is every column on a fully-converged database.
   */
  temporalFilterColumnSql?(objectName: string, field: string, columnSql: string): string;

  // ===========================================================================
  // Transaction Management
  // ===========================================================================

  /**
   * Begin a new database transaction.
   *
   * ⛔ Implementing this method is NOT by itself a claim that the transport
   * honours transactions, because a subclass inherits it. A transport that
   * cannot carry a handle — one whose data methods never receive
   * `options.transaction` — declares `supports.transactionsUnsupported: true`
   * and the engine takes the declared non-transactional path (ADR-0119 D1)
   * instead of calling this. `driverSupportsTransactions()` in
   * `data/driver.zod.ts` is the one predicate that answers the question.
   *
   * [#44872] `isolationLevel` is a request the driver answers for. The
   * transaction runs at that level, or at a stricter one where the database has
   * only that (SQLite is always serializable). A level the driver cannot give is
   * refused with `NOT_IMPLEMENTED` / 501 before anything is opened, never
   * replaced by a weaker one. Without the option the database's own default
   * applies, and that differs: read committed on PostgreSQL, repeatable read on
   * MySQL, where a plain read after a lock can then answer older data.
   *
   * The engine asks for `read_committed`. The in-memory driver has no isolation
   * at all and takes every request.
   *
   * @returns A transaction handle to pass via `options.transaction`.
   */
  beginTransaction(options?: { isolationLevel?: IsolationLevel }): Promise<unknown>;

  /**
   * [ADR-0119 D4] Open a short write transaction for ONE save, on a transport
   * that has no ordinary one. `commit` and `rollback` end it, and the handle
   * travels in `options.transaction` like any other.
   *
   * Called only where `supports.shortTransactions` is set
   * (`driverSupportsShortTransactions()`). A driver that implements it:
   *
   *  - ends the transaction by itself after a few seconds, because every other
   *    write to the database waits meanwhile;
   *  - gives up when the database was not free within `maxWaitMs`;
   *  - refuses every later statement of one that has ended, and never sends it
   *    outside the transaction;
   *  - answers a COMMIT whose outcome it does not know with the code
   *    `ERR_TRANSACTION_OUTCOME_UNKNOWN`, never as rolled back;
   *  - with a `receipt`, stores one save per `receipt.id`. When it is stored
   *    already, this call throws and nothing runs: an error that carries the
   *    stored records in `storedSaveRecords`, or `ERR_IDEMPOTENCY_KEY_REUSED`
   *    when the content differs. `commit` throws the same, with this save rolled
   *    back, when its own COMMIT was lost and another save took the key meanwhile;
   *  - when it ended by itself, says why in the handle's `endedEarly`, an
   *    `Error`. The engine answers the save with that, and not with what a
   *    check inside made of a read that was refused.
   */
  beginShortTransaction?(options?: { maxWaitMs?: number; receipt?: SaveReceipt }): Promise<unknown>;

  /** Commit the transaction */
  commit(transaction: unknown): Promise<void>;

  /** Rollback the transaction */
  rollback(transaction: unknown): Promise<void>;

  // ===========================================================================
  // Schema Management
  // ===========================================================================

  /**
   * Synchronize the database schema with the Object definition.
   * Idempotent: creates tables if missing, adds columns, updates indexes.
   */
  syncSchema(object: string, schema: unknown, options?: DriverOptions): Promise<void>;

  /**
   * Batch-synchronize multiple object schemas with fewer round-trips.
   *
   * Drivers that set `supports.batchSchemaSync = true` MUST implement this.
   * The engine calls it once with all `{ object, schema }` pairs instead
   * of calling `syncSchema()` N times, reducing network overhead for
   * remote drivers.
   */
  syncSchemasBatch?(schemas: Array<{ object: string; schema: unknown }>, options?: DriverOptions): Promise<void>;

  /**
   * Register a federated (external) object's read metadata WITHOUT running DDL
   * (ADR-0015). For datasources with `schemaMode !== 'managed'`, the schema is
   * owned by the remote database, so `syncSchema()`/`initObjects()` (which run
   * DDL) are forbidden. Drivers that support federation implement this to record
   * the physical remote table (`external.remoteName` / `remoteSchema`) and the
   * per-object read-coercion metadata so queries resolve to the remote table.
   * Optional: drivers that don't support federation simply omit it (the engine
   * skips external objects for them).
   */
  registerExternalObject?(schema: unknown): void | Promise<void>;

  /**
   * Register MANAGED objects' read/write metadata WITHOUT running DDL — the
   * managed sibling of {@link registerExternalObject}.
   *
   * A driver that encodes values from an object's DECLARED field types (the SQL
   * driver's JSON / boolean / numeric / date / datetime / time coercion
   * registries, its auto_number descriptors and its tenant-isolation column)
   * normally learns them as a side effect of `syncSchema()`. A deployment that
   * manages DDL out-of-band (`skipSchemaSync` / `OS_SKIP_SCHEMA_SYNC=1`) never
   * calls that — so without this entry point the driver serves writes while
   * knowing nothing about the objects, and every value is encoded by whatever
   * the underlying database client does with a bare JS value. On Postgres that
   * rejects an array on a JSON field outright and silently stores `[]` as `{}`.
   *
   * Implementations MUST NOT issue DDL, probe for existence, or otherwise touch
   * the database here: the flag this serves exists to protect a cold-start
   * budget, so registration has to be pure in-memory bookkeeping. Idempotent —
   * the engine re-drives it after every metadata reload.
   *
   * Optional: a driver that needs nothing from the declaration on such a start
   * (memory) simply omits it, and the engine skips it. `driver-mongodb` takes
   * only the objects it does not serve from it (`unique: 'company'`).
   */
  registerObjectMetadata?(schemas: unknown[]): void | Promise<void>;

  /**
   * What this driver's schema synchronisation has DONE since `connect()`:
   * how many tables it created, and how many it found already present.
   *
   * The pair answers a question no other surface can: **was this datastore
   * empty when the process reached it?** `existing === 0 && created > 0` means
   * every table here was made by this boot — nothing preceded it, so no row
   * written by an earlier version can exist. That is an observation of
   * creating a store, not an inference from finding one that looks empty, and
   * it is what lets a fresh deployment attest data migrations it can never
   * need (ADR-0104's 2026-07-30 addendum, #3438).
   *
   * Counts tables the driver actually inspected: deferred DDL (`os migrate
   * plan`) and skipped sync leave both at zero, which reads as "cannot say"
   * and keeps the conservative posture. A table that existed and was rebuilt
   * counts as `existing` — it was here before us.
   *
   * Optional and purely observational; drivers that omit it simply cannot
   * vouch for a store's newness.
   */
  getSchemaSyncStats?(): { created: number; existing: number };

  /**
   * Introspect the live physical schema this driver is connected to
   * (ADR-0015): table names, columns, and primary-key membership, as the
   * spec's ONE introspection shape — {@link IntrospectedSchema}.
   *
   * The return type is CONTRACTUAL, and it is declared here for the same
   * reason `DatasourceDriverHandle.introspectSchema` was typed by #11381
   * (option C of the #11123 ruling): a custom driver has TWO documented roads
   * into the same runtime read — the host-factory handle, and direct
   * `IDataEngine.registerDriver()` — and until #11493 only the first was
   * reachable by a compiler. A driver author implementing THIS interface had
   * no signature to mis-match against, so a column flag spelled `isPrimary`,
   * or a bare `{ tables }` with no `dialect`/`introspectedAt`, compiled clean
   * and surfaced only as a federated table whose records silently could not
   * be located or updated (absorbed by the PR #11001 runtime shim). Declared
   * here, `tsc` refuses the mis-shape at the offending field on either road.
   *
   * Extra facts a richer driver carries stay legal — driver-sql's table-level
   * `primaryKeys` / `foreignKeys`, per-column `isUnique` / `maxLength` ride
   * on declared types that EXTEND the spec contract, and assignability
   * admits them. What is refused is a WRONG spelling of a declared key,
   * which is the defect class this seam has actually shipped.
   *
   * Optional: introspection is a capability, not an obligation — drivers
   * without it (memory, mongodb today) simply omit the member and stay
   * conformant. The engine's `introspectDatasource()` answers their absence
   * with a named error rather than a guess.
   */
  introspectSchema?(): Promise<IntrospectedSchema>;

  /** Drop the underlying table or collection (destructive) */
  dropTable(object: string, options?: DriverOptions): Promise<void>;

  /**
   * Reclaim free space after bulk deletions (ADR-0057 §3.4). SQLite issues
   * `PRAGMA incremental_vacuum` (pairs with the `auto_vacuum=INCREMENTAL`
   * connect-time default); engines with their own background reclamation
   * (Postgres autovacuum) may no-op. Optional — the LifecycleService calls
   * it best-effort after every sweep that deleted rows.
   */
  reclaimSpace?(options?: DriverOptions): Promise<void>;

  /**
   * Analyze query performance.
   * Returns execution plan without executing the query (optional).
   */
  explain?(object: string, query: DriverQuery, options?: DriverOptions): Promise<unknown>;
}
