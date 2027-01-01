// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MongoDB Driver for ObjectStack
 *
 * Implements the IDataDriver contract using the official MongoDB Node.js driver.
 * Provides native document database operations with full support for
 * ObjectStack's query protocol, aggregations, transactions, and streaming.
 */

import type { DriverOptions, ValueShapeFieldDef } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import type { DriverAggregateQuery, DriverQuery, IDataDriver } from '@objectstack/spec/contracts';
import { StandardErrorCode } from '@objectstack/spec/api';
import type { IsolationLevel } from '@objectstack/spec/shared';
import {
  MongoClient,
  Db,
  Collection,
  ClientSession,
  type Document,
  type Filter,
  type FindOptions,
  type MongoClientOptions,
} from 'mongodb';
import { nanoid } from 'nanoid';
import { translateFilter, type ValueShapeResolver } from './mongodb-filter.js';

/**
 * [#20444] Each field's declared value shape — the `type` and `multiple` slice
 * `expandEmptyOperator` reads — for the fields that declare a `type`. The RAW
 * `type` is read: a field with none has no row of the ruled 「is empty」 table,
 * and inventing one here would answer `$empty` with a row nobody declared.
 */
function indexValueShapes(fields: Record<string, unknown> | undefined): Map<string, ValueShapeFieldDef> {
  const out = new Map<string, ValueShapeFieldDef>();
  for (const [name, def] of Object.entries(fields ?? {})) {
    const type = (def as { type?: unknown } | null | undefined)?.type;
    if (typeof type !== 'string' || type === '') continue;
    out.set(name, { type, multiple: (def as { multiple?: unknown }).multiple === true });
  }
  return out;
}
import {
  coerceTemporalValue,
  indexTemporalFields,
  type TemporalFieldKind,
  type TemporalFieldKindResolver,
} from './mongodb-temporal.js';
import {
  buildAggregationPipeline,
  postProcessAggregation,
  MONGODB_DATE_GRANULARITIES,
} from './mongodb-aggregation.js';
import { assertNoCompanyUnique, declaresCompanyUnique, syncCollectionSchema, dropCollection } from './mongodb-schema.js';
import { optionOrderPipeline } from './mongodb-option-order.js';
import {
  assertSingleTenantPosture,
  assertObjectsNotTenantScoped,
} from './mongodb-tenancy-guard.js';
import { isStandaloneHello, refusalForUnitFault, standaloneStoreWarning } from './mongodb-standalone-unit.js';
import { createLogger, type Logger } from '@objectstack/core';

const DEFAULT_ID_LENGTH = 16;

/**
 * [#44872] The isolation levels a MongoDB transaction gives, with the read
 * concern that gives each. `undefined` is the client's own: such a transaction
 * reads committed documents only. One snapshot for the whole transaction, on a
 * sharded cluster too, takes read concern `snapshot`.
 */
const READ_CONCERNS: ReadonlyMap<string, 'snapshot' | undefined> = new Map<IsolationLevel, 'snapshot' | undefined>([
  ['read_uncommitted', undefined],
  ['read_committed', undefined],
  ['repeatable_read', 'snapshot'],
  ['snapshot', 'snapshot'],
]);

/**
 * Drop every own key whose value is `undefined` (#9276).
 *
 * Structural twin of `withoutUndefinedOwnKeys` in
 * `@objectstack/driver-memory`'s `memory-driver.ts`, which carries the
 * CANONICAL statement of the rule — a row says either "the key is absent" or
 * "the key holds a value", and an own key holding `undefined` is neither, so
 * every consumer downstream has to invent a reading of it. Duplicated rather
 * than imported for the same reason `toStorageForms` is duplicated across the
 * two driver packages: they share no code, and neither depends on the other.
 *
 * ## What this driver did, measured, and why it is worse than the memory one
 *
 * The defect here is a SPLIT between two doors of the same driver. `create`
 * returns the object it built in process, so an explicitly-`undefined` field
 * came back as an own key holding `undefined`; but the MongoClient default is
 * `ignoreUndefined: false` (this driver sets no override), so what BSON stored
 * for that same field was `null` — a value. Measured on `origin/main`:
 * `create()` said own-key-`undefined` (which CEL reads as absent) and a
 * subsequent `find()` said `null` (which CEL reads as a present key holding
 * null). One write, two answers, from one driver.
 *
 * Dropping the key on the INSERT doors closes both halves at once: nothing
 * ambiguous is returned, and nothing is stored for a field that was given no
 * value, so `create()` and `find()` agree and both match a row where the field
 * was simply never written.
 *
 * ⚠️ Scope is the insert doors ONLY. `$set`-shaped patches (`update`,
 * `updateMany`, `bulkUpdate`, and the `$set` half of `upsert`) neither emit
 * this shape nor could be changed without answering "what does a patch
 * carrying `undefined` mean" — clear the field, or leave it standing — which
 * is a storage-contract question, not this normalisation's to settle.
 *
 * Filter behaviour is unaffected: `$null: true` lowers to `$eq: null` and
 * `$null: false` to `$ne: null`, and MongoDB matches a missing field and a
 * stored `null` identically under both.
 *
 * Returns the input unchanged (same reference) when there is nothing to drop.
 */
function withoutUndefinedOwnKeys<T extends Record<string, unknown>>(record: T): T {
  let out: Record<string, unknown> | undefined;
  for (const key of Object.keys(record)) {
    if (record[key] !== undefined) continue;
    out ??= { ...record };
    delete out[key];
  }
  return (out as T) ?? record;
}

/**
 * [#34598] The non-UTC reference zone an `aggregate()` query asks its date
 * buckets to be read in (`DriverAggregateQuery.timezone`, ADR-0053 Phase 2 D2
 * as amended), or `undefined` when there is none to read: no `timezone`, the
 * `UTC` the engine never sends but a direct caller may, or a query with no
 * `dateGranularity` item (no bucket reads a zone). The same reading as
 * driver-sql's `zonedBucketOf`, so the two faces refuse the same population.
 */
function zonedBucketOf(query: DriverAggregateQuery): string | undefined {
  const zone = query.timezone;
  if (zone === undefined || zone === 'UTC') return undefined;
  const bucketed = (query.groupBy ?? []).some((g) => typeof g === 'object' && g !== null && !!g.dateGranularity);
  return bucketed ? zone : undefined;
}

/**
 * [#34598] A direct `aggregate()` caller asked for date buckets in a non-UTC
 * reference zone. This driver lowers a bucket with `$dateToString` and no
 * `timezone` operand, so every bucket it emits is a UTC calendar label; it
 * does not declare `supports.zonedDateBucketing`, and the engine therefore
 * never sends it a zone (it buckets such a query in memory). Reaching this
 * means a caller went around that bit. Answered as driver-sql's `dialect`
 * cause is answered, first sentence for first sentence: a capability gap in
 * the backend, NOT_IMPLEMENTED / 501 (ADR-0112) — never the UTC bucket, which
 * is the plausible wrong answer this refusal exists to prevent.
 */
function refuseZonedDateBucket(zone: string): never {
  const err = new Error(
    `Date bucketing in the reference timezone '${zone}' is not supported by this backend (driver-mongodb). ` +
      `This is a capability gap in the backend, not a mistake in the query, which is why it answers ` +
      `NOT_IMPLEMENTED/501. A driver publishes zone-aware bucketing as \`supports.zonedDateBucketing\`; ` +
      `the engine buckets a non-UTC zone in memory on every driver without it, which is always correct.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  throw err;
}

// ── Configuration ────────────────────────────────────────────────────────────

/**
 * MongoDB driver configuration.
 */
export interface MongoDBDriverConfig {
  /** MongoDB connection URI (e.g., 'mongodb://localhost:27017/mydb') */
  url: string;
  /** Database name (overrides the database in the URI) */
  database?: string;
  /** Maximum connection pool size */
  maxPoolSize?: number;
  /** Minimum connection pool size */
  minPoolSize?: number;
  /** Connection timeout in milliseconds */
  connectTimeoutMS?: number;
  /** Server selection timeout in milliseconds */
  serverSelectionTimeoutMS?: number;
  /** Additional MongoClient options */
  options?: MongoClientOptions;
}

// ── MongoDB Driver ───────────────────────────────────────────────────────────

/**
 * MongoDB Driver for ObjectStack.
 *
 * Implements the IDataDriver contract via the official MongoDB driver.
 * Uses native MongoDB queries, aggregation pipelines, and transactions.
 *
 * **Single-tenant only (#3724).** This driver implements no row-level tenant
 * isolation — it ignores `DriverOptions.tenantId`, so reads carry no tenant
 * predicate and writes are not stamped with a tenant column. Rather than serve
 * a multi-tenant deployment unisolated, it **refuses to start** in one: see
 * `mongodb-tenancy-guard.ts`, wired into the constructor + {@link connect}
 * (deployment posture) and {@link syncSchema} / {@link syncSchemasBatch}
 * (object metadata).
 */
export class MongoDBDriver implements IDataDriver {
  public readonly name: string = 'com.objectstack.driver.mongodb';
  public readonly version: string = '1.0.0';

  /**
   * Capability advertisement (#4634, ADR-0049): only the bits with an engine
   * reader survive. This driver batches its schema DDL round-trips
   * ({@link syncSchemasBatch}), so it opts in via the one bit the engine ANDs
   * with method presence. It owns no persistent autonumber sequences, so
   * `autonumber` stays absent and the engine keeps that fallback. Everything the
   * old 30-bit literal declared is expressed by the methods this class
   * implements.
   *
   * [#7580] `queryDateGranularity` is now PUBLISHED, where it used to be
   * deliberately absent. `buildAggregationPipeline` lowers a
   * `dateGranularity`-bearing `groupBy` into `$dateToString` bucket labels
   * server-side, so `engine.aggregate` may push a bucketed aggregate down here
   * instead of fetching every row and bucketing it in JS. The record published
   * is the builder's own `MONGODB_DATE_GRANULARITIES` — not a second literal
   * that could drift from it — because an advertised granularity the builder
   * then refuses turns a query the engine used to answer into a 501.
   *
   * What this bit does NOT claim: agreement with a real mongod. The lowering's
   * `$dateToString` / `$convert` semantics are documentation-derived and held to
   * the engine's labels by an in-process evaluator, because this fleet cannot
   * fetch a mongod binary (#5517) — the bound is stated in full at the top of
   * `mongodb-date-bucket-parity.test.ts`, and it is the reason that suite exists
   * rather than an enrolment in `checkDateBucketParity`, which needs a server.
   *
   * Timezones stay engine-side: this driver does not declare
   * `supports.zonedDateBucketing`, so `engine.aggregate` buckets any non-UTC
   * reference zone in memory (ADR-0053 Phase 2 D2 as amended) and the query it
   * hands this driver carries no `timezone`. The lowering takes no zone, so
   * every bucket here is a UTC calendar label. [#34598] A DIRECT caller can
   * still pass `DriverAggregateQuery.timezone`; {@link aggregate} answers a
   * non-UTC zone on a date bucket with NOT_IMPLEMENTED / 501 rather than the
   * UTC bucket. Absent or `UTC` buckets in UTC, as it always has.
   *
   * `phoneDigitsMatch`: `translateFilter` lowers a `PhoneDigits` comparand to a
   * `$regex`, so `$search` writes it for a `phone` field here.
   */
  public readonly supports = {
    batchSchemaSync: true,
    queryDateGranularity: MONGODB_DATE_GRANULARITIES,
    phoneDigitsMatch: true,
  };

  private client: MongoClient;
  private db!: Db;
  private config: MongoDBDriverConfig;

  /**
   * [ADR-0120 D6] The objects that declare `unique: 'company'`, each with that
   * schema ({@link noteCompanyUniques}). The platform's two sync passes log a refused
   * sync and go on to serve the object, so the refusal is kept here and
   * {@link getCollection} repeats it on every read and write: such an object
   * holds no record its declaration does not cover.
   */
  private refusedObjects = new Map<string, unknown>();

  /**
   * Declared temporal fields per object, populated by {@link syncSchema} —
   * this driver's equivalent of `SqlDriver.datetimeFields`/`dateFields`, and
   * the only thing that lets write and filter agree on a storage form (#4047).
   * An object absent from this map was never declared, so nothing is coerced
   * for it: the driver does not guess types from values.
   */
  private temporalFields = new Map<string, Map<string, TemporalFieldKind>>();

  /**
   * [#20444] Each declared field's value shape — its `type` and `multiple`, the
   * slice the spec's `expandEmptyOperator` reads — per object, populated by
   * {@link syncSchema} beside {@link temporalFields} and for the same reason:
   * the `$empty` operator is answered by the field's DECLARED row, and a field
   * this map does not hold is refused rather than given a row guessed from the
   * data. The same shape decides whether `$contains` asks membership (a
   * JSON-stored field) or substring (anything else, a field it does not hold
   * included).
   */
  private valueShapes = new Map<string, Map<string, ValueShapeFieldDef>>();

  /** Where {@link connect} reports a store that carries no transactions. */
  private logger: Logger = createLogger({ level: 'info', format: 'pretty' });

  constructor(config: MongoDBDriverConfig) {
    // Refuse to even EXIST in a multi-tenant deployment (#3724). The check is
    // repeated in `connect()`; construction just fails earliest, before a host
    // can hand this driver to anything. (Originally the constructor was the
    // ONLY seam that failed loudly, because `ObjectQLEngine.init()` caught a
    // driver's connect rejection and booted anyway — fixed in framework#3741,
    // so `connect()` now aborts boot too.)
    assertSingleTenantPosture();

    this.config = config;
    const clientOptions: MongoClientOptions = {
      maxPoolSize: config.maxPoolSize ?? 10,
      minPoolSize: config.minPoolSize ?? 1,
      connectTimeoutMS: config.connectTimeoutMS ?? 10_000,
      serverSelectionTimeoutMS: config.serverSelectionTimeoutMS ?? 5_000,
      ...(config.options as MongoClientOptions),
    };
    this.client = new MongoClient(config.url, clientOptions);
  }

  // ===========================================================================
  // Lifecycle
  // ===========================================================================

  async connect(): Promise<void> {
    // Fail before a socket is opened: this driver cannot isolate tenants, so a
    // multi-tenant deployment must never get a usable connection out of it.
    // Re-checked here (not just in the constructor) because a host may flip the
    // posture between construction and boot.
    assertSingleTenantPosture();

    await this.client.connect();
    const dbName = this.config.database || this.extractDatabaseName(this.config.url);
    this.db = this.client.db(dbName);
    await this.reportStandaloneStore(dbName);
  }

  /**
   * Say once, at boot, that this store carries no transactions, when the
   * server is a standalone `mongod` (`mongodb-standalone-unit.ts` says what
   * that refuses and why the refusal is not moved to `beginTransaction`).
   * Probing costs one `hello`; a probe that fails says nothing about the
   * topology, so it reports nothing and leaves the boot to the commands that
   * follow, which reach the same server.
   */
  private async reportStandaloneStore(database: string): Promise<void> {
    let hello: unknown;
    try {
      hello = await this.db.command({ hello: 1 });
    } catch (error) {
      this.logger.debug('MongoDB topology probe (hello) failed; transaction support not reported', {
        database,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }
    if (isStandaloneHello(hello)) this.logger.warn(standaloneStoreWarning(database), { database });
  }

  /**
   * The `catch` for a command sent under `session`: a standalone server's
   * refusal of the unit becomes {@link refusalForUnitFault}'s, every other
   * error passes through unchanged. Without a session nothing is mapped —
   * the command ran in no unit, so that refusal would name a cause it does
   * not have.
   */
  private unitFault(session: ClientSession | undefined): (error: unknown) => never {
    return (error: unknown) => {
      throw session ? refusalForUnitFault(error) : error;
    };
  }

  async disconnect(): Promise<void> {
    await this.client.close();
  }

  async checkHealth(): Promise<boolean> {
    try {
      await this.db.command({ ping: 1 });
      return true;
    } catch {
      return false;
    }
  }

  getPoolStats() {
    // MongoDB driver doesn't expose pool stats in a simple way
    return undefined;
  }

  // ===========================================================================
  // Raw Execution
  // ===========================================================================

  async execute(command: unknown, _parameters?: unknown[], options?: DriverOptions): Promise<unknown> {
    const session = this.getSession(options);
    if (typeof command === 'object' && command !== null) {
      return await this.db.command(command as Document, { session }).catch(this.unitFault(session));
    }
    return command;
  }

  // ===========================================================================
  // CRUD Operations
  // ===========================================================================

  /**
   * The projection / sort / pagination half of a read, shared by {@link find}
   * and {@link findOne} (objectstack#4419).
   *
   * It was inline in `find` only, and `findOne` translated `query.where` and
   * nothing else — so `orderBy`, `fields` and `offset` were accepted by the
   * contract and silently dropped on the way to Mongo. `findOne({ orderBy })`
   * therefore did not return the newest record; it returned whichever document
   * the collection scan reached first, which is the same
   * plausible-looking-wrong-record failure #4419 is about, one layer below the
   * engine.
   *
   * `singleRowLookup` marks the caller as `findOne`; see {@link buildSortSpec}.
   *
   * Every read path in this driver now goes through it. The one that did not —
   * `_findStream`, which hardcoded `projection: { _id: 0 }` and so dropped
   * `query.fields` on the floor — was retired with the contract method it served
   * (#4484), which subsumes that divergence rather than fixing it.
   */
  private buildFindOptions(
    query: DriverQuery,
    session: FindOptions['session'],
    opts?: { singleRowLookup?: boolean },
  ): FindOptions {
    const findOptions: FindOptions = { session };

    // Field projection
    if (query.fields && query.fields.length > 0) {
      const projection: Document = {};
      for (const field of query.fields) {
        // A `FieldNode` is a field name. Nested selection is `expand`, resolved
        // by the engine (batch `$in` queries), never by the driver — the
        // `{ field, fields, alias }` form this loop used to unwrap was removed
        // in #4196 once #4171's typing showed it had never had a producer.
        projection[field] = 1;
      }
      // Always include `id`, never include `_id`
      projection.id = 1;
      projection._id = 0;
      findOptions.projection = projection;
    } else {
      findOptions.projection = { _id: 0 };
    }

    // Sorting
    const sort = this.buildSortSpec(query, opts);
    if (sort) findOptions.sort = sort;

    // Pagination
    if (query.offset !== undefined) findOptions.skip = query.offset;
    if (query.limit !== undefined) findOptions.limit = query.limit;

    return findOptions;
  }

  /**
   * `limit: 0` means **return no records** (#6485) — and this is the one driver
   * where forwarding the value faithfully is not enough to say so.
   *
   * {@link buildFindOptions} already tests PRESENCE (`!== undefined`), so `0`
   * reaches the client exactly as written. The divergence is one layer lower:
   * the MongoDB Node driver DEFINES `limit: 0` as *no limit*, so a correctly
   * forwarded `0` came back as the entire collection — the same wrong answer
   * `driver-memory` gave for the opposite reason (it dropped the value; this
   * one delivers it to a reader that means something else by it).
   *
   * So the contract is answered HERE rather than delegated: the empty result is
   * returned without consulting the client at all. Two consequences worth being
   * explicit about, because both are the point rather than side effects — no
   * round trip is made for a query whose answer is already known, and no future
   * change in the upstream driver's reading of `0` can move this behaviour.
   *
   * Deliberately `=== 0` and not `<= 0`: a negative limit is not a shape the
   * contract defines, and quietly folding it into "no records" would invent an
   * answer here instead of letting the layer that owns validation give one.
   */
  private returnsNoRecords(query: DriverQuery): boolean {
    return query.limit === 0;
  }

  async find(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown>[]> {
    this.assertServed(object);
    if (this.returnsNoRecords(query)) return [];

    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const filter = translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object));
    const findOptions = this.buildFindOptions(query, session);

    const pipeline = optionOrderPipeline(query, filter, findOptions);
    const cursor = pipeline ? collection.aggregate(pipeline, { session }) : collection.find(filter, findOptions);
    const results = await cursor.toArray().catch(this.unitFault(session));
    return results as Record<string, unknown>[];
  }

  async findOne(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown> | null> {
    this.assertServed(object);
    // Same guard as `find()`, because this door has the same hole: `findOne`
    // hands `query.limit` to the client through the SAME `buildFindOptions`, so
    // `limit: 0` was read as "no limit" and answered with the first document —
    // a record, where the contract says none. `null` is this signature's empty
    // result. Leaving it out would have recreated, inside one driver, exactly
    // the "one query, two answers" divergence this issue is about.
    if (this.returnsNoRecords(query)) return null;

    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const filter = translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object));
    // `singleRowLookup`: honour the caller's ordering, impose none of our own —
    // the engine sends `limit: 1`, which is indistinguishable from "page one of
    // a walk with page size 1", and the two want opposite things
    // (objectstack#4363, and `SqlDriver.findRows` for the measured cost).
    const findOptions = this.buildFindOptions(query, session, { singleRowLookup: true });
    const pipeline = optionOrderPipeline(query, filter, { ...findOptions, limit: 1 });
    const result = await (pipeline
      ? collection.aggregate(pipeline, { session }).next()
      : collection.findOne(filter, findOptions)
    ).catch(this.unitFault(session));

    return result as Record<string, unknown> | null;
  }

  // `findStream` / `_findStream` were removed with the contract method in 17.0.0
  // (#4484). This was the only one of the three drivers that genuinely streamed —
  // it walked the cursor — but it was also the only read here that never reached
  // `buildFindOptions`, so `query.fields` was silently discarded on that path. With
  // no caller anywhere in either repository there was nothing to fix it for. Page
  // through `find()` with `limit`/`offset`.

  async create(object: string, data: Record<string, unknown>, options?: DriverOptions): Promise<Record<string, unknown>> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const { _id, ...rest } = data;
    const toInsert: Record<string, unknown> = withoutUndefinedOwnKeys({ ...this.toStorageForms(object, rest) });

    // Assign ID
    if (toInsert.id === undefined) {
      toInsert.id = nanoid(DEFAULT_ID_LENGTH);
    }

    // Timestamps
    const now = new Date();
    if (toInsert.created_at === undefined) toInsert.created_at = now;
    if (toInsert.updated_at === undefined) toInsert.updated_at = now;

    await collection.insertOne(toInsert as Document, { session }).catch(this.unitFault(session));

    // Return without _id
    const { _id: insertedId, ...result } = toInsert as any;
    return result;
  }

  /**
   * [commit ca3fd4b1a] A miss answers `null` — the arm `IDataDriver.update()` declares
   * (#13878) and the one `InMemoryDriver`, `SqlDriver`, `SqliteWasmDriver` and
   * `TursoDriver`'s local face already return.
   *
   * This door used to answer a missing id with a row ASSEMBLED from the
   * caller's own payload plus the `updated_at` it had just stamped:
   *
   *   return (updated as Record[string, unknown]) || withoutUndefinedOwnKeys({ id: String(id), ...updateData });
   *
   * `updateOne` matched nothing, `findOne` came back `null`, and the caller was
   * handed a record for an id that names no document. The reason that was ever
   * written — "the declaration does not permit `null`, so something has to come
   * back" — was removed by #13878; the posture outlived it. The maintainer
   * ruled it out on 2026-09-03 (「同意」, decision batch #15 item 1, posture A).
   *
   * Why the fabricated row is the expensive direction, not merely the wrong
   * one: it says SUCCEEDED where the truth is NOT FOUND, and it says so in a
   * shape that carries the caller's own fields back, so nothing about it looks
   * wrong. A caller — human or agent — reads it as a landed write and does not
   * retry, alert or roll back. Through the engine's by-id door
   * (`engine.ts` → `driver.update`) it surfaced as a REST/SDK/MCP `200` with a
   * record that does not exist, on this driver and Turso's remote face only.
   *
   * ⚠️ `upsert()` is deliberately untouched: an upsert never answers
   * "not found" (it inserts instead), so it has no not-found arm to declare.
   */
  async update(object: string, id: string | number, data: Record<string, unknown>, options?: DriverOptions): Promise<Record<string, unknown> | null> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const { _id, id: dataId, ...rawUpdate } = data;
    const updateData: Record<string, unknown> = { ...this.toStorageForms(object, rawUpdate) };
    updateData.updated_at = new Date();

    await collection.updateOne(
      { id: String(id) },
      { $set: updateData },
      { session },
    ).catch(this.unitFault(session));

    const updated = await collection.findOne(
      { id: String(id) },
      { session, projection: { _id: 0 } },
    ).catch(this.unitFault(session));

    return (updated as Record<string, unknown> | null) ?? null;
  }

  async upsert(object: string, data: Record<string, unknown>, conflictKeys?: string[], options?: DriverOptions): Promise<Record<string, unknown>> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const { _id, ...rest } = data;
    const toUpsert: Record<string, unknown> = { ...rest };

    if (toUpsert.id === undefined) {
      toUpsert.id = nanoid(DEFAULT_ID_LENGTH);
    }

    const now = new Date();
    toUpsert.updated_at = now;

    // Build filter from conflict keys
    const mergeKeys = conflictKeys && conflictKeys.length > 0 ? conflictKeys : ['id'];
    const filter: Filter<Document> = {};
    for (const key of mergeKeys) {
      if (toUpsert[key] !== undefined) {
        filter[key] = toUpsert[key];
      }
    }

    await collection.updateOne(
      filter,
      {
        $set: toUpsert,
        $setOnInsert: { created_at: now },
      },
      { upsert: true, session },
    ).catch(this.unitFault(session));

    const result = await collection.findOne(
      { id: toUpsert.id },
      { session, projection: { _id: 0 } },
    ).catch(this.unitFault(session));

    return (result as Record<string, unknown>) || withoutUndefinedOwnKeys(toUpsert);
  }

  async delete(object: string, id: string | number, options?: DriverOptions): Promise<boolean> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const result = await collection.deleteOne({ id: String(id) }, { session }).catch(this.unitFault(session));
    return result.deletedCount > 0;
  }

  async count(object: string, query?: DriverQuery, options?: DriverOptions): Promise<number> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const filter = query?.where ? translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object)) : {};
    return await collection.countDocuments(filter, { session }).catch(this.unitFault(session));
  }

  // ===========================================================================
  // Bulk Operations
  // ===========================================================================

  async bulkCreate(object: string, dataArray: Record<string, unknown>[], options?: DriverOptions): Promise<Record<string, unknown>[]> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const now = new Date();
    const docs = dataArray.map((data) => {
      const { _id, ...rest } = data;
      const doc: Record<string, unknown> = withoutUndefinedOwnKeys({ ...this.toStorageForms(object, rest) });
      if (doc.id === undefined) doc.id = nanoid(DEFAULT_ID_LENGTH);
      if (doc.created_at === undefined) doc.created_at = now;
      if (doc.updated_at === undefined) doc.updated_at = now;
      return doc;
    });

    await collection.insertMany(docs as Document[], { session }).catch(this.unitFault(session));

    // Return without _id
    return docs.map(({ _id, ...rest }) => rest as Record<string, unknown>);
  }

  async bulkUpdate(object: string, updates: Array<{ id: string | number; data: Record<string, unknown> }>, options?: DriverOptions): Promise<Record<string, unknown>[]> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const now = new Date();
    const bulkOps = updates.map(({ id, data }) => {
      const { _id, id: dataId, ...rawUpdate } = data;
      const updateData: Record<string, unknown> = { ...this.toStorageForms(object, rawUpdate) };
      updateData.updated_at = now;
      return {
        updateOne: {
          filter: { id: String(id) },
          update: { $set: updateData },
        },
      };
    });

    await collection.bulkWrite(bulkOps, { session }).catch(this.unitFault(session));

    // Fetch updated docs
    const ids = updates.map((u) => String(u.id));
    const results = await collection.find(
      { id: { $in: ids } },
      { session, projection: { _id: 0 } },
    ).toArray().catch(this.unitFault(session));

    return results as Record<string, unknown>[];
  }

  async bulkDelete(object: string, ids: Array<string | number>, options?: DriverOptions): Promise<void> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    await collection.deleteMany(
      { id: { $in: ids.map(String) } },
      { session },
    ).catch(this.unitFault(session));
  }

  async updateMany(object: string, query: DriverQuery, data: Record<string, unknown>, options?: DriverOptions): Promise<number> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const filter = translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object));
    const { _id, id, ...rawUpdate } = data;
    const updateData: Record<string, unknown> = { ...this.toStorageForms(object, rawUpdate) };
    updateData.updated_at = new Date();

    const result = await collection.updateMany(
      filter,
      { $set: updateData },
      { session },
    ).catch(this.unitFault(session));

    return result.modifiedCount;
  }

  async deleteMany(object: string, query: DriverQuery, options?: DriverOptions): Promise<number> {
    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const filter = translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object));
    const result = await collection.deleteMany(filter, { session }).catch(this.unitFault(session));
    return result.deletedCount;
  }

  // ===========================================================================
  // Aggregation
  // ===========================================================================

  async aggregate(object: string, query: DriverAggregateQuery, options?: DriverOptions): Promise<Record<string, unknown>[]> {
    // [#34598] A reference zone on a date bucket is judged before anything is
    // built or sent: this face buckets in UTC only, so a non-UTC zone is
    // refused rather than silently answered with UTC buckets.
    const bucketZone = zonedBucketOf(query);
    if (bucketZone !== undefined) refuseZonedDateBucket(bucketZone);

    const collection = this.getCollection(object);
    const session = this.getSession(options);

    const aggregations = (query as any).aggregations || (query as any).aggregate || [];

    const pipeline = buildAggregationPipeline({
      where: query.where,
      aggregations,
      // [#6850] Was `(query as any).groupBy`. `DriverQuery` declares this key as
      // `GroupByNode[]` — a union of a bare field name and a structured
      // `{ field, dateGranularity?, alias? }` node — and this cast is what kept
      // the declaration from ever meeting the builder's `string[]` annotation at
      // `tsc`, so a structured node stringified into a `"[object Object]"`
      // `$group._id` rather than failing to compile. Both sides now spell the
      // declared type, so the next drift between them is a type error.
      //
      // The `aggregations` read above keeps its cast for now: it also carries
      // the undeclared `query.aggregate` limb that #6321 deleted from the SQL
      // faces, which is a separate convergence and not this card.
      groupBy: query.groupBy,
      orderBy: query.orderBy as Array<{ field: string; order?: string }>,
      limit: query.limit,
      offset: query.offset,
      temporalKind: this.temporalKindFor(object),
      // [#20444] …and the declared value shapes, so `$empty` in the `$match`
      // answers the row `find()` answers.
      valueShape: this.valueShapeFor(object),
    });

    const results = await collection.aggregate(pipeline, { session }).toArray().catch(this.unitFault(session));
    return postProcessAggregation(results, aggregations) as Record<string, unknown>[];
  }

  // ===========================================================================
  // Transactions
  // ===========================================================================

  /**
   * [#44872] The level asked for picks the transaction's read concern
   * ({@link READ_CONCERNS}). MongoDB has nothing as strict as `serializable`, so
   * that is refused before a session is opened.
   */
  async beginTransaction(options?: { isolationLevel?: IsolationLevel }): Promise<ClientSession> {
    const asked = options?.isolationLevel;
    if (asked !== undefined && !READ_CONCERNS.has(asked)) {
      throw Object.assign(
        new Error(
          `MongoDB cannot run a transaction at the isolation level "${asked}". It gives: ${[...READ_CONCERNS.keys()].join(', ')}. ` +
            'Nothing was opened. Ask for one of those, or for none.',
        ),
        { code: StandardErrorCode.enum.NOT_IMPLEMENTED, status: 501 },
      );
    }
    const level = asked && READ_CONCERNS.get(asked);
    const session = this.client.startSession();
    session.startTransaction(level && { readConcern: { level } });
    return session;
  }

  async commit(transaction: unknown): Promise<void> {
    const session = transaction as ClientSession;
    await session.commitTransaction();
    await session.endSession();
  }

  async rollback(transaction: unknown): Promise<void> {
    const session = transaction as ClientSession;
    await session.abortTransaction();
    await session.endSession();
  }

  // ===========================================================================
  // Schema Management
  // ===========================================================================

  async syncSchema(object: string, schema: unknown, _options?: DriverOptions): Promise<void> {
    // An object asking for row-level tenant isolation gets none here (#3724) —
    // refuse rather than materialise a collection that silently mixes tenants.
    this.noteCompanyUniques([{ object, schema }]);
    assertObjectsNotTenantScoped([{ object, schema }]);
    assertNoCompanyUnique([{ object, schema }]);

    const objectDef = schema as { name: string; fields?: Record<string, any> };
    // Learn which fields are temporal BEFORE any write can land, so the write
    // path and the filter path share one storage convention (#4047).
    this.temporalFields.set(object, indexTemporalFields(objectDef.fields));
    // [#20444] …and each field's declared value shape, for `$empty` and for
    // the question `$contains` asks.
    this.valueShapes.set(object, indexValueShapes(objectDef.fields));
    await syncCollectionSchema(this.db, object, objectDef);
  }

  async syncSchemasBatch(schemas: Array<{ object: string; schema: unknown }>, options?: DriverOptions): Promise<void> {
    // Pre-scan so the failure names every tenant-scoped object at once instead
    // of surfacing them one boot at a time.
    this.noteCompanyUniques(schemas);
    assertObjectsNotTenantScoped(schemas);
    assertNoCompanyUnique(schemas);

    for (const { object, schema } of schemas) {
      await this.syncSchema(object, schema, options);
    }
  }

  /**
   * The start that runs no schema sync (`OS_SKIP_SCHEMA_SYNC=1`) tells the
   * driver its objects here. It asks nothing of the database, and only the
   * refusal of `unique: 'company'` is taken from it: the object is named at
   * `error`, as a refused sync is, and {@link getCollection} refuses it.
   */
  registerObjectMetadata(objects: unknown[]): void {
    const schemas = objects.map((schema) => ({ object: StorageNameMapping.resolveTableName(schema as { name: string }), schema }));
    this.noteCompanyUniques(schemas);
    for (const each of schemas) {
      try {
        assertNoCompanyUnique([each]);
      } catch (refusal) {
        this.logger.error((refusal as Error).message, undefined, { object: each.object });
      }
    }
  }

  /** Keep which objects declare `unique: 'company'`; one that no longer does is served again. */
  private noteCompanyUniques(schemas: ReadonlyArray<{ object: string; schema: unknown }>): void {
    for (const { object, schema } of schemas) {
      if (declaresCompanyUnique(schema)) this.refusedObjects.set(object, schema);
      else this.refusedObjects.delete(object);
    }
  }

  /** Throws for an object whose declaration this driver does not enforce ({@link refusedObjects}). */
  private assertServed(object: string): void {
    if (this.refusedObjects.has(object)) assertNoCompanyUnique([{ object, schema: this.refusedObjects.get(object) }]);
  }

  async dropTable(object: string, _options?: DriverOptions): Promise<void> {
    await dropCollection(this.db, object);
  }

  // ===========================================================================
  // Query Plan Analysis
  // ===========================================================================

  async explain(object: string, query: DriverQuery, _options?: DriverOptions): Promise<unknown> {
    const collection = this.getCollection(object);
    const filter = translateFilter(query.where, this.temporalKindFor(object), this.valueShapeFor(object));
    const explanation = await collection.find(filter).explain('executionStats');
    return explanation;
  }

  // ===========================================================================
  // Helpers
  // ===========================================================================

  /** Get the underlying Db instance for advanced usage. */
  getDb(): Db {
    return this.db;
  }

  /** Get the underlying MongoClient for advanced usage. */
  getClient(): MongoClient {
    return this.client;
  }

  /** The collection of an object, for every read and write; an object refused at its sync stays refused. */
  private getCollection(name: string): Collection<Document> {
    this.assertServed(name);
    return this.db.collection(name);
  }

  private getSession(options?: DriverOptions): ClientSession | undefined {
    return options?.transaction as ClientSession | undefined;
  }

  private mapFieldName(field: string): string {
    if (field === 'createdAt') return 'created_at';
    if (field === 'updatedAt') return 'updated_at';
    return field;
  }

  /**
   * The `sort` spec for a `find`, with a unique tie-breaker appended so that
   * paging is a partition of the result set rather than a series of unrelated
   * queries (objectui#3106, contract on `IDataDriver.find`).
   *
   * MongoDB is explicit that this is not free: `sort` on a non-unique key
   * combined with `skip`/`limit` "may return the same document more than once"
   * because equal keys have no defined relative order and nothing holds that
   * order steady between two executions. Page 2 repeats a row from page 1 and
   * silently drops another — with every page full, every row real, and the two
   * halves of the symptom too far apart for anyone to notice.
   *
   * A paged read with **no** `sort` is the same defect at full strength
   * (objectstack#4363), which is why this reads the whole query rather than
   * just its `orderBy`. Unsorted documents come back in natural order, and
   * natural order describes where a document currently sits in its extent — it
   * moves when the document does, so page 2 of a walk can be cut from a layout
   * page 1 no longer describes. The empty sort key is simply the case where
   * every document ties with every other, so the same `id` suffix that was
   * separating one `status` group ends up carrying the entire order.
   *
   * `id` is always present (`create()` fills it when the caller omits one), so
   * unlike the SQL driver there is no collection this cannot apply to, and
   * `syncCollectionSchema` gives every collection it provisions a unique
   * `idx_id_unique` — so a sort that ends in `id` is index-served rather than
   * a blocking in-memory sort against the 100 MB cap. It is appended in the
   * LAST requested key's direction (`1` when there is none): determinism holds
   * either way, but a same-direction suffix is the one a compound index can
   * still walk in a single pass.
   *
   * Returns `undefined` for a read that is neither sorted nor paged — nothing
   * is being sliced there, so a caller who asked for no order keeps none (the
   * contract's explicit carve-out).
   *
   * `singleRowLookup` puts {@link findOne} in that carve-out too. It arrives
   * carrying the engine's `limit: 1`, which the `paged` test below cannot tell
   * from "page one of a walk with page size 1" — but `findOne` promises *a*
   * matching record, never a position in a sequence, so there is no partition
   * to preserve and imposing an order only costs the plan the predicate earned
   * (objectstack#4363; `SqlDriver.findRows` carries the same flag and the
   * measured ~100× regression that motivated it). A caller-supplied `orderBy`
   * is still honoured, tie-breaker and all — that is the half this driver used
   * to drop entirely (objectstack#4419).
   */
  private buildSortSpec(query: DriverQuery, opts?: { singleRowLookup?: boolean }): Document | undefined {
    const sort: Document = {};
    let lastDirection: 1 | -1 = 1;
    if (Array.isArray(query.orderBy)) {
      for (const item of query.orderBy) {
        if (item.field) {
          lastDirection = item.order === 'desc' ? -1 : 1;
          sort[this.mapFieldName(item.field)] = lastDirection;
        }
      }
    }

    const requested = Object.keys(sort).length > 0;
    const paged =
      !opts?.singleRowLookup && (query.limit !== undefined || query.offset !== undefined);
    if (!requested && !paged) return undefined;

    const idKey = this.mapFieldName('id');
    if (sort[idKey] === undefined) sort[idKey] = lastDirection;
    return sort;
  }

  // ── Temporal storage form (#4047) ─────────────────────────────────────────

  /**
   * The declared-temporal-kind lookup for one object, handed to
   * {@link translateFilter} so comparands land in the field's storage form.
   * `undefined` for an undeclared object — nothing to coerce against.
   */
  private temporalKindFor(object: string): TemporalFieldKindResolver | undefined {
    const kinds = this.temporalFields.get(object);
    if (!kinds || kinds.size === 0) return undefined;
    return (field: string) => kinds.get(field);
  }

  /**
   * [#20444] The declared-value-shape lookup for one object, handed to
   * {@link translateFilter} so `$empty` translates the field's declared row,
   * and so `$contains` / `$notContains` ask MEMBERSHIP on a declared
   * JSON-stored field. `undefined` for an undeclared object — `$empty` is then
   * refused, and `$contains` keeps the substring reading.
   */
  private valueShapeFor(object: string): ValueShapeResolver | undefined {
    const shapes = this.valueShapes.get(object);
    if (!shapes || shapes.size === 0) return undefined;
    return (field: string) => shapes.get(field);
  }

  /**
   * Put every declared temporal field of a document into its storage form —
   * the write half of the convention {@link translateFilter} reads against.
   * Applied by `create`/`update`/`bulkCreate`/`bulkUpdate`/`updateMany`, so no
   * write path can leave a value in a form the filter path cannot reach.
   *
   * The driver's own `created_at`/`updated_at` stamps already bind a `Date`;
   * this is what converts an ISO string from a REST/JSON write into the same
   * BSON Date rather than leaving the collection holding both.
   */
  private toStorageForms(object: string, data: Record<string, unknown>): Record<string, unknown> {
    const kinds = this.temporalFields.get(object);
    if (!kinds || kinds.size === 0) return data;
    let out: Record<string, unknown> | undefined;
    for (const [field, kind] of kinds) {
      if (!(field in data)) continue;
      const coerced = coerceTemporalValue(data[field], kind);
      if (coerced === data[field]) continue;
      out ??= { ...data };
      out[field] = coerced;
    }
    return out ?? data;
  }

  private extractDatabaseName(url: string): string {
    // Extract database name from mongodb:// or mongodb+srv:// connection string
    // Format: mongodb://[user:pass@]host[:port]/database[?options]
    const match = url.match(/\/\/[^/]*\/([^?/]+)/);
    if (match) return match[1];
    return 'objectstack';
  }
}
