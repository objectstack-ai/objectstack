// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

import type { DriverOptions } from '@objectstack/spec/data';
// [#6520] `asciiCaseInsensitiveRegexSource` is `$icontains`' fold, defined once
// in the spec: this face hands a PATTERN to mingo rather than comparing two
// strings, so the fold has to live in the pattern source. See its docblock for
// why an `i` flag is the wrong tool.
import { canonicalAstOperator, asciiCaseInsensitiveRegexSource, isPhoneDigits, phoneDigitsRegexSource } from '@objectstack/spec/data';
// [#7536] `$like`/`$ilike`'s pattern language, from the spec's one definition —
// the same translation `formula` evaluates and the same pattern `driver-sql`
// hands to LIKE/GLOB, so this face cannot answer a pattern differently.
import { hasDanglingLikeEscape, hasNulInLikePattern, likePatternToRegExp } from '@objectstack/spec/data';
// [#20444] The `$empty` operator's ONE expansion — the field's declared row of
// the ruled 「is empty」 table, asked of the spec by the live query path.
import { expandEmptyOperator, type ValueShapeFieldDef } from '@objectstack/spec/data';
// [#20874] The JSON-stored population — the declared fields on which
// `$contains` asks MEMBERSHIP — from the spec's value-shape classes, the same
// two `driver-sql`'s JSON-column registry is built from.
import { STRUCTURED_JSON_TYPES, isMultiValueField } from '@objectstack/spec/data';
import type { DriverIncrementChange, DriverQuery, IDataDriver } from '@objectstack/spec/contracts';
import { Logger, createLogger, compensatedSum, defineOwnColumn } from '@objectstack/core';
// [ADR-0139 D3] The walk, the rewrite and the refusal for a `ReadableIds` leaf —
// one source for every driver.
import { findMisplacedReadableIds, refuseReadableIdsOnce, replaceComposedReadableIds } from '@objectstack/core';
import type { ComposedReadableIds } from '@objectstack/spec/data';
import { StorageNameMapping } from '@objectstack/spec/system';
import { Aggregator } from 'mingo';
// [ADR-0139 D3] mingo's `Query`, able to compile the member test a composed
// `ReadableIds` leaf lowers to: its readable ids hashed once per query, not
// once per row (#23679). Every other operator is mingo's.
import { Query, READABLE_IDS_MEMBER_OP, isReadableIdsList, markReadableIdsList } from './memory-readable-ids-member.js';
import {
  assertSingleTenantPosture,
  assertObjectsNotTenantScoped,
  assertCallNotTenantScoped,
} from './memory-tenancy-guard.js';
import {
  assertFilterConditionShape,
  // [#21066] What the shape gate is told about the declared fields, and the
  // one log line a withheld refusal writes.
  DRIVER_FILTER_CAPABILITIES,
  type FilterFieldDeclarations,
  withheldFilterLogLine,
  filterArrayReachedDriverError,
  filterNodeExpectedError,
  filterNodeListExpectedError,
  malformedBetweenError,
  nonBooleanNullComparandError,
  // [#20444] The `$empty` refusals — a non-boolean flag, an undeclared field.
  nonBooleanEmptyComparandError,
  undeclaredEmptyOperatorFieldError,
  unknownFieldOperatorError,
  unknownLogicalOperatorError,
  unsupportedFilterError,
  // [#7536] The `$like`/`$ilike` comparand refusals, beside their siblings.
  likePatternComparandError,
  danglingLikeEscapeError,
  // [#20041] ...and the U+0000 one.
  nulLikePatternError,
  // [#10576] The per-aggregation `filter` refusal — this driver evaluates none.
  refusePerAggregationFilter,
  // [#13524] The declared authorable field vocabulary, IN DECLARATION ORDER —
  // the canonical order `FIELD_OPERATOR_RANK` below reads.
  SUPPORTED_FIELD_OPERATORS,
} from './filter-refusal.js';
import {
  coerceTemporalValue,
  indexTemporalFields,
  type TemporalFieldKind,
} from './memory-temporal.js';
import { assertIncrementChange, incrementedNumbers } from './memory-increment.js';
// [commit 56c093c4d] Field-level uniqueness — the constraint this driver enforced
// NOWHERE, and the reason an out-of-process duplicate autonumber used to land
// silently. The scoping semantics are `driver-sql`'s, measured; see the
// module docblock.
import {
  assertNoUniqueViolation,
  computeAndRecordTenantField,
  companyUniqueConstraints,
  uniqueConstraintsFromDeclaredIndexes,
  uniqueConstraintsFromFields,
  type MemoryUniqueEnforcement,
} from './memory-unique-constraint.js';
import { declaredOptionRank, optionOrderDirectiveOf, type OptionOrderDirective } from './memory-option-order.js';

/**
 * [#13524] The canonical rank of an authorable field operator — the tie-break
 * that decides which writer of a CONTESTED lowered key keeps the inline slot.
 *
 * Read straight off {@link SUPPORTED_FIELD_OPERATORS}, which is
 * `[...FILTER_OPERATORS, '$like', '$ilike']` — the spec's declaration order,
 * not a hand-copy of it. That matters twice: a nineteenth operator is ranked
 * the day it is declared, and the rank of `$exists` (after every comparison,
 * set and text operator in the spec's list; only `$empty` follows it since
 * #20446) is what makes this generalisation emit, byte for byte, the documents
 * commit 9dac1ae01's guard already emits for the one operator it moved.
 *
 * An operator absent from the vocabulary cannot reach the assembly — the
 * `default:` arm throws first — so the `?? Number.MAX_SAFE_INTEGER` fallback is
 * a totality floor, never a live path.
 */
const FIELD_OPERATOR_RANK: ReadonlyMap<string, number> = new Map(
  [...SUPPORTED_FIELD_OPERATORS].map((op, index) => [op, index] as const),
);

/** One write of one lowered key, tagged with the operator that produced it. */
interface LoweredWrite {
  /** The AUTHORABLE operator this write came from — what ranks it. */
  readonly op: string;
  /** The key the backend understands, which is NOT always `op`. */
  readonly key: string;
  readonly value: any;
}

/**
 * [#13524] Assemble lowered writes into one operator document, promoting every
 * write whose key is already TAKEN into its own condition instead of letting it
 * overwrite the sitting one.
 *
 * ## The defect this closes — a CLASS, not an instance
 *
 * Several authorable operators do not lower to a key of their own name. They
 * write keys an author can ALSO write on the same field constraint, so two
 * constraints land on one key of one object literal and the second assignment
 * wins. One constraint disappears with no error, no warning and no trace in the
 * emitted document — and WHICH one disappears is decided by the author's key
 * order, because that is the order `Object.keys` walks.
 *
 * Enumerated over the whole declared vocabulary (18 operators, probed one at a
 * time and intersected — not reasoned), the contested keys on this face are:
 *
 * | lowered key | written by |
 * |---|---|
 * | `$eq`  | `$eq`, `$null: true`,  `$exists: false` |
 * | `$ne`  | `$ne`, `$null: false`, `$exists: true` |
 * | `$gte` | `$gte`, `$between` |
 * | `$lte` | `$lte`, `$between` |
 * | `$regex` | the whole string family — promoted by `_multiRegex`, see below |
 *
 * `$lte` → `$lt` WAS the member no card had named: while this face compiled a
 * bare `YYYY-MM-DD` upper bound half-open itself, `{d: {$lte: '2026-07-28',
 * $lt: '2026-07-02'}}` and its key-swapped twin answered `['1']` and
 * `['1','2']` on this fixture. [#20822] That rewrite (and the last-supported-day
 * `$lte` → `$ne`) now runs once, at the seams, in the shared lowering, which
 * never clobbers an author's key either (a lowered key that is taken becomes
 * its own conjunct); this face writes `$lte` as `$lte`, so `$lt` and `$ne`
 * have one fewer writer here.
 * `$not` is written by `$notContains` and by NOTHING else — it is covered here
 * by construction rather than curatively, which is the point of ranging over
 * the vocabulary instead of over the three operators that had been noticed.
 * [#20874] `$elemMatch` joins it on the same terms: written by `$contains` on a
 * JSON-stored field and by nothing else (an author cannot write `$elemMatch` —
 * the shape gate refuses it), so it is never contested either.
 *
 * ## The rule, and why it is this one
 *
 * Free key → merge inline (the overwhelmingly common case: one operator, one
 * key). Taken key → the write becomes its own `$and` branch on the same field,
 * where both constraints survive. That is exactly the guard commit 9dac1ae01 landed for
 * `$exists` alone, generalised to every writer rather than restated per
 * operator — the reference matcher (`memory-matcher.ts`, retired since #5930
 * step 4), which looped the operators and therefore COULD NOT express this
 * defect, was the oracle; `memory-operator-key-clobber.test.ts` keeps its
 * answers as literals.
 *
 * ## Why rank, and not author order
 *
 * The inline slot goes to the LOWEST-RANKED writer, never to the first one the
 * author happened to type. Author order would keep the ANSWER correct — `$and`
 * is commutative — while leaving the emitted DOCUMENT a function of key order,
 * which is the property this card exists to remove. Ranking makes which
 * constraint sits inline, and which branches are promoted, a pure function of
 * the constraint SET: the two key orders of one predicate emit DEEP-EQUAL
 * documents, and a test asserts exactly that.
 *
 * ⚠️ Deep-equal, not byte-identical, and the difference is deliberate. Writes
 * are COLLECTED in author order and only assembled here, so refusals still fire
 * in the order the author wrote them and an UNCONTESTED key still lands in its
 * original insertion position — `{$between: […], $lte: x}` and its twin emit
 * `{$gte, $lte}` with the two keys in opposite insertion order, carrying the
 * same constraints. Nothing about a filter with no contested key changes at
 * all.
 *
 * `$and` promotion is expressed as an `_extraAnd` sentinel on the returned
 * document, lifted by `normalizeFilterCondition()` — the same shape
 * `_multiRegex` uses beside it, and the shape `_presenceAnd` used before this
 * subsumed it.
 */
function assembleLoweredWrites(writes: readonly LoweredWrite[]): Record<string, any> {
  const result: Record<string, any> = {};
  const byKey = new Map<string, LoweredWrite[]>();
  for (const write of writes) {
    const group = byKey.get(write.key);
    if (group) group.push(write);
    else byKey.set(write.key, [write]);
  }
  const extraAnd: Record<string, any>[] = [];
  for (const [key, group] of byKey) {
    // Single writer is the common case and must not be perturbed at all.
    if (group.length > 1) {
      group.sort(
        (a, b) =>
          (FIELD_OPERATOR_RANK.get(a.op) ?? Number.MAX_SAFE_INTEGER) -
          (FIELD_OPERATOR_RANK.get(b.op) ?? Number.MAX_SAFE_INTEGER),
      );
    }
    result[key] = group[0]!.value;
    for (let i = 1; i < group.length; i++) extraAnd.push({ [key]: group[i]!.value });
  }
  if (extraAnd.length > 0) result._extraAnd = extraAnd;
  return result;
}

/**
 * Persistence adapter interface.
 * Matches the PersistenceAdapterSchema contract from @objectstack/spec.
 */
export interface PersistenceAdapterInterface {
  load(): Promise<Record<string, any[]> | null>;
  save(db: Record<string, any[]>): Promise<void>;
  flush(): Promise<void>;
  /** Optional: Start periodic auto-save (used by FileSystemPersistenceAdapter). */
  startAutoSave?(): void;
  /** Optional: Stop auto-save timer and flush pending writes. */
  stopAutoSave?(): Promise<void>;
}

/**
 * Configuration options for the InMemory driver.
 * Aligned with @objectstack/spec MemoryConfigSchema.
 */
export interface InMemoryDriverConfig {
  /** Optional: Initial data to populate the store */
  initialData?: Record<string, Record<string, unknown>[]>;
  /** Optional: Enable strict mode (throw on missing records) */
  strictMode?: boolean;
  /** Optional: Logger instance */
  logger?: Logger;
  /**
   * Persistence configuration. **Defaults to `false` — pure in-memory.**
   * - `false` (default) — No persistence. `new InMemoryDriver()` keeps nothing
   *   across process exits, which is what the driver's name promises.
   * - `'auto'` — Auto-detect environment (browser → localStorage, Node.js → file, serverless → disabled)
   * - `'file'` — File-system persistence with defaults (Node.js only)
   * - `'local'` — localStorage persistence with defaults (Browser only)
   * - `{ type: 'file', path?: string, autoSaveIntervalMs?: number }` — File-system with options
   * - `{ type: 'local', key?: string }` — localStorage with options
   * - `{ type: 'auto', path?: string, key?: string, autoSaveIntervalMs?: number }` — Auto-detect with options
   * - `{ adapter: PersistenceAdapterInterface }` — Custom adapter
   *
   * Durability is **opt-in**, as #815 specified ("默认情况下不启用持久化（纯内存，行为不变）",
   * requirement #1, with `new InMemoryDriver()` listed as the pure-memory example).
   * The `'auto'` default this driver shipped with was a drift from that accepted
   * design, and it silently wrote `.objectstack/data/memory-driver.json` into the
   * process CWD on every Node.js run — which made any suite seeded with fixed ids
   * pass once and fail on every rerun (#4065). A host that wants durability now
   * says so: `persistence: 'file'` / `'local'` / `'auto'`.
   *
   * ⚠️ In serverless environments (Vercel, AWS Lambda, Netlify, etc.),
   * auto mode disables file persistence to prevent silent data loss.
   * Supply a custom adapter for serverless deployments.
   */
  persistence?: string | false | {
    type?: 'file' | 'local' | 'auto';
    path?: string;
    key?: string;
    autoSaveIntervalMs?: number;
    adapter?: PersistenceAdapterInterface;
  };
}

/**
 * Drop every own key whose value is `undefined` (#9276).
 *
 * ## The rule, and why the driver owes it
 *
 * A row has exactly two states to say about a field, and each has a defined
 * meaning: **the key is absent** ("no value was ever written") or **the key
 * holds a value**. An own key holding `undefined` is NEITHER, so every consumer
 * downstream has to pick a reading of it, and measured on `origin/main` they do
 * not agree — `has(record.f)` on the real `@objectstack/formula` CEL engine and
 * `materializeDeclaredFields` both read it as ABSENT, while a bare `f in row`
 * reads it as PRESENT. That disagreement is the whole cost: a third state that
 * nothing declares, that no consumer can resolve locally, and that only a
 * JS-backed driver can even emit (a SQL NULL arrives as `null`, which is a
 * value).
 *
 * This driver ALREADY holds "a value of `undefined` means the key is not
 * emitted" in two of its own places, which is why normalising here is
 * convergence rather than a new rule:
 *
 *  - `projectFields` skips `undefined` values, so the same stored row answered
 *    `'status' in row === false` under a projection and `true` without one;
 *  - the reference matcher (retired since #5930 step 4) read it as absent —
 *    measured, `{ status: { $exists: true } }` excluded it and
 *    `{ status: { $null: true } }` included it, exactly as for a row that
 *    never carried the key at all.
 *
 * So the returned row was the only surface still claiming the key was present.
 *
 * ## Where it is applied, and what that preserves
 *
 * On the way INTO the backing table (see {@link InMemoryDriver.toStoredRecord}
 * and the `initialData` seeding door), which is post-merge on the update path.
 * That placement is load-bearing: `update(id, { f: undefined })` today merges
 * an own key holding `undefined` over the stored value, and every measured
 * consumer reads the result as "the field is absent". Dropping the key AFTER
 * the merge keeps that reading byte for byte; dropping it BEFORE would make the
 * same call a no-op that leaves the prior value standing, which is a different
 * answer to "what does a patch carrying `undefined` mean" — a storage-contract
 * question this normalisation deliberately does not reopen.
 *
 * Returns the input unchanged (same reference) when there is nothing to drop,
 * so the common case allocates nothing — the same convention
 * {@link InMemoryDriver.toStorageForms} follows.
 *
 * `@objectstack/driver-mongodb` carries a structural twin of this function on
 * its insert doors, for the same reason its `toStorageForms` is a twin rather
 * than an import: the two driver packages share no code. This doc comment is
 * the canonical statement of the rule; that copy defers to it.
 */
function withoutUndefinedOwnKeys<T extends Record<string, any>>(record: T): T {
  let out: Record<string, any> | undefined;
  for (const key of Object.keys(record)) {
    if (record[key] !== undefined) continue;
    out ??= { ...record };
    delete out[key];
  }
  return (out as T) ?? record;
}

/** The value `obj` holds under `key` as its OWN key; anything else is no value. */
function ownValue(obj: any, key: string): any {
  return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
}

/**
 * Read a nested property by dot-notation (`"user.name"`), own keys only: a
 * record holds what was stored in it.
 *
 * [#5930 step 4] Lived in `memory-matcher.ts` and was the ONE symbol this
 * driver imported from it; moved here when ruling D6 retired that reference
 * matcher (no production caller).
 */
function getValueByPath(obj: any, path: string): any {
  if (!path.includes('.')) return ownValue(obj, path);
  return path.split('.').reduce((o, i) => (o ? ownValue(o, i) : undefined), obj);
}

/**
 * Read one column of a grouped row by its OUTPUT NAME — the grouping entry's
 * `alias ?? field`, or the aggregation's `alias`. An output name is one name,
 * dots included, so it is never walked as a path the way
 * {@link getValueByPath} walks a stored record.
 */
function getOutputColumn(row: any, name: string): any {
  return ownValue(row, name);
}

/**
 * Snapshot for in-memory transactions.
 */
interface MemoryTransaction {
  id: string;
  snapshot: Record<string, any[]>;
}

/**
 * [#20874] The JSON NUMBER grammar, spelled out — the pattern `driver-sql`'s
 * `jsonMembershipCandidates` tests a comparand against, for its reason:
 * `Number()` also accepts `'0x10'`, `' 1 '`, `'Infinity'` and `''`, none of
 * which is a JSON number, and admitting them would make the member set depend
 * on JS coercion rules no SQL dialect shares.
 */
const JSON_NUMBER_TEXT = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/**
 * [#20874] The stored MEMBERS a `$contains` / `$notContains` comparand names on
 * a JSON-stored field — the in-memory twin of `driver-sql`'s
 * `jsonMembershipCandidates`, which reads one comparand the same way for all
 * three SQL dialects.
 *
 * The contract declares the comparand a STRING (`FILTER_OPERATORS`' `$contains`
 * docblock in `@objectstack/spec`), so a member stored as a JSON number or
 * boolean is named by its TEXT: `'1'` names the string `'1'` OR the number `1`,
 * `'true'` the string OR `true`, `'null'` the string OR `null`. The number is
 * read through `Number()`, so `'1.50'` names a stored `1.5`, as it does on
 * every SQL dialect. ⛔ Not a lenient alias: one declared comparand type read
 * against one stored shape, decided in the driver so every backend gets the
 * same reading.
 *
 * `String(value)` is the rendering the substring reading gives the comparand
 * ({@link InMemoryDriver.filterSubstringPattern}) and the one `driver-sql`
 * gives it, so the two readings never disagree about WHICH text was asked for.
 * Each candidate's `JSON.stringify` is exactly the JSON text `driver-sql`
 * compares a stored element against, which is what lets the analytics face's
 * SQLite echo name the same set (`memory-analytics.ts`).
 *
 * @see InMemoryDriver.filterContainsTest — where the population decides
 *      whether a comparand is read this way at all.
 */
function containsMemberCandidates(value: unknown): ContainsMember[] {
  const text = String(value);
  if (text === 'true') return [text, true];
  if (text === 'false') return [text, false];
  if (text === 'null') return [text, null];
  if (JSON_NUMBER_TEXT.test(text)) {
    const parsed = Number(text);
    if (Number.isFinite(parsed)) return [text, parsed];
  }
  return [text];
}

/** [#20874] A stored member a `$contains` comparand can name. */
type ContainsMember = string | number | boolean | null;

/**
 * [#20874] The un-negated test `$contains` lowers to on this driver —
 * membership on a declared JSON-stored field, the substring pattern elsewhere.
 * See {@link InMemoryDriver.filterContainsTest}.
 */
export type MemoryContainsTest =
  | { $elemMatch: { $in: ContainsMember[]; $not: { $type: 'array' } } }
  | { $regex: RegExp };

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

/**
 * In-Memory Driver for ObjectStack
 *
 * An implementation of the ObjectStack Driver Protocol powered by Mingo — a
 * MongoDB-compatible query and aggregation engine.
 *
 * Features:
 * - MongoDB-compatible query engine (Mingo) for filtering, projection, aggregation
 * - Full CRUD and bulk operations
 * - Aggregation pipeline support ($match, $group, $sort, $project, $unwind, etc.)
 * - Snapshot-based transactions (begin/commit/rollback)
 * - Field projection and distinct values
 * - Strict mode and initial data loading
 *
 * ## What this driver enforces, and what it still does not
 *
 * Since commit 56c093c4d it enforces **field-level `unique`**, and since #13239
 * **object-level declared `indexes[]` entries carrying `unique`** — both
 * declaration surfaces `driver-sql` materializes uniqueness from, with its
 * ADR-0120 D1/D3 scoping (`memory-unique-constraint.ts` carries the measured
 * arm-for-arm tables, including the #4986 trap: bare `unique: true` means
 * `'organization'` at field level and `'global'` on a declared index). A
 * colliding write is REFUSED — `code: 'UNIQUE_VIOLATION'`, `status: 409` —
 * instead of landing silently. That closes the one gap whose
 * failure mode was a wrong ANSWER rather than a missing check: an autonumber
 * allocated out-of-process used to duplicate an existing business identifier
 * with no error anywhere, because the engine's collision resync
 * (`createWithAutonumberResync`) is triggered by the STORE rejecting the
 * duplicate and this store rejected nothing.
 *
 * Since #13340 {@link bulkCreate} is ALL-OR-NOTHING: it builds and checks every
 * row — against the table AND against the rest of the batch — before it pushes
 * any of them, so a refused row leaves the table exactly as it found it. That
 * is the posture {@link updateMany} has had since commit 56c093c4d, and the one
 * `driver-sql` gets from sending a batch as a single insert. `bulkCreate` used
 * to be `Promise.all(map(create))`, where a refusal left every row accepted
 * BEFORE it standing — a refused 2-row batch on a 2-row table left THREE rows
 * — which made a caller's retry of the same array unsafe for reasons that had
 * nothing to do with constraints.
 *
 * Since #13435 {@link bulkUpdate} and {@link bulkDelete} carry the same
 * discipline, so all FOUR batch doors of this driver now agree that a batch
 * is atomic. `bulkUpdate` builds and checks every pending row's post-image —
 * each id keeps its OWN patch, so the check is against the untouched rows plus
 * every other pending row's post-image, exceptId'd against its own id — before
 * writing any of them; `bulkDelete` resolves every id to a table index first
 * (refusing the whole batch under `strictMode` before touching the table if
 * one is missing) and only then splices. Both used to be `Promise.all(map(...))`
 * over `update`/`delete`, which write synchronously, so a refusal left every
 * row processed before it mutated — the same defect #13340 measured on
 * `bulkCreate`, on the two doors that stayed the pre-#13340 shape.
 *
 * Everything else is still unenforced. {@link syncSchema} allocates an array,
 * indexes temporal fields and records those unique constraints — and nothing
 * more — so there is no primary key, no `NOT NULL`, no foreign key and no
 * column typing. Two rows with the same `id` still land — through `create` and
 * `bulkCreate` alike, unless `id` itself declares `unique` or a declared index
 * lists it — where a SQL driver raises a constraint violation, and a read
 * returns both. ⚠️ Read that as the missing primary key, NOT as a batch that
 * half-applied: an undeclared duplicate is not a refusal at all, so there is
 * nothing to refuse and the whole batch lands (pinned in
 * `memory-bulk-create-atomicity.test.ts`).
 * A declared index WITHOUT `unique` is an access path and buys nothing here:
 * this store is a linear scan.
 *
 * That still makes it a WEAK oracle: code green against this driver can still
 * be broken against the SQL engines production runs on. Prefer in-memory SQLite
 * for tests — `SqlDriver` with `connection: { filename: ':memory:' }`, or
 * `SqliteWasmDriver({ filename: ':memory:' })` where no native build is wanted.
 * This driver's remaining roles are the last-resort rung of the dev step-down
 * (native better-sqlite3 → WASM SQLite → here), browser/edge runtimes where no
 * SQLite build is available, and the cross-driver read-coercion parity gate.
 *
 * The docstring said "production-ready" until #4065; the constraints above were
 * true then too, and saying so is the fix (Prime Directive #10 — never advertise
 * a capability the runtime does not deliver).
 *
 * Reference: objectql/packages/drivers/memory
 */
export class InMemoryDriver implements IDataDriver {
  readonly name = 'com.objectstack.driver.memory';
  type = 'driver';
  readonly version = '1.0.0';
  private config: InMemoryDriverConfig;
  private logger: Logger;
  /** [ADR-0139 D3] Whether this instance has logged its `ReadableIds` refusal (once per driver). */
  private readonly readableIdsRefusalLog = { logged: false };
  private idCounters: Map<string, number> = new Map();

  /**
   * Declared temporal fields per object, populated by {@link syncSchema} —
   * this driver's equivalent of `SqlDriver.datetimeFields`/`dateFields`, and
   * the only thing that lets write and filter agree on a storage form (#4047).
   * An object absent from this map was never declared, so nothing is coerced
   * for it: the driver does not guess types from values.
   */
  private temporalFields: Map<string, Map<string, TemporalFieldKind>> = new Map();

  /**
   * [#20444] Each declared field's value shape — its `type` and `multiple`, the
   * slice the spec's `expandEmptyOperator` reads — per object, populated by
   * {@link syncSchema} beside {@link temporalFields} and with its lifetime. The
   * live query path answers `$empty` by the field's DECLARED row from it
   * ({@link emptyOperatorCondition}); a field it does not hold (an object never
   * synced, a field its schema does not name, one declared with no `type`) is
   * refused rather than answered by a row read off the data.
   */
  private valueShapes: Map<string, Map<string, ValueShapeFieldDef>> = new Map();

  /**
   * [commit 56c093c4d, #13239] Declared unique constraints per object, populated by
   * {@link syncSchema} — both declaration surfaces in one list (field-level
   * `unique` and object-level `indexes[]` entries carrying `unique`), with the
   * same shape and the same lifetime as {@link temporalFields} above, and for
   * the same reason: an object absent from this map was never declared, so
   * nothing is enforced for it. This driver does not infer a constraint from
   * the data it happens to hold.
   */
  private uniqueConstraints: Map<string, MemoryUniqueEnforcement[]> = new Map();

  /**
   * [commit 0f38ab084] Objects whose schema EXPLICITLY declared `tenancy.enabled: false`,
   * this driver's counterpart of `SqlDriver.tenantOptOutByTable` and the record
   * {@link computeAndRecordTenantField} maintains.
   *
   * Sticky across re-registrations on purpose: a later `syncSchema` that omits
   * the `tenancy` block must NOT resurrect org-scoping of the uniqueness key
   * via the implicit `organization_id` heuristic. Without it a platform-global
   * object's UNIQUE partition silently moved from one row per install to one
   * row per organization, and the duplicate its declaration refuses LANDED.
   *
   * Unlike {@link uniqueConstraints} it is deliberately NOT cleared by
   * `dropTable`. That map is cleared because a constraint outliving its table
   * would be ENFORCED over a table nobody declared; this record enforces
   * nothing on its own — it only decides which partition the NEXT declaration
   * resolves to, and the last authoritative word on this object was still
   * "platform-global". Dropping a table is not a schema declaring itself
   * tenant-scoped, and only such a declaration clears the record.
   */
  private tenantOptOutByObject: Set<string> = new Set();
  private transactions: Map<string, MemoryTransaction> = new Map();
  private persistenceAdapter: PersistenceAdapterInterface | null = null;

  constructor(config?: InMemoryDriverConfig) {
    // #6915 — this driver has NO row-level tenant isolation, so it refuses a
    // multi-tenant deployment outright rather than serving it unisolated.
    // Construction is the earliest seam and the one behind no escape hatch:
    // `connect()` re-checks (and is what aborts kernel bootstrap with this
    // message), but `ObjectQLEngine.init()` downgrades a connect rejection to a
    // warning under `OS_ALLOW_DRIVER_CONNECT_FAILURE=1`, which would boot
    // unisolated again. See `memory-tenancy-guard.ts`.
    assertSingleTenantPosture();
    this.config = config || {};
    this.logger = config?.logger || createLogger({ level: 'info', format: 'pretty' });
    this.logger.debug('InMemory driver instance created');
  }

  // Duck-typed RuntimePlugin hook
  install(ctx: any) {
    this.logger.debug('Installing InMemory driver via plugin hook');
    if (ctx.engine && ctx.engine.ql && typeof ctx.engine.ql.registerDriver === 'function') {
        ctx.engine.ql.registerDriver(this);
        this.logger.info('InMemory driver registered with ObjectQL engine');
    } else {
        this.logger.warn('Could not register driver - ObjectQL engine not found in context');
    }
  }
  
  /**
   * Capability advertisement (#4634, ADR-0049): only the bits with an engine
   * reader survive, and this driver truthfully claims none of them — the
   * engine's in-memory autonumber counter, in-memory date bucketing and
   * per-object `syncSchema()` calls are exactly what it needs. Everything the
   * old 30-bit literal declared (transactions, filters, sorting, …) is
   * expressed by the methods this class implements; the bits were read by
   * nothing and two of them were WRONG for years (`streaming: true` over a
   * full-table read — see #4484/#4634).
   *
   * [#33876] `readableIdsLeaf`: this driver evaluates a composed
   * `ReadableIds` leaf in process (ADR-0139 D3: read the related object under
   * the composed scope, then member-test), so the engine plans a
   * nested-relation condition on a read verb as that leaf here.
   *
   * [#44246] `atomicIncrement`: {@link incrementById} checks and stores in one
   * turn, so the engine offers `update`'s `increment` here.
   *
   * `phoneDigitsMatch`: {@link normalizeFieldOperators} lowers a `PhoneDigits`
   * comparand to a pattern, so `$search` writes it for a `phone` field here.
   */
  readonly supports = { readableIdsLeaf: true, atomicIncrement: true, phoneDigitsMatch: true };

  /**
   * The "Database": A map of TableName -> Array of Records
   */
  private db: Record<string, any[]> = {};
  /** Tables this driver created since connect — see {@link getSchemaSyncStats}. */
  private tablesCreatedHere: Set<string> = new Set();
  /** Tables that were already populated when this driver first synced them. */
  private tablesFoundExisting: Set<string> = new Set();

  // ===================================
  // Lifecycle
  // ===================================

  async connect() {
    // #6915 — re-checked here (not just in the constructor) because a host may
    // flip the posture between construction and connect, and because a rejection
    // from here is what `ObjectQLEngine.init()` turns into a `DriverConnectError`
    // that aborts kernel bootstrap (framework#3741).
    assertSingleTenantPosture();

    // Initialize persistence adapter if configured
    await this.initPersistence();

    // Load persisted data if available
    if (this.persistenceAdapter) {
      const persisted = await this.persistenceAdapter.load();
      if (persisted) {
        for (const [objectName, records] of Object.entries(persisted)) {
          this.db[objectName] = records;
          // Update ID counters based on persisted data
          for (const record of records) {
            if (record.id && typeof record.id === 'string') {
              // ID format: {objectName}-{timestamp}-{counter}
              const parts = record.id.split('-');
              const lastPart = parts[parts.length - 1];
              const counter = parseInt(lastPart, 10);
              if (!isNaN(counter)) {
                const current = this.idCounters.get(objectName) || 0;
                if (counter > current) {
                  this.idCounters.set(objectName, counter);
                }
              }
            }
          }
        }
        this.logger.info('InMemory Database restored from persistence', {
          tables: Object.keys(persisted).length,
        });
      }
    }

    // Load initial data if provided
    if (this.config.initialData) {
      for (const [objectName, records] of Object.entries(this.config.initialData)) {
        const table = this.getTable(objectName);
        for (const record of records) {
          const id = (record as any).id || this.generateId(objectName);
          table.push(withoutUndefinedOwnKeys({ ...record, id }));
        }
      }
      this.logger.info('InMemory Database Connected with initial data', {
        tables: Object.keys(this.config.initialData).length,
      });
    } else {
      this.logger.info('InMemory Database Connected (Virtual)');
    }

    // Start auto-save if using file adapter
    if (this.persistenceAdapter?.startAutoSave) {
      this.persistenceAdapter.startAutoSave();
    }
  }

  async disconnect() {
    // Stop auto-save and flush pending writes
    if (this.persistenceAdapter) {
      if (this.persistenceAdapter.stopAutoSave) {
        await this.persistenceAdapter.stopAutoSave();
      }
      await this.persistenceAdapter.flush();
    }

    const tableCount = Object.keys(this.db).length;
    const recordCount = Object.values(this.db).reduce((sum, table) => sum + table.length, 0);
    
    this.db = {};
    this.logger.info('InMemory Database Disconnected & Cleared', { 
      tableCount, 
      recordCount 
    });
  }

  async checkHealth() {
    this.logger.debug('Health check performed', { 
      tableCount: Object.keys(this.db).length,
      status: 'healthy' 
    });
    return true; 
  }

  // ===================================
  // Execution
  // ===================================

  async execute(command: any, params?: any[]) {
    this.logger.warn('Raw execution not supported in InMemory driver', { command });
    return null;
  }

  // ===================================
  // CRUD
  // ===================================

  /**
   * Declared as the contract declares it (commit 20032594f): `IDataDriver.find()` says
   * `Promise<Record<string, unknown>[]>`, and the explicit annotation is what
   * keeps that visible to `tsc`. Left to inference the return type collapses
   * to `any[]` through the backing store's `any[]` rows (`db` -> `readTable`),
   * so the published `.d.ts` read `Promise<any[]>` and every field read off a
   * result was unchecked. Same repair shape as `update`/`upsert` (#13878).
   */
  async find(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown>[]> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('find', object, options);
    this.logger.debug('Find operation', { object, query });
    
    const table = this.readTable(object);
    let results = [...table]; // Work on copy

    // 1. Filter using Mingo
    if (query.where) {
        const mongoQuery = this.convertToMongoQuery(query.where, object);
        if (mongoQuery && Object.keys(mongoQuery).length > 0) {
          const mingoQuery = new Query(mongoQuery);
          results = mingoQuery.find(results).all();
        }
    }

    // 1.5 Aggregation & Grouping. From here on the rows are grouped rows, so
    // the order and the projection below read them by output name.
    let readColumn = getValueByPath;
    if (query.groupBy || (query.aggregations && query.aggregations.length > 0)) {
        results = this.performAggregation(results, query);
        readColumn = getOutputColumn;
    }

    // 2. Sort
    if (query.orderBy) {
        const sortFields = Array.isArray(query.orderBy) ? query.orderBy : [query.orderBy];
        results = this.applySort(results, sortFields, optionOrderDirectiveOf(query), readColumn);
    }

    // 3. Pagination (Offset)
    if (query.offset) {
        results = results.slice(query.offset);
    }

    // 4. Pagination (Limit)
    //
    // PRESENCE, not truthiness (#6577). `limit: 0` means "return no records"
    // (#6485), and `0` is falsy — so `if (query.limit)` dropped the slice and
    // answered a request for NOTHING with the WHOLE table. Measured before this
    // line changed, three rows seeded: `{ limit: 0 }` returned 3, and
    // `{ limit: 0, offset: 1 }` returned 2 — the OFFSET applied and the LIMIT
    // silently did not, which is why the shape survived every paging suite.
    //
    // `offset` above is deliberately left on truthiness: `slice(0)` IS the
    // identity slice, so presence and truthiness cannot be told apart there —
    // no behaviour to fix — and that is the whole reason now. The #6577 ruling
    // scoped its exception to the limit door only, but it was an exception to
    // the #5499 investment freeze, and that freeze dissolved 2026-08-11 (head
    // note of `@objectstack/spec`'s `aggregation-conformance.ts`). So scope is
    // no longer what holds this line back; the identity-slice argument is.
    if (query.limit !== undefined) {
      results = results.slice(0, query.limit);
    }

    // 5. Field Projection
    if (query.fields && Array.isArray(query.fields) && query.fields.length > 0) {
      results = results.map(record => this.projectFields(record, query.fields!, readColumn));
    } else {
      // Return shallow copies, never live references into the backing table.
      // `create()` already honors this contract (`return { ...newRecord }`),
      // and callers (notably the engine's read-time mutations — secret-field
      // masking, expand, afterFind hooks) mutate returned rows in place. Handing
      // back live references would corrupt the stored record on read — e.g. a
      // masked `secret:` ref overwritten with the mask, permanently losing the
      // secret. The projection branch above already produces fresh objects.
      results = results.map(record => ({ ...record }));
    }

    this.logger.debug('Find completed', { object, resultCount: results.length });
    return results;
  }

  // `findStream` was removed with the contract method in 17.0.0 (#4484). Like the SQL
  // driver's, this implementation awaited `find()` in full and then yielded row by
  // row — the whole table was already in memory before the first `yield`. Nothing
  // called it. Page through `find()` with `limit`/`offset`.

  /**
   * Declared as the contract declares it (commit 20032594f): the `null` arm is the
   * "no row matched" answer the `results[0] || null` below has always given,
   * and the explicit annotation is what keeps that arm visible to `tsc` —
   * left to inference it is swallowed by the `any` arriving from `find()`,
   * so the published `.d.ts` read `Promise<any>` and no caller was ever asked
   * to narrow. The same shape `update()` was repaired with (#13878).
   */
  async findOne(object: string, query: DriverQuery, options?: DriverOptions): Promise<Record<string, unknown> | null> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('findOne', object, options);
    this.logger.debug('FindOne operation', { object, query });
    
    const results = await this.find(object, { ...query, limit: 1 }, options);
    const result = results[0] || null;
    
    this.logger.debug('FindOne completed', { object, found: !!result });
    return result;
  }

  // The `IDataDriver.create` return type, spelled out: without it TS infers the
  // literal built below (`{ id, created_at, updated_at }`) and every OTHER
  // column of the created row vanishes from the caller's view (#4311 — the
  // driver's own tests read `.name` off a create() result and no tsc had ever
  // told them it wasn't there).
  //
  // Commit 20032594f: this annotation existed but read `Record<string, any>`, so it
  // named the arity of the contract without its element type — the emitted
  // `.d.ts` published `Promise<Record<string, any>>` and every property read
  // off a `create()` result stayed unchecked, exactly the hole #4311 opened
  // this annotation to close. It now spells the contract's own
  // `Record<string, unknown>`. The parameter is deliberately left
  // `Record<string, any>`: narrowing an INPUT would be a caller-visible
  // breaking change, and method parameters compare bivariantly against the
  // contract's `Record<string, unknown>`, so the declaration is satisfied.
  async create(object: string, data: Record<string, any>, options?: DriverOptions): Promise<Record<string, unknown>> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('create', object, options);
    this.logger.debug('Create operation', { object, hasData: !!data });
    
    const table = this.getTable(object);
    
    const newRecord = this.toStoredRecord(object, {
      id: data.id || this.generateId(object),
      ...data,
      created_at: data.created_at || new Date().toISOString(),
      updated_at: data.updated_at || new Date().toISOString(),
    });

    // [commit 56c093c4d] Refuse a declared-unique collision instead of landing it. Checked
    // on the STORED form, so a temporal value is compared in the one shape this
    // driver stores (#4047), and BEFORE the push, so a refused write leaves the
    // table exactly as it found it.
    this.assertUnique(object, newRecord);

    table.push(newRecord);
    this.markDirty();
    this.logger.debug('Record created', { object, id: newRecord.id, tableSize: table.length });
    return { ...newRecord };
  }

  /**
   * Declared as the contract declares it (#13878): the `null` arm is the
   * non-`strictMode` miss the behaviour pin has always held, and the explicit
   * annotation is what keeps that arm visible to `tsc` — left to inference,
   * the return type collapses to `any` through the backing store's
   * `any[]` rows and the union is swallowed, so the published `.d.ts` read
   * `Promise<any>` and no caller was ever asked to narrow.
   */
  async update(object: string, id: string | number, data: Record<string, any>, options?: DriverOptions): Promise<Record<string, unknown> | null> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('update', object, options);
    this.logger.debug('Update operation', { object, id });
    
    const table = this.getTable(object);
    const index = table.findIndex(r => r.id == id);
    
    if (index === -1) {
      if (this.config.strictMode) {
        this.logger.warn('Record not found for update', { object, id });
        throw new Error(`Record with ID ${id} not found in ${object}`);
      }
      return null;
    }

    return this.storeUpdatedRow(object, table, index, data);
  }

  /** [#44246] `IDataDriver.incrementById` is the contract. A row that is not there answers `null` under `strictMode` too, as the contract says. */
  async incrementById(object: string, id: string | number, change: DriverIncrementChange, options?: DriverOptions): Promise<Record<string, unknown> | null> {
    assertCallNotTenantScoped('incrementById', object, options);
    assertIncrementChange(object, change);
    // ⛔ No `await` from here to the end: it would let another writer in between the check and the write.
    const table = this.getTable(object);
    const index = table.findIndex(r => r.id == id);
    if (index === -1) return null;
    const row = table[index];
    if (change.where && !new Query(this.convertToMongoQuery(change.where, object)).test(row)) return null;
    const numbers = incrementedNumbers(object, row, change.increment);
    return numbers && this.storeUpdatedRow(object, table, index, { ...change.set, ...numbers });
  }

  /** The write half of {@link update} and {@link incrementById}: `data` over the row at `index`, checked, stored and answered in one turn. */
  private storeUpdatedRow(object: string, table: any[], index: number, data: Record<string, any>): Record<string, unknown> {
    const updatedRecord = this.toStoredRecord(object, {
      ...table[index],
      ...data,
      id: table[index].id, // Preserve original ID
      created_at: table[index].created_at, // Preserve created_at
      updated_at: new Date().toISOString(),
    });

    // [commit 56c093c4d] The row being updated is excluded from its own check — an update
    // that does not touch the unique field must not collide with itself.
    this.assertUnique(object, updatedRecord, table[index].id);

    table[index] = updatedRecord;
    this.markDirty();
    this.logger.debug('Record updated', { object, id: updatedRecord.id });
    return { ...updatedRecord };
  }

  async upsert(object: string, data: Record<string, any>, conflictKeys?: string[], options?: DriverOptions): Promise<Record<string, unknown>> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('upsert', object, options);
    this.logger.debug('Upsert operation', { object, conflictKeys });
    
    const table = this.getTable(object);
    let existingRecord: any = null;

    if (data.id) {
        existingRecord = table.find(r => r.id === data.id);
    } else if (conflictKeys && conflictKeys.length > 0) {
        existingRecord = table.find(r => conflictKeys.every(key => r[key] === data[key]));
    }

    if (existingRecord) {
        this.logger.debug('Record exists, updating', { object, id: existingRecord.id });
        const updated = await this.update(object, existingRecord.id, data, options);
        // `existingRecord` was read from this same table above and nothing
        // yields in between, so `update` cannot miss here: the `null` arm of
        // its declared type is unreachable on this path. An upsert never
        // answers "not found" — say so loudly rather than widen this door's
        // declared return to carry an arm it can never produce (#13878).
        if (updated === null) {
          throw new Error(`Record with ID ${existingRecord.id} vanished from ${object} during upsert`);
        }
        return updated;
    } else {
        this.logger.debug('Record does not exist, creating', { object });
        return this.create(object, data, options);
    }
  }

  async delete(object: string, id: string | number, options?: DriverOptions) {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('delete', object, options);
    this.logger.debug('Delete operation', { object, id });
    
    const table = this.getTable(object);
    const index = table.findIndex(r => r.id == id);
    
    if (index === -1) {
      if (this.config.strictMode) {
        throw new Error(`Record with ID ${id} not found in ${object}`);
      }
      this.logger.warn('Record not found for deletion', { object, id });
      return false;
    }

    table.splice(index, 1);
    this.markDirty();
    this.logger.debug('Record deleted', { object, id, tableSize: table.length });
    return true;
  }

  async count(object: string, query?: DriverQuery, options?: DriverOptions) {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('count', object, options);
    let records = this.readTable(object);
    if (query?.where) {
        const mongoQuery = this.convertToMongoQuery(query.where, object);
        if (mongoQuery && Object.keys(mongoQuery).length > 0) {
          const mingoQuery = new Query(mongoQuery);
          records = mingoQuery.find(records).all();
        }
    }
    const count = records.length;
    this.logger.debug('Count operation', { object, count });
    return count;
  }

  // ===================================
  // Bulk Operations
  // ===================================

  async bulkCreate(object: string, dataArray: Record<string, any>[], options?: DriverOptions): Promise<Record<string, any>[]> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('bulkCreate', object, options);
    this.logger.debug('BulkCreate operation', { object, count: dataArray.length });

    const table = this.getTable(object);

    // [#13340] Build and CHECK every row before pushing ANY of them — the
    // posture `updateMany` took in commit 56c093c4d, one method over. This used to be
    // `Promise.all(dataArray.map(data => this.create(...)))`, and `create`
    // writes into the table synchronously, so every row accepted BEFORE a
    // refusal stayed in the store: the caller got a rejection describing a
    // batch that had partly landed, and retrying the same array was unsafe
    // for reasons that had nothing to do with constraints. Measured on a
    // 2-row table, a refused 2-row batch left THREE rows behind.
    //
    // The pending rows are checked against the table AND against each other,
    // which a per-row check against `table` alone would miss — nothing is
    // written yet, so a duplicate WITHIN the batch is invisible to the live
    // table. Same reason `updateMany` projects its own pending set.
    //
    // This is the batch posture of the family this driver stands in for:
    // `driver-sql` sends the whole batch as one insert, so a constraint
    // failure there leaves the table untouched. ⭐ `create`'s own single-row
    // path is unchanged — the record-building expression below is a copy of
    // it on purpose, so the two doors cannot drift on what a row looks like
    // (own-key-`undefined` included).
    const pending: Record<string, any>[] = [];
    for (const data of dataArray) {
      const newRecord = this.toStoredRecord(object, {
        id: data.id || this.generateId(object),
        ...data,
        created_at: data.created_at || new Date().toISOString(),
        updated_at: data.updated_at || new Date().toISOString(),
      });
      this.assertUnique(object, newRecord, undefined, [...table, ...pending]);
      pending.push(newRecord);
    }

    for (const row of pending) table.push(row);

    if (pending.length > 0) this.markDirty();
    this.logger.debug('BulkCreate completed', { object, count: pending.length });
    return pending.map((row) => ({ ...row }));
  }
  
  async updateMany(object: string, query: DriverQuery, data: Record<string, any>, options?: DriverOptions): Promise<number> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('updateMany', object, options);
      this.logger.debug('UpdateMany operation', { object, query });
      
      const table = this.getTable(object);
      let targetRecords = table;
      
      if (query && query.where) {
          const mongoQuery = this.convertToMongoQuery(query.where, object);
          if (mongoQuery && Object.keys(mongoQuery).length > 0) {
            const mingoQuery = new Query(mongoQuery);
            targetRecords = mingoQuery.find(targetRecords).all();
          }
      }
      
      const count = targetRecords.length;
      
      // [commit 56c093c4d] Prepare and CHECK every row before mutating any of them: an
      // `updateMany` that stamps the same unique value onto two rows collides
      // by construction, and a half-applied batch is worse than a refusal. The
      // pending rows are checked against each other too, which a per-row check
      // against `table` alone would miss (nothing is written yet).
      const pending: Array<{ index: number; row: Record<string, any> }> = [];
      const targetIds = new Set(targetRecords.map((r) => r.id));
      const settled = table.filter((r) => !targetIds.has(r.id));
      for (const record of targetRecords) {
          const index = table.findIndex(r => r.id === record.id);
          if (index === -1) continue;
          const updated = this.toStoredRecord(object, {
              ...table[index],
              ...data,
              updated_at: new Date().toISOString()
          });
          this.assertUnique(object, updated, table[index].id, [...settled, ...pending.map((p) => p.row)]);
          pending.push({ index, row: updated });
      }
      for (const { index, row } of pending) table[index] = row;
      
      if (count > 0) this.markDirty();
      this.logger.debug('UpdateMany completed', { object, count });
      return count;
  }

  async deleteMany(object: string, query: DriverQuery, options?: DriverOptions): Promise<number> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('deleteMany', object, options);
      this.logger.debug('DeleteMany operation', { object, query });
      
      const table = this.getTable(object);
      const initialLength = table.length;
      
      if (query && query.where) {
          const mongoQuery = this.convertToMongoQuery(query.where, object);
          if (mongoQuery && Object.keys(mongoQuery).length > 0) {
            const mingoQuery = new Query(mongoQuery);
            const matched = mingoQuery.find(table).all();
            const matchedIds = new Set(matched.map((r: any) => r.id));
            this.db[object] = table.filter(r => !matchedIds.has(r.id));
          } else {
            // Empty query = delete all
            this.db[object] = [];
          }
      } else {
          // No where clause = delete all
          this.db[object] = [];
      }
      
      const count = initialLength - this.db[object].length;
      if (count > 0) this.markDirty();
      this.logger.debug('DeleteMany completed', { object, count });
      return count;
  }

  // Compatibility aliases
  /**
   * [#13435] All-or-nothing, generalized from {@link updateMany}'s posture
   * (commit 56c093c4d) to a PER-ID patch. Used to be
   * `Promise.all(updates.map(u => this.update(object, u.id, u.data, options)))`,
   * and `update` writes into the table synchronously and calls
   * {@link assertUnique}, so a mid-batch refusal left every row processed
   * BEFORE it mutated — the same defect #13340 measured on `bulkCreate`.
   *
   * `updateMany` has no per-row pre-image to exclude (one shared `data` stamped
   * onto every matched row); `bulkCreate` has no pre-image at all (new rows).
   * `bulkUpdate` is neither: each id carries its OWN patch, so what transfers
   * is the DISCIPLINE — build and check every pending row's post-image before
   * mutating any of them — not the shape. The projected row set for each
   * pending row's check is the untouched rows (`settled`, never touched by
   * this batch) plus every ALREADY-VALIDATED pending row's post-image; a
   * not-yet-processed row of the same batch needs no look-ahead entry, because
   * whichever of two colliding rows is checked SECOND will always find the
   * first already sitting in `pending` — the same incremental discipline
   * `bulkCreate`/`updateMany` use, generalized to per-row patches rather than
   * one shared patch or no pre-image at all.
   *
   * A missing id follows `update`'s OWN existing contract — never a third
   * posture: refuse the WHOLE batch (before any row is touched) when
   * `strictMode` is on, skip it when it is off. The returned array holds
   * only the rows actually updated, in `updates` order, with no placeholder
   * for a skipped id — `IDataDriver.bulkUpdate` is declared
   * `Promise<Record<string, unknown>[]>`, no `null` member, and `SqlDriver`'s
   * own `bulkUpdate` (`packages/drivers/driver-sql`) already resolves a
   * missing id the same way (`if (updated) results.push(updated)`); this
   * follows that established convention rather than inventing a second one.
   */
  async bulkUpdate(object: string, updates: { id: string | number, data: Record<string, any> }[], options?: DriverOptions) {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('bulkUpdate', object, options);
    this.logger.debug('BulkUpdate operation', { object, count: updates.length });

    const table = this.getTable(object);

    // [#13911] Resolve every id to its table row FIRST, then draw the touched
    // set from the RESOLVED rows' OWN ids — never from caller input. Ids are
    // resolved with a loose `==` (matching `update`, one method up), but a
    // `Set` membership test is always strict, so a caller naming a stored `1`
    // as `'1'` — which `IDataDriver.bulkUpdate` explicitly allows, `id` being
    // `string | number` — used to satisfy the resolving lookup while failing
    // the `settled` one. That row was then updated AND left in `settled`
    // carrying its PRE-image, so it faced the uniqueness check twice and a
    // batch merely HANDING a unique value from one row to another was refused
    // with a false `UNIQUE_VIOLATION`. Both lookups now read the same stored
    // value, so they cannot disagree — the property `updateMany` gets for free
    // by drawing its `targetIds` from table rows.
    const resolvedIndexes = updates.map((u) => table.findIndex((r) => r.id == u.id));
    const touchedIds = new Set(
      resolvedIndexes.filter((index) => index !== -1).map((index) => table[index].id),
    );
    const settled = table.filter((r) => !touchedIds.has(r.id));

    const perUpdate: Array<{ index: number; row: Record<string, any> } | null> = [];
    const pending: Record<string, any>[] = [];

    // Indexed rather than `for…of`, to read each id's ALREADY-resolved index:
    // resolving a second time here is what let the two lookups drift apart.
    for (let position = 0; position < updates.length; position++) {
      const u = updates[position];
      const index = resolvedIndexes[position];
      if (index === -1) {
        if (this.config.strictMode) {
          this.logger.warn('Record not found for bulk update', { object, id: u.id });
          throw new Error(`Record with ID ${u.id} not found in ${object}`);
        }
        perUpdate.push(null);
        continue;
      }

      const updatedRecord = this.toStoredRecord(object, {
        ...table[index],
        ...u.data,
        id: table[index].id, // Preserve original ID
        created_at: table[index].created_at, // Preserve created_at
        updated_at: new Date().toISOString(),
      });

      // [#13435] Checked against the OTHER rows of the eventual write — settled
      // rows plus every pending row already validated in this loop — and
      // `exceptId` still excludes this row from colliding with itself, exactly
      // as `update`'s own single-row check does.
      this.assertUnique(object, updatedRecord, table[index].id, [...settled, ...pending]);

      pending.push(updatedRecord);
      perUpdate.push({ index, row: updatedRecord });
    }

    // Every pending row is CHECKED at this point — nothing above has written
    // to `table` yet, so a refusal anywhere in the loop left it untouched.
    // Only now do the validated rows land, all at once.
    for (const entry of perUpdate) {
      if (entry) table[entry.index] = entry.row;
    }

    if (pending.length > 0) this.markDirty();
    this.logger.debug('BulkUpdate completed', { object, count: pending.length });
    // `pending` already holds only the rows that were actually resolved and
    // written — a skipped (non-strict missing) id never entered it — so this
    // is `updates` order with no placeholder for the ones that were skipped.
    return pending.map((row) => ({ ...row }));
  }

  /**
   * [#13435] All-or-nothing under `strictMode`. Used to be
   * `Promise.all(ids.map(id => this.delete(object, id, options)))`, and
   * `delete` splices out of the table synchronously and throws on a missing id
   * when `strictMode` is on, so a refusal partway through left every id
   * processed BEFORE it already removed — the same defect #13340 measured on
   * `bulkCreate`, on the delete door.
   *
   * A missing id follows `delete`'s OWN existing contract — never a third
   * posture: refuse the WHOLE batch (before any row is removed) when
   * `strictMode` is on — `history-cleanup.ts` and `lifecycle-service.ts` both
   * call this with id lists that can contain already-gone rows, so refusing on
   * a missing id would break those live callers. `bulkDelete` still returns
   * `void`: no current caller reads a per-row outcome, and widening the return
   * type is out of scope for #13435.
   */
  async bulkDelete(object: string, ids: (string | number)[], options?: DriverOptions) {
    this.logger.debug('BulkDelete operation', { object, count: ids.length });

    const table = this.getTable(object);

    // Resolve every id to a table index BEFORE removing any of them, so a
    // strict-mode refusal on a later id cannot leave an earlier one already
    // spliced out. A `Set` absorbs a duplicate id naming the same index twice.
    const indices = new Set<number>();
    for (const id of ids) {
      const index = table.findIndex((r) => r.id == id);
      if (index === -1) {
        if (this.config.strictMode) {
          throw new Error(`Record with ID ${id} not found in ${object}`);
        }
        this.logger.warn('Record not found for bulk deletion', { object, id });
        continue;
      }
      indices.add(index);
    }

    // Highest index first: splicing low-to-high would shift every later index
    // out from under itself.
    for (const index of [...indices].sort((a, b) => b - a)) {
      table.splice(index, 1);
    }

    if (indices.size > 0) this.markDirty();
    this.logger.debug('BulkDelete completed', { object, count: indices.size });
  }

  // ===================================
  // Transaction Management
  // ===================================

  /**
   * Takes no isolation level, because there is none to give: a write is in the
   * store, and visible to everyone, as soon as it is made. A transaction here is
   * a copy to go back to, and `rollback` puts back the whole store.
   */
  async beginTransaction() {
    const txId = `tx_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

    // Deep-clone current database state as a snapshot
    const snapshot: Record<string, any[]> = {};
    for (const [table, records] of Object.entries(this.db)) {
      snapshot[table] = records.map(r => ({ ...r }));
    }

    const transaction: MemoryTransaction = { id: txId, snapshot };
    this.transactions.set(txId, transaction);
    this.logger.debug('Transaction started', { txId });
    return { id: txId };
  }

  async commit(txHandle?: unknown) {
    const txId = (txHandle as any)?.id;
    if (!txId || !this.transactions.has(txId)) {
      this.logger.warn('Commit called with unknown transaction');
      return;
    }
    // Data is already in the store; just remove the snapshot
    this.transactions.delete(txId);
    this.logger.debug('Transaction committed', { txId });
  }

  async rollback(txHandle?: unknown) {
    const txId = (txHandle as any)?.id;
    if (!txId || !this.transactions.has(txId)) {
      this.logger.warn('Rollback called with unknown transaction');
      return;
    }
    const tx = this.transactions.get(txId)!;
    // Restore the snapshot
    this.db = tx.snapshot;
    this.transactions.delete(txId);
    this.markDirty();
    this.logger.debug('Transaction rolled back', { txId });
  }

  // ===================================
  // Utility Methods
  // ===================================

  /**
   * Remove all data from the store.
   */
  async clear() {
    this.db = {};
    this.idCounters.clear();
    this.markDirty();
    this.logger.debug('All data cleared');
  }

  /**
   * Get total number of records across all tables.
   */
  getSize(): number {
    return Object.values(this.db).reduce((sum, table) => sum + table.length, 0);
  }

  /**
   * Get distinct values for a field, optionally filtered.
   */
  async distinct(object: string, field: string, query?: DriverQuery): Promise<any[]> {
    let records = this.readTable(object);
    if (query?.where) {
      const mongoQuery = this.convertToMongoQuery(query.where, object);
      if (mongoQuery && Object.keys(mongoQuery).length > 0) {
        const mingoQuery = new Query(mongoQuery);
        records = mingoQuery.find(records).all();
      }
    }
    const values = new Set<any>();
    for (const record of records) {
      const value = getValueByPath(record, field);
      if (value !== undefined && value !== null) {
        values.add(value);
      }
    }
    return Array.from(values);
  }

  /**
   * Execute a MongoDB-style aggregation pipeline using Mingo.
   * 
   * Supports all standard MongoDB pipeline stages:
   * - $match, $group, $sort, $project, $unwind, $limit, $skip
   * - $addFields, $replaceRoot, $lookup (limited), $count
   * - Accumulator operators: $sum, $avg, $min, $max, $first, $last, $push, $addToSet
   * 
   * @example
   * // Group by status and count
   * const results = await driver.aggregate('orders', [
   *   { $match: { status: 'completed' } },
   *   { $group: { _id: '$customer', totalAmount: { $sum: '$amount' } } }
   * ]);
   * 
   * @example
   * // Calculate average with filter
   * const results = await driver.aggregate('products', [
   *   { $match: { category: 'electronics' } },
   *   { $group: { _id: null, avgPrice: { $avg: '$price' } } }
   * ]);
   */
  async aggregate(object: string, pipeline: Record<string, any>[] | DriverQuery, options?: DriverOptions): Promise<any[]> {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('aggregate', object, options);
    // ObjectQL's engine calls driver.aggregate(object, AST) with the SAME
    // DriverQuery shape find() consumes ({ where, groupBy, aggregations }) — not
    // a MongoDB pipeline. Passing that object into Mingo's Aggregator crashed
    // with "this[#pipeline].map is not a function" (the analytics fallback path
    // on in-memory environments). Detect the AST shape and serve it through the
    // SAME filtering + performAggregation path find() uses; a real pipeline
    // array keeps the Mingo behavior unchanged.
    //
    // BOTH arms of the union have live producers, so neither may be retired:
    // the pipeline arm is fed by `memory-analytics.ts` (`this.driver.aggregate(
    // tableName, pipeline)`), the AST arm by objectql's engine and
    // `@objectstack/verify`'s date-bucket parity probe.
    if (!Array.isArray(pipeline)) {
      const query = pipeline;
      this.logger.debug('Aggregate operation (QueryAST)', {
        object,
        groupBy: (query as any).groupBy,
        aggregations: (query as any).aggregations?.length ?? 0,
      });
      let results = this.readTable(object).map((r) => ({ ...r }));
      if (query.where) {
        const mongoQuery = this.convertToMongoQuery(query.where, object);
        if (mongoQuery && Object.keys(mongoQuery).length > 0) {
          results = new Query(mongoQuery).find(results).all() as Record<string, any>[];
        }
      }
      return this.performAggregation(results, query);
    }

    this.logger.debug('Aggregate operation', { object, stageCount: pipeline.length });

    const records = this.readTable(object).map(r => ({ ...r }));
    const aggregator = new Aggregator(pipeline);
    const results = aggregator.run(records);

    this.logger.debug('Aggregate completed', { object, resultCount: results.length });
    return results;
  }

  // ===================================
  // Query Conversion (ObjectQL → MongoDB)
  // ===================================

  /**
   * Convert ObjectQL filter format to MongoDB query format for Mingo.
   *
   * Supports:
   * 1. AST Comparison Node: { type: 'comparison', field, operator, value }
   * 2. AST Logical Node: { type: 'logical', operator: 'and'|'or', conditions: [...] }
   * 3. MongoDB Format: { field: value } or { field: { $eq: value } } (passthrough)
   *
   * The legacy ARRAY format (`[['field','op',value], 'and', […]]`) is no longer
   * one of them — see {@link filterArrayReachedDriverError} and #5158. It was a
   * second filter compiler for a shape the spec never declared on `where`, and
   * both doors into the runtime now lower `FilterArray` through
   * `parseFilterAST` before a driver is reached.
   */
  private convertToMongoQuery(filters?: any, object?: string): Record<string, any> {
    if (!filters) return {};

    if (Array.isArray(filters)) {
      // `[]` still means "no filter" — unchanged.
      if (filters.length === 0) return {};
      throw filterArrayReachedDriverError(filters);
    }

    // AST node format (ObjectQL QueryAST)
    if (typeof filters === 'object') {
      if (filters.type === 'comparison') {
        return this.convertConditionToMongo(filters.field, filters.operator, filters.value, object) || {};
      }
      if (filters.type === 'logical') {
        const conditions = filters.conditions?.map((c: any) => this.convertToMongoQuery(c, object)) || [];
        if (conditions.length === 0) return {};
        if (conditions.length === 1) return conditions[0];
        const op = filters.operator === 'or' ? '$or' : '$and';
        return { [op]: conditions };
      }
      // MongoDB/FilterCondition format: { field: value } or { field: { $op: value } }
      // [#5324/#5328] Shape first, then translate — the ONE gate every face of
      // this package runs (`filter-refusal.ts`; the since-retired reference
      // matcher ran it too), so no two faces can answer one filter differently
      // again. It must run before `normalizeFilterCondition`
      // and not inside it: the translator recurses per key and would therefore
      // refuse or not refuse depending on where in the tree it gave up.
      // [#21066] With the object's declarations, so a scalar comparison on a
      // declared JSON-stored field is refused there too, before mingo answers
      // it per element.
      // [ADR-0139 D3] A composed `ReadableIds` leaf is evaluated in process —
      // read the parent under the composed scope, then member-test — BEFORE the
      // shape gate, which then sees an ordinary `$in` list. An uncomposed leaf,
      // or a composed one outside a `$in`, is refused first: INTERNAL_ERROR /
      // 500, logged at `error` once per driver, ⛔ never read as no restriction.
      const misplaced = findMisplacedReadableIds(filters, true);
      if (misplaced) throw refuseReadableIdsOnce('driver-memory', misplaced, this.logger, this.readableIdsRefusalLog);
      const resolved = replaceComposedReadableIds(filters, (leaf) => this.readableParentIds(leaf));
      assertFilterConditionShape(resolved, 'filter', DRIVER_FILTER_CAPABILITIES, this.filterFieldDeclarations(object));
      // Translate non-standard operators ($contains, $notContains, etc.) to Mingo-compatible format
      return this.normalizeFilterCondition(resolved, object);
    }

    // A truthy non-object, non-array `where` emits no predicate. Pre-existing
    // behaviour on a shape only a cast can produce; untouched by #5158, which
    // is about the array dialect.
    return {};
  }

  /**
   * [ADR-0139 D3] The ids of the parent's rows the composed scope admits
   * (`undefined`: every row that exists) — the semi-join's subquery, run in
   * process through this driver's own filter path, so the scope meets the same
   * gate and translation a direct read of the parent does. Unbounded: there is
   * no parameter ceiling in process. No tenant wall is owed: this driver
   * refuses a tenant-scoped call and a multi-tenant boot
   * (`memory-tenancy-guard.ts`), so a read that reaches here has none.
   *
   * The parent is read under its STORAGE name, the one the engine hands this
   * driver for every other read and write of the object
   * (`ObjectQL#resolveObjectName`, `StorageNameMapping.resolveTableName`),
   * ⛔ never the leaf's object name read as a store. The two differ for an
   * object in the legacy `namespace__name` form only: its rows live under the
   * name without the namespace, so a read by the name found none and the
   * detail read answered an empty page. driver-sql resolves the leaf the same
   * way (`readable-ids-leaf-object.ts`).
   */
  private readableParentIds(leaf: ComposedReadableIds): unknown[] {
    const parent = StorageNameMapping.resolveTableName({ name: leaf.object });
    let rows: Record<string, any>[] = this.readTable(parent);
    const mongoQuery = this.convertToMongoQuery(leaf.scope, parent);
    if (mongoQuery && Object.keys(mongoQuery).length > 0) rows = new Query(mongoQuery).find(rows).all() as Record<string, any>[];
    // [#23679] Marked, so the `$in` arm lowers this list to the member test
    // that hashes it once (`memory-readable-ids-member.ts`).
    return markReadableIdsList(rows.map((row) => row.id));
  }

  /**
   * Convert a single ObjectQL condition to MongoDB operator format.
   */
  private convertConditionToMongo(field: string, operator: string, value: any, object?: string): Record<string, any> | null {
    const store = (v: any) => this.toStorageForm(object, field, v);
    // Fold every accepted spelling of one comparison onto a single infix form,
    // so this switch has one case per comparison rather than one per spelling —
    // `VALID_AST_OPERATORS` accepts `>`, `gt`, `greater_than`, `greaterthan` and
    // `after` for the same thing. A private alias list here is what let this
    // driver and driver-sql accept different vocabularies. #3948.
    const canonical = canonicalAstOperator(operator);
    switch (canonical) {
      case '=': case '==':
        return { [field]: store(value) };
      case '!=': case '<>':
        return { [field]: { $ne: store(value) } };
      case '>':
        return { [field]: { $gt: store(value) } };
      case '>=':
        return { [field]: { $gte: store(value) } };
      case '<':
        return { [field]: { $lt: store(value) } };
      case '<=':
        // [ADR-0053 D-D1 items 5 and 9, as amended — #20822] The comparison as
        // written. The whole-day reading of a bare-day bound (#4042) is the
        // shared lowering's, applied at the seams, and no seam emits this AST
        // node form (the engine and the protocol hand a driver a
        // FilterCondition), so it arrives here only from a direct driver call,
        // which gets the comparison it wrote (item 5).
        return { [field]: { $lte: store(value) } };
      case 'in':
        return { [field]: { $in: store(value) } };
      case 'nin': case 'not_in': case 'notin': case 'not in':
        return { [field]: { $nin: store(value) } };
      // [#6682] The `$contains` family is case-SENSITIVE (#4706 Q2 = A), here
      // and on every other spelling of it in this file. The `i` flag these four
      // arms used to carry was the FULL Unicode fold — wider even than the
      // ASCII-only boundary `$icontains` is held to (Q1 = A) — so a filter
      // returned rows it excludes, which on an RLS read scope is over-reach
      // rather than a loose filter (#3948). `escapeRegex` stays: the comparand
      // was always literal, and that half was never the defect.
      //
      // [#20874] `contains` / `not_contains` take the ONE test the `$`-spelling
      // takes ({@link filterContainsTest}): membership on a declared JSON-stored
      // field, the case-exact substring everywhere else.
      case 'contains':
        return { [field]: this.filterContainsTest(object, field, value) };
      // [#7536] `like` / `ilike` are NOT `contains`, and sharing this arm with
      // it was the memory-face twin of the wire defect #7536 closed: the
      // comparand was regex-ESCAPED (so a caller's `%` matched a literal percent
      // sign) and matched as a SUBSTRING (so a wildcard-free pattern matched
      // anywhere in the value). Both readings answer a query nobody wrote.
      //
      // Now the same pattern translation the `$`-spelling takes one method over,
      // so this driver answers one filter one way whichever door it came
      // through (#3948).
      case 'like': case 'ilike': {
        if (typeof value !== 'string') throw likePatternComparandError(field, canonical, value);
        if (hasDanglingLikeEscape(value)) throw danglingLikeEscapeError(field, canonical, value);
        // [#20041] The same U+0000 refusal as the `$`-spelling's shape gate.
        if (hasNulInLikePattern(value)) throw nulLikePatternError(field, canonical, value);
        // [#20143] The spec's compiled RegExp, never a local `new RegExp`: it
        // carries the `u` flag that makes `_` one code point, as on SQL.
        return {
          [field]: { $regex: likePatternToRegExp(value, canonical === 'ilike') },
        };
      }
      case 'notcontains': case 'not_contains':
        return { [field]: { $not: this.filterContainsTest(object, field, value) } };
      case 'startswith': case 'starts_with':
        return { [field]: { $regex: new RegExp(`^${this.escapeRegex(value)}`) } };
      case 'endswith': case 'ends_with':
        return { [field]: { $regex: new RegExp(`${this.escapeRegex(value)}$`) } };
      // Null predicates. These are in `VALID_AST_OPERATORS` and were absent
      // here, so every one of them fell to `default: return null` and was
      // dropped — `is_null` narrowed nothing instead of matching null rows.
      // Alias sets and semantics mirror driver-sql's `whereNull`/`whereNotNull`
      // arms so both backends accept the same vocabulary. In a document store
      // `{field: null}` matches null AND missing, and `$ne: null` excludes both,
      // which is the right analogue of SQL IS [NOT] NULL. #3948.
      case 'is_null': case 'isnull':
        return { [field]: null };
      case 'is_not_null': case 'isnotnull': case 'is_set': case 'set':
        return { [field]: { $ne: null } };
      // [#20446] Empty predicates are NOT null predicates any more.
      // `canonicalAstOperator` folds `is_empty` / `isempty` onto `is_empty`
      // (and the not-pair onto `is_not_empty`) instead of onto `is_null`, and
      // `parseFilterAST` lowers them to `$empty` — the field's DECLARED row of
      // the 「is empty」 table (text: null or `''`; multi-value: null or `[]`;
      // every other type: null). This node path answers them through the SAME
      // arm the FilterCondition path uses ({@link emptyOperatorCondition}), so
      // one rule gets one answer whichever shape it arrived in, and a field
      // this driver holds no declaration for is refused here too. The bare
      // `empty` / `not_empty` / `notempty` spellings (no canonical fold; this
      // switch's own legacy words) take the same arm rather than a second
      // meaning.
      case 'is_empty': case 'empty':
        return this.emptyOperatorCondition(object, field, true, `filter.${field}.${operator}`);
      case 'is_not_empty': case 'not_empty': case 'notempty':
        return this.emptyOperatorCondition(object, field, false, `filter.${field}.${operator}`);
      case 'between':
        if (Array.isArray(value) && value.length === 2) {
          // Both ends inclusive, as written: the whole-day reading of a
          // bare-day max is the shared lowering's (see the `<=` arm above).
          return { [field]: { $gte: store(value[0]), $lte: store(value[1]) } };
        }
        // [#5328] One condition, one wording — the same refusal the
        // FilterCondition `$between` arm raises. They used to differ, which is
        // how a caller reading two messages could believe they had hit two
        // different problems.
        throw malformedBetweenError(field, value, `filter.${field}.between`);
      default:
        // Was `return null`, which the caller dropped — so an operator this
        // driver cannot express narrowed nothing instead of erroring. driver-sql
        // already threw on the same input; the two backends disagreed. #3948.
        throw unsupportedFilterError(
          `Unsupported filter operator "${operator}" on field "${field}". ` +
            `Supported operators: =, !=, <, <=, >, >=, in, nin, between, contains, ` +
            `not_contains, starts_with, ends_with (see @objectstack/spec VALID_AST_OPERATORS).`,
        );
    }
  }

  /**
   * Normalize a FilterCondition object by converting non-standard $-prefixed
   * operators ($contains, $notContains, $startsWith, $endsWith, $between, $null)
   * to Mingo-compatible equivalents ($regex, $gte/$lte, null checks).
   *
   * [#5324/#5328] TRANSLATION ONLY. Every shape decision — the operator
   * vocabulary, `$between`'s arity, what may sit in a node position — was made
   * by `assertFilterConditionShape` before this ran, on the whole tree at once.
   * The refusals still written here are the totality floor a translator owes
   * itself (`driver-sql` keeps its emitter's `default: throw` beside
   * `reduceFilterNode` for the same reason): unreachable through
   * `convertToMongoQuery`, and the honest answer if this method is ever called
   * from somewhere new.
   */
  private normalizeFilterCondition(filter: Record<string, any>, object?: string, path = 'filter'): Record<string, any> {
    const result: Record<string, any> = {};
    const extraAndConditions: Record<string, any>[] = [];

    for (const key of Object.keys(filter)) {
      const value = filter[key];
      const here = `${path}.${key}`;
      // Recurse into logical operators
      if (key === '$and' || key === '$or') {
        if (!Array.isArray(value)) throw filterNodeListExpectedError(key, value, here);
        result[key] = value.map((child: any, i: number) => this.normalizeFilterCondition(child, object, `${here}[${i}]`));
        continue;
      }
      if (key === '$not') {
        // [#5324] The whole point of the issue. `$not` is a declared combinator
        // (spec `LOGICAL_OPERATORS`), `driver-sql` compiles it, `formula`
        // evaluates it, and `cel-to-filter` EMITS it — a CEL `!expr` in an RLS
        // read scope lowers to `{ $not: {…} }`. Passing it through unchanged
        // meant mingo received a document-level `$not`, which MongoDB does not
        // have: `unknown top level operator: $not`, uncoded, on every query
        // carrying a negated scope.
        //
        // `$nor` with one operand IS the document-level negation in MongoDB, and
        // is what `driver-mongodb` rewrites to for the identical reason (#4405).
        // It is also NULL-safe by construction, which is the semantics #5146
        // ruled canonical: a row whose field is null or missing does not satisfy
        // the inner condition, so `$nor` admits it — the same answer
        // `@objectstack/formula` gives (and this package's reference matcher
        // gave, until retired), and the one driver-sql was rewritten to match.
        //
        // At most one `$not` per node (it is one object key), so this never
        // overwrites a sibling `$nor`, and an input `$nor` cannot reach here —
        // the shape gate refuses undeclared combinators.
        if (!value || typeof value !== 'object') throw filterNodeExpectedError(value, here);
        result.$nor = [this.normalizeFilterCondition(value, object, here)];
        continue;
      }
      if (key.startsWith('$')) throw unknownLogicalOperatorError(key, here);
      // Field-level: value may be primitive (implicit eq) or operator object
      if (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof RegExp)) {
        // A field spec with no `$` keys is a nested-object COMPARAND, not an
        // operator map — mingo compares it structurally, and `driver-mongodb`
        // says so explicitly. Handing it to the
        // operator translator would read its field names as operators.
        if (!Object.keys(value).some((k) => k.startsWith('$'))) {
          result[key] = value;
          continue;
        }
        // [#20444] `$empty` lowers to a condition of its OWN, AND-ed beside the
        // field's other operators rather than written into their operator map:
        // its multi-value row is an OR over two tests, which no single mingo
        // field operator spells, and a separate conjunct can never contest a
        // lowered key with a sibling operator (the #13524 clobber class).
        let fieldOps: Record<string, any> = value;
        if (Object.prototype.hasOwnProperty.call(value, '$empty')) {
          const { $empty: flag, ...rest } = value as Record<string, any>;
          extraAndConditions.push(this.emptyOperatorCondition(object, key, flag, `${here}.$empty`));
          if (Object.keys(rest).length === 0) continue;
          fieldOps = rest;
        }
        const normalized = this.normalizeFieldOperators(fieldOps, this.temporalKind(object, key), key, here, object);
        // [#13524] Lowered writes whose mingo key was already taken by a
        // sibling operator on the same field. They cannot be merged without one
        // of the two constraints silently overwriting the other, so each
        // becomes its own `$and` branch — see `assembleLoweredWrites()`. This
        // consumed a single `_presenceAnd` when the guard covered `$exists`
        // alone (commit 9dac1ae01); it is a LIST now because the class has several
        // members and one field constraint can contest more than one key.
        if (normalized._extraAnd) {
          const promoted: Record<string, any>[] = normalized._extraAnd;
          delete normalized._extraAnd;
          for (const branch of promoted) extraAndConditions.push({ [key]: branch });
        }
        // Handle multiple regex conditions on the same field (e.g. $startsWith + $endsWith)
        if (normalized._multiRegex) {
          const regexConditions: Record<string, any>[] = normalized._multiRegex;
          delete normalized._multiRegex;
          // Each regex becomes its own { field: { $regex: ... } } inside $and
          for (const rc of regexConditions) {
            extraAndConditions.push({ [key]: { ...normalized, ...rc } });
          }
        } else {
          result[key] = normalized;
        }
      } else {
        // Implicit equality — still a comparand, so it takes the storage form.
        result[key] = this.toStorageForm(object, key, value);
      }
    }

    // Merge extra $and conditions from multi-regex fields
    if (extraAndConditions.length > 0) {
      const existing = result.$and;
      const andArray = Array.isArray(existing) ? existing : [];
      // Include the rest of result as a condition too
      if (Object.keys(result).filter(k => k !== '$and').length > 0) {
        const rest = { ...result };
        delete rest.$and;
        andArray.push(rest);
      }
      andArray.push(...extraAndConditions);
      return { $and: andArray };
    }

    return result;
  }

  /**
   * Convert non-standard field operators to Mingo-compatible format.
   * When multiple regex-producing operators appear on the same field
   * (e.g. $startsWith + $endsWith), they are combined via $and.
   *
   * `field` and `path` are carried only so a refusal can name the position it
   * refused — the vocabulary itself is enforced one level up (#5324).
   * [#20874] `object` is carried for `$contains` / `$notContains` alone: which
   * question they ask is the FIELD's declared storage shape
   * ({@link filterContainsTest}), and `field` names it only together with `object`.
   */
  private normalizeFieldOperators(
    ops: Record<string, any>,
    kind?: TemporalFieldKind,
    field = '<field>',
    path = 'filter',
    object?: string,
  ): Record<string, any> {
    const store = (v: any) => coerceTemporalValue(v, kind);
    const regexConditions: Record<string, any>[] = [];
    /**
     * [#13524] Every lowered write, collected in AUTHOR order and assembled by
     * {@link assembleLoweredWrites} after the loop. Collected rather than
     * assigned because an arm cannot know whether the key it wants is already
     * spoken for by a sibling operator the author wrote LATER — which is the
     * whole of the defect this replaces. It also subsumes commit 9dac1ae01's
     * single-operator `presence` collection: `$exists` is now one writer among
     * eighteen, ranked by the same rule as the rest.
     */
    const writes: LoweredWrite[] = [];

    for (const op of Object.keys(ops)) {
      const val = ops[op];
      /** Record one lowered write for the operator this iteration is on. */
      const put = (loweredKey: string, value: any): void => {
        writes.push({ op, key: loweredKey, value });
      };
      switch (op) {
        // [#6682] Case-SENSITIVE, the same four arms as the AST spelling one
        // method up (`convertConditionToMongo`) and for the same reason — see
        // the note there. The comparand stays `escapeRegex`-literal; only the
        // Unicode-folding `i` flag is gone.
        //
        // [#20874] `$contains` / `$notContains` ask the ONE test
        // {@link filterContainsTest} builds: MEMBERSHIP on a declared JSON-stored
        // field, the substring pattern everywhere else. The substring test
        // still joins `regexConditions`, so it composes with `$startsWith` /
        // `$endsWith` exactly as before; the membership test lowers to
        // `$elemMatch`, a key no other operator writes.
        case '$contains': {
          const test = this.filterContainsTest(object, field, val);
          if ('$elemMatch' in test) put('$elemMatch', test.$elemMatch);
          else regexConditions.push(test);
          break;
        }
        case '$notContains':
          put('$not', this.filterContainsTest(object, field, val));
          break;
        case '$startsWith':
          regexConditions.push({ $regex: new RegExp(`^${this.escapeRegex(val)}`) });
          break;
        case '$endsWith':
          regexConditions.push({ $regex: new RegExp(`${this.escapeRegex(val)}$`) });
          break;
        // [#6520] `$icontains` — case-insensitive over ASCII and NOTHING else.
        //
        // Note what this arm does NOT do: it never passes the `i` flag. That
        // flag is the FULL Unicode fold, so it would match `CAFÉ` against
        // `café` — the answer the SQL family cannot give (SQLite folds ASCII
        // only) and therefore the one the protocol forbids (#4706 Q1 = A). The
        // fold instead lives in the pattern SOURCE, one `[Aa]` class per ASCII
        // letter, built by the spec's shared `asciiCaseInsensitiveRegexSource` —
        // the same source `driver-mongodb` binds, so the two document-shaped
        // faces fold identically.
        //
        // [#6682] The neighbours above carried that flag until this operator's
        // sibling family was made case-exact; the two are still not the same
        // mechanism, and this arm's pattern-source fold is the only one on this
        // face that survives. A bare `new RegExp(v)` beside a bare
        // `new RegExp(escapeRegex(v))` is the shape to keep: this arm folds in
        // the SOURCE, the family does not fold at all.
        case '$icontains':
          if (isPhoneDigits(val)) {
            regexConditions.push({ $regex: new RegExp(phoneDigitsRegexSource(val)) });
            break;
          }
          regexConditions.push({ $regex: new RegExp(asciiCaseInsensitiveRegexSource(val)) });
          break;
        // [#7536] `$like` / `$ilike` — the caller's OWN pattern, anchored to the
        // whole value. `likePatternToRegExp` is the spec's one compilation of
        // that language, the same one `formula` evaluates and the same
        // pattern `driver-sql` hands to `LIKE` / `GLOB`.
        //
        // Two things this arm must NOT copy from its neighbours above. It does
        // not `escapeRegex` the comparand — a `%` here is the caller's wildcard,
        // and escaping it back into a literal IS the wire defect #7536 closed,
        // reproduced one layer down. And it does not build its own `RegExp`:
        // the spec's carries the `u` flag that makes `_` one code point
        // (#20143) and never the `i` flag — the `$ilike` fold is ASCII-only and
        // lives in the pattern source, for the reason the `$icontains` arm
        // above spells out at length.
        case '$like':
        case '$ilike':
          // The comparand's shape was settled by `assertFieldConstraintShape`
          // on the whole tree before this ran (the #5324/#5328 discipline every
          // arm here follows), so `val` is a string with no dangling escape and
          // no U+0000 (#20041). The re-check is the totality floor a translator
          // owes itself; for the dangling escape it is the same one
          // `driver-sql`'s emitter keeps beside its own gate.
          if (typeof val !== 'string') throw likePatternComparandError(field, op, val, path);
          if (hasDanglingLikeEscape(val)) throw danglingLikeEscapeError(field, op, val, path);
          if (hasNulInLikePattern(val)) throw nulLikePatternError(field, op, val, path);
          regexConditions.push({
            $regex: likePatternToRegExp(val, op === '$ilike'),
          });
          break;
        case '$between': {
          // [#5328] The arm used to be CONDITIONAL — a comparand that was not a
          // two-element array skipped it and wrote nothing, so the field
          // normalised to `{}` and mingo read that as "matches no row". The
          // range simply vanished, and no one was told. The shape gate refuses
          // it now; this throw is the totality floor.
          if (!Array.isArray(val) || val.length !== 2) throw malformedBetweenError(field, val, `${path}.$between`);
          // Both ends inclusive, as written. [ADR-0053 D-D1 items 5 and 9, as
          // amended — #20822] The whole-day reading of a bare-day max (#4042)
          // and the last-supported-day rule (#20600) are the shared
          // lowering's (`lowerFilterCondition`, `@objectstack/spec/data`),
          // applied at the seams: a seam-fed filter arrives here with no
          // `$between` left, and a direct driver call gets the comparison it
          // wrote (item 5).
          put('$gte', store(val[0]));
          put('$lte', store(val[1]));
          break;
        }
        case '$null':
          // $null: true → field is null, $null: false → field is not null
          // Use $eq/$ne null for Mingo compatibility
          //
          // [#5347] The arm used to be a two-branch `if/else` on `val === true`,
          // so EVERY non-boolean comparand fell to the `else` and compiled
          // `$ne: null` — IS NOT NULL. `driver-sql` hung its default on the
          // opposite side (`opValue === false` → IS NULL) and the reference
          // matcher on neither (the constraint vanished), so one declared
          // operator had three readings. The shape gate refuses a non-boolean
          // now; this throw is the totality floor, the same one `$between`
          // keeps beside it.
          if (typeof val !== 'boolean') throw nonBooleanNullComparandError(field, val, `${path}.$null`);
          if (val === true) {
            put('$eq', null);
          } else {
            put('$ne', null);
          }
          break;
        // Value comparisons take the field's storage form (#4047); the null /
        // existence predicates above are value-independent and must not.
        // [#20822] `$lte` is one of them, as written: its whole-day reading of
        // a bare day is the shared lowering's, applied at the seams (see the
        // `$between` arm above).
        case '$eq': case '$ne': case '$gt': case '$gte': case '$lt': case '$lte':
        case '$in': case '$nin':
          // [ADR-0139 D3, #23679] The list a composed `ReadableIds` leaf was
          // rewritten into is answered by a member test that hashes it once per
          // query. mingo's `$in` re-hashes its whole list for every row tested,
          // which made a read cost rows × readable parents. Only the D3 leaf's
          // list carries the mark; every other `$in` stays mingo's.
          if (op === '$in' && isReadableIdsList(val)) put(READABLE_IDS_MEMBER_OP, store(val));
          else put(op, store(val));
          break;
        // [commit 9dac1ae01] `$exists` means "the field HAS A VALUE" (`!= null`), never
        // key presence — #5298 leg 3 / #5369, landed in PR #5962, and ruled
        // onto this exit by the maintainer on 2026-08-30.
        //
        // It used to be `result[op] = val`: the operator went to mingo under
        // its own name, and mingo evaluates `$exists` as KEY PRESENCE. So a row
        // storing an explicit `null` — how a SQL NULL round-trips into a record
        // — satisfied `$exists: true` here while the reference matcher one file
        // over said it had no value, and `$exists: false` returned NOTHING at
        // all where the caller asked for the rows with no value. Silent
        // absence, not visible surplus, which is the trade
        // `filter-logic-conformance.ts` calls the worse one.
        //
        // The lowering is not an invention: it is the spelling `$null` already
        // uses fifteen lines up, and mingo answers it has-value on BOTH
        // readings of "no value" — a stored `null` and an ABSENT KEY — so the
        // key-absent column, which already agreed with the ruling, is unmoved.
        //
        // Value comparisons take the field's storage form (#4047); this one is
        // a presence predicate, so its `null` is written literally, exactly as
        // the `$null` arm writes its own.
        //
        // [#5702] `$regex` and `$options` were passed through here too, on the
        // same line, for the same "not a comparand" reason. Both are RETIRED
        // (#4706) and refused by the shape gate before this method runs, so the
        // arm is gone rather than left as an unreachable third name — an
        // evaluation arm for a refused operator is exactly what let this
        // driver's two faces answer one `$regex` differently for so long.
        case '$exists':
          // Collected, not assigned: the assembly has to know whether the key
          // this lowers to is already spoken for. [#13524] Since the class was
          // generalised this arm is no longer special — it `put`s like every
          // other writer and the shared rule ranks it.
          put(val === true ? '$ne' : '$eq', null);
          break;
        default:
          // [#5324] Was `result[op] = val` — a GENERIC passthrough that handed
          // every unrecognised `$op` to mingo, which answered with a bare
          // `MingoError` (no `code`, no `status`) and so escaped the ADR-0112
          // envelope as a 500-shaped body. The vocabulary gate refuses these
          // before translation; this throw is the totality floor.
          throw unknownFieldOperatorError(op, field, path);
      }
    }

    // [#13524] Assemble every lowered write, and do NOT let one clobber another.
    //
    // Commit 9dac1ae01 landed this rule for `$exists` alone — free key merges inline, a
    // taken key becomes its own `$and` branch — and said in this spot that the
    // identical clobber was reachable through `$null`, `$between` and
    // `$notContains`. Enumerating the declared vocabulary instead of the noticed
    // operators found a fourth (`$lte` on a bare calendar day, which lowers onto
    // `$lt`) and found `$notContains` NOT reachable, since nothing else writes
    // `$not`. So the guard is no longer per-operator: it ranges over every
    // writer, and `$exists` is now one of them. See
    // {@link assembleLoweredWrites} for the enumeration and the ranking rule.
    const result = assembleLoweredWrites(writes);

    // Merge regex conditions: single → inline, multiple → wrap with $and
    if (regexConditions.length === 1) {
      Object.assign(result, regexConditions[0]);
    } else if (regexConditions.length > 1) {
      // Cannot have multiple $regex on one object; promote to top-level $and.
      // _multiRegex is an internal sentinel consumed by normalizeFilterCondition().
      result._multiRegex = regexConditions;
    }

    return result;
  }

  /**
   * [#20444] Lower `{ field: { $empty: true | false } }` to a mingo condition
   * by the field's DECLARED row of the ruled 「is empty」 table — ruling B on
   * #20311 (record 5861435168), spelled as this operator by ruling A on #20399
   * (record 5865693155) — through the spec's one expansion,
   * `expandEmptyOperator`, against the declaration {@link syncSchema} recorded:
   *
   * | declared row | `$empty: true` | `$empty: false` — the exact complement |
   * |---|---|---|
   * | `null_only` | `{ f: { $eq: null } }` | `{ f: { $ne: null } }` |
   * | `text` | `{ f: { $in: [null, ''] } }` | `{ f: { $nin: [null, ''] } }` |
   * | `multi_value` | `{ $or: [{ f: { $eq: null } }, { f: { $size: 0 } }] }` | the same pair under `$nor` |
   *
   * `null` in a mingo equality matches a missing key as well as a stored null,
   * so both readings of "no value" are empty on every row — the answer the
   * `$null` arm already gives. The empty list is tested with `$size: 0`, never
   * as an equality comparand: measured on mingo 7.2, `$in: [null, []]` does NOT
   * match a stored `[]` (mingo intersects an array value with the list), and
   * `$eq: []` also matches an array holding an empty array.
   *
   * The flag's boolean shape was settled by `assertFilterConditionShape` before
   * this ran; the re-check is the totality floor a translator owes itself.
   */
  private emptyOperatorCondition(object: string | undefined, field: string, flag: unknown, path: string): Record<string, any> {
    if (typeof flag !== 'boolean') throw nonBooleanEmptyComparandError(field, flag, path);
    const shape = object ? this.valueShapes.get(object)?.get(field) : undefined;
    if (!shape) throw undeclaredEmptyOperatorFieldError(field, path);
    const expansion = expandEmptyOperator(shape);
    switch (expansion.arm) {
      case 'null_only':
        return { [field]: flag ? { $eq: null } : { $ne: null } };
      case 'text':
        return { [field]: flag ? { $in: [null, ''] } : { $nin: [null, ''] } };
      case 'multi_value': {
        const branches = [{ [field]: { $eq: null } }, { [field]: { $size: 0 } }];
        return flag ? { $or: branches } : { $nor: branches };
      }
      default: {
        // A closed union of three rows; a fourth is a spec change this driver
        // was not taught, and it must fail loudly rather than answer for it.
        const unknownArm: never = expansion.arm;
        throw unsupportedFilterError(`No $empty arm for the declared row ${JSON.stringify(unknownArm)}.`);
      }
    }
  }

  /**
   * Escape special regex characters for safe literal matching.
   */
  private escapeRegex(str: string): string {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // ===================================
  // Aggregation Logic
  // ===================================

  private performAggregation(records: any[], query: DriverQuery): any[] {
    const { groupBy, aggregations } = query;
    // [#10576] A per-aggregation `filter` this face does not evaluate is
    // refused before any group is built — silently answering the UNFILTERED
    // aggregate is the #10413 defect. Guarded HERE because both of this
    // driver's aggregation doors (`find()` with aggregations and
    // `aggregate(AST)`) funnel through this method. `{}` is the vacuous
    // filter, same convention as `where` / `having`. See
    // {@link refusePerAggregationFilter}.
    for (const agg of aggregations ?? []) {
      const f = (agg as { filter?: unknown }).filter;
      if (f && typeof f === 'object' && Object.keys(f).length > 0) {
        refusePerAggregationFilter((agg as any).alias ?? (agg as any).field ?? '(unaliased)');
      }
    }
    const groups: Map<string, any[]> = new Map();

    const normalizeGroupBy = (node: any): { field: string; alias: string } => {
      if (typeof node === 'string') return { field: node, alias: node };
      return { field: node.field, alias: node.alias ?? node.field };
    };

    // 1. Group records
    if (groupBy && groupBy.length > 0) {
        for (const record of records) {
            // Create a composite key from group values
            const keyParts = groupBy.map(node => {
                const { field } = normalizeGroupBy(node);
                const val = getValueByPath(record, field);
                return val === undefined || val === null ? 'null' : String(val);
            });
            const key = JSON.stringify(keyParts);
            
            if (!groups.has(key)) {
                groups.set(key, []);
            }
            groups.get(key)!.push(record);
        }
    } else {
        groups.set('all', records);
    }

    // 2. Compute aggregates for each group
    const resultRows: any[] = [];
    
    for (const [_key, groupRecords] of groups.entries()) {
        // Every column is written as one of the row's OWN keys, under exactly
        // the output name the query gives: `alias ?? field` for a grouping
        // entry, `alias` for an aggregation. A name with dots is one name, as
        // an alias is in driver-sql and any name is in objectql's in-memory
        // grouping.
        const row: Record<string, unknown> = {};
        
        // A. Add Group fields to row (if groupBy exists)
        if (groupBy && groupBy.length > 0) {
             if (groupRecords.length > 0) {
                const firstRecord = groupRecords[0];
                for (const node of groupBy) {
                     const { field, alias } = normalizeGroupBy(node);
                     defineOwnColumn(row, alias, getValueByPath(firstRecord, field));
                }
             }
        }
        
        // B. Compute Aggregations
        if (aggregations) {
            for (const agg of aggregations) {
                 const value = this.computeAggregate(groupRecords, agg);
                 defineOwnColumn(row, agg.alias, value);
            }
        }
        
        resultRows.push(row);
    }
    
    return resultRows;
  }
  
  private computeAggregate(records: any[], agg: any): any {
      const { function: func, field } = agg;
      
      const values = field ? records.map(r => getValueByPath(r, field)) : [];
      
      switch (func) {
          case 'count':
              if (!field || field === '*') return records.length;
              return values.filter(v => v !== null && v !== undefined).length;
              
          // [commit 20950404c] A BOOLEAN is an aggregand worth 1 or 0 — not a value to
          // drop. `typeof v === 'number'` dropped every one of them, so a
          // whole boolean column aggregated to `nums.length === 0` and `avg`
          // returned `null` while `sum` returned `0`. That is one query with
          // two answers: `AVG(col)`/`SUM(col)` over the same rows on SQLite
          // answer `0.4` and `2`, and objectql's in-memory fallback
          // (`in-memory-aggregation.ts`) answers the same numbers because its
          // `toNumber` is `Number(v)` and `Number(true) === 1`. driver-memory
          // was the lone outlier of the three, and the divergence is silent on
          // both faces: a dashboard tile renders a rate under SQL and a blank
          // here, indistinguishable from "no matching rows", while an
          // in-memory suite pinning such a measure asserts `null` and cannot
          // fail in the direction that matters.
          //
          // `sum` is coerced with `avg` deliberately rather than left one arm
          // over: `SUM(bool)` is "how many true" on every SQL face and in the
          // objectql fallback, and fixing only the arm the report named would
          // have kept the same defect alive under a different function name.
          //
          // The coercion is BOOLEAN-ONLY, and that narrowness is the point.
          // `toNumber` also maps a non-numeric STRING to `0`, which averages
          // garbage as zero rather than excluding it; whether that is right is
          // a separate question, so everything that is not a boolean reaches
          // the same `typeof === 'number'` gate it always did.
          //
          // The analytics face carries this rule as a mingo expression
          // (`memory-analytics.ts`, `buildAggregator`) — same numbers, other
          // language. Both are driven by `memory-boolean-aggregand.test.ts`,
          // because "the faces disagree" is this package's recurring defect
          // class (#5374, #6814) and one face aligned alone leaves the other
          // free to keep its own answer.
          //
          // [#20544] The addition is `@objectstack/core`'s `compensatedSum`,
          // the fold objectql's rows path and SQLite add with. It used to be a
          // naive `reduce`, so on this driver `engine.aggregate` answered two
          // doubles by path — `0.1 + 0.2 + 0.3` was `0.6000000000000001` here
          // and `0.6` on the rows path a filtered sibling aggregation forces,
          // and `having { s: { $eq: 0.6 } }` kept the group on that path alone.
          // Which values count as addends is untouched: the boolean rule above
          // and the `typeof === 'number'` gate decide that, the fold only adds.
          case 'sum':
          case 'avg': {
              const nums = values
                  .map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v))
                  .filter(v => typeof v === 'number');
              const sum = compensatedSum(nums);
              if (func === 'sum') return sum;
              return nums.length > 0 ? sum / nums.length : null;
          }
              
          // [#11152] `min`/`max` read a BOOLEAN as the number it is worth —
          // maintainer ruling 2026-08-28 (superseding #11249's `false`/`true`):
          // booleans aggregate as NUMBERS on every face, no per-aggregate
          // exception, so the order statistics answer 0/1 in the same numeric
          // domain the `sum`/`avg` arms above already answer in. The coercion
          // is BOOLEAN-ONLY for the same reason theirs is: strings and dates
          // reach the same raw comparison they always did. The analytics face
          // carries the identical rule in its `$min`/`$max` mingo arms
          // (`memory-analytics.ts`, `buildAggregator`) — one face aligned
          // alone leaves the other free to keep its own answer.
          case 'min': {
              // Handle comparable values
              const valid = values
                  .filter(v => v !== null && v !== undefined)
                  .map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
              if (valid.length === 0) return null;
              // Works for numbers and strings
              return valid.reduce((min, v) => (v < min ? v : min), valid[0]);
          }

          case 'max': {
              const valid = values
                  .filter(v => v !== null && v !== undefined)
                  .map(v => (typeof v === 'boolean' ? (v ? 1 : 0) : v));
              if (valid.length === 0) return null;
              return valid.reduce((max, v) => (v > max ? v : max), valid[0]);
          }

          // [#6814] Distinct NON-NULL values — what `COUNT(DISTINCT col)`
          // computes on SQLite, PostgreSQL and MySQL alike, what objectql's
          // fallback computes (`in-memory-aggregation.ts`, the same expression
          // written the same way on purpose) and what `AGGREGATION_CASES` says
          // (2 over `AGGREGATION_ROWS`).
          //
          // This arm was ABSENT, so a function the Query Protocol declares and
          // every SQL face lowers (#6409) fell to `default: return null` and
          // `aggregate()` resolved with `{ n: null }` — no error, no log, no
          // refusal. A wrong ANSWER rather than a wrong number, and the
          // `default:`-arm shape the `aggregation-lockstep` guard exists to stop
          // one layer up, reached here through a different door (#4157).
          //
          // The null exclusion is the half a `new Set(values).size` would miss:
          // it answers one HIGHER on any nullable column (3 where the standard
          // says 2), which is exactly the divergence #6814's driver-mongodb half
          // fixed on `$addToSet`. `undefined` is excluded beside `null` for the
          // same reason the neighbours above exclude it — a missing key and an
          // explicit null are one state in SQL, and this store has both.
          case 'count_distinct':
              return new Set(values.filter(v => v !== null && v !== undefined)).size;

          default:
              return null;
      }
  }

  // ===================================
  // Schema Management
  // ===================================

  async syncSchema(object: string, schema: any, options?: DriverOptions) {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('syncSchema', object, options);
    // #6915 — metadata-level half of the tenancy guard: an object asking for
    // row-level isolation cannot get it here, so the table is never allocated.
    assertObjectsNotTenantScoped([{ object, schema }]);
    if (!this.db[object]) {
      this.db[object] = [];
      this.tablesCreatedHere.add(object);
      this.logger.info('Created in-memory table', { object });
    } else if (!this.tablesCreatedHere.has(object)) {
      // Present without us having made it: a persistence adapter restored it,
      // or fixtures seeded it before any schema was declared. Either way the
      // store did not start empty here. A re-sync of a table we created this
      // boot is not that, and is ignored. See {@link getSchemaSyncStats}.
      this.tablesFoundExisting.add(object);
    }
    // Learn the object's temporal fields, then converge the rows ALREADY in the
    // table (#4047). Both halves matter: the map is what the write and filter
    // paths consult from here on, and the retroactive pass is what catches rows
    // this driver never wrote — `initialData` fixtures and anything a
    // persistence adapter restored, both of which land before any schema is
    // declared. It is the in-memory analogue of `backfillCanonicalDatetimes`
    // (ADR-0053 D-B3) and, like it, is idempotent.
    const kinds = indexTemporalFields(schema?.fields);
    this.temporalFields.set(object, kinds);
    // [#20444] …and each field's declared value shape, in the same pass, for
    // the `$empty` operator's declared row.
    this.valueShapes.set(object, indexValueShapes(schema?.fields));
    // [commit 56c093c4d, #13239] Learn the object's unique constraints in the same pass —
    // BOTH declaration surfaces `driver-sql` materializes uniqueness from:
    // field-level `unique` and object-level `indexes[]` entries carrying
    // `unique`. Deliberately NOT retroactive: rows already in the table arrived
    // from `initialData` or a persistence adapter, before any schema existed,
    // and REFUSING them here would turn a declaration into a boot failure over
    // data this driver did not write. From here on every write is checked, and
    // an already-duplicated pair is reported by the first write that touches
    // it — the same posture `driver-sql` takes when a unique index cannot be
    // built over dirty data (it announces, it does not delete rows).
    // [commit 0f38ab084] Resolve the tenant column through the STICKY record rather than
    // from this call's schema alone. `syncSchema` is idempotent and is called
    // again with whatever schema the caller happens to hold; a call carrying no
    // `tenancy` block would otherwise fall through to the implicit
    // `organization_id` heuristic and re-scope an object that declared itself
    // platform-global. Both surfaces are handed the SAME resolved column, so
    // the field-level and declared-index keys of one object cannot disagree
    // about which partition it lives in.
    const tenantField = computeAndRecordTenantField(this.tenantOptOutByObject, object, schema);
    const company = companyUniqueConstraints(schema, tenantField);
    this.uniqueConstraints.set(object, [
      ...uniqueConstraintsFromFields(schema, tenantField),
      ...uniqueConstraintsFromDeclaredIndexes(schema, tenantField),
      ...company.enforced,
    ]);
    // A scope that cannot be kept is said, never replaced by another one.
    for (const fields of company.unenforced) {
      this.logger.error(
        `One holder per company over (${fields.join(', ')}) on '${object}' is NOT enforced: the object has no ` +
          `'owning_company_id' column. The platform writes a company only on records with a user owner. Declare the ` +
          `unique 'organization' or 'global' instead.`,
        undefined,
        { object, fields },
      );
    }
    if (kinds.size > 0) {
      const table = this.db[object];
      for (let i = 0; i < table.length; i++) {
        const converged = this.toStorageForms(object, table[i]);
        if (converged !== table[i]) table[i] = converged;
      }
    }
  }

  async dropTable(object: string, options?: DriverOptions) {
    // [commit 555a89cbd] Seam 3: refuse a call the engine scoped — FIRST, before any
    // store access or delegation, so a refusal leaves no partial effect.
    assertCallNotTenantScoped('dropTable', object, options);
    if (this.db[object]) {
      const recordCount = this.db[object].length;
      delete this.db[object];
      // [commit 56c093c4d] The declaration dies with the table. A constraint left behind
      // would be enforced over a table nobody declared — the inverse of the
      // gap this closes, and just as invisible.
      this.uniqueConstraints.delete(object);
      this.logger.info('Dropped in-memory table', { object, recordCount });
    }
  }

  /**
   * Tables created vs found since connect — the `IDataDriver.getSchemaSyncStats`
   * contract. An in-memory store is normally born empty on every boot, so
   * `existing === 0 && created > 0` is the common case here; a store a
   * persistence adapter restored reports `existing > 0` and vouches for
   * nothing (#3438 / ADR-0104).
   */
  getSchemaSyncStats(): { created: number; existing: number } {
    return { created: this.tablesCreatedHere.size, existing: this.tablesFoundExisting.size };
  }

  // ===================================
  // Helpers
  // ===================================

  // ── Temporal storage form (#4047) ─────────────────────────────────────────

  /** The declared temporal kind of `field` on `object`, if any. */
  private temporalKind(object: string | undefined, field: string): TemporalFieldKind | undefined {
    if (!object) return undefined;
    return this.temporalFields.get(object)?.get(field);
  }

  /** Put one filter comparand into the storage form of its field. */
  private toStorageForm(object: string | undefined, field: string, value: any): any {
    return coerceTemporalValue(value, this.temporalKind(object, field));
  }

  /**
   * [#5373] {@link toStorageForm}, for the analytics (cube) face.
   *
   * That face compiles its own `where` (`memory-analytics.ts`) and must compare
   * against the same stored bytes this driver wrote, so it needs the same
   * comparand rule — and the rule is keyed on the DECLARED field kind
   * (`temporalFields`, populated by `syncSchema`), which only the driver holds.
   * The alternative was for the analytics face to re-derive a temporal form from
   * the value's shape, and a second implementation of this rule is precisely the
   * in-package divergence #5240 ruled against: mingo compares cross-type as
   * never-equal, so the two faces would answer one `where` with different rows
   * the moment the two derivations disagreed.
   *
   * Deliberately narrow — one comparand, no filter semantics — so it exposes the
   * convention without exposing the filter pipeline.
   */
  filterComparandStorageForm(object: string | undefined, field: string, value: unknown): unknown {
    return this.toStorageForm(object, field, value);
  }

  /**
   * [#27272] Is `field` on `object` declared `date`? For the analytics (cube)
   * face's `dateRange` window, which compares a `date` column by CALENDAR DAYS
   * and every other column by instants (ADR-0053, `dateRangeWindowBounds`).
   *
   * Keyed on the DECLARED kind ({@link temporalFields}, populated by
   * {@link syncSchema}) for the reason {@link filterComparandStorageForm} is:
   * only the driver holds it. An object never declared answers `false` — the
   * driver does not guess types from values.
   */
  isDeclaredDateField(object: string | undefined, field: string): boolean {
    return this.temporalKind(object, field) === 'date';
  }

  /**
   * [#5374] The pattern a `$contains` / `$notContains` comparand becomes — the
   * substring rule itself, for the analytics (cube) face.
   *
   * [#20874] On a scalar column. A declared JSON-stored field asks MEMBERSHIP
   * instead, so the analytics face now takes the whole predicate
   * ({@link filterContainsTest}), which uses this for the substring half.
   *
   * Same reasoning as {@link filterComparandStorageForm} one method up, on the
   * other half of what a `contains` predicate needs. This driver's rule is
   * `escapeRegex` and NO flags ({@link normalizeFieldOperators}): the comparand
   * is a LITERAL substring, matched case-EXACTLY. The analytics face has to
   * build a `$regex` too, and every byte of that rule it re-derives is a way for
   * the two faces to answer one `where` differently — which is what happened
   * before this method existed. That face emitted a bare `{$regex: value}`:
   *   - unescaped, so `{name: {$contains: 'a.p'}}` matched `alpha` through the
   *     regex `.`, where `find()` matched nothing; and
   *   - case-SENSITIVE, where `find()` folded and matched more rows.
   *
   * [#6682] That second divergence is now closed from the OTHER side, and this
   * method is where it closed: the rule lost its `i` flag rather than the
   * analytics face gaining one. `find()` was the face that was wrong — the `i`
   * flag folded the whole Unicode range, so the `$contains` family returned rows
   * the filter excludes (#4706 Q2 = A), and this driver's own reference matcher
   * (`memory-matcher.ts`, `String.includes`) had been answering case-exactly the
   * whole time. One operator, one answer, three faces (#5374).
   *
   * Note what does NOT come through here: `$icontains`. Its ASCII-only fold
   * lives in the pattern SOURCE (`asciiCaseInsensitiveRegexSource`), which the
   * analytics face binds directly — so this method is the `$contains` family's
   * rule alone, and taking the flag off it cannot move the ASCII boundary.
   *
   * Returning the built `RegExp` rather than a source string is deliberate: a
   * string leaves the flags for the caller to re-choose, which is the half that
   * drifted.
   *
   * Deliberately narrow — one comparand in, one pattern out, no filter semantics
   * — so it exposes the convention without exposing the filter pipeline.
   */
  filterSubstringPattern(value: unknown): RegExp {
    return new RegExp(this.escapeRegex(value as string));
  }

  /**
   * [#20874] Is `field` of `object` DECLARED JSON-stored — the population on
   * which `$contains` / `$notContains` ask MEMBERSHIP rather than SUBSTRING?
   *
   * The contract (`FILTER_OPERATORS`' `$contains` docblock, `@objectstack/spec`)
   * selects the question by the COLUMN: on a `multiple: true` field or a
   * JSON-stored type, `$contains: v` asks whether `v` is a member of the stored
   * array; on a scalar string column it stays the substring test. The storage
   * shape is DECLARED metadata, so this reads the declaration {@link syncSchema}
   * recorded ({@link valueShapes}) and never the row: `driver-sql` forks on its
   * JSON-column registry the same way (`SqlDriver.isJsonColumn`), and a fork read
   * off each row's value would answer a declared JSON field holding a scalar
   * string by substring where every SQL dialect answers no member.
   *
   * The population is the spec's JSON-stored classes — `STRUCTURED_JSON_TYPES`
   * and every multi-valued field (`isMultiValueField`, which covers
   * `MULTI_OPTION_TYPES`) — the two halves `driver-sql`'s registry is built
   * from. Two members of that registry are deliberately not here: its
   * driver-internal `object` / `array` aliases (introspected external columns,
   * not an authorable `type`), and a SINGLE-VALUE media field, a JSON column
   * only on a deployment that has not moved its media columns (ADR-0104
   * addendum); this driver stores the bare id, the moved end-state.
   *
   * **A field with no recorded declaration answers `false`**, exactly as
   * `SqlDriver.isJsonColumn` answers for a table it was never told about: an
   * object never synced, or a field its schema does not name, keeps the
   * substring reading it has always had.
   */
  private isJsonStoredField(object: string | undefined, field: string): boolean {
    const shape = object ? this.valueShapes.get(object)?.get(field) : undefined;
    if (!shape) return false;
    return STRUCTURED_JSON_TYPES.has(shape.type) || isMultiValueField(shape);
  }

  /**
   * [#21066] What the shape gate is told about `object`'s declared fields
   * (`FilterFieldDeclarations` in `filter-refusal.ts`): which of them are
   * JSON-stored, and where the withheld half of a refusal is written.
   *
   * The population is {@link isJsonStoredField}'s — the one `$contains` forks
   * on — so the fields on which `$contains` asks membership are exactly the
   * fields on which the equality and ordering family is refused: one declared
   * set, two halves of one contract (the spec's `$contains` docblock names
   * `$contains` as the operator left working where the family is refused). It
   * matches `driver-sql`'s JSON-column registry less that registry's
   * driver-internal aliases, as {@link isJsonStoredField} records.
   *
   * **A field with no recorded declaration is not judged**: an object never
   * passed through {@link syncSchema} keeps answering every operator as it
   * always has, as `SqlDriver.isJsonColumn` answers `false` for a table it was
   * never told about. The refusal fires only where the storage shape is KNOWN.
   *
   * The diagnostic goes to this driver's logger at `warn` — the level
   * `driver-sql` writes its withheld filter diagnostics at — so the refusal's
   * "the full diagnostic is in the server log" is true here too.
   *
   * @internal Not private only because the analytics face
   * (`memory-analytics.ts`) is another class of this package and must judge
   * its `where` by the same declarations, for the reason
   * {@link filterContainsTest} is reachable from it. Not a consumer contract:
   * `FilterFieldDeclarations` is not exported from the package root.
   */
  filterFieldDeclarations(object: string | undefined): FilterFieldDeclarations {
    return {
      isJsonStoredField: (field) => this.isJsonStoredField(object, field),
      reportWithheld: (diagnostic) => this.logger.warn(withheldFilterLogLine(diagnostic)),
    };
  }

  /**
   * [#20874] The one un-negated test `$contains` asks of `field` on `object` —
   * behind every spelling of the operator on this package: the `$`-spelling and
   * the AST spelling of the query path, and the analytics face, which wraps it
   * in `$not` for `$notContains` exactly as the query path does and renders its
   * SQL echo from the members it names.
   *
   * - **A declared JSON-stored field ({@link isJsonStoredField}) → MEMBERSHIP**:
   *   `{ $elemMatch: { $in: members, … } }` — some element of the stored array
   *   IS one of the members the comparand names ({@link containsMemberCandidates}).
   *   `$elemMatch` is array-only by construction, so a stored scalar, an object
   *   or `null` has no member — the answer `driver-sql` gives on every dialect
   *   (its constructs are array-only too). The `$not: { $type: 'array' }` clause
   *   keeps a NESTED array out: mingo applies `$in` through an element that is
   *   itself an array, so `[['u1']]` would otherwise answer `'u1'`, where SQLite
   *   compares the element's JSON text `["u1"]` and does not. Measured on mingo
   *   7.2 against `driver-sql`/SQLite over one fixture: with the clause the two
   *   answer the same rows on every shape, `[null]` and `[[null]]` included.
   * - **Anything else → `{ $regex }`, the case-exact literal SUBSTRING** (#6682),
   *   {@link filterSubstringPattern} unchanged.
   *
   * Negated, it composes with the NULL rule rather than replacing it: `$not`
   * over either test admits a row whose field is null or missing (#5298), which
   * is `driver-sql`'s `col IS NULL OR NOT (…)`.
   *
   * Public for the analytics face, for the reason {@link filterComparandStorageForm}
   * and {@link filterSubstringPattern} are: a face that re-derived the population
   * or the member reading would be a second place for the two faces to drift
   * apart (#5374). Returned whole rather than as a pattern because the two
   * readings do not share a shape — the analytics face used to take
   * {@link filterSubstringPattern} and wrap it in a `$regex` of its own, which is
   * how it inherited the per-element substring answer along with the query path.
   *
   * ⚠️ On a field this driver holds no declaration for, the substring pattern
   * still reaches mingo, which applies a `$regex` to each element of an array
   * value — the population's deliberate `false`, the same one `driver-sql` keeps
   * for a table it was never told about.
   */
  filterContainsTest(object: string | undefined, field: string, value: unknown): MemoryContainsTest {
    if (this.isJsonStoredField(object, field)) {
      return { $elemMatch: { $in: containsMemberCandidates(value), $not: { $type: 'array' } } };
    }
    return { $regex: this.filterSubstringPattern(value) };
  }

  /**
   * The form a record takes in the backing table: no own key holding
   * `undefined`, then every declared temporal field in its storage form.
   *
   * Every write door goes through here rather than through
   * {@link toStorageForms} directly, so the two normalisations cannot drift
   * apart door by door.
   */
  private toStoredRecord<T extends Record<string, any>>(object: string, record: T): T {
    return this.toStorageForms(object, withoutUndefinedOwnKeys(record));
  }

  /**
   * Put every declared temporal field of a record into its storage form — the
   * write half of the convention the filter path reads against. Returns the
   * input unchanged (same reference) when nothing needed converting, so the
   * common non-temporal case allocates nothing.
   */
  private toStorageForms<T extends Record<string, any>>(object: string, record: T): T {
    const kinds = this.temporalFields.get(object);
    if (!kinds || kinds.size === 0) return record;
    let out: Record<string, any> | undefined;
    for (const [field, kind] of kinds) {
      if (!(field in record)) continue;
      const coerced = coerceTemporalValue(record[field], kind);
      if (coerced === record[field]) continue;
      out ??= { ...record };
      out[field] = coerced;
    }
    return (out as T) ?? record;
  }

  /**
   * Apply manual sorting (Mingo sort has CJS build issues).
   */
  private applySort(records: any[], sortFields: any[], optionOrder?: OptionOrderDirective, readColumn = getValueByPath): any[] {
    const sorted = [...records];
    for (let i = sortFields.length - 1; i >= 0; i--) {
      const sortItem = sortFields[i];
      let field: string;
      let direction: string;
      if (typeof sortItem === 'object' && !Array.isArray(sortItem)) {
        field = sortItem.field;
        direction = sortItem.order || sortItem.direction || 'asc';
      } else if (Array.isArray(sortItem)) {
        [field, direction] = sortItem;
      } else {
        continue;
      }
      const codes = optionOrder?.get(field);
      const order = direction === 'desc' ? 'desc' : 'asc';
      sorted.sort((a, b) => {
        const aVal = readColumn(a, field);
        const bVal = readColumn(b, field);
        if (codes !== undefined) {
          const byRank = declaredOptionRank(aVal, codes, order) - declaredOptionRank(bVal, codes, order);
          if (byRank !== 0) return byRank;
        }
        if (aVal == null && bVal == null) return 0;
        if (aVal == null) return 1;
        if (bVal == null) return -1;
        if (aVal < bVal) return direction === 'desc' ? 1 : -1;
        if (aVal > bVal) return direction === 'desc' ? -1 : 1;
        return 0;
      });
    }
    return sorted;
  }

  /**
   * Project specific fields from a record.
   */
  private projectFields(record: any, fields: string[], readColumn = getValueByPath): any {
    const result: Record<string, unknown> = {};
    for (const field of fields) {
      const value = readColumn(record, field);
      if (value !== undefined) {
        defineOwnColumn(result, field, value);
      }
    }
    // Always include id if not explicitly listed
    if (!fields.includes('id') && record.id !== undefined) {
      defineOwnColumn(result, 'id', record.id);
    }
    return result;
  }

  /**
   * [commit 56c093c4d, #13239] Refuse `candidate` if it violates one of `object`'s
   * declared unique constraints — field-level or object-level declared index.
   *
   * The ONE seam every write path goes through, so create, update and
   * update-many cannot disagree about what `unique` means — the same
   * single-judgment-point discipline `assertFilterConditionShape` enforces for
   * the filter faces. `rows` defaults to the live table; `updateMany` passes a
   * projected set instead, because its pending rows are not in the table yet.
   *
   * An object never passed through {@link syncSchema} has no entry and is
   * unconstrained: this driver does not guess a constraint from the data, for
   * the same reason it does not guess types from values.
   */
  private assertUnique(
    object: string,
    candidate: Record<string, any>,
    exceptId?: unknown,
    rows?: readonly Record<string, any>[],
  ): void {
    const constraints = this.uniqueConstraints.get(object);
    if (!constraints || constraints.length === 0) return;
    assertNoUniqueViolation(object, rows ?? this.getTable(object), candidate, constraints, exceptId);
  }

  /** The table a WRITE lands in, made on first use. Never from a read path: use {@link readTable}. */
  private getTable(name: string) {
    if (!this.db[name]) {
      this.db[name] = [];
    }
    return this.db[name];
  }

  /**
   * The rows a READ sees: the table, or no rows when none exists yet. A read
   * never makes the table. A boot guard reads the ledger before the first
   * schema sync, and a table a read had made would be one the sync FOUND, not
   * one it created ({@link getSchemaSyncStats}), so a store born empty this
   * boot would be taken for one an earlier release left. Callers treat the
   * result as read-only; a fresh empty array keeps a stray mutation off the store.
   */
  private readTable(name: string): any[] {
    return this.db[name] ?? [];
  }

  private generateId(objectName?: string) {
    const key = objectName || '_global';
    const counter = (this.idCounters.get(key) || 0) + 1;
    this.idCounters.set(key, counter);
    const timestamp = Date.now();
    return `${key}-${timestamp}-${counter}`;
  }

  // ===================================
  // Persistence
  // ===================================

  /**
   * Mark the database as dirty, triggering persistence save.
   */
  private markDirty(): void {
    if (this.persistenceAdapter) {
      this.persistenceAdapter.save(this.db);
    }
  }

  /**
   * Flush pending persistence writes to ensure data is safely stored.
   */
  async flush(): Promise<void> {
    if (this.persistenceAdapter) {
      await this.persistenceAdapter.flush();
    }
  }

  /**
   * Detect whether the current runtime is a browser environment.
   * Checks for window, document AND a functional localStorage to avoid
   * false positives in Node.js runtimes that partially polyfill globals.
   */
  private isBrowserEnvironment(): boolean {
    const g = globalThis as any;
    return typeof g.window !== 'undefined'
      && typeof g.document !== 'undefined'
      && typeof g.localStorage?.setItem === 'function';
  }

  /**
   * Detect whether the current runtime is a serverless/edge environment.
   *
   * Checks well-known environment variables set by serverless platforms:
   * - `VERCEL` / `VERCEL_ENV` — Vercel Functions / Edge
   * - `AWS_LAMBDA_FUNCTION_NAME` — AWS Lambda
   * - `NETLIFY` — Netlify Functions
   * - `FUNCTIONS_WORKER_RUNTIME` — Azure Functions
   * - `K_SERVICE` — Google Cloud Run / Cloud Functions
   * - `FUNCTION_TARGET` — Google Cloud Functions (Node.js)
   * - `DENO_DEPLOYMENT_ID` — Deno Deploy
   *
   * Returns `false` when `process` or `process.env` is unavailable
   * (e.g. browser or edge runtimes without a Node.js process object).
   */
  private isServerlessEnvironment(): boolean {
    if (typeof globalThis.process === 'undefined' || !globalThis.process.env) {
      return false;
    }
    const env = globalThis.process.env;
    return !!(
      env.VERCEL ||
      env.VERCEL_ENV ||
      env.AWS_LAMBDA_FUNCTION_NAME ||
      env.NETLIFY ||
      env.FUNCTIONS_WORKER_RUNTIME ||
      env.K_SERVICE ||
      env.FUNCTION_TARGET ||
      env.DENO_DEPLOYMENT_ID
    );
  }

  private static readonly SERVERLESS_PERSISTENCE_WARNING =
    'Serverless environment detected — file-system persistence is disabled in auto mode. ' +
    'Data will NOT be persisted across function invocations. ' +
    'Set persistence: false to silence this warning, or provide a custom adapter ' +
    '(e.g. Upstash Redis, Vercel KV) via persistence: { adapter: yourAdapter }.';

  /**
   * Initialize the persistence adapter based on configuration.
   *
   * **Persistence is opt-in.** An omitted `persistence` means none — the driver
   * is pure in-memory, matching its name and #815's requirement #1. Ask for
   * durability explicitly with `'auto'` / `'file'` / `'local'` / a custom adapter.
   *
   * In serverless environments (Vercel, AWS Lambda, etc.), `'auto'` disables
   * file-system persistence and emits a warning; supply a custom adapter for
   * serverless-safe durability.
   */
  private async initPersistence(): Promise<void> {
    const persistence = this.config.persistence ?? false;
    if (persistence === false) return;

    if (typeof persistence === 'string') {
      if (persistence === 'auto') {
        if (this.isBrowserEnvironment()) {
          const { LocalStoragePersistenceAdapter } = await import('./persistence/local-storage-adapter.js');
          this.persistenceAdapter = new LocalStoragePersistenceAdapter();
          this.logger.debug('Auto-detected browser environment, using localStorage persistence');
        } else if (this.isServerlessEnvironment()) {
          this.logger.warn(InMemoryDriver.SERVERLESS_PERSISTENCE_WARNING);
        } else {
          const { FileSystemPersistenceAdapter } = await import('./persistence/file-adapter.js');
          this.persistenceAdapter = new FileSystemPersistenceAdapter();
          this.logger.debug('Auto-detected Node.js environment, using file persistence');
        }
      } else if (persistence === 'file') {
        const { FileSystemPersistenceAdapter } = await import('./persistence/file-adapter.js');
        this.persistenceAdapter = new FileSystemPersistenceAdapter();
      } else if (persistence === 'local') {
        const { LocalStoragePersistenceAdapter } = await import('./persistence/local-storage-adapter.js');
        this.persistenceAdapter = new LocalStoragePersistenceAdapter();
      } else {
        throw new Error(`Unknown persistence type: "${persistence}". Use 'file', 'local', or 'auto'.`);
      }
    } else if ('adapter' in persistence && persistence.adapter) {
      this.persistenceAdapter = persistence.adapter;
    } else if ('type' in persistence) {
      if (persistence.type === 'auto') {
        if (this.isBrowserEnvironment()) {
          const { LocalStoragePersistenceAdapter } = await import('./persistence/local-storage-adapter.js');
          this.persistenceAdapter = new LocalStoragePersistenceAdapter({
            key: persistence.key,
          });
          this.logger.debug('Auto-detected browser environment, using localStorage persistence');
        } else if (this.isServerlessEnvironment()) {
          this.logger.warn(InMemoryDriver.SERVERLESS_PERSISTENCE_WARNING);
        } else {
          const { FileSystemPersistenceAdapter } = await import('./persistence/file-adapter.js');
          this.persistenceAdapter = new FileSystemPersistenceAdapter({
            path: persistence.path,
            autoSaveIntervalMs: persistence.autoSaveIntervalMs,
          });
          this.logger.debug('Auto-detected Node.js environment, using file persistence');
        }
      } else if (persistence.type === 'file') {
        const { FileSystemPersistenceAdapter } = await import('./persistence/file-adapter.js');
        this.persistenceAdapter = new FileSystemPersistenceAdapter({
          path: persistence.path,
          autoSaveIntervalMs: persistence.autoSaveIntervalMs,
        });
      } else if (persistence.type === 'local') {
        const { LocalStoragePersistenceAdapter } = await import('./persistence/local-storage-adapter.js');
        this.persistenceAdapter = new LocalStoragePersistenceAdapter({
          key: persistence.key,
        });
      }
    }

    if (this.persistenceAdapter) {
      this.logger.debug('Persistence adapter initialized');
    }
  }
}
