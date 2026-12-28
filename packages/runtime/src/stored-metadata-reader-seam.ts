// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#21454] The stored-metadata-body family at the in-process READER CONTEXTS.
 *
 * The family (`sys_metadata` / `sys_metadata_history`, #21120, #21207) closes
 * every door that serves, copies OR EVALUATES a stored metadata body, or the
 * stored content hash over it: the body is served as its type's read
 * projection with stored credential material withheld, the hash is served in
 * keyed form, and a filter, sort, grouping or search that would EVALUATE either
 * one is refused before the query runs. The generic data door does all three,
 * and that is the reference answer here.
 *
 * Three in-process contexts read the same rows through the engine and served
 * them as stored, because nothing between them and the engine applied any part
 * of the family's rule:
 *
 *  - a sandboxed body's `ctx.api.object(...)` (`sandbox/body-runner.ts`,
 *    `buildSandboxApi`): hook, action and job bodies alike. [#21594] A body is
 *    no longer served here at all: for an app-authored body the family is
 *    reached through the metadata API only, so its API refuses every read and
 *    every write of a family table before it runs
 *    ({@link refuseStoredMetadataBodyReads}, {@link refuseStoredMetadataBodyWrites});
 *  - an action handler's `ctx.api` (`action-execution.ts`, `buildActionApi`):
 *    host code registered with `registerAction`. It is also the source an
 *    action body's API is built over, and the body's own layers refuse a
 *    family read or write before this seam is reached;
 *  - an action handler's `ctx.engine.find` (`action-execution.ts`,
 *    `buildActionEngineFacade`), host code only.
 *
 * The answers all run elevated (`isSystem: true`), so the engine cannot tell
 * them from the platform's own internal readers of the family, which need the
 * stored form. So the family's rule is applied HERE, at the reader-context
 * seam, and never at the engine.
 *
 * ## What this seam does to a host handler's family READ, consuming the door's own code
 *
 * 1. **Refuse the EVALUATE shapes** ({@link refuseOrNarrowStoredMetadataEvaluate}),
 *    through the generic data door's OWN refusal predicates
 *    (`storedMetadataBodyGroupingRefusal`, `storedMetadataBodyPredicateRefusal`,
 *    `storedMetadataHashEvaluateRefusal`, `storedMetadataSearchRefusal`,
 *    `@objectstack/metadata-protocol`), in the door's own order — a copy of any
 *    of them here would be a second definition of which shapes leak. What the
 *    predicates are fed is the door's own too (#21544): the columns a filter
 *    reads come from the door's ONE filter-field collector
 *    (`collectStoredMetadataFilterFields`: every key's head and every
 *    cross-field `{ $field }` comparand, at any depth), and a default `$search`
 *    is NARROWED by the door's ONE narrowing (`narrowStoredMetadataSearch`) —
 *    the body and hash columns removed, judged field by field by the door's own
 *    search predicate — rather than refused, so a host handler may still search
 *    a family table by `name` exactly as the door serves it; a search that would
 *    scan nothing after the removal is refused. A `count` with such a predicate
 *    is an oracle too, so it is guarded the same way and runs the guarded query
 *    (it serves no row, so only the refusal applies to it).
 * 2. **Serve the body projected and the hash keyed** ({@link serveStoredMetadataRead}),
 *    using the door's `storedMetadataBodyProjection`, `redactStoredMetadataRows`
 *    (the family's ONE redactor in `@objectstack/spec/kernel`) and
 *    `serveStoredMetadataHashColumnRows`, under the crypto provider's digest or,
 *    while none is registered, the same process-scoped ephemeral key the door
 *    keys under (`ephemeralStoredHashDigest`). A copy would serve a second keyed
 *    form of one row.
 * 3. **Serve what a WRITE verb RETURNS** ({@link serveStoredMetadataWriteReturn}):
 *    a write whose return carries the family's body or hash is served the same
 *    projected / keyed way a read is, since a returned row is a serve. That
 *    serve is for the contexts that may still write here (a host code
 *    handler's `ctx.api`).
 *
 * ## The body layers: a BODY may not touch the family
 *
 * Applied only where a body gets its API (`buildSandboxApi`), because the
 * served repository is also a host handler's, and the boundary refuses bodies
 * only. Each refuses before the underlying verb is called, with the boundary's
 * `PERMISSION_DENIED` / 403 and a prescription naming the metadata API
 * (`stored-metadata-body-boundary.ts`):
 *
 * - **Refuse a BODY's write** ({@link refuseStoredMetadataBodyWrites}, #21520):
 *   every family-table write, and every verb not known to be a read.
 * - **Refuse a BODY's read** ({@link refuseStoredMetadataBodyReads}, #21594):
 *   every read verb this seam serves (`find`, `findOne`, `count`,
 *   `aggregate`), and with them every evaluate and search shape a read can
 *   carry, refused alike whatever the query names.
 *
 * ## What it does not do
 *
 * It judges the object by name with the family's own predicate
 * (`isStoredMetadataBodyObject`), exactly as the door does. The engine's own
 * action verb (`ScopedRepo.execute`) is never reached by a body — the sandbox
 * bridge exposes no `execute`, `sudo` or `withRunAs` — so this seam leaves it
 * untouched (the reach is recorded on #21454, not closed here).
 */

import { isStoredMetadataBodyObject } from '@objectstack/spec/kernel';
import { storedMetadataBodyReadRefusal, storedMetadataBodyWriteRefusal } from './stored-metadata-body-boundary.js';
import {
  collectStoredMetadataFilterFields,
  ephemeralStoredHashDigest,
  narrowStoredMetadataSearch,
  redactStoredMetadataRows,
  serveStoredMetadataHashColumnRows,
  storedMetadataBodyProjection,
  storedMetadataBodyGroupingRefusal,
  storedMetadataBodyPredicateRefusal,
  storedMetadataHashEvaluateRefusal,
  storedMetadataRelationEvaluateRefusal,
  type StoredHashDigest,
  type StoredMetadataSearchSchema,
} from '@objectstack/metadata-protocol';

/**
 * The keyed digest a family read is served under: the engine's registered
 * crypto provider's, read at the moment of use (a host registers it after the
 * kernel starts), else the process-scoped ephemeral key. The same two sources,
 * in the same order, the data door reads.
 */
function storedHashDigestOf(engine: unknown): StoredHashDigest {
  const accessor = (engine as { getKeyedDigest?: () => StoredHashDigest | undefined } | null | undefined)
    ?.getKeyedDigest;
  const provider = typeof accessor === 'function' ? accessor.call(engine) : undefined;
  return provider ?? ephemeralStoredHashDigest;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** The fields an `orderBy` names (`[{ field }]`, or a bare string entry). */
function sortFieldsOf(orderBy: unknown): unknown[] {
  if (!Array.isArray(orderBy)) return [];
  return orderBy.map((entry) => (isPlainRecord(entry) ? entry.field : entry));
}

/**
 * The object definition the default-`$search` narrowing reads, from the
 * engine's registry — the registry the data door reads the same definition
 * from. `undefined` when the engine exposes none.
 */
function searchSchemaOf(object: string, engine: unknown): StoredMetadataSearchSchema | undefined {
  const getObject = (engine as { getObject?: (name: string) => unknown } | null | undefined)?.getObject;
  return typeof getObject === 'function'
    ? (getObject.call(engine, object) as StoredMetadataSearchSchema | undefined)
    : undefined;
}

/**
 * Refuse a call on `object` that evaluates a family column THROUGH a reference
 * field: a condition beneath a lookup, at any hop, or in an `expand` entry.
 * The engine runs such a condition on the related object, elevated here as
 * every read of these contexts is, so the family's rule is asked at this seam
 * as it is for a read of the table itself. A write verb's condition is put to
 * it as a read's is. The door's own function, fed the field maps of the
 * engine's registry (the ones the door reads).
 */
function refuseStoredMetadataEvaluateThroughRelation(object: string, query: unknown, engine: unknown): void {
  const refusal = storedMetadataRelationEvaluateRefusal(object, query, (name) => {
    const fields = (searchSchemaOf(name, engine) as { fields?: unknown } | undefined)?.fields;
    return isPlainRecord(fields) ? fields : undefined;
  });
  if (refusal) throw refusal;
}

/**
 * Refuse every EVALUATE shape on a family read, in the data door's own order
 * (search, grouping, body filter / sort, hash filter / sort / grouping), each
 * through the door's own predicate, fed by the door's own narrowing and
 * collector. Returns the query the read should run: the caller's own, or a
 * shallow copy carrying the narrowed `searchFields` of a default `$search`. A
 * non-family object, and a query that is not a record, pass through untouched.
 */
function refuseOrNarrowStoredMetadataEvaluate(object: string, query: unknown, engine: unknown): unknown {
  refuseStoredMetadataEvaluateThroughRelation(object, query, engine);
  if (!isStoredMetadataBodyObject(object) || !isPlainRecord(query)) return query;
  const narrowedSearchFields = narrowStoredMetadataSearch(object, query, searchSchemaOf(object, engine));
  const next = narrowedSearchFields ? { ...query, searchFields: narrowedSearchFields } : query;
  const grouping = storedMetadataBodyGroupingRefusal(object, next.groupBy);
  if (grouping) throw grouping;
  const filterFields = collectStoredMetadataFilterFields(object, next);
  const sortFields = sortFieldsOf(next.orderBy);
  const bodyPredicate = storedMetadataBodyPredicateRefusal(object, { filterFields, sortFields });
  if (bodyPredicate) throw bodyPredicate;
  const hashEvaluate = storedMetadataHashEvaluateRefusal(object, { groupBy: next.groupBy, filterFields, sortFields });
  if (hashEvaluate) throw hashEvaluate;
  return next;
}

/**
 * Run one READ of `object` and serve its answer the way the generic data door
 * serves the same rows. An object outside the family is read and returned
 * untouched, by reference; a family read first has its EVALUATE shapes refused
 * and its `$search` narrowed ({@link refuseOrNarrowStoredMetadataEvaluate}).
 *
 * `read` receives the query to run: the caller's own (search narrowed), or,
 * when its projection names the body column without the `type` column that
 * selects the redactor, a copy with `type` added; that column is then taken
 * back off the served rows, so the caller gets exactly the columns it named.
 * The answer may be a row list (`find`, `aggregate`), one row (`findOne`) or
 * `null`; each is served in the shape it arrived in.
 */
export async function serveStoredMetadataRead<A>(
  object: string,
  query: unknown,
  engine: unknown,
  read: (query: unknown) => Promise<A>,
): Promise<A> {
  if (!isStoredMetadataBodyObject(object)) {
    refuseStoredMetadataEvaluateThroughRelation(object, query, engine);
    return read(query);
  }
  const guarded = refuseOrNarrowStoredMetadataEvaluate(object, query, engine);
  const projection = storedMetadataBodyProjection(object, isPlainRecord(guarded) ? guarded.fields : undefined);
  const answer = await read(
    projection.addedType && isPlainRecord(guarded) ? { ...guarded, fields: projection.fields } : guarded,
  );
  const digest = storedHashDigestOf(engine);
  const opts = { dropType: projection.addedType };
  if (Array.isArray(answer)) {
    return (await serveStoredMetadataHashColumnRows(object, redactStoredMetadataRows(object, answer, opts), digest)) as A;
  }
  if (isPlainRecord(answer)) {
    const [served] = await serveStoredMetadataHashColumnRows(
      object,
      redactStoredMetadataRows(object, [answer], opts),
      digest,
    );
    return served as A;
  }
  return answer;
}

/**
 * Serve what a WRITE verb RETURNS the same projected / keyed way a read is
 * served — a returned row carrying the family's body or hash is a serve too.
 * A write whose return is a number (an affected-row count), `null`, or carries
 * no family column passes through by reference. ⛔ This serves the RETURN only;
 * it neither permits nor refuses the write: a body's write never gets here
 * (the body layer, {@link refuseStoredMetadataBodyWrites}, refuses it first).
 */
async function serveStoredMetadataWriteReturn<A>(object: string, answer: A, engine: unknown): Promise<A> {
  if (!isStoredMetadataBodyObject(object)) return answer;
  const digest = storedHashDigestOf(engine);
  if (Array.isArray(answer)) {
    return (await serveStoredMetadataHashColumnRows(object, redactStoredMetadataRows(object, answer), digest)) as A;
  }
  if (isPlainRecord(answer)) {
    const [served] = await serveStoredMetadataHashColumnRows(object, redactStoredMetadataRows(object, [answer]), digest);
    return served as A;
  }
  return answer;
}

/** The repository verbs whose answer carries rows this seam serves. */
const ROW_SERVING_READS: ReadonlySet<PropertyKey> = new Set(['find', 'findOne', 'aggregate']);
/** The verb whose answer is a number: guarded against the evaluate oracle, nothing to serve. */
const COUNT_READ: PropertyKey = 'count';
/**
 * The write verbs whose RETURN can carry family content (every alias ObjectRepository exposes).
 * [#28861] Also the verbs whose landed write `landed-write-answer.ts` answers: one list of what a write is.
 */
export const WRITE_RETURN_VERBS: ReadonlySet<PropertyKey> = new Set([
  'insert', 'create', 'update', 'updateById', 'updateEach', 'upsert', 'delete', 'deleteById', 'updateMany', 'deleteMany',
]);

/** Marks a scoped context this seam already serves through, so a second wrap is a no-op. */
const SERVED_THROUGH_SEAM = Symbol.for('objectstack.runtime.storedMetadataReaderSeam');

/**
 * The conditions a write verb's call hands the engine, each as the query the
 * relation refusal reads: `update(data, options)` and `delete(options)` carry
 * one in their options (`where`, or the `filter` alias the engine folds into
 * it), `updateEach(entries)` one per entry. Every other write verb of the
 * engine's repository addresses its row by id or carries no condition, and
 * answers none.
 */
function writeConditionsOf(prop: PropertyKey, args: readonly unknown[]): unknown[] {
  const conditionOf = (options: unknown): unknown =>
    (isPlainRecord(options) ? { where: options.where, filter: options.filter } : undefined);
  if (prop === 'update') return [conditionOf(args[1])];
  if (prop === 'delete') return [conditionOf(args[0])];
  if (prop === 'updateEach' && Array.isArray(args[0])) {
    return args[0].map((entry: unknown) => (isPlainRecord(entry) ? { where: entry.where } : undefined));
  }
  return [];
}

/**
 * The repository of an object OUTSIDE the family, with each verb that carries
 * a condition asked whether it evaluates a family column through a reference
 * field ({@link refuseStoredMetadataEvaluateThroughRelation}) before it runs:
 * the read verbs by their query, and the write verbs by their condition
 * ({@link writeConditionsOf}), since the rows a write matches answer its
 * condition as a read does. A call that reaches none is handed on untouched
 * and answers by reference; every other verb is the repository's own.
 */
function guardConditionsThroughRelation(objectName: string, repo: unknown, engine: unknown): unknown {
  if (repo === null || typeof repo !== 'object') return repo;
  return new Proxy(repo as Record<PropertyKey, unknown>, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (WRITE_RETURN_VERBS.has(prop)) {
        // `async` so a refusal leaves as a rejected promise, as every verb's does.
        return async (...args: unknown[]) => {
          for (const condition of writeConditionsOf(prop, args)) {
            refuseStoredMetadataEvaluateThroughRelation(objectName, condition, engine);
          }
          return value.apply(target, args);
        };
      }
      if (!ROW_SERVING_READS.has(prop) && prop !== COUNT_READ) return value.bind(target);
      return async (query?: unknown, ...rest: unknown[]) => {
        refuseStoredMetadataEvaluateThroughRelation(objectName, query, engine);
        return value.call(target, query, ...rest);
      };
    },
  });
}

function serveRepository(objectName: string, repo: unknown, engine: unknown): unknown {
  if (!isStoredMetadataBodyObject(objectName)) return guardConditionsThroughRelation(objectName, repo, engine);
  if (repo === null || typeof repo !== 'object') return repo;
  return new Proxy(repo as Record<PropertyKey, unknown>, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (ROW_SERVING_READS.has(prop)) {
        return (query?: unknown, ...rest: unknown[]) =>
          serveStoredMetadataRead(objectName, query, engine, (q) => value.call(target, q, ...rest));
      }
      if (prop === COUNT_READ) {
        // `async` so a refusal leaves as a rejected promise, the shape every
        // other verb's refusal takes — `count` answers a number, nothing to
        // serve, so only the evaluate guard runs, and the count runs the query
        // the guard returns, exactly as a row-serving read does.
        return async (query?: unknown, ...rest: unknown[]) =>
          value.call(target, refuseOrNarrowStoredMetadataEvaluate(objectName, query, engine), ...rest);
      }
      if (WRITE_RETURN_VERBS.has(prop)) {
        // [#21454] Serve what the write RETURNS — for the contexts that may
        // still write here: a host code handler's `ctx.api` (deployer code, the
        // same trust as platform code). A sandboxed BODY never reaches this
        // branch for a family table: its API carries the body layer
        // ({@link refuseStoredMetadataBodyWrites}, #21520), which refuses the
        // write before it gets here. The refusal is not attached HERE because
        // this repository is also a host handler's, and the boundary refuses
        // bodies only.
        return async (...args: unknown[]) =>
          serveStoredMetadataWriteReturn(objectName, await value.apply(target, args), engine);
      }
      return value.bind(target);
    },
  });
}

/**
 * The scoped data API (`ctx.api`) an action handler's reader context hands to
 * host code, with every read of a family object served through
 * {@link serveStoredMetadataRead}, every evaluate shape refused, and every
 * write's RETURN served. Everything else is the same object, by delegation.
 * (A sandboxed body's API is never served here: its body layers refuse a
 * family read or write first.)
 *
 * The contexts the API can derive are served the same way, so no route around
 * the seam opens: `object(name)`, `sudo()`, `withRunAs(...)`, the context a
 * `transaction(fn)` callback receives, and the `ctx` `beginTransaction()`
 * returns.
 *
 * Idempotent: an API already served through this seam is returned as is (a
 * keyed hash keyed again would no longer be the door's form). A value that is
 * not an object is returned as is.
 */
export function serveStoredMetadataReadsThrough<T>(api: T, engine: unknown): T {
  return deriveThroughSeam(api, SERVED_THROUGH_SEAM, (name, repo) => serveRepository(name, repo, engine));
}

/** Marks a scoped context whose family-table writes are already refused for a body. */
const BODY_WRITES_REFUSED = Symbol.for('objectstack.runtime.storedMetadataBodyWritesRefused');

/**
 * The read verbs of a family table: the reads this seam serves a host handler.
 * The body WRITE layer passes exactly these to the layer beneath it, and the
 * body READ layer refuses exactly these.
 */
const BODY_FAMILY_READS: ReadonlySet<PropertyKey> = new Set([...ROW_SERVING_READS, COUNT_READ]);

/**
 * A family table's repository as a sandboxed BODY holds it, write half: the
 * read verbs pass to the layer beneath (the body read layer, which refuses
 * them), and every other verb — each write alias, and anything not known to be
 * a read — is refused before it runs, with the boundary's
 * `PERMISSION_DENIED` / 403 and the metadata-API prescription
 * ({@link storedMetadataBodyWriteRefusal}). Fail-closed by construction: a verb
 * added to the repository later is refused here until it is named a read.
 * Refused before the underlying verb is called, so a refused write changes
 * nothing and answers the same whatever its payload or predicate names. Any
 * other object's repository is returned untouched.
 */
function refuseBodyRepositoryWrites(objectName: string, repo: unknown): unknown {
  if (!isStoredMetadataBodyObject(objectName) || repo === null || typeof repo !== 'object') return repo;
  return new Proxy(repo as Record<PropertyKey, unknown>, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (BODY_FAMILY_READS.has(prop)) return value.bind(target);
      return async () => {
        throw storedMetadataBodyWriteRefusal(objectName, String(prop));
      };
    },
  });
}

/**
 * [#21520, ruling A] The scoped API a sandboxed BODY (a hook, action or job
 * body) holds, with every write of a stored-metadata family table refused: for
 * an app-authored body, the metadata protocol is the family's only writer.
 * Reads pass to the layer this one sits over — the body read layer,
 * {@link refuseStoredMetadataBodyReads}, which refuses them — and every other
 * object writes as before.
 *
 * Applied at ONE place, the sandbox's `buildSandboxApi`, which only the body
 * runners reach. It is a separate layer rather than a branch of the served
 * repository because that repository is also a host code handler's `ctx.api`,
 * and the boundary refuses bodies only: the platform's own writers and the
 * deployer's host code reach the store through their own imports. Every
 * context the API derives is refused the same way (the same walk as the read
 * seam). Idempotent, and transparent to every other layer's marker.
 */
export function refuseStoredMetadataBodyWrites<T>(api: T): T {
  return deriveThroughSeam(api, BODY_WRITES_REFUSED, refuseBodyRepositoryWrites);
}

/** Marks a scoped context whose family-table reads are already refused for a body. */
const BODY_READS_REFUSED = Symbol.for('objectstack.runtime.storedMetadataBodyReadsRefused');

/**
 * A family table's repository as a sandboxed BODY holds it, read half: every
 * read verb ({@link BODY_FAMILY_READS}) is refused before it runs, with the
 * boundary's `PERMISSION_DENIED` / 403 and the metadata-API read prescription
 * ({@link storedMetadataBodyReadRefusal}). Refused before the underlying verb
 * is called and before its query is looked at, so a refused read reaches no
 * row and answers the same whatever its filter, sort, grouping, search or
 * projection names. Every other verb is handed on (the write layer above has
 * already refused it). Any other object's repository reads and writes as
 * before, bar a read, or a write by condition, that evaluates a family column
 * through a reference field ({@link guardConditionsThroughRelation}): the
 * door's refusal for that query.
 */
function refuseBodyRepositoryReads(objectName: string, repo: unknown, engine: unknown): unknown {
  if (!isStoredMetadataBodyObject(objectName)) return guardConditionsThroughRelation(objectName, repo, engine);
  if (repo === null || typeof repo !== 'object') return repo;
  return new Proxy(repo as Record<PropertyKey, unknown>, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== 'function') return value;
      if (BODY_FAMILY_READS.has(prop)) {
        return async () => {
          throw storedMetadataBodyReadRefusal(objectName, String(prop));
        };
      }
      return value.bind(target);
    },
  });
}

/**
 * [#21594, ruling B] The scoped API a sandboxed BODY (a hook, action or job
 * body) holds, with every read of a stored-metadata family table refused: for
 * an app-authored body, the family is reached through the metadata API only,
 * so a body is served nothing of it — neither the stored row nor a projection
 * of it. Every other object reads and writes as before, except that a read,
 * or a write by condition, reaching a family table through a reference field
 * may not evaluate its body or content-hash columns there, as at every other
 * door (`engine` answers the field maps that walk reads).
 *
 * Applied at the same ONE place as the write layer, beneath it
 * (`buildSandboxApi`): a host code handler's `ctx.api` is not a body's and is
 * still served by {@link serveStoredMetadataReadsThrough}. Every context the
 * API derives is refused the same way (the shared walk), so a read inside
 * `ctx.api.transaction`, after `sudo()` or under `withRunAs(...)` is refused
 * too. Idempotent.
 */
export function refuseStoredMetadataBodyReads<T>(api: T, engine: unknown): T {
  return deriveThroughSeam(api, BODY_READS_REFUSED, (name, repo) => refuseBodyRepositoryReads(name, repo, engine));
}

/**
 * The symbol-keyed member of objectql's `ScopedContext` that derives the
 * platform's own system api (`platformSystemApi`, `platform-system-api.ts`),
 * named through `Symbol.for` because neither package entry exports it: the
 * action door's provenance layer answers it with `sudo()` (`answeredBy`).
 */
export const PLATFORM_SYSTEM_API: unique symbol = Symbol.for('objectstack.objectql.platformSystemApi');

/**
 * The walk both layers share: `api`, and every context it can derive —
 * `object(name)`, `sudo()`, `withRunAs(...)`, the api a symbol-keyed member
 * derives (`platformSystemApi(api)`'s {@link PLATFORM_SYSTEM_API}, the
 * user-grants seed), the context a `transaction(fn)` callback receives, and
 * the `ctx` `beginTransaction()` returns — with each repository passed
 * through `wrapRepository`. One definition of what a scoped API can derive,
 * so neither layer can leave a route around it. [#28861] The
 * landed-write layer (`landed-write-answer.ts`) walks it too, and so does the
 * action door's provenance layer (`action-execution.ts`), which alone passes
 * `answeredBy`: a member named there is answered by the member it maps to (on
 * the same walk, so what it derives is wrapped as that member's result is).
 */
export function deriveThroughSeam<T>(
  api: T,
  marker: symbol,
  wrapRepository: (name: string, repo: unknown) => unknown,
  answeredBy?: ReadonlyMap<PropertyKey, PropertyKey>,
): T {
  if (api === null || typeof api !== 'object') return api;
  if ((api as Record<PropertyKey, unknown>)[marker] === true) return api;
  const wrap = (derived: unknown) => deriveThroughSeam(derived, marker, wrapRepository, answeredBy);
  return new Proxy(api as unknown as Record<PropertyKey, unknown>, {
    get(target, prop) {
      if (prop === marker) return true;
      const answering = answeredBy?.get(prop);
      const value = Reflect.get(target, answering === undefined ? prop : answering, target);
      if (typeof value !== 'function') return value;
      switch (prop) {
        case 'object':
          return (name: string, ...rest: unknown[]) => wrapRepository(name, value.call(target, name, ...rest));
        case 'sudo':
        case 'withRunAs':
          return (...args: unknown[]) => wrap(value.apply(target, args));
        case 'transaction':
          return (callback: unknown, ...rest: unknown[]) =>
            value.call(
              target,
              typeof callback === 'function'
                ? (trx: unknown, ...info: unknown[]) => (callback as (...a: unknown[]) => unknown)(wrap(trx), ...info)
                : callback,
              ...rest,
            );
        case 'beginTransaction':
          return async (...args: unknown[]) => {
            const begun = await value.apply(target, args);
            return isPlainRecord(begun) && 'ctx' in begun ? { ...begun, ctx: wrap(begun.ctx) } : begun;
          };
        default: {
          if (typeof prop !== 'symbol') return value.bind(target);
          // A symbol-keyed member: objectql's own, which no package entry
          // names, reached through a published reader (`platformSystemApi`,
          // `seedHookUserGrants`, `seedHookUnreadMembership`). One that derives
          // an api answers one of this api's own kind, now or through a
          // promise, and that api is wrapped as `sudo()`'s is; any other
          // answer passes through as it is.
          const derivedOrAsIs = (answer: unknown) =>
            answer !== null && typeof answer === 'object' && Object.getPrototypeOf(answer) === Object.getPrototypeOf(target)
              ? wrap(answer)
              : answer;
          return (...args: unknown[]) => {
            const answer = value.apply(target, args);
            return typeof (answer as PromiseLike<unknown> | null)?.then === 'function'
              ? (answer as PromiseLike<unknown>).then(derivedOrAsIs)
              : derivedOrAsIs(answer);
          };
        }
      }
    },
  }) as unknown as T;
}
