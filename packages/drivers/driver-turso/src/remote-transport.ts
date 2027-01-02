// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Remote Transport for TursoDriver
 *
 * Implements IDataDriver CRUD operations using @libsql/client for
 * remote-only (libsql://, https://) connections. No local SQLite or
 * Knex dependency — all queries execute via HTTP/WebSocket against
 * the remote Turso database.
 *
 * This transport is used internally by TursoDriver when the connection
 * URL is a remote-only endpoint without a local file backend.
 */

import type { Client, InStatement, ResultSet } from '@libsql/client';
import { StandardErrorCode } from '@objectstack/spec/api';
import { FILTER_OPERATORS, LOGICAL_OPERATORS, RETIRED_FILTER_OPERATORS } from '@objectstack/spec/data';
// [#18408] The ONE definition of "is this field multi-valued" (#17469, decision
// batch #128 item 5, option 1′) — the same predicate `SqlDriver` asks on this
// driver's local transport, so the two cannot declare one field's column
// differently. See {@link RemoteTransport.mapFieldTypeToSQL}.
import { isMultiValueField } from '@objectstack/spec/data';
// [#7872] The shared comparand-type door. `serializeComparand`'s allow-list and
// `driver-sql`'s reached the identical six types twice independently — the
// measured fact the door was ruled from — so the SET and the sentence the
// refusal quotes are sourced there rather than kept as this transport's copy.
import {
  isAcceptedFilterComparand,
  ACCEPTED_FILTER_COMPARAND_TYPES_SENTENCE,
} from '@objectstack/spec/data';
// [#7536] `$like`/`$ilike`'s pattern language, from the spec's one definition —
// the dangling-escape gate and the LIKE→GLOB translation. Shared with
// `SqlDriver`'s local emitter so this transport and its local twin cannot fork
// on what a pattern means (the fork `turso-local-remote-*` suites exist to catch).
// [#20041] And the U+0000 gate beside the dangling-escape one.
import { hasDanglingLikeEscape, hasNulInLikePattern, likePatternToGlobPattern } from '@objectstack/spec/data';
// [#20444] The `$empty` operator's ONE expansion — the field's declared row of
// the ruled 「is empty」 table (ruling A on #20399, record 5865693155), asked of
// the spec per compile rather than restated here.
import { expandEmptyOperator, type ValueShapeFieldDef } from '@objectstack/spec/data';
// [#8220] The read-scope provenance mark's consumer half — same resolution the
// SqlDriver family applies, so which transport answered stays unobservable.
import { resolveFilterSubtreeProvenance } from '@objectstack/spec/data';
// The DECLARED aggregate vocabulary (#5907) — read from the spec so this
// transport's "the protocol has no such function" refusal cannot drift from what
// `AggregationNodeSchema.function` admits, nor from the local driver's twin.
import { AggregationFunction, emptyGroupValueFor } from '@objectstack/spec/data';
import type { DriverQuery } from '@objectstack/spec/contracts';
// [#21178] The JSON-column half of the filter contract, from the one home both
// faces of this driver stand on: the operator set a JSON-stored column refuses
// and the words of that refusal (`json-column-operator-refusal.ts`), and the
// `$contains` membership construct (`json-membership-sql.ts`). `SqlDriver` —
// this driver's LOCAL face — reads the same three, so the two faces cannot fork
// on which operators a JSON column refuses, what the refusal says, or what
// `$contains` means there. ⛔ Never a copy of any of them in this file.
import {
  JSON_COLUMN_INCOMPATIBLE_OPERATORS,
  jsonColumnOperatorRefusalText,
  jsonMembershipPredicate,
  type JsonColumnFieldClass,
} from '@objectstack/core';
// [ADR-0139 D3] The walk that finds a `ReadableIds` leaf this compiler will not
// evaluate and the one refusal every driver answers it with, shared with the
// local face (`SqlDriver.applyFilters`), `driver-memory` and `driver-mongodb`.
import { aggregateCallSql, type AggregandColumnClass } from '@objectstack/core';
import { findMisplacedReadableIds, phoneDigitsMatchSql, readableIdsDriverRefusal } from '@objectstack/core';
import { isComposedReadableIds, isPhoneDigits, type FilterCondition } from '@objectstack/spec/data';
// [#37345] A declared field's column DEFAULT, from the local face's own rule
// and SQLite text: which fields get one (`emitsDeclaredColumnDefault`, the
// question `SqlDriver.createColumn` asks) and what it says
// (`sqliteDeclaredColumnDefaultSql`, the `dflt_value` the knex path writes).
// ⛔ Never a copy of either in this file. See
// {@link RemoteTransport.columnDeclarationSQL}.
import { declaresSqliteNowColumnDefault, emitsDeclaredColumnDefault, sqliteDeclaredColumnDefaultSql, sqliteNowBackfillSql } from '@objectstack/driver-sql';
// [ADR-0155 D2, D4] The fixed-read leaf: where it compiles and the predicates of
// its fixed inner read, shared with the local face's compiler
// (`SqlDriver#fixedReadLeafSubquery`), and the refusal every evaluator answers.
import { fixedReadLeafRefusal } from '@objectstack/core';
import { findMisplacedFixedReadLeaf, fixedInnerReadPredicates, misplacedFixedReadLeafMessage } from '@objectstack/driver-sql';
import { isFixedReadLeaf, type FixedReadLeaf } from '@objectstack/spec/data';
// [#8413] What a `unique: true` FIELD becomes, from the one place that decides
// it. `uniqueIndexesFromFields`' own contract is that it is "the ONLY place
// field-level uniqueness becomes an index, so the create-table, alter-table,
// SQLite-rebuild and drift-detection paths cannot disagree about what a
// `unique: true` field is supposed to produce" — this transport is the fourth
// such path and now reads the same answer instead of re-deriving a second one.
// That is the whole anti-drift property: the index NAME and the KEY the remote
// face creates are byte-identical to the ones `SqlDriver` creates locally and
// the ones the drift differ looks for, so the two faces cannot fork on what the
// declaration meant (#6203, which this driver has already paid for twice).
//
// [#17609] …and what an object's declared `indexes: [...]` become, through the
// same normalizer `SqlDriver.syncDeclaredIndexes` and the drift differ read
// (`normalizeDeclaredIndex`). Until then only the field-level half above was
// imported, so every object-level index — unique or not — had no consumer on
// this face and never reached a remote database at all.
//
// [#33695] …and the indexes the sync builds without a declaration (the #31882
// reference columns, `(created_at, id)`, `owner_id`), through the composition
// `SqlDriver.syncTableIndexes` and the drift differ read
// (`implicitReferenceIndexes`). The drift differ runs over the remote face
// too, so a remote sync that built fewer than it expects reported each one as
// a `create_index` it never converged on.
import {
  uniqueIndexesFromFields,
  normalizeDeclaredIndex,
  implicitReferenceIndexes,
  nullSafeKeyPartSql,
  type DeclaredIndexInput,
  type ExpectedIndex,
} from '@objectstack/driver-sql';
// [cloud#3485] A large `$and` / `$or` group is joined as balanced halves, so the
// expression tree SQLite parses stays shallow: the rule the local face's knex
// path applies (#29888), shared, never copied. This face compiles every hosted
// environment's reads, and a flat chain of one parent-record gate branch per
// registered object passed the hosted libSQL server's depth limit of 100.
import { joinBalancedGroup, quoteSqliteIdentifier, withheldFilterDiagnosticOf } from '@objectstack/driver-sql';
import { nanoid } from 'nanoid';
import { asSingleStatementError } from './remote-batch-error.js';
import { isReadStatement } from './remote-statement-kind.js';
import { isUnitStep, type RemoteUnit, type RemoteUnitStream } from './remote-unit.js';
import { RemoteWriteGate } from './remote-write-gate.js';
// Server-Timing `db`: every statement this transport sends is one round trip
// knex never sees, so it is counted here, into the same ambient collector and
// under the same mark `SqlDriver.installQueryTiming()` feeds on the local face.
import { currentPerfTiming, perfNow } from '@objectstack/observability';

/**
 * [#43735] The key the engine hands each sorted option field's codes down on,
 * in the order they are declared. A read sorted by such a field ranks by them,
 * as `SqlDriver`'s does (`sql-driver-option-order.ts`, which says why).
 */
const OPTION_ORDER_DIRECTIVE: unique symbol = Symbol.for('objectstack.driver.find.optionOrder');

/**
 * Default ID length for auto-generated IDs.
 */
const DEFAULT_ID_LENGTH = 16;

/**
 * Columns created unconditionally by syncSchema — skip when iterating fields.
 */
const BUILTIN_COLUMNS = new Set(['id', 'created_at', 'updated_at']);

/** [#44245] The most rows one `bulkCreate` request carries: as many as `driver-sql` puts in one SQLite INSERT. */
const MAX_ROWS_PER_INSERT_REQUEST = 500;

/**
 * [#44245] The most row text, in bytes, one `bulkCreate` request carries. A
 * libSQL server refuses an ANSWER above 10 MB by default (`--max-response-size`,
 * `RESPONSE_TOO_LARGE`, the transaction rolled back), and the stored rows are
 * the answer. Measured on sqld 0.24.32: 9 MB of rows pass, 11 MB do not. The
 * rest of the room is for what an answer adds to a row: column names and types,
 * and the columns the caller left out.
 */
const MAX_BYTES_PER_INSERT_REQUEST = 4 * 1024 * 1024;

/**
 * [#44245] The requests a batch of rows needs, in order: one, unless it is past
 * either bound above. A single row larger than the bound goes alone, as
 * `create` sends it. Each request is stored whole or not at all, and the batch
 * only as long as it is one request.
 */
export function insertRequests<T>(rows: T[]): T[][] {
  const requests: T[][] = [];
  let bytes = 0;
  for (const row of rows) {
    const size = Buffer.byteLength(JSON.stringify(row, (_key, value) => (typeof value === 'bigint' ? String(value) : value)) ?? '');
    const open = requests[requests.length - 1];
    if (open && open.length < MAX_ROWS_PER_INSERT_REQUEST && bytes + size <= MAX_BYTES_PER_INSERT_REQUEST) {
      open.push(row);
      bytes += size;
    } else {
      requests.push([row]);
      bytes = size;
    }
  }
  return requests;
}

/**
 * [#23847] ADR-0113's physical column constraint: does this field declare a
 * NOT NULL column? Asked exactly as the local face's `declaresColumnNotNull`
 * (`driver-sql`'s `sql-driver.ts`) asks it — truthiness of `storage.notNull`,
 * whatever the field's type, `multiple: true` included, and never `required`.
 * See {@link RemoteTransport.columnDeclarationSQL}, the renderer that reads it,
 * and {@link addsRowSensitiveColumn}, which decides whether a sync must ask if a
 * table holds rows.
 */
function declaresColumnNotNull(field: unknown): boolean {
  return Boolean((field as { storage?: { notNull?: unknown } } | null | undefined)?.storage?.notNull);
}

/**
 * [#37281] Whether the `ALTER TABLE … ADD COLUMN` statements a sync is about
 * to send for this table add a column whose statement depends on whether the
 * table holds a row: one declaring `storage.notNull`, or [#37345] one whose
 * declared DEFAULT is the `NOW()` expression (withheld on a populated table,
 * see {@link RemoteTransport.columnDeclarationSQL}). Only then does the sync
 * ask whether the table holds a row ({@link populatedTableProbe}), so a sync
 * that adds no such column sends no extra statement.
 */
function addsRowSensitiveColumn(fields: Record<string, any> | undefined, existingColumns: ReadonlySet<unknown>): boolean {
  return Object.entries(fields ?? {}).some(
    ([name, field]) => !existingColumns.has(name)
      && ((field as any)?.type || 'string') !== 'formula'
      && (declaresColumnNotNull(field) || declaresSqliteNowColumnDefault(field)),
  );
}

/** [#37281] One row of the table, or none: whether it holds a row at all. */
function populatedTableProbe(table: string): InStatement {
  return { sql: `SELECT 1 FROM "${table}" LIMIT 1`, args: [] };
}

/**
 * [#17609] Every index name the database already carries — ONE statement for a
 * whole schema sync, read beside the column probe. SQLite index names are
 * unique per database, so a name hit is the same "already exists" answer
 * `SqlDriver.syncDeclaredIndexes` reads from its own per-table introspection;
 * `IF NOT EXISTS` on the DDL still absorbs a concurrent creator.
 */
const EXISTING_INDEX_NAMES_SQL = `SELECT name FROM sqlite_master WHERE type='index'`;

/** [#17609] One declared index, resolved to the DDL that materializes it. */
interface PlannedIndex {
  name: string;
  table: string;
  unique: boolean;
  sql: string;
}

/**
 * Pattern for valid SQL identifiers (table and column names).
 * Prevents SQL injection in DDL statements where parameterized queries
 * are not supported (e.g. PRAGMA, CREATE TABLE, ALTER TABLE).
 */
const SAFE_IDENTIFIER = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * [#14287] The ADR-0112 envelope every unsafe-identifier refusal carries —
 * decided ONCE, here, so the `object`, `field`, `outKey`, DDL, index-sync and
 * backfill positions cannot answer a caller three different ways.
 *
 * ## What it replaces
 *
 * {@link RemoteTransport.assertSafeIdentifier} threw a bare `Error`: `code`
 * and `status` were `undefined`, so `mapDataError` fell through to its
 * terminal branch and served a sanitised **500** — the caller was told the
 * server had faulted when in fact their own identifier was refused, and an
 * SDK reading that status retries a request that can never succeed. It is the
 * same un-enveloped-500 class {@link invalidFilterError} closed for the filter
 * refusals one door over, at the last positions on this transport still
 * carrying it.
 *
 * ## Why `INVALID_REQUEST` / 400 and not a new code
 *
 * Triage ruling, 2026-09-02: `INVALID_REQUEST` is ALREADY a member of the
 * declared ADR-0112 vocabulary (`error-code-ledger.zod.ts`, registered by
 * seven packages) for a request that is well-formed but not acceptable, which
 * is exactly this condition — the identifier arrived intact and is refused on
 * its SHAPE. An "unsafe identifier" code would be a permanent spelling the
 * vocabulary does not need, so none is registered; only this package's
 * provenance row is.
 *
 * ⛔ Not `INVALID_QUERY` / `INVALID_FILTER`: those name a query this transport
 * could not COMPILE, and the DDL and index-sync positions reach this refusal
 * with no query in sight.
 *
 * ## What it deliberately does NOT change
 *
 * The accept set — {@link SAFE_IDENTIFIER} is untouched, and so is every
 * message. Exactly the identifiers refused before this change are refused
 * after it, with byte-identical prose; `code` and `status` are the whole diff.
 * The `groupBy` alias GATING question (whether that position should be escaped
 * rather than refused, as `driver-sql` escapes it) is a separate card and
 * stays open — this envelopes what is refused today, it does not move which
 * inputs those are.
 *
 * `*_CODE` / `*_STATUS` is the shape `driver-memory`'s `UNIQUE_VIOLATION_CODE`
 * established for a driver-side wire code, and one of the three the error-code
 * provenance gate recognises — a registered code stamped through an unnamed
 * constant is invisible to it.
 */
export const UNSAFE_IDENTIFIER_CODE = 'INVALID_REQUEST';
/** @see {@link UNSAFE_IDENTIFIER_CODE} */
export const UNSAFE_IDENTIFIER_STATUS = 400;

/**
 * [#14287] Build the refusal above. The ONE constructor both producers use —
 * {@link RemoteTransport.assertSafeIdentifier} and the free
 * `assertSafeIdentifier` in `remote-canonical-backfill.ts` — so the two cannot
 * drift onto two spellings of one condition, which is the argument the card
 * made for deciding the code at the helper rather than per position.
 *
 * The message stays the producer's own, verbatim: each names itself and quotes
 * the offending text, and #6144's rule (quote the OFFENDING TEXT, not just the
 * sentence) is what makes the refusal actionable at all.
 */
export function unsafeIdentifierError(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = UNSAFE_IDENTIFIER_CODE;
  err.status = UNSAFE_IDENTIFIER_STATUS;
  return err;
}

/**
 * Every filter operator `buildWhereSQL` compiles — the vocabulary this
 * transport CLAIMS to speak, and (since #1004) the exact set it accepts.
 *
 * It is the spec's `FieldOperatorsSchema` list minus `$between`, which the
 * driver lowers before the filter gets here (see {@link unsupportedOperator}),
 * plus `$icontains`, which `StringOperatorSchema` declares (#5701) and this
 * transport compiles (#5702).
 *
 * `$regex` was here until #5702 and is now RETIRED: it is not a member, so it
 * reaches {@link unsupportedOperator} and is refused with the spec's
 * prescription. Its last live producer — plugin-auth's ObjectQL adapter — was
 * flipped to `$contains` by #5710 first, which is why the refusal can land at
 * all.
 */
const SUPPORTED_FILTER_OPERATORS = [
  '$eq',
  '$ne',
  '$gt',
  '$gte',
  '$lt',
  '$lte',
  '$in',
  '$nin',
  '$contains',
  '$notContains',
  '$startsWith',
  '$endsWith',
  '$icontains',
  // [#7536] The pattern pair, declared by `StringOperatorSchema` and compiled
  // here. They must be listed for the same reason `$icontains` is: this
  // transport's LOCAL twin (`TursoDriver extends SqlDriver`) compiles them, and
  // a transport that refused what its own local mode answers is the local/remote
  // fork `turso-local-remote-*` parity suites exist to prevent.
  '$like',
  '$ilike',
  '$null',
  '$exists',
  // [#20444] The staged emptiness flag, declared by `FieldOperatorsSchema` and
  // compiled here by the field's declared row — listed for the reason `$like`
  // is: the LOCAL twin compiles it, and a transport refusing what its own local
  // mode answers is the fork the `turso-local-remote-*` suites exist to prevent.
  '$empty',
] as const;

/**
 * The `$`-keys a filter NODE may carry (#5769).
 *
 * `FilterConditionSchema` declares exactly three combinators; every OTHER key
 * of a node is a FIELD NAME. Taken from `@objectstack/spec`'s own
 * `LOGICAL_OPERATORS` rather than restated here — a private copy of a shared
 * vocabulary agrees with the spec on the day it is typed and never again, which
 * is the note `driver-memory`'s `SUPPORTED_FIELD_OPERATORS` already carries.
 */
const NODE_COMBINATORS: ReadonlySet<string> = new Set<string>(LOGICAL_OPERATORS);

/**
 * The `$`-keys that are FIELD operators, i.e. legal one level DOWN (#5769).
 *
 * Used only to pick which sentence a refusal prints — never whether to refuse.
 * That distinction matters because `FILTER_OPERATORS` is a runtime allowlist
 * other packages derive enforcement from (#5701): a name added there must not
 * be able to change this transport's VERDICT on a node-position key, and here
 * it cannot — both branches of {@link RemoteTransport.undeclaredCombinator}
 * throw `INVALID_FILTER`, they differ only in the repair they suggest.
 *
 * `$icontains` is added for the same reason {@link SUPPORTED_FILTER_OPERATORS}
 * carries it: `FILTER_OPERATORS` deliberately does not list it yet (#5701
 * staged the declaration ahead of the implementations), but this transport
 * compiles it, so a caller really can misplace it. `$between` comes in with the
 * spec list even though this transport never compiles it (TursoDriver lowers it
 * first) — a misplaced `$between` is still a misplaced FIELD operator, and
 * telling its author "unknown combinator" would send them looking for the wrong
 * mistake.
 *
 * The RETIRED spellings are deliberately NOT here (#5702). A node-position
 * `$regex` is not a misplaced field operator — it is not a field operator at
 * any level any more — so it takes the "names nothing this protocol declares"
 * tail, which is the true one.
 */
const MISPLACED_FIELD_OPERATORS: ReadonlySet<string> = new Set<string>([
  ...FILTER_OPERATORS,
  '$icontains',
  // [#7536] Staged out of `FILTER_OPERATORS` exactly like `$icontains`, and
  // compiled here exactly like it — so a node-position `$like` really is a
  // MISPLACED field operator, and must get that repair rather than "names
  // nothing this protocol declares".
  '$like',
  '$ilike',
]);

/**
 * Where the wildcard goes in a LIKE pattern: `contains` → `%v%`,
 * `starts` → `v%`, `ends` → `%v`.
 */
type LikeShape = 'contains' | 'starts' | 'ends';

/**
 * The SQL comparison each range operator compiles to. One table rather than one
 * arm apiece so the four share a single comparand-binding path (#1058) — the
 * operator is the ONLY thing that differs between them.
 */
const RANGE_SQL_OPERATOR: Record<string, string> = {
  $gt: '>',
  $gte: '>=',
  $lt: '<',
  $lte: '<=',
};

/**
 * The dialect's canonical FALSE, as a predicate (#1073).
 *
 * SQLite has no boolean literal, so the empty disjunction — `$or: []`, whose
 * boolean identity element is FALSE — is spelled as a constant comparison that
 * is false for every row. It is emitted rather than omitted because omitting it
 * says TRUE, which is the opposite answer. TRUE needs no such spelling: a WHERE
 * clause that is missing a conjunct already MEANS "no constraint".
 *
 * `$not` of a vacuously-TRUE sub-filter (`$not: {}`) is the second way to reach
 * it (#1076): `NOT TRUE` is FALSE, and FALSE has to be *written*.
 */
const SQL_FALSE = '1 = 0';

/**
 * [#19999] U+0000, spelled by its code point so no raw control byte sits in this
 * file — the one character a text comparand cannot carry through `GLOB`
 * ({@link RemoteTransport.pushLike}).
 */
const NUL_CHARACTER = String.fromCharCode(0x00);

/**
 * Is this comparand the spec's cross-field marker, `{ $field: 'other_column' }`?
 *
 * Recognised only to give it a message of its own — it is refused either way
 * (see {@link RemoteTransport.uncompilableComparand}). Deliberately shallow: a
 * `$field` key is the whole marker per `FieldReferenceSchema`, and anything
 * carrying one is asking for a cross-field comparison whatever else it carries.
 */
function isFieldReference(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && '$field' in value;
}

/**
 * Is this value one `serializeComparand` binds AS A VALUE, even though `typeof`
 * calls it an object?
 *
 * The ONE list both halves of the filter path consult — the ROUTER (is this
 * field's comparand an operator map, or a value?) and the SERIALIZER (can this
 * comparand be bound?). Keeping it in one place is the whole fix for #1066: the
 * two questions had drifted, so a `Date` was "a bindable value" to
 * {@link RemoteTransport.serializeComparand} (its allow-list names it as this
 * transport's one declared object conversion) and "an operator map" to
 * `buildWhereSQL`'s routing test. Since `Object.entries(new Date())` is empty,
 * that map had no operators in it, the loop never ran, and `{ closed_at: date }`
 * compiled to a WHERE-less full table scan — the mirror of #1058's silent zero
 * rows, and worse, because the caller gets back the very rows the filter was
 * written to exclude.
 *
 * `Date` is the only entry today, matching the allow-list exactly. Adding an
 * object form there means adding it here, and the `value is Date` narrowing
 * makes the compiler say so.
 */
function isBindableObjectComparand(value: unknown): value is Date {
  return value instanceof Date;
}

/**
 * Is this field's comparand an operator map (`{ $gt: 18 }`) rather than a value?
 *
 * Every non-array object EXCEPT the value forms above — including plain objects
 * with no `$` keys, which reach the operator loop and are refused there by name
 * (#1004) rather than being quietly read as equality comparands.
 */
function isOperatorMap(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !isBindableObjectComparand(value)
  );
}

/**
 * Is this a filter NODE — the record shape `$and`/`$or` elements must have?
 *
 * A plain record, i.e. `{…}` / `Object.create(null)`. Not a `Date`, not a typed
 * array, not a class instance, not an array, not `null`, not a scalar.
 *
 * The narrowness is the point (#1073). A sub-filter that compiles to no SQL is
 * read as the branch's identity element (TRUE), so "compiles to nothing" has to
 * be provable from the INPUT rather than inferred from the output. Every form
 * excluded here has own-enumerable-key behaviour that would make it compile to
 * nothing *by accident* — `Object.entries(new Date())` and
 * `Object.entries(new Uint8Array([]))` are both `[]`, which is how #1066
 * happened one level down — and "accidentally empty" read as TRUE is the full
 * table scan this fix exists to prevent. Refusing them by FORM keeps the two
 * cases apart with no guessing.
 */
function isFilterNode(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** How long a refused comparand may be echoed back in an error message. */
const COMPARAND_PREVIEW_LIMIT = 120;

/**
 * The refused comparand, as written, for the error message — truncated, because
 * a filter value can be arbitrarily large and an error is read in a log.
 */
function preview(value: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    // Cyclic or otherwise unserialisable — the shape is what matters here.
    text = Object.prototype.toString.call(value);
  }
  return text.length > COMPARAND_PREVIEW_LIMIT ? `${text.slice(0, COMPARAND_PREVIEW_LIMIT)}…` : text;
}

/** A human name for the refused comparand's FORM (`an array`, `an object`, …). */
function describeValue(value: unknown): string {
  if (Array.isArray(value)) return 'an array';
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return 'a binary buffer';
  if (typeof value === 'object') return 'an object';
  return `a ${typeof value}`;
}

/**
 * A filter this transport refuses to COMPILE, in the ADR-0112 envelope (#1116).
 *
 * Every refusal below — #1004's unknown operator, #1058's unbindable comparand,
 * #1066/#1071's empty operator map, #1073/#1076's non-node sub-filter, #1075's
 * non-node top-level `where`, and now #1116's non-boolean `$null` — describes
 * the SAME condition: the caller sent a filter this transport cannot compile.
 * Each of them threw a bare `Error`, so `code` and `status` were `undefined`
 * and the wire identity of the refusal was carried by ENGLISH PROSE alone.
 *
 * That is the gap this closes. `mapDataError` reads `error.code` / `error.status`
 * to build the response envelope; with neither set, these fell through to its
 * default branch and shipped `{ "error": "<message>" }` with no `code` at all —
 * while the framework twins that refuse the very same shapes (`driver-sql`,
 * `driver-sqlite-wasm`, `driver-memory`, `driver-mongodb`) all speak
 * `INVALID_FILTER` / 400 (objectstack#4436, #5368). One condition answered by
 * two spellings depending on whether the driver was local or remote is the same
 * class of local/remote fork #1075/#1076/#1116 exist to close, one layer up:
 * a caller could not branch on the refusal without string-matching it, and a
 * refusal only a human reading a log can classify is not much better than a
 * wrong answer.
 *
 * `INVALID_FILTER` is the catalogued `StandardErrorCode` for the condition and
 * the one `metadata-protocol` already emits for a filter that fails to parse
 * upstream — one condition, one wire code, however the caller reached it. The
 * enum member is referenced rather than the string literal so that a rename in
 * `@objectstack/spec` breaks this build instead of silently shipping a code the
 * schema no longer knows.
 *
 * `status: 400` is the other half: it puts the rejection on `@objectstack/rest`'s
 * `isExpectedQueryRejection` list, so a client's malformed filter stops being
 * logged as an unhandled SERVER error once per request.
 *
 * The `[RemoteTransport]` prefix on the existing messages is deliberately left
 * as it is — #1116 asked for the missing `code`/`status`, and rewording six
 * shipped refusals is a separate, user-visible change. (framework dropped its
 * `[sql-driver]` prefix when it did this same work; that this transport still
 * carries one is noted in #1116 and belongs with the rest of #1077's envelope
 * pass, not here.)
 */
function invalidFilterError(message: string): Error {
  const err = new Error(message) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.INVALID_FILTER;
  err.status = 400;
  return err;
}

/**
 * [#8413] Is this the "the conflict target is not a key" failure?
 *
 * The MESSAGE is the only channel SQLite fills for this condition — it is a
 * plain `SQLITE_ERROR`, the same generic code a syntax error carries, so
 * `code` cannot discriminate and a `code`-based test would either never fire or
 * swallow every other statement failure as an unbacked conflict target. The
 * text is SQLite's own, stable since the `ON CONFLICT` clause was introduced
 * (3.24), and it is matched narrowly enough that no other failure shares it.
 *
 * ⚠️ Deliberately NOT `isUniqueViolationError` from `@objectstack/types`: that
 * predicate answers the OPPOSITE condition (a unique index exists and the row
 * violated it). Confusing the two would report a working constraint as a
 * missing one.
 *
 * [#8567] `@objectstack/types` now also exports the dialect-spanning
 * `isUnbackedConflictTargetError` — the same question, with a measured Postgres
 * limb beside this SQLite one — and `driver-sql` reads it from there. This copy
 * deliberately stays: this package does not depend on `@objectstack/types`
 * today (`@libsql/client`, `@objectstack/core`, `@objectstack/driver-sql`,
 * `@objectstack/spec`, `nanoid`, `zod`), and adding a dependency edge to
 * de-duplicate six lines that can never need the Postgres limb — this transport
 * speaks libsql/SQLite and only ever will — buys nothing. If this package ever
 * takes that dependency for another reason, delete this and import the shared
 * one; the wording it feeds is already pinned across faces by #8568.
 */
function isUnbackedConflictTargetError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  return /ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint/i.test(message);
}

/**
 * [#8413] A `conflictKeys` upsert whose target no unique index backs.
 *
 * # Why this refusal exists at all
 *
 * It is the safe answer for the case the DDL fix cannot reach: a remote table
 * created BEFORE this driver emitted `unique` at all, whose rows may already
 * contain the duplicates the missing constraint admitted. The index cannot be
 * added over such a table without an operator first deciding what happens to
 * those rows — a destructive migration this driver deliberately does not
 * perform — so the honest outcome at the moment of use is a refusal that names
 * the problem, rather than a crash the caller cannot classify.
 *
 * # Why `VALIDATION_ERROR` / 400
 *
 * ADR-0112's own selection line is *ask what reads it — a client branching on
 * why its call failed*. Such a client needs two facts: **do not retry** (the
 * next attempt fails identically; nothing is transient, so a 5xx would be a
 * lie that invites a retry storm), and **this is not a row-level conflict**
 * (nothing collided — the merge could not be attempted at all, which is why it
 * is not `RESOURCE_CONFLICT`/409 or `DUPLICATE_VALUE`). `VALIDATION_ERROR` is
 * the catalogued generic for a request argument that did not validate against
 * the target, and `conflictKeys` is exactly that argument. It is spelled from
 * the enum rather than as a literal so a rename in `@objectstack/spec` breaks
 * this build instead of shipping a code the schema no longer knows.
 *
 * `status: 400` is the other half, for the reason {@link invalidFilterError}
 * records: it puts the rejection on `@objectstack/rest`'s expected-rejection
 * list, so a caller's un-satisfiable upsert stops being logged as an unhandled
 * SERVER error once per request.
 *
 * # [#8567] Why one clause of the wording moved
 *
 * "and SQLite refuses the statement" became "and **the database** refuses the
 * statement". Nothing about this face changed — the remote transport speaks
 * libsql/SQLite and only ever will. The clause moved because #5240 binds this
 * refusal to `driver-sql`'s word for word, and THAT face serves Postgres and
 * MySQL too: once its recognition covers Postgres, a sentence naming SQLite
 * points a Postgres operator at the wrong engine. The two faces are held
 * identical by #8568's parity pin, so the correct response to that pin
 * reddening is to move both, which is what the same commit did — never to
 * update the pin to accept a divergence.
 *
 * ⚠️ The original error is kept as `cause` rather than discarded — the SQLite
 * text is the ground truth an operator debugging the table will want, and
 * nothing above this layer can recover it once it is replaced. It is ASSIGNED
 * rather than passed to the `Error` constructor: this package compiles against
 * a lib target without the ES2022 `ErrorOptions` overload, so the two-argument
 * form does not type-check here (measured — `tsc --noEmit` rejects it).
 */
function refuseUnbackedConflictTarget(object: string, mergeKeys: string[], cause: unknown): Error {
  const keys = mergeKeys.map((k) => `"${k}"`).join(', ');
  const err = new Error(
    `Cannot upsert into "${object}" on conflict keys (${keys}): no PRIMARY KEY or UNIQUE index ` +
      `backs them, so the merge target does not exist and the database refuses the statement. This is ` +
      `usually a table created before its "unique" declaration was emitted as DDL, or conflict ` +
      `keys naming columns that were never declared unique. Fix by declaring the column(s) ` +
      `"unique: true" and re-running schema sync so the unique index is created — if the table ` +
      `already holds duplicate values the index cannot be created until they are resolved, and ` +
      `this driver does not rewrite stored rows to force it. Alternatively upsert on the primary ` +
      `key by supplying "id" and omitting conflictKeys.`,
  ) as Error & { code?: string; status?: number; cause?: unknown };
  err.code = StandardErrorCode.enum.VALIDATION_ERROR;
  err.status = 400;
  err.cause = cause;
  return err;
}

/**
 * [#7929] The key `driver-sql` carries a REDACTED refusal's full diagnostic
 * under — the same global-registry symbol, deliberately, not a second one.
 *
 * `TursoDriver extends SqlDriver`, so one deployment can raise the refusal from
 * either compiler depending on transport mode, and a host that reads the text
 * off the error (`withheldFilterDiagnosticOf`, exported by
 * `@objectstack/driver-sql`) must not have to know which one answered. A symbol
 * rather than a string property for the reason stated there: `JSON.stringify`,
 * object spread and structured clone all skip it, so no error mapper can put
 * the withheld text back on the wire.
 */
const WITHHELD_FILTER_DIAGNOSTIC = Symbol.for('objectstack.driver-sql.withheldFilterDiagnostic');

/**
 * [#8220] The other two keys of `driver-sql`'s withheld-refusal carrier, under
 * the SAME global-registry names for the same reason as the diagnostic above:
 * one deployment, two compilers, one error shape. `…Subtree` holds the filter
 * node the refusal was raised from; `…AuthorText` holds the full message an
 * `'author'`-marked subtree gets back.
 */
const WITHHELD_FILTER_SUBTREE = Symbol.for('objectstack.driver-sql.withheldFilterSubtree');
const WITHHELD_FILTER_AUTHOR_TEXT = Symbol.for('objectstack.driver-sql.withheldFilterAuthorText');

/**
 * [#7929, maintainer ruling 2026-08-12] An `INVALID_FILTER` whose caller-visible
 * message is `message` and whose operand-naming half is `diagnostic`.
 *
 * The remote twin of `driver-sql`'s `withheldFilterError`, and it exists for the
 * same measured reason one package over: an administrator's CEL sharing rule
 * compiles to `{ $field: … }` and is ANDed into the query by the security
 * middleware, so a refusal that echoes the reference — and the column it was
 * compared against — hands a tenant a policy they never saw. This transport is
 * `TursoDriver`'s REMOTE compiler; local mode inherits `SqlDriver`'s, which
 * withholds the same way. Leaving one mode disclosing would make the exposure a
 * property of the connection string.
 */
/**
 * [#20020, the #8220 contract] What this transport's two flag refusals say when
 * the field's operator map is not positively marked `'author'` — `driver-sql`'s
 * withheld sentence behind this file's `[RemoteTransport]` prefix, so one
 * condition reads alike on both compilers of one driver. The operator names the
 * refusal's CLASS; the field, the value and the location go to the sink.
 */
function nonBooleanFlagWithheldMessage(op: '$null' | '$exists'): string {
  return (
    `[RemoteTransport] Operator "${op}" in this filter requires a boolean comparand (true or false). ` +
    `@objectstack/spec FieldOperatorsSchema declares ${op} as a boolean, and a non-boolean is ` +
    'refused rather than coerced because the backends read one in OPPOSITE directions. The ' +
    'field it was aimed at and the value it received are withheld from the message; the full ' +
    'diagnostic is in the server log.'
  );
}

/**
 * [#20039] The node a refusal hands the entry seam: the comparand when it is an
 * object (the deepest node the throw site holds, findable under the `where`
 * root by identity), otherwise `enclosing` — the operator map, list or node a
 * primitive inherits its provenance from, since a primitive cannot carry a
 * mark. `driver-sql`'s `refusalSubtree`, one package over.
 */
function refusalNode(comparand: unknown, enclosing: unknown): unknown {
  return comparand !== null && typeof comparand === 'object' ? comparand : enclosing;
}

function withheldInvalidFilterError(
  message: string,
  diagnostic: string,
  subtree?: unknown,
  authorText?: string,
): Error {
  const err = invalidFilterError(message);
  Object.defineProperty(err, WITHHELD_FILTER_DIAGNOSTIC, { value: diagnostic, enumerable: false });
  if (subtree !== null && typeof subtree === 'object') {
    Object.defineProperty(err, WITHHELD_FILTER_SUBTREE, { value: subtree, enumerable: false });
  }
  Object.defineProperty(err, WITHHELD_FILTER_AUTHOR_TEXT, {
    value: authorText ?? diagnostic,
    enumerable: false,
  });
  return err;
}

/**
 * [#6409] How one declared aggregate function lowers into SQL — the twin of
 * `driver-sql`'s `SqlAggregateLowering`.
 *
 * `sql` is the function NAME; `distinct` decides whether the argument list
 * carries the `DISTINCT` keyword. `count_distinct` is the first entry in the
 * vocabulary whose lowering is not a function name at all (`COUNT(DISTINCT x)`
 * puts a keyword INSIDE the argument list), which is what a table of bare names
 * had nowhere to express.
 *
 * `distinct` also decides whether a FIELD is mandatory: `COUNT(*)` is the
 * spelling `AggregationNodeSchema` allows by making `field` optional, and
 * `COUNT(DISTINCT *)` is a syntax error — see
 * {@link refuseDistinctAggregateWithoutField}.
 */
interface RemoteAggregateLowering {
  readonly sql: string;
  readonly distinct: boolean;
}

/**
 * [#5907] The aggregate functions this TRANSPORT lowers into SQL, and what each
 * becomes.
 *
 * The twin of `driver-sql`'s `SQL_AGGREGATE_FUNCTIONS`, and separate on purpose:
 * this transport is deliberately free of knex and of `SqlDriver` (see the file
 * header), so the two faces state their own capability and the refusals below
 * read it off the table instead of a hand-kept list (#5345). They compile the
 * same six today; a face that gains one says so here, alone.
 *
 * [#6409] `count_distinct` joined both tables in one change, and it had to: the
 * two faces are chosen by `url` on ONE driver, so a lowering that landed on one
 * of them would be the #6203 shape again — one query, two answers, decided by a
 * connection string. That the tables agree is no longer asserted by reading them
 * side by side either; `AGGREGATION_CASES` runs the same aggregations through
 * both and compares the VALUES.
 */
const REMOTE_AGGREGATE_FUNCTIONS: ReadonlyMap<string, RemoteAggregateLowering> = new Map([
  ['count', { sql: 'count', distinct: false }],
  ['sum', { sql: 'sum', distinct: false }],
  ['avg', { sql: 'avg', distinct: false }],
  ['min', { sql: 'min', distinct: false }],
  ['max', { sql: 'max', distinct: false }],
  ['count_distinct', { sql: 'count', distinct: true }],
]);

/**
 * [#5907] The aggregate vocabulary the Query Protocol DECLARES, read from the
 * spec rather than restated — `AggregationNodeSchema.function` is this enum.
 */
const DECLARED_AGGREGATE_FUNCTIONS: readonly string[] = AggregationFunction.options;

/**
 * [#5907] Class 1 — a function name the Query Protocol does not declare.
 *
 * The twin of `driver-sql`'s `undeclaredAggregateFunctionError`, word for word,
 * and that is the point of this whole issue: the same `median` had to stop
 * meaning two different things depending on whether `url` put the caller on the
 * local driver or on this transport. #5240's rule — one condition, one wording —
 * is pinned across the two packages by
 * `remote-transport-aggregate-function-refusal.test.ts`, which compares the two
 * RUNTIME messages rather than two copies of a literal.
 *
 * `INVALID_QUERY` / 400: the caller wrote a name no backend can run, and 400
 * puts it on `@objectstack/rest`'s `isExpectedQueryRejection` list so a client
 * mistake stops being logged as an unhandled server fault. It is the code the
 * PROTOCOL DOOR already gives this condition — `metadata-protocol`'s
 * `invalidQueryError` refuses "a function outside the spec enum" on the
 * aggregations axis with `400 INVALID_QUERY` (#4254) — so the in-process caller
 * and the REST caller now read the same answer.
 */
function undeclaredAggregateFunctionError(func: string): Error {
  const err = new Error(
    `Aggregate function "${func}" is not a declared aggregate function. ` +
    `Declared functions: ${DECLARED_AGGREGATE_FUNCTIONS.join(', ')} ` +
    `(@objectstack/spec AggregationFunction). Fix the "function" key of the aggregations[] ` +
    `entry — the Query Protocol has no such function, so this is a query no backend can run, ` +
    `not a gap in this one.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.INVALID_QUERY;
  err.status = 400;
  return err;
}

/**
 * [#5907] Class 2 — a DECLARED function this transport cannot compile.
 *
 * The twin of `driver-sql`'s `uncompilableAggregateFunctionError`; its docblock
 * carries the full rationale for `NOT_IMPLEMENTED` / 501 and for why the two
 * classes must not be collapsed. In one line: `count_distinct` is declared and
 * other backends compile it, so a caller who wrote it has made no mistake —
 * this is the backend's gap, and an error that says otherwise tells a dashboard
 * author to fix a query that is already right.
 *
 * `array_agg` / `string_agg` left this class at #6188, which answered the
 * question the message below points at: they were retired from
 * `AggregationFunction` rather than implemented, so they are now undeclared
 * names and answer 400. `count_distinct` took the other leg of that ruling.
 *
 * ⚠️ [#6409] **This class is now EMPTY here too, and the producer is kept for
 * the same reason the twin's is** — see `driver-sql`'s
 * `uncompilableAggregateFunctionError` for the argument in full. In one line:
 * this branch is not an unenforced declaration, it is the classifier that
 * decides which of two truths the NEXT declared-but-unlowered function gets
 * told, and deleting it makes this transport call a correctly-spelled name a
 * typo during exactly the window ADR-0049's enforce leg opens on purpose.
 * Emptiness is asserted positively by
 * `remote-transport-aggregate-function-refusal.test.ts`.
 */
function uncompilableAggregateFunctionError(func: string): Error {
  const err = new Error(
    `Aggregate function "${func}" is declared but not implemented by this backend. ` +
    `Compiled here: ${[...REMOTE_AGGREGATE_FUNCTIONS.keys()].join(', ')}. The name is spelled ` +
    `correctly and @objectstack/spec AggregationFunction declares it — this is a capability gap ` +
    `in the backend, not a mistake in the query, which is why it answers NOT_IMPLEMENTED/501 ` +
    `rather than a 400. Aggregate with a function this backend compiles; whether the declaration ` +
    `itself should stand is ADR-0049's enforce-or-remove question.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  return err;
}

/**
 * [#6409] `count_distinct` written with no `field` — the twin of `driver-sql`'s
 * {@link refuseDistinctAggregateWithoutField}, first sentence for first sentence
 * (#5240 — one condition, one wording).
 *
 * `AggregationNodeSchema` makes `field` optional because `COUNT(*)` is a real
 * spelling and the schema cannot say "optional for this function, required for
 * that one", so the node parses and arrives here asking for
 * `COUNT(DISTINCT *)` — which libsql, being SQLite, rejects as a syntax error.
 * Class 1 (`INVALID_QUERY` / 400): the function IS compiled here, it is this
 * aggregation node that is malformed, and the remedy is a key the caller adds.
 *
 * Refused before the statement is built, so a malformed aggregation costs no
 * round trip — the same rule the refusal harness in this package's tests
 * asserts for every other refusal on this path.
 */
function refuseDistinctAggregateWithoutField(func: string): never {
  const err = new Error(
    `Aggregate function "${func}" needs a "field" — there is nothing to deduplicate. ` +
    `COUNT(*) counts rows and is the spelling that takes no field; a distinct count has to name ` +
    `the column whose values are deduplicated. Add "field" to the aggregations[] entry.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.INVALID_QUERY;
  err.status = 400;
  throw err;
}

/**
 * [#5907] Which refusal a name this transport cannot compile deserves — the
 * twin of `driver-sql`'s `refuseAggregateFunction`.
 *
 * `func` is the name the CALLER wrote — which, since #6203, is also the name
 * this transport looked up. Judging the caller's own spelling against the
 * case-sensitive enum is what keeps a miscased name from splitting the envelope:
 * on a lowercased name this transport would call `COUNT_DISTINCT` a capability
 * gap (501) while the local driver, reading the name raw, called it undeclared
 * (400) — one query, two wire identities.
 *
 * [#6203] The other half of that fork — the LOOKUP being case-insensitive here
 * and case-sensitive on the local driver — is now closed too, in this direction:
 * the `toLowerCase()` in {@link RemoteTransport.aggregate} is gone. Measured on
 * `origin/main` @ `d367f03d6`, before that removal:
 *
 * ```
 * COUNT   REMOTE -> RESOLVED "SELECT count(\"stage\") …"   LOCAL -> THREW INVALID_QUERY/400
 * Count   REMOTE -> RESOLVED "SELECT count(\"stage\") …"   LOCAL -> THREW INVALID_QUERY/400
 * ```
 *
 * `AggregationFunction` is a CASE-SENSITIVE `z.enum` and `COUNT` is a spelling
 * the Query Protocol never declared, so what this transport used to accept was a
 * dialect of its own — a lenient consumer, which PD#12 rejects. Both faces now
 * read only the declared lowercase spelling, and `COUNT` lands on class 1 above
 * on both.
 */
function refuseAggregateFunction(func: string): never {
  throw DECLARED_AGGREGATE_FUNCTIONS.includes(func)
    ? uncompilableAggregateFunctionError(func)
    : undeclaredAggregateFunctionError(func);
}

/**
 * [#10576] An aggregation entry carries a per-aggregation `filter`
 * (`AggregationNodeSchema.filter`, the contract half of #10413). NOT_IMPLEMENTED/501
 * because the spec declares the key and this transport compiles no
 * conditional-aggregate expression for it, so it is a capability gap in the
 * backend rather than a mistake in the query. Refused rather than silently
 * aggregating the UNFILTERED rows — the #10413 defect. Unreachable through
 * `engine.aggregate`: `TursoDriver` reports `supports.aggregationFilter: false`
 * in remote mode (#33698), so the engine lowers a filtered aggregation in
 * memory there; the local face inherits driver-sql's compile. This fires only
 * for a caller that reached the transport directly.
 */
function refusePerAggregationFilter(alias: string): never {
  const err = new Error(
    `Per-aggregation \`filter\` on "${alias}" is not supported by this backend (Turso remote transport). ` +
    `The query is spelled correctly and @objectstack/spec AggregationNodeSchema declares the key — ` +
    `this backend compiles no conditional-aggregate (SQL FILTER (WHERE …) / CASE WHEN) expression ` +
    `for it, so it is refused rather than silently aggregating the UNFILTERED rows, which ` +
    `is why it answers NOT_IMPLEMENTED/501 rather than a 400. \`engine.aggregate\` lowers filtered ` +
    `aggregations in memory for every driver without native support — route the query through the ` +
    `engine, or drop the \`filter\` key.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  throw err;
}

/**
 * [#6212] A `groupBy` entry asks for a date BUCKET — the twin of `driver-sql`'s
 * `refuseDateBucketedGroupBy`, first sentence for first sentence, and the same
 * NOT_IMPLEMENTED/501 class for the same reason: `DateGranularity` declares the
 * name, this backend cannot emit it, so it is a capability gap rather than a
 * mistake in the query (#5907, ADR-0112).
 *
 * This transport buckets NOTHING natively, which is exactly what `TursoDriver`
 * publishes for it — `supports.queryDateGranularity` is `{}` in remote mode (see
 * the comment there), so the engine buckets every granularity in memory and
 * never pushes a bucketed item down here. The refusal therefore only fires for a
 * caller that went around the capability bit and reached this transport
 * directly, which is the caller this message is written for.
 *
 * Before #6212 there was no refusal at all: `groupBy` was read as `string[]`,
 * a structured item was interpolated as `"[object Object]"` and died in
 * {@link RemoteTransport.assertSafeIdentifier} — a SQL-injection message for a
 * capability question.
 */
function refuseDateBucketedGroupBy(granularity: string): never {
  const err = new Error(
    `Date bucketing by '${granularity}' is not supported by this backend. ` +
    `Bucketed here: none (Turso remote transport). ` +
    `The query is spelled correctly and @objectstack/spec DateGranularity declares it — this is ` +
    `a capability gap in the backend, not a mistake in the query, which is why it answers ` +
    `NOT_IMPLEMENTED/501 rather than a 400. A driver publishes the granularities it buckets ` +
    `natively as \`supports.queryDateGranularity\`; the engine reads that record and buckets ` +
    `in memory for every granularity absent from it, which is always correct.`,
  ) as Error & { code?: string; status?: number };
  err.code = StandardErrorCode.enum.NOT_IMPLEMENTED;
  err.status = 501;
  throw err;
}

/**
 * How a filtered column must be READ so it is in the same storage form the
 * comparand was coerced into — the column half of the driver's temporal seam
 * (`SqlDriver.temporalFilterColumnSql`), injected by TursoDriver.
 *
 * Takes the already-quoted column reference this transport was going to emit
 * and returns the SQL to emit instead. Returning it unchanged is the answer for
 * every column whose stored form already matches the comparand.
 */
export type FilterColumnSqlResolver = (
  object: string,
  field: string,
  columnSql: string,
) => string;

/**
 * [#14079/#15683] Is this a column a text operator must not be aimed at — one
 * DECLARED numeric, boolean or (since #15683's ruling) temporal? The
 * declared-type half of the text-operator contract,
 * injected by TursoDriver exactly the way {@link FilterColumnSqlResolver} is:
 * this transport keeps no schema (`syncSchema` reads one and retains nothing),
 * while the driver classifies every field at remote schema-sync time
 * (`registerRemoteFieldMetadata` → `SqlDriver.registerExternalObject`) and
 * answers from the same registries its local compiler reads
 * (`SqlDriver.isNonTextColumn`). Absent (the default), every column reads as
 * text and the text arms compile exactly as they did — a transport nobody
 * handed the rule to cannot guess it from a value it will only see at run time.
 * The name is kept for the injection point rather than renamed to follow the
 * ruling: what it answers is "the DECLARATION forbids a text operator here",
 * which is what the resolver was always asked, and a rename would churn a
 * published type for prose.
 */
export type NonTextColumnResolver = (object: string, field: string) => boolean;

/**
 * [#20444] A field's DECLARED value shape — its `type` and `multiple`, the
 * slice `expandEmptyOperator` reads — or `undefined` when the declaration is
 * not held. Injected by TursoDriver exactly the way
 * {@link NonTextColumnResolver} is, and answered from the same registration
 * (`registerRemoteFieldMetadata` → `SqlDriver.registerExternalObject` fills
 * `SqlDriver.valueShapeFields`), so this transport and its local twin read one
 * declaration. Absent (a transport driven standalone), every field reads as
 * undeclared and `$empty` is refused rather than guessed.
 */
export type DeclaredValueShapeResolver = (object: string, field: string) => ValueShapeFieldDef | undefined;

/**
 * [#21178] Is this field stored as a JSON TEXT column — a `multiple: true`
 * field, an inherently multi-value option type, or a structured-JSON type?
 * Injected by TursoDriver exactly the way {@link NonTextColumnResolver} is, and
 * answered by `SqlDriver.isJsonColumn` from the `jsonFields` registry that
 * `registerRemoteFieldMetadata` → `SqlDriver.registerExternalObject` fills in
 * remote mode — the registry the LOCAL face's gate and membership reading ask —
 * so this transport and its local twin read one population. ⛔ Never re-derived
 * here from a field's type: that would be a second list of "which columns are
 * JSON" beside the driver's, drifting on its aliases and on the ADR-0104 media
 * deployment fact. Absent (a transport driven standalone), every column reads
 * as not-JSON — the local face's own answer for a table it was never told
 * about — and the gate and the membership reading stay off.
 *
 * [#21236] It answers WHICH class of JSON column the field is, or `undefined`
 * when it is not one, from `SqlDriver.jsonColumnFieldClass`: the same
 * registry, with the class beside it. The refusal's reason and repair turn on
 * the class. Remote mode never moves its media columns, so a single-value
 * file-class field is a JSON column here on every deployment, and it reads
 * `'single-value-media'` exactly as it does on the local face inside the
 * ADR-0104 window. A yes/no answer would leave this face printing the
 * `$contains` repair for it, which answers no rows there.
 */
export type JsonColumnResolver = (object: string, field: string) => JsonColumnFieldClass | undefined;

/**
 * [#43784] Throws when `field` holds a record's key and `value` is a text its
 * column would round to another key. Injected by TursoDriver and answered by
 * the local face's own rule (`assertExactKeyText` in `@objectstack/driver-sql`):
 * the verdict needs the column's type, which the driver reads from the remote
 * catalog before the filter is compiled. Absent (a transport driven
 * standalone), every text is compared as it was sent.
 */
export type KeyTextAssertion = (object: string, field: string, operator: string, value: unknown, subtree: unknown) => void;

/**
 * [#21226] The caller's tenant scope, as ONE compiled predicate: a SQL
 * fragment and its bind values, which a scoped door ANDs onto its own `WHERE`.
 *
 * The driver builds it, and this class never decides it. `TursoDriver` asks the
 * local face's own chokepoint, `SqlDriver.applyTenantScope`, for the predicate
 * and hands over what that compiles to: the organization equality, the `group`
 * posture's membership set, and the no-tenant-context exit are all that
 * method's. This class is told WHICH rows, not WHY, as with the upsert `fence`
 * (#21185). Absent means the call carries no scope (no tenant context, or no
 * tenant column), and the statement is the one it was before.
 */
export interface RemoteTenantScope {
  /** A self-contained boolean SQL expression with `?` placeholders. */
  readonly sql: string;
  /** The values for the fragment's placeholders, in order. */
  readonly args: readonly unknown[];
}

const REMOTE_READABLE_IDS_SEMI_JOIN: unique symbol = Symbol('objectstack.driver-turso.remoteReadableIdsSemiJoin');

/**
 * [ADR-0139 D3] A composed `ReadableIds` leaf, RESOLVED for this transport by
 * `TursoDriver`: the parent's remote table and its tenant wall, compiled with
 * the OUTER read's options by the local face's own chokepoint
 * (`SqlDriver.applyTenantScope`, through `TursoDriver.remoteTenantScope`).
 * This class compiles it — `field IN (SELECT "id" FROM P_TABLE WHERE SCOPE AND
 * TENANT)` — and never decides the wall, as with {@link RemoteTenantScope}.
 * Built only by {@link remoteReadableIdsSemiJoin}; branded, so no JSON can
 * spell one.
 */
export interface RemoteReadableIdsSemiJoin {
  /** The parent object `P`; its declared columns key the scope's compile. */
  readonly object: string;
  /** `P`'s remote table. */
  readonly table: string;
  /** The composed scope (`undefined` is no row restriction), compiled against `P`. */
  readonly scope: FilterCondition | undefined;
  /** `P`'s tenant wall under the outer read's options; absent means none applies. */
  readonly tenant: RemoteTenantScope | undefined;
}

/** [ADR-0139 D3] Brand a resolved semi-join for {@link RemoteTransport}'s `$in` arm. */
export function remoteReadableIdsSemiJoin(join: RemoteReadableIdsSemiJoin): RemoteReadableIdsSemiJoin {
  const branded = { object: join.object, table: join.table, scope: join.scope, tenant: join.tenant };
  Object.defineProperty(branded, REMOTE_READABLE_IDS_SEMI_JOIN, { value: true, enumerable: false });
  return Object.freeze(branded);
}

function isRemoteReadableIdsSemiJoin(value: unknown): value is RemoteReadableIdsSemiJoin {
  return value !== null && typeof value === 'object'
    && (value as Record<symbol, unknown>)[REMOTE_READABLE_IDS_SEMI_JOIN] === true;
}

/**
 * Remote transport that executes all queries via @libsql/client.
 *
 * Handles SQL generation, filter compilation, and result mapping for
 * remote-only Turso connections. Designed to be used as a delegate
 * inside TursoDriver — not exposed directly to users.
 */
export class RemoteTransport {
  private client: Client | null = null;
  /**
   * The tables this transport's schema doors created, and the ones they found
   * already present (one not created here first), since construction — the
   * remote face's answer to `IDataDriver.getSchemaSyncStats`, counted from the
   * `sqlite_master` probe each door already makes, exactly as
   * `SqlDriver.initObjects` counts from its `hasTable` probe. A table counts as
   * created only once its DDL was applied.
   */
  private readonly tablesCreatedHere = new Set<string>();
  private readonly tablesFoundExisting = new Set<string>();

  /**
   * Factory function for lazy (re)connection.
   *
   * When set, `ensureConnected()` will invoke this factory to create a
   * @libsql/client instance on-demand — recovering from cold-start failures,
   * transient network errors, or serverless recycling without requiring the
   * caller to explicitly call `connect()` again.
   */
  private connectFactory: (() => Promise<Client>) | null = null;

  /**
   * Tracks whether a lazy-connect attempt is already in progress to prevent
   * concurrent reconnection storms under high concurrency.
   */
  private connectPromise: Promise<Client> | null = null;

  /**
   * The driver's storage-form rule for a filtered column — see
   * {@link setFilterColumnSql}. Absent (the default) means "the plain
   * identifier is already correct", which is what every non-temporal column
   * and every backfilled one resolves to anyway.
   */
  private filterColumnSql: FilterColumnSqlResolver | null = null;

  /**
   * [#14079] The driver's declared-type rule for a text operator's column —
   * see {@link setNonTextColumnResolver}. Absent means "every column is text",
   * which is what this transport could say before it was handed the rule.
   */
  private nonTextColumn: NonTextColumnResolver | null = null;

  /**
   * [#20444] The driver's declared value shape for a field — see
   * {@link setDeclaredValueShapeResolver}. Absent means "no declaration is
   * held", and `$empty` is refused rather than answered by a guessed row.
   */
  private declaredValueShape: DeclaredValueShapeResolver | null = null;

  /**
   * [#21178] The driver's JSON-column rule — see {@link setJsonColumnResolver}.
   * Absent means "no column is known to be JSON", which is what this transport
   * could say before it was handed the rule.
   */
  private jsonColumn: JsonColumnResolver | null = null;

  /** [#43784] See {@link KeyTextAssertion}. */
  private keyTextAssertion: KeyTextAssertion | null = null;

  /**
   * [#7929] Where the withheld half of a redacted refusal is written.
   *
   * This class owns no logger — it never has — and #7929 is not the card that
   * gives it one: inventing a logging subsystem here would be a second sink to
   * configure, beside the one `SqlDriver` already exposes and hosts already
   * wire. `TursoDriver` (which extends `SqlDriver`) hands its own
   * `logger.warn` down during construction, exactly the way it hands down the
   * connect factory and the temporal column rule. Absent, the diagnostic stays
   * on the error's symbol key and reaches the log only if the host reads it —
   * which is the honest degradation, not a silent one.
   */
  private diagnosticSink: ((message: string) => void) | null = null;

  /**
   * Register where this transport writes the server-side half of a refusal
   * whose caller-visible message was redacted (#7929).
   */
  setDiagnosticSink(sink: (message: string) => void): void {
    this.diagnosticSink = sink;
  }

  /**
   * [#8413] Where a DURABILITY degradation is written — deliberately a SECOND
   * sink, not a level flag on {@link diagnosticSink}.
   *
   * The two carry different classes and AGENTS.md's "Degradation log levels"
   * rule grades them differently, by one question: *after the degradation, does
   * the system still look normal from the outside while something it claims is
   * enforced is not?* A redacted refusal's withheld half (#7929) answers **no** —
   * the caller was told, loudly, and `warn` is right. A declared UNIQUE index
   * that could not be created answers **yes**: every write keeps succeeding,
   * every read keeps returning rows, and the only thing that changed is that a
   * constraint the metadata declares is silently not enforced. That is the
   * `error` class, and routing it through the `warn` sink would file it under
   * exactly the level the rule exists to keep readable.
   *
   * [#17609] A declared NON-unique index that could not be created is the same
   * class for the same reason: every query keeps answering, correctly, while
   * each one scans the table — nothing is visibly wrong, and the cost arrives
   * as read volume.
   *
   * [#20537] A declared index SKIPPED because a key column never materialized
   * (a misspelt name, a virtual `formula` field) is the same class again, one
   * step earlier: {@link buildDeclaredIndexDDL} plans no DDL for it at all, so
   * the constraint (or the access path) is missing for the same reason and with
   * the same outward look. The local face logs that skip through
   * `SqlDriver.logDurabilityFailure`, so this face reports it here.
   *
   * Absent, the degradation is not lost: {@link retrofitDeclaredIndexes} still
   * skips the index, and a missing UNIQUE resurfaces as the enveloped refusal
   * in {@link upsert}. `TursoDriver` wires this to `logger.error` at construction,
   * the same way it wires the connect factory and the temporal column rule.
   */
  private durabilitySink: ((message: string) => void) | null = null;

  /**
   * Register where this transport reports a declared index it could not
   * materialize (#8413, #17609). See {@link durabilitySink} for why it is not the
   * diagnostic sink.
   */
  setDurabilitySink(sink: (message: string) => void): void {
    this.durabilitySink = sink;
  }

  /**
   * [#8413] The driver's tenancy rule, asked rather than re-derived.
   *
   * `uniqueIndexesFromFields` scopes a field-level `unique` by the table's
   * tenant column (ADR-0120 D1/D3): with one, `unique: true` means unique
   * *within the organization* and materializes as the NULL-safe composite
   * `(COALESCE(<tenant>, '__global__'), <field>)`; without one it is the plain
   * single-column index. Getting that wrong in EITHER direction is a real
   * defect — a platform-wide index where the local face builds a tenant-scoped
   * one would reject two organizations legitimately holding the same value,
   * which is a fresh divergence rather than the one being fixed.
   *
   * The answer lives on `SqlDriver.computeTenantField`, which is a pure
   * function of the schema and already the single source of truth for
   * `initObjects` and `registerExternalObject` (they inlined it once and
   * drifted). This transport asks it instead of growing a third copy.
   *
   * ⚠️ It has to be a resolver over the SCHEMA, not a lookup by table name:
   * remote DDL runs BEFORE `registerRemoteFieldMetadata` populates the driver's
   * `tenantFieldByTable`, so at the moment this is called the by-table registry
   * is still empty for the object being created. Absent (a transport driven
   * standalone — not a supported composition), it degrades to `null`, which is
   * the same "no tenant column" arm the shared helper already documents (S11).
   */
  private tenantFieldResolver: ((schema: { fields?: Record<string, any>; tenancy?: any }) => string | null) | null =
    null;

  /**
   * Register the driver's per-schema tenant-column rule (#8413) — see
   * {@link tenantFieldResolver}.
   */
  setTenantFieldResolver(
    resolver: (schema: { fields?: Record<string, any>; tenancy?: any }) => string | null,
  ): void {
    this.tenantFieldResolver = resolver;
  }

  /**
   * Set the @libsql/client instance used for all queries.
   */
  setClient(client: Client): void {
    this.client = client;
  }

  /**
   * Register a factory function for lazy (re)connection.
   *
   * TursoDriver calls this during construction so that the transport can
   * self-heal when the initial `connect()` call fails or when the client
   * becomes unavailable (e.g., serverless cold-start, transient error).
   */
  setConnectFactory(factory: () => Promise<Client>): void {
    this.connectFactory = factory;
  }

  /**
   * Register the driver's rule for reading a filtered column in the same
   * storage form the comparand was coerced into.
   *
   * The comparand half of that pair already goes through the driver
   * (`temporalFilterValue`, applied in `TursoDriver.toRemoteFilter` before the
   * filter reaches this class). Its own docs say coercing the value is
   * "necessary but NOT sufficient — a caller that binds `temporalFilterValue`
   * must wrap its column with this too, or it keeps half the bug": a column
   * that still holds PRE-convention values (a zone-naive `datetime('now')`
   * default, an offset-bearing string, a full ISO timestamp in a `Field.time`
   * column) only compares correctly once the column is read through the
   * driver's repair expression.
   *
   * This transport does not decide when that applies — it asks. Keeping the
   * rule on the driver side is the point of ADR-0053 D-A1: one dialect-aware
   * implementation, never a second one re-derived from the value's shape.
   */
  setFilterColumnSql(resolver: FilterColumnSqlResolver): void {
    this.filterColumnSql = resolver;
  }

  /**
   * [#14079] Hand this transport the driver's answer to "is this column's
   * stored value never text?", so a text operator aimed at a declared numeric
   * or boolean column compiles to the contract's constant
   * ({@link RemoteTransport.pushTextOverNonTextColumn}) instead of a `GLOB`
   * that coerces the number in the storage class's own spelling (`5` GLOBs
   * as `'5.0'` on a REAL column). Same shape as {@link setFilterColumnSql} and
   * for the same reason: the rule lives on the driver, which has the schema;
   * this transport asks rather than re-deriving it from a value's shape.
   */
  setNonTextColumnResolver(resolver: NonTextColumnResolver): void {
    this.nonTextColumn = resolver;
  }

  /**
   * [#20444] Hand this transport the driver's declared value shape per field,
   * so `$empty` compiles the field's declared row of the ruled table
   * ({@link pushEmptyOperator}). Same shape as
   * {@link setNonTextColumnResolver} and for the same reason: the declaration
   * lives on the driver, and this transport asks rather than re-deriving a row
   * from a value it will only see at run time.
   */
  setDeclaredValueShapeResolver(resolver: DeclaredValueShapeResolver): void {
    this.declaredValueShape = resolver;
  }

  /**
   * [#21178] Hand this transport the driver's answer to "is this field stored
   * as a JSON TEXT column?", so {@link buildWhereSQL} applies the JSON-column
   * half of the filter contract exactly as `SqlDriver` does locally: the
   * operators in `JSON_COLUMN_INCOMPATIBLE_OPERATORS` are refused on such a
   * column ({@link jsonColumnOperator}), and `$contains` / `$notContains` answer
   * MEMBERSHIP rather than a substring of the serialization
   * ({@link pushJsonMembership}). Same shape as
   * {@link setNonTextColumnResolver} and for the same reason: the declaration
   * lives on the driver, and this transport asks rather than re-deriving it.
   *
   * [#21236] The answer is the column's CLASS, or `undefined` for a column that
   * is not JSON, so the refusal can word the class's repair
   * ({@link JsonColumnResolver}).
   */
  setJsonColumnResolver(resolver: JsonColumnResolver): void {
    this.jsonColumn = resolver;
  }

  /** [#43784] Hand this transport the driver's rule for a key text the database would round ({@link KeyTextAssertion}). */
  setKeyTextAssertion(assertion: KeyTextAssertion): void {
    this.keyTextAssertion = assertion;
  }

  /** [#43784] Ask {@link KeyTextAssertion}; the withheld half of its refusal goes to the server log, as every other one does. */
  private assertKeyText(object: string, field: string, operator: string, value: unknown, subtree: unknown): void {
    try {
      this.keyTextAssertion?.(object, field, operator, value, subtree);
    } catch (err) {
      const diagnostic = withheldFilterDiagnosticOf(err);
      if (diagnostic !== null) this.diagnosticSink?.(diagnostic);
      throw err;
    }
  }

  /**
   * Get the current @libsql/client instance.
   */
  getClient(): Client | null {
    return this.client;
  }

  /**
   * Close the client and release resources.
   */
  close(): void {
    if (this.client) {
      this.client.close();
      this.client = null;
    }
  }

  // ===================================
  // Health Check
  // ===================================

  async checkHealth(): Promise<boolean> {
    try {
      await this.ensureConnected();
      await this.sendStatement('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  // ===================================
  // Raw Execution
  // ===================================

  async execute(command: unknown, params?: unknown[]): Promise<unknown> {
    await this.ensureConnected();
    if (typeof command !== 'string') return command;

    const stmt: InStatement = params && params.length > 0
      ? { sql: command, args: params as any[] }
      : command;

    const result = await this.sendStatement(stmt);
    return result.rows;
  }

  /**
   * [#23816] Run statements as one libSQL batch and answer each one's rows.
   *
   * A `'write'` batch runs inside one transaction on the server: a statement
   * that fails rolls back every statement before it, so the batch lands whole
   * or not at all. That is what the remote migration doors rely on to drop an
   * index and the column it keys, or to drop and re-create an index under one
   * name, without ever leaving the half-applied state between the two.
   */
  async batch(statements: InStatement[], mode: 'read' | 'write'): Promise<Array<ResultSet['rows']>> {
    await this.ensureConnected();
    const results = await this.sendBatch(statements, mode);
    return results.map((result) => result.rows);
  }

  // ===================================
  // CRUD Operations
  // ===================================
  //
  // [#20107] Every data method below takes the OBJECT and the TABLE apart.
  //
  // `object` is the API name the caller asked for. The driver's rules are keyed
  // by it (`filterColumnSql`, `nonTextColumn`), and every refusal names it,
  // because it is the caller's own word. `table` is the physical table the
  // statement is compiled against, which `TursoDriver` resolves the way
  // `SqlDriver.getBuilder` resolves it for the local face: a federated
  // object's `external.remoteName` (ADR-0015), otherwise the object's own name.
  // Omitted, the object is its own table, which is true of every managed
  // object and of every call a transport driven standalone receives.
  //
  // The two used to be one argument, so on this face a federated object was
  // read from, and written to, a table named after the object. The remote
  // table it declared was never reached. Every door but `aggregate` failed with
  // the backend's own `no such table`, and `aggregate` answered an empty list,
  // while the local face of the same driver answered from the mapped table.

  async find(
    object: string,
    query: any,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<Record<string, unknown>[]> {
    await this.ensureConnected();

    const { sql, args } = this.buildSelectSQL(object, query, table, scope);

    try {
      const result = await this.sendStatement({ sql, args });
      return this.mapRows(result);
    } catch (error: any) {
      const isUnknownColumn =
        error.message &&
        (error.message.includes('no such column') ||
          (error.message.includes('column') && error.message.includes('does not exist')));
      if (isUnknownColumn) {
        // A `$select` projection naming a column the table lacks (e.g. a
        // generic list view auto-requesting status/due_date/image on an object
        // without them) makes the WHOLE query fail. Swallowing that into an
        // empty result — the old behavior — reads to the UI as "no records
        // exist" even though the rows are there: a silent data-loss footgun
        // that left published AI-built apps looking empty. When the failure
        // came from the projection, retry once selecting all columns so the
        // real rows still come back; the unknown field is simply absent from
        // each row (it never existed). Mirrors the SqlDriver backstop — the
        // remote Turso path overrides find(), so it needs its own copy.
        //
        // [#20424] The copy now has the local ladder's two rungs and its
        // terminal. The rungs, in `SqlDriver.findRows`' order: the projection
        // first, then the ORDER BY (#3821: rows matter more than their order),
        // each rebuilt with the caller's WHERE, which neither rung may drop.
        // The terminal was `return []` here, on both the no-rung path and a
        // failed rung, so an unresolvable column in the WHERE, or an ORDER BY
        // on a column the table lacks, read as "there are no rows". The local
        // face answers the first with `INVALID_FILTER` / 400 (#8790) and the
        // second with its rows, unordered. Now the last error leaves this
        // method as the backend raised it, and `TursoDriver` classifies it
        // with the local face's own read-exit seam. The refusal and its code
        // are the driver's, not this transport's.
        const rungs: any[] = [];
        if (query?.fields && Array.isArray(query.fields) && query.fields.length > 0) {
          rungs.push({ ...query, fields: undefined });
        }
        if (Array.isArray(query?.orderBy) && query.orderBy.some((item: any) => item?.field)) {
          rungs.push({ ...query, fields: undefined, orderBy: undefined });
        }
        let lastError: unknown = error;
        for (const rung of rungs) {
          try {
            // [#21226] Each rung keeps the tenant scope, as it keeps the WHERE.
            const fallback = this.buildSelectSQL(object, rung, table, scope);
            const result = await this.sendStatement({ sql: fallback.sql, args: fallback.args });
            return this.mapRows(result);
          } catch (rungError) {
            // The next, broader rung. The last one to fail names the column
            // the WHERE still holds, once the projection and the sort are gone.
            lastError = rungError;
          }
        }
        throw lastError;
      }
      throw error;
    }
  }

  /**
   * An id lookup is spelled as the query it is: `{ where: { id } }`.
   *
   * This used to carry an extra `typeof query === 'string' | 'number'` branch
   * that ran its own `WHERE id = ?`. framework#4311 removed the identical
   * undeclared branch from `SqlDriver.findOne`, which left `TursoDriver`
   * answering the SAME call two ways — remote resolved the id, local silently
   * returned `null` — a divergence no caller could see until a row went
   * missing. Neither the contract nor any caller outside these tests spelled it
   * that way, so the branch is gone here too: one driver, one spelling.
   */
  async findOne(
    object: string,
    query: any,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<Record<string, unknown> | null> {
    if (query && typeof query === 'object') {
      const results = await this.find(object, { ...query, limit: 1 }, table, scope);
      return results[0] || null;
    }

    return null;
  }

  // `findStream` retired with the contract method in spec 17.0.0
  // (objectstack#4484). It read the whole result set through `find()` before
  // yielding, so it never streamed anything either; its only caller was
  // `TursoDriver.findStream`, which went at the same time.

  /**
   * [#6212] `query` is a {@link DriverQuery}, not `any` — the same narrowing
   * `SqlDriver.aggregate` and `TursoDriver.aggregate` took, because all three are
   * one door and a caller may not be told three different things about it.
   *
   * `columnClassOf` is the driver's own registry of the declared columns; a
   * column it does not know is aggregated as stored.
   */
  async aggregate(
    object: string,
    query: DriverQuery,
    table: string = object,
    scope?: RemoteTenantScope,
    columnClassOf: (field: string) => AggregandColumnClass | undefined = () => undefined,
  ): Promise<Record<string, unknown>[]> {
    await this.ensureConnected();
    this.assertSafeIdentifier(object);

    const selectParts: string[] = [];
    // [#15546] Result columns whose NULL answer folds to the identity the
    // platform declares for that aggregate over NOTHING — the twin of
    // `SqlDriver.aggregate`'s `foldedOutput`. See {@link foldEmptyAggregateAnswers}.
    const foldedOutput = new Map<string, number>();

    // [#6212] `groupBy` is `GroupByNode[]` — a UNION of a bare field name and a
    // structured `{ field, dateGranularity?, alias? }` entry — so reading it as
    // `string[]` was a type assumption held up by a CAPABILITY BIT rather than by
    // the type, and only for half of the union:
    //
    // - a DATE-BUCKETED item genuinely cannot reach here through the engine,
    //   because remote mode publishes `queryDateGranularity: {}` and the engine
    //   falls back to in-memory bucketing (`TursoDriver.supports`). A caller that
    //   goes around that bit now gets {@link refuseDateBucketedGroupBy} instead
    //   of `"[object Object]"` rejected as an unsafe identifier.
    // - a PLAIN structured item (`{ field: 'region' }`, no granularity) is NOT
    //   guarded by that bit at all: objectql's aggregate dispatch treats it as
    //   supported by every driver ("plain {field} object is fine") and pushes it
    //   down. It arrived here, stringified, and died — while the LOCAL face of
    //   this same driver compiles it as a plain `GROUP BY "region"`. That is the
    //   #6203 shape again: one query, two answers, decided by a connection
    //   string. Reading `.field` converges them.
    //
    // [#6401] `alias` IS read now, and the note that used to sit here — "not
    // read, because `SqlDriver.aggregate` does not read it either" — was the
    // right call at #6212 and is discharged rather than deleted: all three SQL
    // faces read it as of #6401, so honouring it here is the convergence, not a
    // new divergence. The projected column is `alias ?? field`, matching
    // `in-memory-aggregation.ts`'s long-standing `g.alias ?? g.field`; GROUP BY
    // still keys on the FIELD, so only the column's name moves.
    const groupBy: Array<{ field: string; outKey: string }> = (
      Array.isArray(query?.groupBy) ? query.groupBy : []
    ).map((g) => {
      if (typeof g === 'string') return { field: g, outKey: g };
      if (g?.dateGranularity) refuseDateBucketedGroupBy(g.dateGranularity);
      return { field: g?.field, outKey: g?.alias ?? g?.field };
    });

    for (const { field, outKey } of groupBy) {
      // The FIELD is a column REFERENCE — grammar — so it keeps the gate.
      this.assertSafeIdentifier(field);
      // [#14235] The output NAME is ESCAPED, not gated — see
      // {@link RemoteTransport.aliasIdentifierSql}. This is the second of the
      // two output-name positions in this method; #14113 moved the aggregation
      // alias one loop down, and this one was filed rather than folded in
      // because it carried a landed pin asserting the refusal.
      //
      // `assertSafeIdentifier(outKey)` used to sit here, with the note "an
      // alias is caller-supplied text and `assertSafeIdentifier` is what keeps
      // it out of the SQL grammar". The first half is true and the second is
      // what moved: quoting-with-escaping is what keeps a NAME out of the
      // grammar, and it does so without refusing names the contract permits.
      // `GroupByNodeSchema.alias` is an output-column key — the in-memory face
      // projects `g.alias ?? g.field` verbatim, `driver-sql` routes the same
      // position through `SqlDriver.aliasIdentifierSql` post-#13714, and this
      // face refused anything that was not a bare `[A-Za-z_][A-Za-z0-9_]*`
      // with an opaque 500 out of `mapDataError`. The reference-versus-name
      // line #13714 and #14113 drew puts this position on the NAME side.
      selectParts.push(
        outKey === field ? quoteSqliteIdentifier(field) : `${quoteSqliteIdentifier(field)} AS ${this.aliasIdentifierSql(outKey)}`,
      );
    }

    // [#6321] Was `query?.aggregations || query?.aggregate` — see the twin note
    // on `SqlDriver.aggregate`. `aggregate` is not a key the Query Protocol ever
    // declared; its only writers were the two driver packages' own fixtures.
    const aggregations = query?.aggregations || [];
    for (const agg of aggregations) {
      // [#10576] A per-aggregation `filter` this transport cannot compile is
      // refused before any statement is built — silently emitting the
      // UNFILTERED aggregate is the #10413 defect. `{}` is the vacuous filter,
      // same convention as `where` / `having`. See
      // {@link refusePerAggregationFilter}.
      if (agg.filter && Object.keys(agg.filter).length > 0) {
        refusePerAggregationFilter(agg.alias ?? agg.field ?? '(unaliased)');
      }
      // [#5907] The caller's spelling is what the refusal quotes back and what
      // the declared-vocabulary check is judged against.
      //
      // [#6203] It is now also the LOOKUP KEY. This read used to be
      // `funcWritten.toLowerCase()`, which made `COUNT` compile here while the
      // local driver — same `TursoDriver`, different `url` — refused it: one
      // query, two answers, decided by a connection string. `AggregationFunction`
      // is a case-sensitive `z.enum`, so the lowercased read was accepting a
      // spelling the Query Protocol never declared; deleting it converges both
      // faces on the declared spelling rather than fossilising the dialect into
      // a second contract (PD#12). See {@link refuseAggregateFunction}.
      //
      // [#6321] The `|| agg.func` limb is gone — an undeclared spelling this
      // consumer tolerated — and so is the `|| ''` behind it, which only ever
      // fired when NEITHER key was written. Coalescing to `''` there made this
      // face quote `""` back at a caller while the local face quoted
      // `"undefined"` for the same off-contract input: one condition, two
      // wordings (#5240). `String()` stays so the quoted spelling is a string
      // whatever a JS caller put there.
      const func = String(agg.function);
      const lowering = REMOTE_AGGREGATE_FUNCTIONS.get(func);
      if (lowering === undefined) refuseAggregateFunction(func);
      const field = agg.field || '*';
      // [#6409] `COUNT(DISTINCT *)` is a syntax error, so a distinct aggregate
      // with no field is refused here rather than sent — a refused aggregation
      // must not cost a round trip, and a libsql syntax error would arrive
      // carrying this transport's own SQL instead of the caller's mistake.
      if (lowering.distinct && field === '*') refuseDistinctAggregateWithoutField(func);
      let fieldSql: string;
      if (field === '*') {
        fieldSql = '*';
      } else {
        this.assertSafeIdentifier(field);
        fieldSql = quoteSqliteIdentifier(field);
      }
      // The default alias spells itself with the function NAME (`count_stage`)
      // while the emitted SQL uses the lowering table's VALUE, so that table is
      // what decides the statement, not a membership check beside it. Unchanged
      // by #6203: only a name already in the table reaches this line, and every
      // key there is lowercase, so the alias this produces is byte-identical to
      // the pre-#6203 one for every input that still compiles.
      //
      // [#6409] The name and the emitted SQL are no longer the same string for
      // every entry: `count_distinct` aliases itself `count_distinct_stage`
      // while emitting `count(distinct "stage")`. That the ALIAS follows the
      // declared name rather than the lowering is what keeps a caller's result
      // key predictable from their own query.
      //
      // [#14113] The alias is ESCAPED here, not gated — see
      // {@link RemoteTransport.aliasIdentifierSql}. `assertSafeIdentifier` used
      // to guard this position too, and it refused EVERY analytics cube query
      // on a remote datasource: a measure is named `<cube>.<measure>` on the
      // wire and `ObjectQLStrategy` uses that name verbatim as the aggregation
      // `alias`, so the dot failed `SAFE_IDENTIFIER` and this face threw a bare
      // `Error` with no `code`/`status` — an opaque 500 out of `mapDataError`
      // for a query that is spelled correctly. The `field` position above keeps
      // the guard, which is where it does real work.
      const alias = agg.alias || `${func}_${field === '*' ? 'all' : field}`;
      // [#47904] `sum` / `avg` of amounts answer the exact number, by the one
      // rule the local face and the analytics SQL write (`aggregateCallSql`).
      const plainCall = (name: AggregationFunction, value: string): string => {
        const { sql: fn, distinct } = REMOTE_AGGREGATE_FUNCTIONS.get(name)!;
        return `${fn}(${distinct ? 'distinct ' : ''}${value})`;
      };
      const columnClass = field === '*' ? undefined : columnClassOf(field);
      const callSql = aggregateCallSql(func as AggregationFunction, columnClass, 'sqlite', fieldSql, plainCall);
      selectParts.push(`${callSql} AS ${this.aliasIdentifierSql(alias)}`);
      // [#15546] What this aggregate answers over NOTHING, read from the policy
      // rather than restated: `sum` (and the two counts, which never arrive as
      // NULL) fold to `0`; `avg`/`min`/`max` have no identity and their NULL
      // passes through. Keyed by the OUTPUT column — every aggregation here
      // has one, defaulted or caller-supplied.
      const identity = emptyGroupValueFor(func);
      if (identity !== undefined) foldedOutput.set(alias, identity);
    }

    if (selectParts.length === 0) selectParts.push('*');

    let sql = `SELECT ${selectParts.join(', ')} FROM ${this.tableSql(table)}`;
    const args: any[] = [];

    // [#21226] The tenant scope narrows the rows BEFORE they are grouped, as
    // `SqlDriver.aggregate` scopes its builder.
    const { whereClauses, args: whereArgs } = this.scopedWhereSQL(object, query?.where, scope);
    if (whereClauses) {
      sql += ` WHERE ${whereClauses}`;
      args.push(...whereArgs);
    }

    if (groupBy.length > 0) {
      // [#6401] By FIELD, never by the alias: the alias renames the projection
      // only. SQLite would happily group by the output name, which is exactly
      // the mistake that would make an aliased group silently correct here and
      // wrong on a dialect that resolves GROUP BY against the input columns.
      sql += ` GROUP BY ${groupBy.map((g) => quoteSqliteIdentifier(g.field)).join(', ')}`;
    }

    // [#20424] The backend's error leaves this method as it was raised. A
    // catch here used to answer `no such table` and `no such column` with `[]`,
    // so a table that is really absent, or a groupBy, aggregation or WHERE
    // naming a declared field whose column is absent, read as "no data". The
    // local face of the same driver refuses all of them. `TursoDriver`
    // classifies the error with the local face's own aggregate seam
    // (`SqlDriver.aggregateBackendFault`): `INVALID_FIELD` / 400 for a groupBy
    // or aggregation column, `INVALID_FILTER` / 400 for a WHERE column, and
    // `DATABASE_ERROR` / 500 for the rest. The catch arrived with this method's
    // first version, with no comment, no pin and no case it was written for.
    const result = await this.sendStatement({ sql, args });
    return this.foldEmptyAggregateAnswers(this.mapRows(result), foldedOutput);
  }

  /**
   * [#15546] Fold the NULL SQL answers for an aggregate over an all-NULL
   * aggregand to the identity the platform declares for that aggregate over
   * NOTHING — the twin of `SqlDriver.foldEmptyAggregateAnswers`, and the reason
   * it is here: `TursoDriver` picks this compiler or the local one from `url`,
   * so without it the SAME driver answered `sum` over a group whose column is
   * NULL in every row as `0` locally and `null` remotely — the #5907/#6203
   * shape, one query, two answers, decided by a connection string. Measured
   * on the enrolled remote face (libsql IS SQLite) before this fold: `null`.
   *
   * `emptyGroupValueFor` (spec `data/aggregation-policy.ts`) is READ rather
   * than restated, so `avg`/`min`/`max` — no identity over nothing — are never
   * registered and their NULL reaches the caller untouched; `count` and
   * `count_distinct` register but never arrive as NULL. Presentation, not
   * compilation: the statement is unchanged. Only `null` folds — an
   * `undefined` would mean the column was never projected, a different defect
   * that must stay visible. Rows are mutated in place, as `mapRows` builds
   * them. Pinned by the `sum(amount)` cases of `AGGREGATION_CASES`.
   */
  private foldEmptyAggregateAnswers(
    rows: Record<string, unknown>[],
    identities: Map<string, number>,
  ): Record<string, unknown>[] {
    if (identities.size === 0) return rows;
    for (const row of rows) {
      for (const [column, identity] of identities) {
        if (row[column] === null) row[column] = identity;
      }
    }
    return rows;
  }

  /**
   * `keyed`: the caller has given the row its key, so one without an `id` is
   * sent without, and gets the number the database makes (#44882).
   */
  async create(object: string, data: Record<string, unknown>, table: string = object, keyed = false): Promise<Record<string, unknown>> {
    await this.ensureConnected();
    const { toInsert, insert, readBack } = this.insertStatements(data, table, keyed);
    const rows = this.mapRows(await this.sendRowWrite(insert, readBack));
    return rows[0] || toInsert;
  }

  /** One row's INSERT, and the read of the stored row that answers its caller. */
  private insertStatements(data: Record<string, unknown>, table: string, keyed: boolean): { toInsert: Record<string, unknown>; insert: InStatement; readBack: InStatement } {
    const { _id, ...rest } = data as any;
    const toInsert = { ...rest };

    if (_id !== undefined && toInsert.id === undefined) {
      toInsert.id = _id;
    } else if (toInsert.id === undefined && !keyed) {
      toInsert.id = nanoid(DEFAULT_ID_LENGTH);
    }

    const columns = Object.keys(toInsert);
    const placeholders = columns.map(() => '?').join(', ');
    const values = columns.map((col) => this.serializeValue(toInsert[col]));

    const sql = columns.length === 0
      ? `INSERT INTO ${this.tableSql(table)} DEFAULT VALUES`
      : `INSERT INTO ${this.tableSql(table)} (${columns.map(quoteSqliteIdentifier).join(', ')}) VALUES (${placeholders})`;

    // Read the inserted row back, to return the complete record. The database
    // makes only a rowid key, so the last rowid of the connection names the row.
    const readBack = toInsert.id === undefined
      ? { sql: `SELECT * FROM ${this.tableSql(table)} WHERE "id" = last_insert_rowid()`, args: [] }
      : { sql: `SELECT * FROM ${this.tableSql(table)} WHERE "id" = ?`, args: [toInsert.id] };
    return { toInsert, insert: { sql, args: values }, readBack };
  }

  /**
   * [commit ca3fd4b1a] A miss answers `null` — the arm `IDataDriver.update()` declares
   * (#13878), and the answer this driver's LOCAL face (`SqlDriver.update`,
   * through `TursoDriver.update`'s `super` branch) has always given.
   *
   * The line this replaces stapled the id onto the caller's own payload:
   *
   *   return rows[0] || { id, ...data };
   *
   * so `UPDATE … WHERE "id" = ?` matching nothing, followed by a `SELECT`
   * returning nothing, still handed back a row. One `TursoDriver`, two answers
   * to one question, chosen by `isRemote` — the divergence class this package
   * has paid for repeatedly (#5769, #5903, #6203, #8413). The maintainer ruled
   * the convergence on 2026-09-03 (「同意」, decision batch #15 item 1,
   * posture A: return `null`, not throw — a throw would have been a THIRD
   * posture on top of the two this collapses).
   *
   * Two things downstream become correct rather than merely different:
   *
   *  - `TursoDriver.update()`'s remote branch passes this through
   *    `formatRemoteRow`, which already guards `row && typeof row === 'object'`
   *    — so `null` reaches the engine untouched and the two faces converge with
   *    no edit at that seam.
   *  - {@link bulkUpdate}'s `if (updated)` skip stops being DEAD CODE. It is
   *    the cross-driver convention `SqlDriver.bulkUpdate` follows, and on this
   *    transport `updated` could never be falsy, so a batch over N missing ids
   *    answered N invented rows. It now answers the rows that exist.
   *
   * ⚠️ `upsert()` is deliberately untouched: an upsert never answers
   * "not found".
   */
  async update(
    object: string,
    id: string | number,
    data: Record<string, unknown>,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<Record<string, unknown> | null> {
    await this.ensureConnected();

    const columns = Object.keys(data);
    const setClauses = columns.map((col) => `${quoteSqliteIdentifier(col)} = ?`).join(', ');
    const values = columns.map((col) => this.serializeValue(data[col]));

    // [#21226] The key AND, on a scoped call, the tenant scope — on the write
    // and on the read-back, as `SqlDriver.update` scopes both. A row outside
    // the scope is neither written nor read, and the answer is the miss arm
    // (`null`), the local face's answer for it.
    const byId = this.byIdWhereSQL(id, scope);
    const sql = `UPDATE ${this.tableSql(table)} SET ${setClauses} WHERE ${byId.sql}`;

    const result = await this.sendRowWrite(
      { sql, args: [...values, ...byId.args] },
      { sql: `SELECT * FROM ${this.tableSql(table)} WHERE ${byId.sql}`, args: [...byId.args] },
    );
    const rows = this.mapRows(result);
    return rows[0] ?? null;
  }

  /**
   * [#44246] Change number columns of one row by an amount, with the bounds in
   * the statement's own WHERE: the remote half of `IDataDriver.incrementById`.
   * `sums` carries each column's `column + by` as `sqliteIncrementSumSql`
   * writes it, used in SET and in both bounds, so the number judged is the
   * number stored. `null` when the statement matched no row.
   *
   * The read-back travels in the same batch and goes by `id` alone: whether the
   * row was written is the statement's own count, and a `set` that moves the
   * row to another organization takes it out of `scope`.
   */
  async incrementById(
    object: string,
    id: string | number,
    sums: ReadonlyArray<{ column: string; sql: string; args: number[]; min?: number; max?: number }>,
    set: Record<string, unknown>,
    where: unknown,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<Record<string, unknown> | null> {
    await this.ensureConnected();
    const setColumns = Object.keys(set);
    const assignments = [
      ...setColumns.map((column) => `${quoteSqliteIdentifier(column)} = ?`),
      ...sums.map(({ column, sql }) => `${quoteSqliteIdentifier(column)} = ${sql}`),
    ];
    const args: any[] = [...setColumns.map((column) => this.serializeValue(set[column])), ...sums.flatMap((sum) => sum.args)];
    const byId = this.byIdWhereSQL(id, scope);
    const conditions = [byId.sql];
    args.push(...byId.args);
    for (const { column, sql, args: sumArgs, min, max } of sums) {
      // Without this, SQL writes NULL + 3 as NULL and counts the row as written.
      conditions.push(`${quoteSqliteIdentifier(column)} IS NOT NULL`);
      if (min !== undefined) { conditions.push(`${sql} >= ?`); args.push(...sumArgs, min); }
      if (max !== undefined) { conditions.push(`${sql} <= ?`); args.push(...sumArgs, max); }
    }
    const extra = this.buildWhereSQL(object, where);
    if (extra.whereClauses) { conditions.push(`(${extra.whereClauses})`); args.push(...extra.args); }
    const target = this.tableSql(table);
    let answers: ResultSet[];
    try {
      answers = await this.sendBatch([
        { sql: `UPDATE ${target} SET ${assignments.join(', ')} WHERE ${conditions.join(' AND ')}`, args },
        { sql: `SELECT * FROM ${target} WHERE "id" = ?`, args: [id] },
      ], 'write');
    } catch (error) {
      throw asSingleStatementError(error);
    }
    if (answers[0]!.rowsAffected === 0) return null;
    const row = this.mapRows(answers[1]!)[0];
    if (!row) throw new Error(`incrementById('${object}'): the row was written but could not be read back. Do not read this as refused.`);
    return row;
  }

  /**
   * [#21226] `"id" = ?`, AND the tenant scope on a scoped call. Unscoped, the
   * clause is the one the by-id doors always sent.
   */
  private byIdWhereSQL(id: string | number, scope: RemoteTenantScope | undefined): { sql: string; args: any[] } {
    if (!scope) return { sql: `"id" = ?`, args: [id] };
    return { sql: `"id" = ? AND (${scope.sql})`, args: [id, ...scope.args] };
  }

  /**
   * `insertOnlyColumns` — columns written on the INSERT leg and left alone on
   * the MERGE leg, so a value the caller (or the driver, on its behalf) put on
   * the row for a NEW row never overwrites the one an existing row already
   * holds. The transport is told WHICH columns, not WHY: the driver decides
   * from the schema it holds and this class does not (the same division
   * `setFilterColumnSql` and `setTenantFieldResolver` draw). A column named
   * here that is also a merge key is simply a merge key.
   *
   * `fence` — [#21185] the organization the merge leg may land in: a tenant
   * column and the value the row is written under. When given, the merge
   * statement carries the predicate `… DO UPDATE SET … WHERE` the stored
   * column `IS` the written one (`excluded`), so a conflict on a row of
   * another organization — or of none — leaves that row untouched, in the one
   * statement; and the read-back of the landed row is scoped to the written
   * value exactly. A row the predicate left alone is then not found, and the
   * answer is `null` — on a fenced call only, never otherwise: the driver,
   * which knows why the row is not there, turns that into its refusal. Told
   * WHICH column and value, not WHY, as with `insertOnlyColumns`.
   *
   * The read-back decides, not the statement's `rowsAffected`: with no column
   * left to merge the statement is `DO NOTHING`, which affects zero rows for a
   * conflict inside the written organization too, so a `rowsAffected` verdict
   * would refuse an ordinary same-organization upsert.
   */
  async upsert(
    object: string,
    data: Record<string, unknown>,
    conflictKeys?: string[],
    table: string = object,
    insertOnlyColumns: readonly string[] = [],
    fence?: { column: string; value: unknown },
    keyed = false,
  ): Promise<Record<string, unknown> | null> {
    await this.ensureConnected();

    const { _id, ...rest } = data as any;
    const toUpsert = { ...rest };

    if (_id !== undefined && toUpsert.id === undefined) {
      toUpsert.id = _id;
    } else if (toUpsert.id === undefined && !keyed) {
      toUpsert.id = nanoid(DEFAULT_ID_LENGTH);
    }

    const mergeKeys = conflictKeys && conflictKeys.length > 0 ? conflictKeys : ['id'];
    // [#44882] A row whose key the database makes, and that leaves its conflict
    // key empty, matches no stored row, so it is a plain INSERT, as on the knex
    // path (#43023): with a merge clause, a column default that meets a stored
    // row would overwrite it. A target that nothing backs is still refused.
    if (toUpsert.id === undefined && mergeKeys.some((k) => toUpsert[k] === undefined || toUpsert[k] === null)) {
      if (!mergeKeys.includes('id')) await this.assertConflictTargetBacked(object, table, mergeKeys);
      return this.create(object, toUpsert, table, true);
    }

    const columns = Object.keys(toUpsert);
    const placeholders = columns.map(() => '?').join(', ');
    const values = columns.map((col) => this.serializeValue(toUpsert[col]));

    // Build ON CONFLICT ... DO UPDATE SET
    const updateCols = columns.filter((c) => !mergeKeys.includes(c) && !insertOnlyColumns.includes(c));
    const updateClauses = updateCols.map((col) => `${quoteSqliteIdentifier(col)} = excluded.${quoteSqliteIdentifier(col)}`).join(', ');

    let sql = `INSERT INTO ${this.tableSql(table)} (${columns.map(quoteSqliteIdentifier).join(', ')}) VALUES (${placeholders})`;
    sql += ` ON CONFLICT(${mergeKeys.map(quoteSqliteIdentifier).join(', ')})`;
    if (updateClauses) {
      sql += ` DO UPDATE SET ${updateClauses}`;
      // [#21185] The organization fence, inside the statement: the merge leg
      // runs only on a row whose stored tenant column `IS` (NULL-safe) the one
      // this row is written under. The written value is never NULL on a fenced
      // call, so a platform row with no organization is fenced off as well.
      if (fence) sql += ` WHERE ${this.tableSql(table)}.${quoteSqliteIdentifier(fence.column)} IS excluded.${quoteSqliteIdentifier(fence.column)}`;
    } else {
      sql += ` DO NOTHING`;
    }

    // Read back the row the statement landed on, by the identity it MATCHED on:
    // the conflict-key values. [#21166] Reading it back by the payload's `id`
    // answers the wrong row once `id` is insert-only: a merge on a business
    // key keeps the stored row's `id`, so the payload's `id` (or the nanoid
    // minted above) names no row, the read finds nothing, and the fallback
    // below answered the PAYLOAD as if it had been stored. The conflict-key
    // values name the landed row on both legs: the inserted row carries them,
    // and the merged row is the one that matched them. A conflict key the
    // payload leaves empty cannot have matched (NULL never conflicts), so the
    // statement inserted and the row carries this call's `id`. On the default
    // `['id']` target the two readings are the same statement.
    const keyColumns = mergeKeys.every((k) => toUpsert[k] !== undefined && toUpsert[k] !== null) ? mergeKeys : ['id'];
    // [#21185] A fenced call reads back under the written organization exactly
    // (the local face's own read-back, not the chokepoint scope the other
    // doors carry since #21226: that scope admits a row with no organization),
    // and a read-back that found another organization's row would hand its
    // columns to the caller. Not found means the predicate above left the row
    // alone.
    const fenceSql = fence ? ` AND ${quoteSqliteIdentifier(fence.column)} = ?` : '';
    const fenceArgs = fence ? [this.serializeValue(fence.value)] : [];
    const readBack: InStatement = {
      sql: `SELECT * FROM ${this.tableSql(table)} WHERE ${keyColumns.map((k) => `${quoteSqliteIdentifier(k)} = ?`).join(' AND ')}${fenceSql}`,
      args: [...keyColumns.map((k) => this.serializeValue(toUpsert[k])), ...fenceArgs],
    };

    let result: ResultSet;
    try {
      result = await this.sendRowWrite({ sql, args: values }, readBack);
    } catch (e) {
      // [#8413] SQLite requires an `ON CONFLICT` target to be backed by a
      // PRIMARY KEY or UNIQUE index, and answers a bare `SqliteError`
      // (`code: 'SQLITE_ERROR'`, no `status`) when it is not — not an ADR-0112
      // envelope, so a caller could not branch on it and `mapDataError` shipped
      // it as `{ "error": "<message>" }` with no code at all.
      if (isUnbackedConflictTargetError(e)) throw refuseUnbackedConflictTarget(object, mergeKeys, e);
      throw e;
    }
    const rows = this.mapRows(result);
    if (fence) return rows[0] ?? null;
    return rows[0] || toUpsert;
  }

  /**
   * Refuse a conflict target no PRIMARY KEY or UNIQUE index backs, for an
   * upsert that sends no `ON CONFLICT` clause of its own. SQLite judges the
   * clause when it compiles, so an INSERT of no rows asks it and writes nothing.
   */
  private async assertConflictTargetBacked(object: string, table: string, mergeKeys: string[]): Promise<void> {
    const target = mergeKeys.map(quoteSqliteIdentifier).join(', ');
    try {
      await this.sendStatement({
        sql: `INSERT INTO ${this.tableSql(table)} (${target}) SELECT ${mergeKeys.map(() => 'NULL').join(', ')} WHERE 0 ON CONFLICT(${target}) DO NOTHING`,
        args: [],
      });
    } catch (e) {
      if (isUnbackedConflictTargetError(e)) throw refuseUnbackedConflictTarget(object, mergeKeys, e);
      throw e;
    }
  }

  async delete(
    object: string,
    id: string | number,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<boolean> {
    await this.ensureConnected();
    // [#21226] The key AND the tenant scope, as `SqlDriver.delete` scopes it.
    const byId = this.byIdWhereSQL(id, scope);
    const result = await this.sendStatement({
      sql: `DELETE FROM ${this.tableSql(table)} WHERE ${byId.sql}`,
      args: byId.args,
    });
    return result.rowsAffected > 0;
  }

  async count(
    object: string,
    query?: any,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<number> {
    await this.ensureConnected();

    const { whereClauses, args } = this.scopedWhereSQL(object, query?.where, scope);
    let sql = `SELECT COUNT(*) as count FROM ${this.tableSql(table)}`;
    if (whereClauses) sql += ` WHERE ${whereClauses}`;

    const result = await this.sendStatement({ sql, args });
    if (result.rows.length > 0) {
      // Use result.columns to find the count column dynamically
      const row = result.rows[0] as any;
      const countCol = result.columns.find((c) => c.toLowerCase().includes('count'));
      return Number(countCol ? row[countCol] : row.count ?? 0);
    }
    return 0;
  }

  /**
   * [#20055] The statement behind `TursoDriver.distinct()` on the remote face:
   * `SELECT DISTINCT` over one column, with the caller's filter compiled by
   * {@link buildWhereSQL}, the compiler every other remote read uses. The
   * driver passes the filter through `toRemoteFilter` first, as it does for
   * `find()` and `count()`.
   *
   * It COMPILES and does not execute. `SqlDriver.distinct` guards only the
   * execution with its backend-fault classifier, so a refusal raised while the
   * filter compiles keeps its own envelope instead of being reclassified as a
   * database fault. The driver runs the statement through {@link execute}
   * inside the same classifier, which is how the two faces give one answer to
   * an unknown column (`INVALID_FIELD` / 400) and to anything else the backend
   * refuses.
   *
   * The column is a REFERENCE, so it keeps the identifier gate, as
   * `aggregate()`'s group-by field does.
   */
  compileDistinct(
    object: string,
    field: string,
    where: unknown,
    table: string = object,
  ): { sql: string; args: unknown[] } {
    this.assertSafeIdentifier(object);
    this.assertSafeIdentifier(field);
    const { whereClauses, args } = this.buildWhereSQL(object, where);
    let sql = `SELECT DISTINCT ${quoteSqliteIdentifier(field)} FROM ${this.tableSql(table)}`;
    if (whereClauses) sql += ` WHERE ${whereClauses}`;
    return { sql, args };
  }

  // ===================================
  // Bulk Operations
  // ===================================

  /**
   * [#44245] Store every row, or none, in ONE request: each row's INSERT and
   * read-back as {@link create} sends them, all in one `'write'` batch, which is
   * one transaction on the server. The stored rows come back in the order given,
   * and a refused row's error is the one its INSERT gives when sent alone.
   *
   * One INSERT per row and not one for all: a column a row leaves out keeps its
   * database default, which a shared column list would write as NULL.
   *
   * The caller keeps the batch within what one request may carry
   * ({@link insertRequests}).
   */
  async bulkCreate(
    object: string,
    dataArray: Record<string, unknown>[],
    table: string = object,
    keyed = false,
  ): Promise<Record<string, unknown>[]> {
    if (dataArray.length === 0) return [];
    await this.ensureConnected();
    const rows = dataArray.map((data) => this.insertStatements(data, table, keyed));
    let results: ResultSet[];
    try {
      results = await this.sendBatch(rows.flatMap(({ insert, readBack }) => [insert, readBack]), 'write');
    } catch (error) {
      throw asSingleStatementError(error);
    }
    return rows.map(({ toInsert }, i) => this.mapRows(results[2 * i + 1]!)[0] || toInsert);
  }

  async bulkUpdate(
    object: string,
    updates: Array<{ id: string | number; data: Record<string, unknown> }>,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<Record<string, unknown>[]> {
    const results: Record<string, unknown>[] = [];
    for (const { id, data } of updates) {
      const updated = await this.update(object, id, data, table, scope);
      if (updated) results.push(updated);
    }
    return results;
  }

  async bulkDelete(
    object: string,
    ids: Array<string | number>,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<void> {
    await this.ensureConnected();
    if (ids.length === 0) return;

    const placeholders = ids.map(() => '?').join(', ');
    // [#21226] The id set AND the tenant scope, as `SqlDriver.bulkDelete`.
    const scopeSql = scope ? ` AND (${scope.sql})` : '';
    await this.sendStatement({
      sql: `DELETE FROM ${this.tableSql(table)} WHERE "id" IN (${placeholders})${scopeSql}`,
      args: [...ids, ...(scope ? scope.args : [])] as any[],
    });
  }

  async updateMany(
    object: string,
    query: any,
    data: Record<string, unknown>,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<number> {
    await this.ensureConnected();

    const columns = Object.keys(data);
    const setClauses = columns.map((col) => `${quoteSqliteIdentifier(col)} = ?`).join(', ');
    const setValues = columns.map((col) => this.serializeValue(data[col]));

    const { whereClauses, args: whereArgs } = this.scopedWhereSQL(object, query?.where, scope);
    let sql = `UPDATE ${this.tableSql(table)} SET ${setClauses}`;
    if (whereClauses) sql += ` WHERE ${whereClauses}`;

    const result = await this.sendStatement({ sql, args: [...setValues, ...whereArgs] });
    return result.rowsAffected;
  }

  async deleteMany(
    object: string,
    query: any,
    table: string = object,
    scope?: RemoteTenantScope,
  ): Promise<number> {
    await this.ensureConnected();

    const { whereClauses, args } = this.scopedWhereSQL(object, query?.where, scope);
    let sql = `DELETE FROM ${this.tableSql(table)}`;
    if (whereClauses) sql += ` WHERE ${whereClauses}`;

    const result = await this.sendStatement({ sql, args });
    return result.rowsAffected;
  }

  // ===================================
  // Transactions — none. Deliberately.
  // ===================================
  //
  // ⛔ [#18063] This transport declares NO transaction members, and re-adding
  // one is the defect, not the fix.
  //
  // It carried three — `beginTransaction()`, `commit(t)`, `rollback(t)` — and
  // they were decorative from the day they were written: not one data method on
  // this class takes an `options` argument (9 data methods present, 0 with
  // `options`), so a handle this transport issued could never reach a statement
  // built on it. A write between `beginTransaction()` and `rollback()` executed
  // on the plain connection and was ALREADY DURABLE; the rollback resolved and
  // undid nothing, reporting success at every step.
  //
  // [#18616] closed the paths into them — `TursoDriver` refuses
  // `beginTransaction()` / `commit()` / `rollback()` and any `options.transaction`
  // on the remote arm — which left these three unreachable from every caller in
  // the repository. [#18063] removes them, and adds the declaration that keeps
  // them unreachable by design rather than by audit:
  // `TursoDriver.supports.transactionsUnsupported` is true on this arm, and the
  // engine gates the transactional path on that declaration.
  //
  // [#44244] What a short transaction has instead is a transport of its own:
  // {@link forUnit} answers a view of this one whose statements go to that
  // transaction's stream. So the data methods still take no `options`, and
  // `TursoDriver.transportFor` picks the transport a handle belongs to.

  /**
   * [#44244] A stream for one short transaction. Opening it sends nothing. Each
   * request on it is counted into Server-Timing, `COMMIT` and `ROLLBACK`
   * included, under the text of its first statement behind the unit's own steps.
   */
  async openStream(): Promise<RemoteUnitStream> {
    const client = await this.ensureConnected();
    const stream = await client.transaction('write');
    const shape = (statements: InStatement[]) => {
      const asked = statements.filter((stmt) => !isUnitStep(RemoteTransport.statementShape(stmt)));
      return asked.length === 1 ? RemoteTransport.statementShape(asked[0]!) : RemoteTransport.batchShape(asked);
    };
    return {
      batch: (statements) => this.timed(() => shape(statements), () => stream.batch(statements)),
      rollback: () => this.timed(() => 'ROLLBACK', () => stream.rollback()),
      close: () => stream.close(),
    };
  }

  /**
   * [#44244] This transport, with every statement sent in `unit` for `handle`.
   * The compilers and the row mapping are shared, so a statement in a short
   * transaction is the statement outside it.
   */
  forUnit(unit: RemoteUnit, handle: object): RemoteTransport {
    const view = Object.create(this) as RemoteTransport;
    // The unit opened its stream on a client that was connected; no statement of it reconnects one.
    view.ensureConnected = async () => this.client as Client;
    // Counted into Server-Timing by the stream they leave on (see `openStream`).
    view.sendStatement = (stmt) => unit.execute(handle, stmt);
    view.sendBatch = (statements) => unit.batch(handle, statements);
    return view;
  }

  /**
   * [#44244] Let at most `limit` plain writes of this process wait at the
   * database at once, or lift the bound with `null` (the default). See
   * {@link RemoteWriteGate}. Statements of a short transaction are not counted.
   */
  boundWaitingWrites(limit: number | null): void {
    this.writeGate = limit === null ? null : new RemoteWriteGate(limit);
  }
  private writeGate: RemoteWriteGate | null = null;

  // ===================================
  // Schema Management
  // ===================================

  async syncSchema(object: string, schema: any): Promise<void> {
    await this.ensureConnected();

    const objectDef = schema as { name: string; fields?: Record<string, any>; indexes?: unknown };
    const tableName = object;
    this.assertSafeIdentifier(tableName);

    // Check if table exists
    const checkResult = await this.sendStatement({
      sql: `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
      args: [tableName],
    });
    const exists = checkResult.rows.length > 0;
    if (exists) this.noteFoundExisting(tableName);

    if (!exists) {
      await this.sendStatement(this.buildCreateTableSQL(tableName, objectDef));
      this.tablesCreatedHere.add(tableName);
      // [#8413 · #17609] The table was created empty microseconds ago, so its
      // declared indexes cannot fail on existing data — no isolation needed,
      // and any error here is a real DDL fault that should surface.
      for (const index of this.buildDeclaredIndexDDL(tableName, objectDef, this.materializedColumns(objectDef))) {
        await this.sendStatement(index.sql);
      }
    } else {
      // ALTER TABLE — add missing columns
      const materialized = new Set<string>(BUILTIN_COLUMNS);
      if (objectDef.fields) {
        const columnsResult = await this.sendStatement({
          sql: `PRAGMA table_info("${tableName}")`,
          args: [],
        });
        const existingColumns = new Set(columnsResult.rows.map((r: any) => r.name));
        for (const c of existingColumns) materialized.add(String(c));
        // [#37281] Asked only when an added column declares `storage.notNull`
        // or [#37345] a `NOW()` DEFAULT; see {@link columnDeclarationSQL} for
        // what the answer changes.
        const populated = addsRowSensitiveColumn(objectDef.fields, existingColumns)
          && (await this.sendStatement(populatedTableProbe(tableName))).rows.length > 0;

        const addColumns: string[] = [];
        for (const [name, field] of Object.entries(objectDef.fields)) {
          if (existingColumns.has(name)) continue;
          const type = (field as any).type || 'string';
          if (type === 'formula') continue; // Virtual — no column
          this.assertSafeIdentifier(name);
          addColumns.push(`ALTER TABLE "${tableName}" ADD COLUMN ${quoteSqliteIdentifier(name)} ${this.columnDeclarationSQL(field, false, populated)}`);
          materialized.add(name);
        }
        // [#37413] The rows of a populated table take the instant a withheld
        // `NOW()` DEFAULT would have given them, in one statement sent in ONE
        // `write` batch (one transaction) with this table's `ADD COLUMN`s, as
        // {@link syncSchemasBatch} sends it: a column is never left added with
        // its rows unfilled, which the next sync (finding it present) would
        // never repair. With nothing to fill, each `ADD COLUMN` goes alone.
        const backfill = populated ? this.withheldNowBackfill(tableName, objectDef.fields, existingColumns) : null;
        if (backfill === null) {
          for (const ddl of addColumns) await this.executeAddColumn(ddl);
        } else {
          await this.executeAddColumns([...addColumns, backfill]);
        }
      }
      // [#8413 · #17609] The retrofit leg — this table may already hold the
      // duplicates a missing UNIQUE admitted, so it is isolated and reported,
      // never forced, and an index the database already carries is not
      // re-issued. See {@link retrofitDeclaredIndexes}.
      const planned = this.buildDeclaredIndexDDL(tableName, objectDef, materialized);
      if (planned.length > 0) {
        const existing = await this.sendStatement(EXISTING_INDEX_NAMES_SQL);
        await this.retrofitDeclaredIndexes(this.missingIndexes(planned, existing.rows));
      }
    }
  }

  /**
   * [#8413] The columns a freshly-built `CREATE TABLE` actually materializes —
   * the builtins plus every non-virtual declared field, mirroring
   * {@link buildCreateTableSQL} exactly. Kept beside it so a change to what the
   * builder emits cannot leave the index path indexing a column that no longer
   * exists.
   */
  private materializedColumns(objectDef: { fields?: Record<string, any> }): Set<string> {
    const columns = new Set<string>(BUILTIN_COLUMNS);
    for (const [name, field] of Object.entries(objectDef.fields ?? {})) {
      if (((field as any)?.type || 'string') === 'formula') continue;
      columns.add(name);
    }
    return columns;
  }

  /**
   * Batch-synchronize multiple object schemas using batched libsql calls.
   *
   * Collects all DDL statements (CREATE TABLE / ALTER TABLE ADD COLUMN /
   * CREATE INDEX) for every schema and uses `client.batch()` to minimize
   * network round-trips. The process may perform up to five batch calls: one
   * to introspect existing tables, one to introspect the existing tables'
   * columns together with the index names the database already carries, —
   * only when an existing table is about to gain a `storage.notNull` column or a
   * `NOW()` DEFAULT —
   * one asking those tables whether they hold a row (#37281), one to apply DDL
   * statements, and — only when an existing table is missing a declared index
   * — one to retrofit those indexes. Once every declared column and index
   * exists (the steady state of every boot after the first) neither
   * conditional call is made and no index DDL is sent (#17609).
   *
   * This method does not implement an internal fallback to sequential
   * `syncSchema()`. Any fallback behavior is expected to be handled
   * by the caller if a batch operation is not supported or fails.
   */
  async syncSchemasBatch(schemas: Array<{ object: string; schema: any }>): Promise<void> {
    await this.ensureConnected();
    if (schemas.length === 0) return;

    // Validate all identifiers up-front
    for (const s of schemas) {
      this.assertSafeIdentifier(s.object);
    }

    // Phase 1: introspect all tables in one batch
    const introspectStmts: InStatement[] = schemas.map((s) => ({
      sql: `SELECT name FROM sqlite_master WHERE type='table' AND name=?`,
      args: [s.object],
    }));
    const introspectResults = await this.sendBatch(introspectStmts, 'read');

    // Separate new tables from existing tables
    const newSchemas: Array<{ object: string; schema: any }> = [];
    const existingSchemas: Array<{ object: string; schema: any }> = [];

    for (let i = 0; i < schemas.length; i++) {
      if (introspectResults[i].rows.length > 0) {
        existingSchemas.push(schemas[i]);
      } else {
        newSchemas.push(schemas[i]);
      }
    }

    // Phase 2a: build CREATE TABLE statements for new tables
    const ddlStatements: InStatement[] = [];

    for (const { object, schema } of newSchemas) {
      const objectDef = schema as { name: string; fields?: Record<string, any>; indexes?: unknown };
      ddlStatements.push(this.buildCreateTableSQL(object, objectDef));
      // [#8413 · #17609] Every declared index — field-level `unique` and the
      // object's own `indexes`, unique or not — rides the SAME batch,
      // immediately behind its own CREATE TABLE (order matters — the index
      // cannot precede the table). A brand-new table is empty, so these cannot
      // fail on existing data and need none of the isolation the retrofit leg
      // below gets: they belong in the batch, and cost this path zero extra
      // round trips.
      for (const index of this.buildDeclaredIndexDDL(object, objectDef, this.materializedColumns(objectDef))) {
        ddlStatements.push(index.sql);
      }
    }

    // [#8413 · #17609] Existing tables' missing declared indexes are collected
    // here and applied AFTER the main batch — they must follow their table's
    // `ALTER TABLE ADD COLUMN` (the column may be brand new), and they must not
    // share a transaction with it: on a libsql `write` batch one statement's
    // failure rolls back every other statement in the batch, so a single table
    // holding duplicates would silently undo the schema sync of every OTHER
    // object in the boot. That is the blast radius the separation exists to
    // prevent.
    let retrofit: PlannedIndex[] = [];

    // Phase 2b: for existing tables, introspect columns — and, as the LAST
    // statement of the same read batch, every index name the database already
    // carries (#17609), so the retrofit re-issues only what is missing. That
    // one statement is the whole steady-state cost of index sync: it adds no
    // round trip, and it does not grow with the number of declared indexes.
    if (existingSchemas.length > 0) {
      const pragmaStmts: InStatement[] = existingSchemas.map((s) => ({
        sql: `PRAGMA table_info("${s.object}")`,
        args: [],
      }));
      const introspection = await this.sendBatch([...pragmaStmts, EXISTING_INDEX_NAMES_SQL], 'read');
      const planned: PlannedIndex[] = [];
      const columnsOf = existingSchemas.map((_, i) => new Set(introspection[i].rows.map((r: any) => r.name)));

      // [#37281] Phase 2c, only when an existing table is about to gain a
      // `storage.notNull` column or [#37345] a `NOW()` DEFAULT: ONE read batch asking each such table
      // whether it holds a row, as {@link syncSchema} asks it. No other sync
      // pays it. See {@link columnDeclarationSQL} for what the answer changes.
      const probed = existingSchemas
        .map((_, i) => i)
        .filter((i) => addsRowSensitiveColumn((existingSchemas[i].schema as { fields?: Record<string, any> }).fields, columnsOf[i]));
      const populated = new Set<number>();
      if (probed.length > 0) {
        const probes = await this.sendBatch(probed.map((i) => populatedTableProbe(existingSchemas[i].object)), 'read');
        probed.forEach((i, k) => {
          if (probes[k].rows.length > 0) populated.add(i);
        });
      }

      for (let i = 0; i < existingSchemas.length; i++) {
        const { object, schema } = existingSchemas[i];
        const objectDef = schema as { name: string; fields?: Record<string, any>; indexes?: unknown };

        const existingColumns = columnsOf[i];
        const materialized = new Set<string>(BUILTIN_COLUMNS);
        for (const c of existingColumns) materialized.add(String(c));

        for (const [name, field] of Object.entries(objectDef.fields ?? {})) {
          if (existingColumns.has(name)) continue;
          const type = (field as any).type || 'string';
          if (type === 'formula') continue;
          this.assertSafeIdentifier(name);
          ddlStatements.push(`ALTER TABLE "${object}" ADD COLUMN ${quoteSqliteIdentifier(name)} ${this.columnDeclarationSQL(field, false, populated.has(i))}`);
          materialized.add(name);
        }
        // [#37413] In the same write batch, after this table's ADD COLUMNs.
        const backfill = populated.has(i) ? this.withheldNowBackfill(object, objectDef.fields, existingColumns) : null;
        if (backfill !== null) ddlStatements.push(backfill);

        planned.push(...this.buildDeclaredIndexDDL(object, objectDef, materialized));
      }
      retrofit = this.missingIndexes(planned, introspection[existingSchemas.length].rows);
    }

    // Phase 3: execute all DDL in a single batch
    if (ddlStatements.length > 0) {
      await this.sendBatch(ddlStatements, 'write');
    }
    // The batch is one transaction: its CREATE TABLEs landed together, or none did.
    for (const { object } of newSchemas) this.tablesCreatedHere.add(object);
    for (const { object } of existingSchemas) this.noteFoundExisting(object);

    // Phase 4 [#8413 · #17609]: retrofit the existing tables' missing declared
    // indexes, outside the batch above for the blast-radius reason stated at
    // its declaration. Failures here are reported, never forced and never
    // repaired.
    await this.retrofitDeclaredIndexes(retrofit);
  }

  async dropTable(object: string): Promise<void> {
    await this.ensureConnected();
    await this.sendStatement(`DROP TABLE IF EXISTS ${this.tableSql(object)}`);
  }

  /**
   * Tables the schema doors created vs found since construction — the remote
   * face's `IDataDriver.getSchemaSyncStats` (`TursoDriver` answers with it).
   * `existing === 0 && created > 0` is the observation that the remote
   * database was empty when this process reached it.
   */
  schemaSyncStats(): { created: number; existing: number } {
    return { created: this.tablesCreatedHere.size, existing: this.tablesFoundExisting.size };
  }

  /** A table found present, unless this transport created it itself (a re-sync is not a find). */
  private noteFoundExisting(table: string): void {
    if (!this.tablesCreatedHere.has(table)) this.tablesFoundExisting.add(table);
  }

  // ===================================
  // Internal Helpers
  // ===================================

  /**
   * Send ONE statement to the remote database: the only place this transport
   * calls `client.execute`, so every round trip is counted into Server-Timing.
   *
   * The local face is counted by `SqlDriver.installQueryTiming()` from knex's
   * query events; this face talks to `@libsql/client` directly, so knex never
   * sees its statements and the `db` member read `0 queries` on every hosted
   * environment. Each call folds its wall time into the ambient request
   * collector as `count('db', dur, 'queries')`, the same mark the local face
   * produces, on success and on failure alike (the local face settles on
   * `query-error` too).
   *
   * With no collector active (no request scope, or perf-tuning off) the cost is
   * the one `AsyncLocalStorage` lookup and nothing is allocated. With detail
   * capture on (admin-gated `X-OS-Debug-Timing: json`) the statement's SQL text
   * is kept as its shape: values travel in `args`, which are NEVER recorded.
   */
  private async sendStatement(stmt: InStatement): Promise<ResultSet> {
    // Taken before any wait at the gate: after a disconnect the client answers for itself.
    const client = this.client!;
    const shape = () => RemoteTransport.statementShape(stmt);
    const send = () => client.execute(stmt);
    const gate = this.writeGate;
    return this.timed(shape, gate && !isReadStatement(shape()) ? () => gate.run(send) : send);
  }

  /** Run one round trip and count it into Server-Timing, any wait before it included (see {@link sendStatement}). */
  private async timed<T>(shape: () => string, send: () => Promise<T>): Promise<T> {
    const timing = currentPerfTiming();
    if (!timing) return send();
    const t0 = perfNow();
    try {
      return await send();
    } finally {
      const dur = perfNow() - t0;
      timing.count('db', dur, 'queries');
      if (timing.detailEnabled) timing.recordDetail('db', shape(), dur);
    }
  }

  /**
   * Send statements as ONE libSQL batch: the only place this transport calls
   * `client.batch`. A batch is one round trip, so it counts as one `db` query
   * (see {@link sendStatement}); its detail sample is labelled
   * `batch(N): <first statement's shape>`, bindings never recorded.
   */
  private async sendBatch(statements: InStatement[], mode: 'read' | 'write'): Promise<ResultSet[]> {
    const client = this.client!;
    const send = () => client.batch(statements, mode);
    const gate = this.writeGate;
    return this.timed(() => RemoteTransport.batchShape(statements), gate && mode === 'write' ? () => gate.run(send) : send);
  }

  /**
   * [#44126] Send a row write and the read that answers its caller in ONE round
   * trip, and give the read's result.
   *
   * The two statements are the ones {@link create}, {@link update} and
   * {@link upsert} always sent, in the same order; they used to be two round
   * trips. A batch and not `RETURNING *`, because the read-back answers cases
   * that a returned row does not: a column an AFTER trigger fills, a row an
   * `ON CONFLICT … DO NOTHING` left alone, an update that moves the row out of
   * its own scope (a miss).
   *
   * As a `'write'` batch the two are one transaction on the server: no other
   * writer comes between them, and a refused write leaves nothing behind. The
   * write takes the database's write lock at the `BEGIN` instead of at its own
   * first page, and holds it for the read by key as well.
   *
   * A refusal reaches the caller as the error the statement gives when it is
   * sent alone ({@link asSingleStatementError}).
   */
  private async sendRowWrite(write: InStatement, readBack: InStatement): Promise<ResultSet> {
    try {
      const [, row] = await this.sendBatch([write, readBack], 'write');
      return row!;
    } catch (error) {
      throw asSingleStatementError(error);
    }
  }

  /** The label of a batch in a detail sample: its size and its first statement's shape. */
  private static batchShape(statements: InStatement[]): string {
    return `batch(${statements.length}): ${statements.length > 0 ? RemoteTransport.statementShape(statements[0]!) : ''}`;
  }

  /** A statement's SQL text without its bindings: the shape a detail sample records. */
  private static statementShape(stmt: InStatement): string {
    return typeof stmt === 'string' ? stmt : stmt.sql;
  }

  /**
   * Ensure the @libsql/client is initialized, attempting lazy connect if a
   * factory was registered and the client is not yet available.
   *
   * Uses a singleton promise to prevent concurrent reconnection storms:
   * multiple callers that race into this method while a connect is in flight
   * will all await the same promise.
   */
  private async ensureConnected(): Promise<Client> {
    if (this.client) return this.client;

    if (this.connectFactory) {
      // De-duplicate concurrent connect attempts
      if (!this.connectPromise) {
        this.connectPromise = this.connectFactory()
          .then((client) => {
            this.client = client;
            this.connectPromise = null;
            return client;
          })
          .catch((err) => {
            this.connectPromise = null;
            throw new Error(
              `RemoteTransport: lazy connect failed: ${err instanceof Error ? err.message : String(err)}`
            );
          });
      }
      return this.connectPromise;
    }

    throw new Error('RemoteTransport: @libsql/client is not initialized. Call connect() first.');
  }

  /**
   * Validate that a string is a safe SQL identifier.
   * Prevents injection in DDL where parameterized queries are unsupported.
   *
   * [#14287] The ONE producer for every position that still gates an
   * identifier — `object`, `field` and the `groupBy` `outKey` in
   * {@link RemoteTransport.aggregate}, the table and column names in
   * `syncSchema` / `syncSchemasBatch` / `buildCreateTableSQL`, and the index
   * key columns in `buildDeclaredIndexDDL` — so the envelope is decided once
   * for all of them. See {@link unsafeIdentifierError} for which envelope and
   * why. The predicate and the message are unchanged.
   */
  private assertSafeIdentifier(name: string): void {
    if (!SAFE_IDENTIFIER.test(name)) {
      throw unsafeIdentifierError(`RemoteTransport: unsafe identifier rejected: "${name}"`);
    }
  }

  /**
   * [#14113] Quote a single output NAME as a SQL identifier, doubling any
   * embedded quote. The ALIAS half of the distinction #13714 drew one face
   * over, where the same position routes through knex's `wrapIdentifier`
   * ({@link SqlDriver.aliasIdentifierSql}) for exactly this reason.
   *
   * ## Why an alias is escaped where a reference is validated
   *
   * A column REFERENCE may legitimately be qualified, so it is checked by
   * {@link RemoteTransport.assertSafeIdentifier} and must keep going through
   * it. An ALIAS is one name by definition: `AggregationNodeSchema` declares
   * it `z.string()` — an output-column key, not a reference — and the
   * in-memory, MongoDB and (post-#13714) SQL faces all project it verbatim.
   * Holding it to `SAFE_IDENTIFIER` made this face the outlier: it refused
   * names the contract permits while its own emission could carry them safely.
   * A dot is inert inside `AS "…"`, and `<cube>.<measure>` is the name EVERY
   * analytics measure arrives under.
   *
   * [#14235] Both output-name positions of `aggregate` route through here now,
   * not just the aggregation alias: the groupBy select site emits
   * `"<field>" AS <this>(<outKey>)`. `GroupByNodeSchema.alias` is the same
   * class of key as `AggregationNodeSchema.alias`, and `driver-sql` has routed
   * both through its own `aliasIdentifierSql` since #13714 — so the two faces
   * agree on the whole method rather than on one loop of it.
   *
   * ## ⛔ Escaping is not "dropping the check"
   *
   * The alias reaches the statement RAW inside `AS "…"`, so an alias
   * containing a `"` would close the quoting and continue as grammar.
   * Doubling it is the standard escape inside a quoted SQL identifier and is
   * what keeps the alias a NAME rather than a way into the statement:
   *
   * ```
   * bucket"; DROP TABLE deal; --   →   "bucket""; DROP TABLE deal; --"
   * ```
   *
   * one inert column name, which SQLite returns the value under verbatim.
   * `String()` mirrors the sibling face, so a non-string a JS caller put in
   * `alias` is escaped rather than concatenated.
   *
   * A column reference is quoted by the same function, `quoteSqliteIdentifier`:
   * every column name this package writes into a statement goes through it. The
   * positions that also hold a reference to {@link assertSafeIdentifier} keep
   * that check. The read and write doors do not: a declared column of a table
   * this platform does not own may be named outside that shape.
   *
   * [#17609] It also spells a declared index NAME in
   * {@link buildDeclaredIndexDDL}: one name, never a reference.
   */
  private aliasIdentifierSql(alias: string): string {
    return quoteSqliteIdentifier(alias);
  }

  /**
   * [#20107] Spell the table a data statement targets — see the note above
   * {@link find} for where `table` comes from.
   *
   * A remote table name is ONE name, so it takes the treatment
   * {@link aliasIdentifierSql} gives an output name: quoted, with any embedded
   * quote doubled. Its qualifier is a separate key (`external.remoteSchema`),
   * which SQLite has no namespace for. It is NOT held to
   * {@link assertSafeIdentifier}: `external.remoteName` is authored as any
   * string, since it names a table this platform does not own, and the local
   * face reads such a table through knex's own identifier quoting. Refusing it
   * here would make a name the local face reads (`order-lines`) unreadable on
   * this one. Doubling the quote keeps it a name: nothing inside it can close
   * the quoting and continue as grammar.
   *
   * For a managed object the table is the object's own snake_case name, and
   * the statement is byte-for-byte the one this transport emitted before.
   */
  private tableSql(table: string): string {
    return this.aliasIdentifierSql(table);
  }

  /**
   * Build a CREATE TABLE SQL string for the given object definition.
   * Shared by syncSchema() and syncSchemasBatch() to avoid duplication.
   */
  private buildCreateTableSQL(tableName: string, objectDef: { fields?: Record<string, any>; tenancy?: any }): string {
    let sql = `CREATE TABLE "${tableName}" ("id" TEXT PRIMARY KEY, "created_at" TEXT DEFAULT (datetime('now')), "updated_at" TEXT DEFAULT (datetime('now'))`;

    // ADR-0131 D1, the local face's `createColumn` twin: a fresh table's
    // tenant column is NOT NULL with no declaration saying so. Asked through
    // the driver's schema resolver ({@link tenantFieldResolver}) — the by-table
    // registry is still empty here. CREATE only: an `ADD COLUMN` below and in
    // {@link syncSchemasBatch} stays nullable, and a remote store this face
    // created before keeps what it has (the organization-ownership ceremony
    // reports the remote face as unable to tighten it).
    const tenantField = this.tenantFieldResolver ? this.tenantFieldResolver(objectDef) : null;
    if (objectDef.fields) {
      for (const [name, field] of Object.entries(objectDef.fields)) {
        if (BUILTIN_COLUMNS.has(name)) continue;
        const type = (field as any).type || 'string';
        if (type === 'formula') continue; // Virtual — no column
        this.assertSafeIdentifier(name);
        sql += `, ${quoteSqliteIdentifier(name)} ${this.columnDeclarationSQL(field, name === tenantField)}`;
      }
    }

    sql += ')';
    return sql;
  }

  /**
   * [#23847] What follows a declared field's column NAME in this transport's
   * DDL: the storage type {@link mapFieldTypeToSQL} decides, then ` NOT NULL`
   * when the field declares `storage: { notNull: true }` (save on an `ADD
   * COLUMN` to a table that holds rows, below). The ONE renderer for
   * every statement that materializes a declared field's column here — the
   * `CREATE TABLE` {@link buildCreateTableSQL} builds and the `ALTER TABLE …
   * ADD COLUMN` of {@link syncSchema} and {@link syncSchemasBatch} — so no door
   * can create the column without the constraint another door creates it with.
   *
   * # The reference: `SqlDriver.createColumn`, this driver's local face
   *
   * ADR-0113: the physical NOT NULL comes from the EXPLICIT storage
   * constraint, never from `required` (the write-time contract the record
   * validator enforces). `createColumn` asks one question for it,
   * `declaresColumnNotNull` — truthiness of `storage.notNull` — on BOTH of its
   * exits, the multi-value JSON column included (#17231), and runs on `CREATE
   * TABLE` and on `ALTER TABLE ADD COLUMN` alike. {@link declaresColumnNotNull}
   * below asks the same question, the same way, on the same two statements.
   * `turso-remote-not-null.test.ts` holds the two faces to one answer: the
   * columns a remote sync creates carry the `notnull` flag the local face's
   * columns carry for the same declarations.
   *
   * Until this renderer the remote face never emitted the constraint, so every
   * `storage.notNull` was unenforced on a Turso remote database, and the shared
   * drift differ read each such column as DESTRUCTIVE `tighten_not_null` drift
   * against a table this transport had itself just created.
   *
   * # ADD COLUMN on a table that already holds rows: added nullable (#37281)
   *
   * SQLite refuses `ADD COLUMN … NOT NULL` without a non-NULL `DEFAULT` once
   * the table has a row (`Cannot add a NOT NULL column with default value
   * NULL`); an empty table accepts it. Every existing row would hold NULL in
   * the new column, and the `storage.notNull` contract (`FieldSchema.storage`)
   * names what declaring the constraint over such rows is: "Declaring this
   * over existing null rows is a destructive migration gated by the
   * schema-drift ceremony". It is not an additive sync's to impose, and
   * sending it anyway failed the whole object's sync and left the object
   * unwritable.
   *
   * So when `addedToPopulatedTable` is set — the `ADD COLUMN` doors of
   * {@link syncSchema} and {@link syncSchemasBatch} set it once a table holds a
   * row ({@link populatedTableProbe}) — a `storage.notNull` field is added
   * WITHOUT the ` NOT NULL`, and the shared drift differ, which compares the
   * column against `storage.notNull`, reports it as `tighten_not_null`:
   * destructive, imposed only after the backfill. That is the answer the
   * local face's `createColumn` gives the same statement (#37258).
   *
   * Everywhere else the constraint stays: on `CREATE TABLE`, on an `ADD COLUMN`
   * to an empty table (no row to hold a NULL), and for a field declaring a
   * literal `defaultValue` (`emitsDeclaredColumnDefault`, the local face's
   * own predicate, imported), which the local face emits as the column
   * DEFAULT the existing rows take (a `NOW()` one, on a populated table, is
   * the exception below). Imposing NOT NULL on a column that
   * already exists is not done here at all; that is `tighten_not_null`, and
   * belongs to the migration path. ⛔ Never drop the ` NOT NULL` for such a
   * field to let a statement through: the local face keeps it, so the faces
   * would fork on the column.
   *
   * # The declared column DEFAULT (#37345)
   *
   * Last comes ` DEFAULT …`: the DEFAULT the local face's
   * `applyDeclaredColumnDefault` gives the same field, rendered by
   * `sqliteDeclaredColumnDefaultSql` from `driver-sql` — the same predicate
   * (a literal or `NOW()`, never another runtime token, never an object, never
   * a multi-value JSON column) and the same SQLite text, so a remote column
   * and a local one carry one `dflt_value` and the shared drift differ, fed
   * that value raw by the remote catalog read, reports neither. It is emitted
   * for every field that declares one, nullable included, as `createColumn`
   * emits it, on `CREATE TABLE` and on every `ADD COLUMN`. So a
   * `storage.notNull` field with a literal default, added to a populated
   * table, is accepted here as it is locally: the existing rows take the
   * default. `turso-remote-not-null.test.ts` case 5 and
   * `turso-remote-default-parity.test.ts` pin both faces to that one answer.
   *
   * ⚠️ One exception, deliberate: a `NOW()` default on an `ADD COLUMN` to a
   * table that holds rows is NOT emitted. SQLite refuses a non-constant
   * DEFAULT there (`Cannot add a column with non-constant default`). [#37413]
   * Both faces answer it alike, from `driver-sql`'s
   * `declaresSqliteNowColumnDefault`: the column is added nullable with no
   * DEFAULT (`storage.notNull` included — the NOT NULL waits with the DEFAULT),
   * the sync fills the existing rows in one statement
   * (`sqliteNowBackfillSql`, see {@link withheldNowBackfill}), and the shared
   * differ reports `set_column_default` (plus `tighten_not_null` under
   * `storage.notNull`). On this face those entries answer
   * `needs-table-rebuild`; the local face's ceremony rebuild applies them.
   */
  private columnDeclarationSQL(field: any, tenantColumn: boolean = false, addedToPopulatedTable: boolean = false): string {
    const colType = this.mapFieldTypeToSQL(field);
    const withholdsNowDefault = addedToPopulatedTable && declaresSqliteNowColumnDefault(field);
    const notNull = declaresColumnNotNull(field)
      && !(addedToPopulatedTable && (!emitsDeclaredColumnDefault(field) || withholdsNowDefault));
    const declared = notNull || tenantColumn ? `${colType} NOT NULL` : colType;
    const columnDefault = withholdsNowDefault ? null : sqliteDeclaredColumnDefaultSql(field);
    return columnDefault === null ? declared : `${declared} DEFAULT ${columnDefault}`;
  }

  /**
   * [#37413] The statement filling a populated table's existing rows in the
   * columns this sync is adding without their `NOW()` DEFAULT
   * ({@link columnDeclarationSQL}), from the local face's own
   * `sqliteNowBackfillSql`; `null` when none is being added.
   */
  private withheldNowBackfill(table: string, fields: Record<string, any> | undefined, existingColumns: ReadonlySet<unknown>): string | null {
    const added = Object.entries(fields ?? {}).filter(([name]) => !existingColumns.has(name));
    return sqliteNowBackfillSql(table, added);
  }

  /**
   * [#23847] Send one `ALTER TABLE … ADD COLUMN`, and when the database refuses
   * it, say which statement was refused. The local face's error already names
   * it — knex prefixes the failing SQL to the driver's message — while libSQL's
   * own message (`Cannot add a NOT NULL column with default value NULL`) names
   * no table and no column, and the engine's per-object report says only which
   * object failed. Same error object, same class and code; only its message
   * gains the statement, in knex's `<sql> - <message>` form.
   */
  private async executeAddColumn(ddl: string): Promise<void> {
    try {
      await this.sendStatement(ddl);
    } catch (e) {
      if (e instanceof Error) e.message = `${ddl} - ${e.message}`;
      throw e;
    }
  }

  /**
   * [#37413] {@link executeAddColumn} for statements that must land together:
   * one `write` batch, and a refusal names every statement it carried.
   */
  private async executeAddColumns(statements: string[]): Promise<void> {
    try {
      await this.sendBatch(statements, 'write');
    } catch (e) {
      if (e instanceof Error) e.message = `${statements.join('; ')} - ${e.message}`;
      throw e;
    }
  }

  /**
   * [#8413 · #17609] Every index an object's metadata declares, as executable
   * DDL: field-level `unique` (tenancy-aware) PLUS the object's own
   * `indexes: [...]`, unique or not.
   *
   * # One answer, three readers
   *
   * The set is composed from the two shared normalizers that
   * `SqlDriver.syncDeclaredIndexes` and the drift differ's `expectedIndexes`
   * compose — `uniqueIndexesFromFields` for field-level `unique`,
   * `normalizeDeclaredIndex` for each declared entry — so the index NAME
   * (`buildIndexName`, or the author's own `name`) and the KEY this face
   * creates are the ones the local face creates and the differ looks for.
   * Nothing about naming, scope or key order is decided here. Until #17609 only
   * the first normalizer was read, so every object-level index had no consumer
   * on this face and no remote database carried one — `sqlite_master` on a
   * production tenant held the primary-key autoindexes and nothing else, and
   * the hot polling tables answered every claim query with a full scan.
   *
   * # Why a companion index and not an inline `UNIQUE` column constraint
   *
   * Both spellings enforce the same thing on a NEW table, so the choice is
   * decided by the two cases that are not new-table, and both point the same
   * way:
   *
   *  1. **Retrofit.** SQLite cannot add a column constraint to an existing
   *     table — `ALTER TABLE` has no `ADD CONSTRAINT`, so an inline `UNIQUE`
   *     reaches an already-created table only through a full table rebuild
   *     (create-copy-drop-rename). A `CREATE [UNIQUE] INDEX` is a single
   *     statement that touches no row. Since the tables these indexes were
   *     missing from all already exist, the inline form would have made the
   *     fix unreachable exactly where it is needed.
   *  2. **Parity.** `SqlDriver` materializes every declared index as an INDEX,
   *     never inline, so `sqlite_master` on a remote database and on a local
   *     one read alike — and the drift differ, which looks for those names,
   *     does not report a remote database as drifted from its own declaration.
   *
   * # NULL semantics are inherited, not chosen here
   *
   * SQL UNIQUE is NULL-distinct, so rows with a NULL in the key stay mutually
   * unconstrained; an organization-scoped unique gets the NULL-SAFE key part
   * (`COALESCE(<tenant>, '__global__')`) from the shared helper for the reason
   * ADR-0120 D3 records. Neither rule is re-decided here.
   *
   * Columns that were never materialized (a misspelt key name, a virtual
   * `formula` field) are skipped rather than emitted — the same choice
   * `SqlDriver.syncDeclaredIndexes` makes, and for the same reason: DDL naming a
   * column that does not exist fails the whole sync over an index nothing could
   * have used. [#20537] The skip is reported where the local face reports it,
   * at `error`: on {@link durabilitySink}, not the diagnostic sink. A name
   * declared twice is emitted once, as the local face creates it once.
   */
  private buildDeclaredIndexDDL(
    tableName: string,
    objectDef: { fields?: Record<string, any>; tenancy?: any; indexes?: unknown },
    materializedColumns: Set<string>,
  ): PlannedIndex[] {
    const tenantField = this.tenantFieldResolver ? this.tenantFieldResolver(objectDef) : null;
    const expected: ExpectedIndex[] = uniqueIndexesFromFields(
      tableName,
      objectDef.fields ?? {},
      tenantField,
    );
    const declared = Array.isArray(objectDef.indexes) ? (objectDef.indexes as DeclaredIndexInput[]) : [];
    for (const entry of declared) {
      const normalized = normalizeDeclaredIndex(tableName, entry, tenantField);
      if (normalized) expected.push(normalized);
    }
    // [#33695] The implicit set, after the declared one, as the local face's
    // `syncTableIndexes` composes it. A key over a column this table lacks is
    // left out by the composition itself, never reported as a skip below.
    expected.push(
      ...implicitReferenceIndexes({
        table: tableName,
        fields: objectDef.fields ?? {},
        tenantField,
        declaredIndexes: declared,
        physicalColumns: materializedColumns,
      }),
    );

    const planned: PlannedIndex[] = [];
    const emitted = new Set<string>();
    for (const index of expected) {
      const missing = index.columns.filter((c) => !materializedColumns.has(c));
      if (missing.length > 0) {
        // [#20537] Durability, not function — the durability sink, never the
        // diagnostic one. The sync goes on and the object serves normally while
        // DDL the metadata declares never runs; for a UNIQUE index that means
        // duplicate rows are accepted. `SqlDriver.syncDeclaredIndexes` answers
        // the same skip on the local face through `logDurabilityFailure`, for
        // the same reason, and a PLAIN index takes the same channel on both
        // faces (see {@link durabilitySink}). One line per skipped index per
        // sync, and the line says which of the two kinds it is.
        const columns = missing.map((c) => `'${c}'`).join(', ');
        this.durabilitySink?.(
          `[RemoteTransport] declared ${index.unique ? 'UNIQUE ' : ''}index "${index.name}" on "${tableName}" ` +
            `was NOT created: no column for ${columns} (a key column must be a stored field of the object — a ` +
            `name that is not a field, or a virtual formula field computed on read, has no column). ` +
            (index.unique
              ? `The uniqueness it declares is NOT enforced: duplicate rows are accepted, and nothing looks ` +
                `broken from the outside. `
              : `Every query this index exists to serve is answered by scanning the whole table instead: ` +
                `nothing looks broken from the outside and results stay correct. `) +
            `Fix the metadata so every column in the index's fields is a stored field of the object, or ` +
            `remove the index ("os validate" refuses a name that is not a field).`,
        );
        continue;
      }
      if (emitted.has(index.name)) continue;
      planned.push({
        name: index.name,
        table: tableName,
        unique: index.unique,
        sql: this.createIndexSql(tableName, index),
      });
      emitted.add(index.name);
    }
    return planned;
  }

  /**
   * The `CREATE INDEX` this face issues for one index: the schema sync's
   * declared indexes ({@link buildDeclaredIndexDDL}) and, since #23816, the
   * `create_index` / `recreate_index` drift entries `TursoDriver` applies on
   * the remote face. One emitter for both, so an index the migration door
   * re-creates is byte-for-byte the one the sync would have created, and the
   * drift differ reads the two alike.
   */
  createIndexSql(
    tableName: string,
    index: { name: string; columns: readonly string[]; unique: boolean; nullSafeColumns?: readonly string[] },
  ): string {
    // The table and KEY columns are references and stay gated. The index NAME
    // is not a reference but one name by definition — the class #14113 escapes
    // for an alias rather than refuses. It is the one position here an author
    // types freely (`IndexSchema.name` is any string, and the local face quotes
    // whatever it is given), so refusing it would fail this face's WHOLE schema
    // sync over a declaration the other face accepts.
    this.assertSafeIdentifier(tableName);
    for (const column of index.columns) this.assertSafeIdentifier(column);
    const nameSql = this.aliasIdentifierSql(index.name);

    const nullSafe = new Set(index.nullSafeColumns ?? []);
    const parts = index.columns.map((c) =>
      nullSafe.has(c) ? nullSafeKeyPartSql(c, quoteSqliteIdentifier(c)) : quoteSqliteIdentifier(c),
    );
    // `IF NOT EXISTS` is what makes a concurrent creator (two instances
    // booting against one database) a no-op rather than an error — and it is
    // also what makes the per-statement retry in
    // {@link retrofitDeclaredIndexes} safe under EITHER libsql batch semantic
    // (transactional: nothing was applied; non-transactional: re-applying is
    // a no-op).
    return `CREATE ${index.unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${nameSql} ON "${tableName}" (${parts.join(', ')})`;
  }

  /**
   * [#17609] The planned indexes the database does not already carry, by name —
   * the remote twin of the `existing.has(name)` skip in
   * `SqlDriver.syncDeclaredIndexes`. `rows` is the answer to
   * {@link EXISTING_INDEX_NAMES_SQL}.
   */
  private missingIndexes(planned: PlannedIndex[], rows: ReadonlyArray<unknown>): PlannedIndex[] {
    const existing = new Set(rows.map((row) => String((row as { name?: unknown }).name)));
    return planned.filter((index) => !existing.has(index.name));
  }

  /**
   * [#8413 · #17609] Materialize declared indexes against tables that ALREADY
   * EXIST — the retrofit path, and the one that can legitimately fail.
   *
   * ⛔ **This must never repair data, and never gives up quietly.** Creating a
   * UNIQUE index over a table that already holds duplicates fails, and those
   * duplicates are precisely what a missing constraint admits. Deleting,
   * merging or rewriting any of those rows is a destructive migration and an
   * operator's decision — never a side effect of a driver booting. A plain
   * index cannot fail on data, but it can still fail (a server-side limit, a
   * timeout on a large table). So the only two outcomes here are *the index
   * now exists* and *the index does not exist and somebody was told at
   * `error`*, which is the level AGENTS.md's degradation rule requires: DDL the
   * metadata declares did not run, and from the outside nothing looks wrong —
   * a missing UNIQUE keeps admitting duplicates, a missing access path keeps
   * answering every query by scanning the table. Both surface a release later,
   * the second one as read volume.
   *
   * Reporting a missing UNIQUE is not the whole remedy, and is not meant to be
   * — the operator with duplicates also gets {@link refuseUnbackedConflictTarget}
   * on any `conflictKeys` upsert against the same table, which is a refusal at
   * the moment of use rather than a log line at boot.
   *
   * **Round-trip cost, stated rather than hidden:** `planned` holds only the
   * indexes the database does not already carry — both callers filter by name
   * first — so the steady state issues NO statement here and no round trip. A
   * boot that does have indexes to add pays ONE batch for all of them. The
   * per-statement fallback runs only after that batch has failed, i.e. only on
   * a database where some index really is unbuildable, so the cost of naming
   * the culprit is paid by the deployment that needs the diagnosis, not by
   * every boot. On a transactional libsql `write` batch one failure rolls back
   * its siblings as well; the fallback is also what lands those.
   */
  private async retrofitDeclaredIndexes(planned: PlannedIndex[]): Promise<void> {
    if (planned.length === 0) return;
    try {
      await this.sendBatch(planned.map((index) => index.sql), 'write');
      return;
    } catch {
      // The batch told us SOMETHING failed, not which. Re-issue one at a time
      // so the report names the index an operator has to act on — `IF NOT
      // EXISTS` makes the ones that already succeeded no-ops either way.
    }
    for (const index of planned) {
      try {
        await this.sendStatement(index.sql);
      } catch (e) {
        const cause = e instanceof Error ? e.message : String(e);
        this.durabilitySink?.(
          index.unique
            ? `[RemoteTransport] could not create the declared unique index "${index.name}" on ` +
                `"${index.table}" — ${index.sql}. The constraint is NOT enforced on this table: existing rows ` +
                `already violate it (duplicates this face accepted while the index was absent), or the index is ` +
                `otherwise unbuildable. Nothing looks broken from the outside and duplicates will keep ` +
                `accumulating. Fix by de-duplicating the key's existing values and re-running schema sync — this ` +
                `driver deliberately does NOT rewrite stored rows to force the index through. Until then a ` +
                `conflictKeys upsert on this table is refused rather than crashing. Cause: ${cause}`
            : `[RemoteTransport] could not create the declared index "${index.name}" on "${index.table}" — ` +
                `${index.sql}. Every query this index exists to serve is answered by scanning the whole table ` +
                `instead: nothing looks broken from the outside and results stay correct, but each such read ` +
                `costs a full scan that grows with the table. Fix the cause below and re-run schema sync — the ` +
                `next schema sync retries it, and no row is touched either way. Cause: ${cause}`,
        );
      }
    }
  }

  /**
   * Map ObjectStack field types to SQLite column types for DDL.
   *
   * ## [#12586] These are NOT the same type names the local transport emits,
   * and that is a recorded decision — not an oversight
   *
   * `TursoDriver` is dual-transport. Local/replica mode extends `SqlDriver`
   * and lets knex spell the column (`table.json(name)`, `table.string(name)`,
   * …); remote mode never touches knex and spells its own types here. The two
   * disagree on **every** column:
   *
   * ```text
   *  declared field       local (knex)    remote (this method)
   *  -------------------  --------------  --------------------
   *  { type: 'string' }   varchar(255)    TEXT
   *  { type: 'number' }   float           REAL
   *  { type: 'boolean' }  boolean         INTEGER
   *  { type: 'json' }     json            TEXT
   *  { multiple: true }   json            TEXT
   * ```
   *
   * For every row but the last two the disagreement is **cosmetic**. SQLite
   * derives a column's affinity from substrings of the declared type name, so
   * `varchar(255)` and `TEXT` are both TEXT affinity, `float` and `REAL` are
   * both REAL affinity, and `boolean` and `INTEGER` both store 0/1 as an
   * integer. Measured, not derived: writing the same value through each
   * transport lands it in the same storage class on all of them.
   *
   * ⚠️ **The JSON routes are the exception, and they are the reason this
   * comment exists.** `json` contains none of SQLite's affinity markers
   * (`INT`, `CHAR`/`CLOB`/`TEXT`, `BLOB`, `REAL`/`FLOA`/`DOUB`), so it takes
   * **NUMERIC** affinity and converts number-like input on the way in; the
   * `TEXT` returned below takes TEXT affinity and converts nothing. So the two
   * transports do not merely spell this column differently — they disagree
   * about **what a value becomes on disk**.
   *
   * ### Why it is safe today
   *
   * Both transports round-trip every `VALUE_ROUNDTRIP_CASES` value faithfully
   * (`turso-value-roundtrip-conformance.test.ts`, both halves). They arrive
   * there by different routes: commit 4045b954d made the local `Field.json` codec
   * injective, so the NUMERIC-affinity column is only ever handed an encoded
   * form it has nothing to convert; this transport's own `serializeValue` /
   * `mapRows` reach the same answer over a column where no conversion was
   * available to begin with.
   *
   * ⛔ Safe is not the same as identical. Measured on the shared fixture: a
   * declared `Field.json` holding the native `123` is an INTEGER cell locally
   * and a TEXT cell here, and `find()` answers `123` on both. That is the
   * #11535 class in its quiet phase — two paths agreeing on every visible
   * answer while standing on different ground. PR #12585's ablation is the
   * loud phase: restoring the SQLite `json` branch from before commit 4045b954d broke the two
   * transports by DIFFERENT counts, diverging on `s_0123`, because only the
   * local column had NUMERIC affinity to destroy a bare `'0123'` with.
   *
   * ### ⛔ Before you converge them
   *
   * Making both sides emit one type changes what new columns are physically
   * declared as, and it needs the un-measured *"why did remote choose TEXT?"*
   * answered first — so #12586 ruled it out of scope and recorded the
   * asymmetry instead. `turso-json-column-type-asymmetry.test.ts` pins the
   * pair and goes red if either side moves. When convergence is genuinely
   * taken on, **delete or invert that pin** as part of the change; ⛔ never
   * edit its expectations to match new output.
   */
  private mapFieldTypeToSQL(field: any): string {
    const type = field.type || 'string';
    // [#18408] The multi-value short-circuit — a JSON array stored as text.
    //
    // Was `if (field.multiple)`. Maintainer ruling 2026-09-13 (decision batch
    // #128 item 5, option 1′): there is ONE definition of "is this field
    // multi-valued", `@objectstack/spec`'s `isMultiValueField`, and storage
    // follows it. The raw flag answered `true` on types that predicate calls
    // single-valued, so this transport declared `TEXT` for a `number` /
    // `integer` / `boolean` field carrying the flag while THIS SAME DRIVER's
    // local transport — `SqlDriver`, aligned by #17469 — declared `float` /
    // `boolean` for it: one declaration, two storage classes, chosen by which
    // URL the deployment happens to hold. The flag is redundant rather than
    // decisive on the inherently-multi option types, which the predicate
    // answers `true` for with or without it.
    //
    // Resolved `type` first, so the one predicate and the switch below read the
    // same type — the driver-internal `|| 'string'` default is applied once.
    if (isMultiValueField({ type, multiple: field.multiple === true })) return 'TEXT';

    switch (type) {
      case 'string':
      case 'email':
      case 'url':
      case 'phone':
      case 'password':
      case 'text':
      case 'textarea':
      case 'html':
      case 'markdown':
      case 'lookup':
      case 'auto_number':
        return 'TEXT';
      case 'integer':
      case 'int':
        return 'INTEGER';
      case 'float':
      case 'number':
      case 'currency':
      case 'percent':
      case 'summary':
        return 'REAL';
      case 'boolean':
        return 'INTEGER'; // SQLite: 0/1
      case 'date':
      case 'datetime':
      case 'time':
        return 'TEXT';
      case 'json':
      case 'object':
      case 'array':
      case 'image':
      case 'file':
      case 'avatar':
      case 'location':
        return 'TEXT'; // JSON stored as text
      case 'formula':
        return ''; // Virtual — should not be created
      default:
        return 'TEXT';
    }
  }

  /**
   * Build a SELECT SQL statement from a QueryAST-like object.
   *
   * **The ORDER BY below is rendered, not decided.** `query.orderBy` is already
   * the COMPLETE sort key list by the time it gets here — caller's keys plus
   * whatever the deterministic-paging contract requires
   * (`IDataDriver.find` / objectstack#4363) — because `TursoDriver` resolves it
   * through the inherited `SqlDriver.orderKeysFor` in `toRemoteReadQuery`
   * before handing the query over. Reusing that one method is what stops this
   * driver's two transports from giving the same paged query different ordering
   * guarantees on nothing but a URL (#5653, ADR-0053 D-A1).
   *
   * So: do NOT grow a tie-breaker rule of your own in here. Besides being the
   * second copy the fix was about, this method cannot see the distinction the
   * rule turns on — {@link findOne} spells an id lookup as
   * `find(object, { ...query, limit: 1 })`, which by this point is
   * indistinguishable from page one of a walk with page size 1, and the two
   * want opposite clauses (see `toRemoteReadQuery`). An empty or absent
   * `orderBy` is likewise an ANSWER — #4363's carve-out for an unpaged
   * unordered read — and emitting no ORDER BY for it is correct.
   */
  private buildSelectSQL(
    object: string,
    query: any,
    table: string,
    scope?: RemoteTenantScope,
  ): { sql: string; args: any[] } {
    const fields = query.fields && Array.isArray(query.fields) && query.fields.length > 0
      ? query.fields.map((f: string) => quoteSqliteIdentifier(this.mapSortField(f))).join(', ')
      : '*';

    let sql = `SELECT ${fields} FROM ${this.tableSql(table)}`;
    const allArgs: any[] = [];

    // WHERE — the caller's filter and, on a scoped call, the tenant scope.
    const { whereClauses, args: whereArgs } = this.scopedWhereSQL(object, query.where, scope);
    if (whereClauses) {
      sql += ` WHERE ${whereClauses}`;
      allArgs.push(...whereArgs);
    }

    // ORDER BY
    if (query.orderBy && Array.isArray(query.orderBy)) {
      const optionOrder = (query as Record<symbol, unknown>)[OPTION_ORDER_DIRECTIVE] as ReadonlyMap<string, readonly string[]> | undefined;
      const orderParts = query.orderBy
        .filter((item: any) => item.field)
        .map((item: any) => {
          const column = quoteSqliteIdentifier(this.mapSortField(item.field));
          // One of the two directions `SortNodeSchema` declares.
          const direction = String(item.order).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
          const codes = optionOrder?.get(item.field);
          if (codes === undefined) return `${column} ${direction}`;
          // Always ascending: `desc` reverses the listed positions, so an
          // unlisted value, then NULL, stay last. The column is the next key.
          const last = codes.length - 1;
          const arms = codes.map((_, i) => `WHEN ? THEN ${direction === 'DESC' ? last - i : i}`).join(' ');
          allArgs.push(...codes);
          return `CASE ${column} ${arms} ELSE CASE WHEN ${column} IS NULL THEN ${last + 2} ELSE ${last + 1} END END, ${column} ${direction}`;
        });
      if (orderParts.length > 0) {
        sql += ` ORDER BY ${orderParts.join(', ')}`;
      }
    }

    // PAGINATION
    //
    // SQLite's grammar is `LIMIT expr [OFFSET expr]` — an OFFSET cannot stand
    // alone. This compiler emitted the two clauses independently, so
    // `find(obj, { offset: N })` with no `limit` assembled `... OFFSET ?` and
    // the server answered `near "OFFSET": syntax error` — for EVERY N, not a
    // boundary value. The local transport never had it: knex synthesises the
    // no-limit sentinel, compiling `.offset(3)` to `limit ? offset ?` bound
    // `[-1, 3]` (measured). So this is the same statement knex would have
    // built, and the two transports now answer a bare offset the same way
    // instead of one working and one throwing (#6577, surfaced by the
    // `PAGINATION_ZERO_LIMIT_CASES` control that reads with an offset alone).
    //
    // `-1` is SQLite's documented "no limit", not a magic number: a negative
    // LIMIT means unbounded, which is exactly what "the caller gave no limit"
    // has to compile to once the clause is mandatory.
    if (query.limit !== undefined) {
      sql += ` LIMIT ?`;
      allArgs.push(query.limit);
    } else if (query.offset !== undefined) {
      sql += ` LIMIT ?`;
      allArgs.push(-1);
    }
    if (query.offset !== undefined) {
      sql += ` OFFSET ?`;
      allArgs.push(query.offset);
    }

    return { sql, args: allArgs };
  }

  /**
   * The SQL to put on the LEFT of a comparison for `key`.
   *
   * `column` — the raw quoted identifier — stays the answer for predicates
   * whose result cannot depend on the stored FORM (`IS NULL`) or which are
   * asked about the raw text the user typed against (`LIKE`), matching which
   * predicates SqlDriver leaves on the plain column locally. Everything that
   * compares a VALUE goes through the driver's rule.
   */
  private comparisonColumn(object: string, key: string, column: string): string {
    return this.filterColumnSql ? this.filterColumnSql(object, key, column) : column;
  }

  /**
   * Build WHERE clause from MongoDB-style filter object.
   *
   * `object` is threaded through (and into every `$and`/`$or`/`$not` sub-filter)
   * because the storage form of a column is a property of the OBJECT's field
   * metadata — the transport cannot ask the driver about a column without
   * saying which object it belongs to.
   *
   * **Invariant (#1073): an empty `whereClauses` means the filter is vacuously
   * TRUE — never "something was dropped".** That is what makes the identity
   * elements in the `$and`/`$or`/`$not` branches below safe to apply: they read
   * `''` from a sub-filter as "this branch imposes no constraint" (and `$not`
   * inverts it to FALSE), so every OTHER way of compiling to nothing has to be
   * impossible. It is, by enumeration:
   * the operator-map branch throws when its map yields zero clauses (#1071),
   * the comparand gate throws on a value it cannot bind (#1058), an unknown
   * operator throws (#1004), a sub-filter that is not a filter NODE is refused
   * by {@link buildSubFilterSQL} rather than compiled to `''`, and — since
   * #1075 — a TOP-LEVEL filter that is not a filter node is refused by the same
   * test before the loop runs. The only remaining sources of `''` are
   * genuinely-empty inputs (`{}`, `$and: []`, an `$or` with a TRUE disjunct) —
   * all of which ARE TRUE.
   *
   * Since #5769 that list is also *reachable-from* correct: an `$or` whose TRUE
   * disjunct absorbed the group used to be the one way a MALFORMED sibling
   * could still produce `''`, because its compiled clauses were discarded along
   * with the branch. The node gate at the top of the loop below refuses the
   * sibling on the way in, so `''` now means TRUE **and** every key of every
   * node was one this transport compiles.
   *
   * `path` names this node's position for a refusal message — `where` at the
   * top, `where.$or[0]` inside a disjunct. It is read by the #5769 gate ONLY;
   * every refusal that predates it keeps its own wording and its own way of
   * naming a location, so threading this parameter changes no existing message.
   */
  /**
   * [#21226] The caller's `WHERE`, compiled by {@link buildWhereSQL}, AND the
   * tenant scope the driver handed over. With no scope the answer is
   * {@link buildWhereSQL}'s own, so an unscoped statement is byte-identical to
   * the one this transport sent before. With one, both sides are
   * parenthesized: a top-level `OR` in the caller's filter must not escape the
   * scope. An empty caller filter is vacuously TRUE (#1073), so the scope
   * stands alone.
   */
  private scopedWhereSQL(
    object: string,
    filters: unknown,
    scope: RemoteTenantScope | undefined,
  ): { whereClauses: string; args: any[] } {
    const compiled = this.buildWhereSQL(object, filters);
    if (!scope) return compiled;
    if (!compiled.whereClauses) return { whereClauses: `(${scope.sql})`, args: [...scope.args] };
    return {
      whereClauses: `(${compiled.whereClauses}) AND (${scope.sql})`,
      args: [...compiled.args, ...scope.args],
    };
  }

  /**
   * [ADR-0139 D3] `SELECT "id" FROM P_TABLE WHERE SCOPE AND TENANT` for a
   * resolved semi-join — the local face's `SqlDriver.readableIdsSubquery`,
   * compiled by this transport's own compiler. The scope is compiled against
   * the PARENT object as a `where` of its own (its refusals resolve against
   * the scope's own marks, `'policy'` as the engine composed it); the tenant
   * wall is the fragment the driver handed over. It binds the scope's and the
   * wall's own values only — no per-id parameter.
   */
  private readableIdsSubquerySQL(join: RemoteReadableIdsSemiJoin): { sql: string; args: any[] } {
    const parts: string[] = [];
    const args: any[] = [];
    const scope = this.buildWhereSQL(join.object, join.scope);
    if (scope.whereClauses) {
      parts.push(`(${scope.whereClauses})`);
      args.push(...scope.args);
    }
    if (join.tenant) {
      parts.push(`(${join.tenant.sql})`);
      args.push(...join.tenant.args);
    }
    const where = parts.length > 0 ? ` WHERE ${parts.join(' AND ')}` : '';
    return { sql: `SELECT "id" FROM ${this.tableSql(join.table)}${where}`, args };
  }

  /**
   * [ADR-0155 D2, D4] The fixed inner read a fixed-read leaf compiles to — the
   * local face's `SqlDriver#fixedReadLeafSubquery`, compiled by this
   * transport's compiler from the same predicates (`fixedInnerReadPredicates`):
   *
   * `SELECT "record_id" FROM "sys_record_share" WHERE "object_name" = ? AND
   * "recipient_type" = ? AND "recipient_id" = ? [AND "access_level" IN (?, …)]
   * AND "record_id" IS NOT NULL AND "record_id" <> ?`
   *
   * Every value bound. ⛔ No tenant scope (ADR-0155 ① ruled A): the driver
   * hands over none for it, and the outer statement's scope is ANDed on by
   * the door as on every statement. No cap, no ordering, no correlation.
   */
  private fixedInnerReadSQL(leaf: FixedReadLeaf): { sql: string; args: unknown[] } {
    const read = fixedInnerReadPredicates(leaf, { emptyStringIsNull: false });
    const column = this.aliasIdentifierSql(read.column);
    const parts: string[] = [];
    const args: unknown[] = [];
    for (const [name, value] of read.equals) {
      parts.push(`${this.aliasIdentifierSql(name)} = ?`);
      args.push(value);
    }
    for (const [name, values] of read.memberOf) {
      parts.push(`${this.aliasIdentifierSql(name)} IN (${values.map(() => '?').join(', ')})`);
      args.push(...values);
    }
    parts.push(`${column} IS NOT NULL`);
    if (read.notEmpty) {
      parts.push(`${column} <> ?`);
      args.push('');
    }
    return { sql: `SELECT ${column} FROM ${this.tableSql(read.table)} WHERE ${parts.join(' AND ')}`, args };
  }

  private buildWhereSQL(
    object: string,
    filters: any,
    path = 'where',
  ): { whereClauses: string; args: any[] } {
    // [#8220] Resolve a redacted refusal's provenance at the OUTERMOST frame
    // only — `path === 'where'` is true exactly for the external call sites
    // (`compileDistinct`, and `scopedWhereSQL` for every other door, #21226),
    // and the root they hand over is the caller's own filter, the tree the
    // read-scope merge boundaries marked; the tenant scope is ANDed on after. Recursive frames rethrow untouched so one refusal is
    // resolved once, against the whole tree. Fail-closed like the SqlDriver
    // seam: 'author' swaps in the full text; 'policy', unmarked, unreachable
    // and ambiguous all keep the redaction.
    if (path === 'where') {
      // [ADR-0139 D3] An UNCOMPOSED `ReadableIds` leaf anywhere, or a composed
      // one outside a `$in` comparand, is refused before anything compiles:
      // INTERNAL_ERROR / 500, ⛔ never evaluated as "no restriction".
      // `TursoDriver` asks the same walk first, and logs; a resolved
      // semi-join is not a leaf, so this answers `null` for every tree it hands over.
      const misplaced = findMisplacedReadableIds(filters, true);
      if (misplaced) throw readableIdsDriverRefusal('driver-turso', misplaced);
      // [ADR-0155 D1, D4] Likewise a fixed-read leaf anywhere but as a field's
      // `$in` comparand. A resolved semi-join's scope is a node like a composed
      // leaf's; `TursoDriver` asks the same walk first, and logs.
      const misplacedLeaf = findMisplacedFixedReadLeaf(filters, path, (value) =>
        isRemoteReadableIdsSemiJoin(value) ? value : null);
      if (misplacedLeaf) throw fixedReadLeafRefusal('driver-turso', misplacedFixedReadLeafMessage(misplacedLeaf));
      try {
        return this.compileWhereSQL(object, filters, path);
      } catch (err) {
        throw this.resolveWithheldFilterRefusal(err, filters);
      }
    }
    return this.compileWhereSQL(object, filters, path);
  }

  /**
   * [#8220] The SqlDriver seam's remote twin: what a redacted refusal may say.
   * `'author'` — positively marked by a merge boundary, resolved against this
   * query's own `where` root — gets the full author-facing text back, same
   * identity (`INVALID_FILTER` / 400). Everything else (policy, unmarked,
   * ambiguous, no subtree carried) keeps the redaction; the mark is permission
   * to reveal, never a requirement to prove secrecy.
   */
  private resolveWithheldFilterRefusal(err: unknown, rootFilter: unknown): unknown {
    if (err === null || (typeof err !== 'object' && typeof err !== 'function')) return err;
    const carrier = err as Record<symbol, unknown>;
    if (typeof carrier[WITHHELD_FILTER_DIAGNOSTIC] !== 'string') return err;
    const subtree = carrier[WITHHELD_FILTER_SUBTREE];
    const provenance =
      subtree === undefined ? null : resolveFilterSubtreeProvenance(rootFilter, subtree);
    if (provenance !== 'author') return err;
    const authorText = carrier[WITHHELD_FILTER_AUTHOR_TEXT];
    return invalidFilterError(
      typeof authorText === 'string' ? authorText : (carrier[WITHHELD_FILTER_DIAGNOSTIC] as string),
    );
  }

  private compileWhereSQL(
    object: string,
    filters: any,
    path: string,
  ): { whereClauses: string; args: any[] } {
    // "No filter" is spelled by ABSENCE, and that is the only spelling. All
    // five call sites hand this method `query?.where` (`query.where` in
    // `buildSelectSQL`), so a caller that supplied no filter arrives as
    // `undefined`; `null` is accepted as its equivalent because that is what a
    // JSON round-trip of an absent key produces.
    if (filters === null || filters === undefined) {
      return { whereClauses: '', args: [] };
    }

    // Everything else must be a filter NODE (#1075). This test used to be a
    // `typeof filters === 'object' && !Array.isArray(filters)` guard around the
    // loop below, so any OTHER shape fell straight through it to the `return`
    // at the bottom and compiled to NO WHERE CLAUSE — the caller asked to
    // filter and silently received the unfiltered table. Measured on the
    // shipped build: `[['stage','=','won']]`, `'stage'`, `42` and `[]` each
    // produced `SELECT * FROM "deal"` with no args, and the same emptiness on
    // `deleteMany`/`updateMany` is a whole-table write.
    //
    // The bare AST array is the shape that actually arrives: `isFilterAST()`
    // refuses an operator outside `VALID_AST_OPERATORS` (8 of the canonical
    // view operators are in that position — `before`, `after`, `equals`, …), so
    // `parseFilterAST()` never converts it and the raw array is assigned to
    // `where` (framework's `sql-driver-filter-no-silent-drop`, #3948).
    //
    // Refused rather than compiled: the spec declares `where` as an OBJECT
    // (`QueryASTSchema.where: FilterConditionSchema`, itself
    // `z.record(z.string(), z.unknown()).and(…)`), so the array dialect is not
    // this transport's language, and growing a second implementation of it here
    // is exactly the divergence ADR-0053 D-A1 forbids. `driver-sql` still
    // compiles its legacy INFIX array form; on this transport that form now
    // says so out loud instead of answering a different question.
    if (!isFilterNode(filters)) {
      // [#20039] `filters` IS the `where` root, so its own mark is its verdict.
      throw this.uncompilableWhere(object, filters);
    }

    // `{}` — the one empty that is legal. It means "no filter at all", the
    // vacuous-TRUE control of #1073/#1074, and it keeps its early return.
    // Reaching it only AFTER the node test is what stops the accidental
    // empties from borrowing its meaning: `Object.keys()` is also `[]` for
    // `new Date()`, `new Uint8Array([])` and `[]` itself, each of which used to
    // return here as "no filter" (the #1066 mistake, one level up).
    if (Object.keys(filters).length === 0) {
      return { whereClauses: '', args: [] };
    }

    // [#6050] Refuse every `undefined` comparand in the WHOLE subtree, before a
    // single clause is emitted, in `driver-sql`'s words.
    //
    // The pre-walk is what makes the gate hold at every depth — `{ $not: { d:
    // undefined } }` included — with ONE sentence: `undefinedComparand` below
    // is `driver-sql`'s refusal behind this file's prefix, so a caller reads
    // the same refusal from both faces of `TursoDriver` (#6050's ruling,
    // pinned by `turso-local-remote-null-parity.test.ts`). It is the same
    // discipline `driver-sql` applies with `reduceFilterNode`.
    //
    // [ADR-0053 D-D1 item 5, as amended — #20822] Kept, with `driver-sql`'s
    // copy. A caller that passes no seam is refused here; without it this
    // transport would still refuse (`serializeComparand` binds no `undefined`)
    // but in another sentence, splitting the two faces' wording, and
    // `driver-sql`'s copy cannot go because its emitter would ANSWER some of
    // these positions (the LIKE family binds `String(undefined)`).
    //
    // Idempotent by construction: `$and`/`$or`/`$not` re-enter this method
    // through `buildSubFilterSQL`, so a nested node is walked more than once and
    // answers the same both times. Cheap, and cheaper than a second gate.
    this.assertDefinedComparands(object, filters, path);

    const clauses: string[] = [];
    const args: any[] = [];

    for (const [key, value] of Object.entries(filters)) {
      // [#5769] Declared = enforced, in the NODE position.
      //
      // Everything `$`-prefixed here that is not one of the three declared
      // combinators fell through to the FIELD arms below and was compiled as a
      // COLUMN of that name — the #1051/#1076 diagnostic detour, one level up
      // from where `$not` used to land. Measured on `origin/main` against three
      // rows, with a capturing client:
      //
      //   { $eq: 'won' }                 → SELECT … WHERE "$eq" = ?          → []
      //   { $where: 'return true' }      → SELECT … WHERE "$where" = ?       → []
      //   { $or: [{}, { $where: 'x' }] } → SELECT … (no WHERE at all)        → every row
      //
      // The first two are the silent empty set: SQLite's backwards-compatible
      // rule degrades a double-quoted name that resolves to no column into a
      // STRING LITERAL, so the statement compiles, runs and matches nothing,
      // which is not distinguishable from "no rows matched". Where a build
      // disables that rule (`SQLITE_DQS=0`), the statement fails with
      // `no such column` instead, and `find()`'s backstop now refuses it, as
      // the local face does (`INVALID_FILTER` / 400, see #20424). It used to
      // swallow that error into `[]` too: a second road to the same answer.
      //
      // The third is the expensive direction, and it needs no dialect quirk at
      // all: a `{}` disjunct absorbs its `$or` to TRUE, the compiled clauses are
      // discarded with it, and the statement loses its WHERE entirely. On
      // `deleteMany`/`updateMany` that is the whole table — measured, all three
      // rows updated by a filter naming none of them.
      //
      // `SqlDriver` refuses the same shape on its validation walk
      // (`reduceFilterKey`, objectstack#5348 / PR #5368), which Turso's LOCAL
      // transport inherits. This transport was the one remaining face, and the
      // fork ran the wrong way: strict locally, silent remotely, for one filter
      // whose only difference was the `url` it was sent to.
      //
      // Placed inline in this loop rather than on a separate validation walk —
      // the opposite of `SqlDriver`'s placement, for a reason particular to
      // this compiler. `SqlDriver`'s emitter is skipped wholesale by a boolean
      // identity, so an emitter-side gate there would be conditional on a
      // node's SIBLINGS. This one is not: the `$and` and `$or` branches below
      // compile EVERY element before applying their identity rule (the third
      // measurement above is that fact — `{ $where: 'x' }` was compiled, then
      // its clause thrown away), so this loop already visits every node of the
      // tree, `$or`'s TRUE-absorbing branch included. The pinning cases for
      // exactly that are in `remote-transport-node-operator-refusal.test.ts`.
      if (key.startsWith('$')) {
        if (!NODE_COMBINATORS.has(key)) {
          // [#20039] `filters` — the node CARRYING the key — decides.
          throw this.undeclaredCombinator(object, key, `${path}.${key}`, filters);
        }
        // The three declared names still have to carry the shape they are
        // declared with. `{ $and: 'x' }` fell through the `Array.isArray` tests
        // below into the very same field arm — `WHERE "$and" = ?` — so leaving
        // it out would put a hole in this gate at precisely the three keys the
        // gate is defined by. `$not` takes a single operand rather than a list
        // and is refused by shape one level down, in `buildSubFilterSQL`.
        if ((key === '$and' || key === '$or') && !Array.isArray(value)) {
          throw this.nonListCombinator(object, key, value, `${path}.${key}`, filters);
        }
      }
      if (key === '$and' && Array.isArray(value)) {
        const subClauses: string[] = [];
        const subArgs: any[] = [];
        for (const [index, sub] of value.entries()) {
          const { whereClauses: sc, args: sa } = this.buildSubFilterSQL(object, key, index, sub, path, value);
          // A TRUE conjunct is AND's identity element: `x AND TRUE ≡ x`, so
          // dropping it loses nothing. This is the ONE direction the old
          // "skip whatever compiled to nothing" rule happened to get right.
          if (!sc) continue;
          subClauses.push(`(${sc})`);
          subArgs.push(...sa);
        }
        if (subClauses.length > 0) {
          // [cloud#3485] Balanced halves above FLAT_GROUP_MAX_MEMBERS members,
          // byte-identical flat at or below it; members keep their order, so
          // `subArgs` still line up with the placeholders.
          clauses.push(`(${joinBalancedGroup(subClauses, ' AND ')})`);
          args.push(...subArgs);
        }
        // Every conjunct TRUE (`$and: []`, `$and: [{}]`) → the conjunction is
        // TRUE → emit no clause, which is exactly how TRUE is spelled in a
        // list of AND-ed clauses.
      } else if (key === '$or' && Array.isArray(value)) {
        const subClauses: string[] = [];
        const subArgs: any[] = [];
        // `TRUE OR x ≡ TRUE`: one vacuous disjunct absorbs the disjunction,
        // whatever its siblings say. Tracked rather than folded into
        // `subClauses.length` because "no disjuncts at all" is the OPPOSITE
        // truth value — which is the asymmetry #1073 is about.
        let hasTrueDisjunct = false;
        for (const [index, sub] of value.entries()) {
          const { whereClauses: sc, args: sa } = this.buildSubFilterSQL(object, key, index, sub, path, value);
          if (!sc) {
            hasTrueDisjunct = true;
            continue;
          }
          subClauses.push(`(${sc})`);
          subArgs.push(...sa);
        }
        if (hasTrueDisjunct) {
          // The whole disjunction is TRUE → no clause, and deliberately no
          // args either: `subArgs` belong to clauses that are not emitted, and
          // a bind list that outruns its `?`s is a different bug again.
        } else if (subClauses.length === 0) {
          // The empty disjunction. Boolean OR's identity is FALSE, so `$or:
          // []` matches ZERO rows — it does NOT mean "no filter". Compiling it
          // away (the old behaviour) turned a query that selects nothing into
          // a full table scan, and on `deleteMany`/`updateMany` into a
          // whole-table write.
          clauses.push(SQL_FALSE);
        } else {
          // [cloud#3485] Balanced halves above FLAT_GROUP_MAX_MEMBERS members,
          // byte-identical flat at or below it. The parent-record read gates
          // (sys_comment, sys_attachment) OR one `ReadableIds` branch per
          // registered parent object: joined flat, that chain was one level
          // per parent, and a hosted environment with an app installed passed
          // the server's limit of 100 on every read of those objects. Members
          // keep their order, so `subArgs` still line up with the placeholders.
          clauses.push(`(${joinBalancedGroup(subClauses, ' OR ')})`);
          args.push(...subArgs);
        }
      } else if (key === '$not') {
        // The third logical operator the spec declares (#1076). `$not` was
        // missing here while `$and`/`$or` were handled, so it fell through to
        // the FIELD path and was read as a column literally named `$not`:
        // `{ $not: { $eq: 'won' } }` compiled to `WHERE "$not" = ?` (SQLite:
        // `no such column`), `{ $not: null }` to `WHERE "$not" IS NULL`, and
        // `{ $not: { stage: 'won' } }` threw an error naming `$not` as a
        // FIELD — sending the reader to `describe_object` to look for a
        // column that cannot exist, the #1051 diagnostic detour.
        //
        // It is not an exotic shape: `SqlDriver.applyFilterCondition` compiles
        // it with `whereNot` (framework#2704), `driver-memory` and
        // `matchesFilterCondition` both evaluate it, and CEL `!expr` in a
        // permission / RLS read scope lowers to `{ $not: {…} }`
        // (`formula/src/cel-to-filter.ts`). Without this branch the SAME scope
        // answered correctly on a local SqlDriver and failed on Turso remote.
        //
        // Deliberately NOT guarded by a value-shape test (`&& isFilterNode`):
        // a guard would send `$not: null` / `$not: 'won'` back down the field
        // path, i.e. straight back into the bug. Every `$not` is compiled
        // here, and a value that is not a filter node is refused BY NAME.
        //
        // [#5146 → #5903] NULL semantics are NO LONGER "SQL's, whatever they
        // are". This comment used to argue the opposite — `NOT ("stage" = ?)`
        // is UNKNOWN for a NULL `stage`, so that row was dropped, and remote was
        // "pinned to the family it belongs to" so local and remote SQL agreed.
        // That premise expired the day PR #5296 landed #5146 on
        // `SqlDriver.applyFilterCondition`: LOCAL mode inherits that fix
        // (`TursoDriver extends SqlDriver`), this independent compiler inherited
        // none of it, and the two faces of ONE driver started answering one
        // filter by connection mode. #5146 ruled the JS backends' two-valued
        // answer canonical — "the column has no value" does NOT satisfy the
        // negated condition, so the row IS returned.
        //
        // [ADR-0053 D-D1 items 5 and 9, as amended — #20822] That ruling is
        // applied ONCE, by the shared lowering (`lowerFilterCondition`,
        // `@objectstack/spec/data`, its rule 3) at the seams: it totalises every
        // leaf of a `$not` operand before any face compiles it, so every seamed
        // read hands this branch an operand that is TRUE or FALSE for every row
        // and `NOT (…)` is its exact complement. The rewrite this transport
        // carried (`nullSafeNegationOperand` and its polarity tables, the third
        // hand copy of the ruling) is deleted, and `driver-sql`'s with it, so
        // the two faces still answer alike: a caller that passes no seam gets
        // the three-valued `NOT` it wrote, on both. A non-node operand still
        // reaches `buildSubFilterSQL` exactly as the caller wrote it, so the
        // refusal keeps naming the shape that was sent (the branch above has no
        // `isFilterNode` guard for precisely that reason).
        const operand = value;
        const { whereClauses: sc, args: sa } = this.buildSubFilterSQL(object, key, null, operand, path, filters);
        if (sc) {
          clauses.push(`NOT (${sc})`);
          args.push(...sa);
        } else {
          // The inner filter imposes no constraint — it is vacuously TRUE
          // (`$not: {}`, `$not: { $and: [] }`), and `NOT TRUE` is FALSE. The
          // #1073 invariant above is what licenses reading `''` that way: it
          // can ONLY mean TRUE, never "something was dropped". Emitting no
          // clause here would say TRUE — the exact inversion of the answer.
          clauses.push(SQL_FALSE);
        }
      } else if (isOperatorMap(value)) {
        // Field-level operators: { age: { $gt: 18 } }
        const column = quoteSqliteIdentifier(this.mapSortField(key));
        const field = this.comparisonColumn(object, key, column);
        // How many clauses this field's map is required to produce (#1066):
        // a comparand that compiles to NOTHING is the same failure family as
        // #1004/#1058 approached from a third direction, and the loudest of
        // the three — the predicate does not match zero rows, it DISAPPEARS,
        // widening the statement to every row in the table.
        const clausesBefore = clauses.length;
        for (const [op, opValue] of Object.entries(value as Record<string, any>)) {
          // [#21178] The column-type gate, on the operator AS WRITTEN and ahead
          // of every arm — `SqlDriver.assertOperatorAppliesToColumn`'s position
          // on the local face. A JSON column holds the serialization
          // `["u1","u2"]`, so every operator in the shared set compares or
          // matches THAT text: measured on this transport before the gate,
          // `$nin` and `$ne` returned the rows holding the excluded member
          // (fail-open), `$eq` / `$in` returned none, `$lt` / `$lte` answered
          // lexicographically over the serialization, and `$startsWith: '['`
          // matched every row — while the local face refused each with
          // `INVALID_FILTER` / 400. The arms below never see such an operator
          // on such a column.
          const jsonClass = JSON_COLUMN_INCOMPATIBLE_OPERATORS.has(op)
            ? this.jsonColumnFieldClass(object, key)
            : undefined;
          if (jsonClass !== undefined) {
            // [#8220] `value` — this field's operator map — is the node the
            // entry seam resolves the refusal's provenance against, as the
            // local face hands its gate the same map.
            throw this.jsonColumnOperator(key, op, false, jsonClass, value);
          }
          // [#43784] A key text the column would round is refused, never compared.
          this.assertKeyText(object, key, op, opValue, refusalNode(opValue, value));
          switch (op) {
            case '$eq':
              // [#6050] `=== null` only. `undefined` used to share this arm and
              // compile to `IS NULL`, which is the silent half of the
              // local/remote fork this issue closes; it is refused by
              // {@link RemoteTransport.assertDefinedComparands} before the loop
              // starts, so the arm now spells exactly the comparand it serves.
              if (opValue === null) {
                clauses.push(`${column} IS NULL`);
              } else {
                const bind = this.serializeComparand(object, key, op, opValue);
                clauses.push(`${field} = ?`);
                args.push(bind);
              }
              break;
            case '$ne':
              // [#6050] `=== null` only, the mirror of the `$eq` arm above and
              // the exact spelling `driver-sql`'s `$ne` emitter now carries —
              // the two compilers of one driver agree on the value set, which
              // is what #5298's invariant asks of a deliberate copy.
              if (opValue === null) {
                // [#5298] UNCHANGED, and deliberately: `IS NOT NULL` is already
                // TOTAL, and both sides of the ruling agree a row with no value
                // does NOT have "any value". Polarity follows the COMPARAND, not
                // the operator's name — only the value COMPARISON below becomes
                // NULL-safe.
                clauses.push(`${column} IS NOT NULL`);
              } else {
                const bind = this.serializeComparand(object, key, op, opValue);
                clauses.push(this.nullSafeNegative(column, `${field} <> ?`));
                args.push(bind);
              }
              break;
            case '$gt':
            case '$gte':
            case '$lt':
            case '$lte': {
              const bind = this.serializeComparand(object, key, op, opValue);
              clauses.push(`${field} ${RANGE_SQL_OPERATOR[op]} ?`);
              args.push(bind);
              break;
            }
            // `$in` / `$nin` take the one comparand form that IS a container:
            // the array is the operator's own shape, and each ELEMENT is a
            // comparand in its own right — so the element is what must be
            // bindable. An element that is not (`$in: [{ $field: 'x' }]`)
            // degrades exactly like a scalar operator's object comparand did,
            // just one row of the IN list at a time.
            case '$in': {
              // [ADR-0139 D3] The semi-join, ahead of the list arm (an object
              // is no list). A composed leaf `TursoDriver` did not resolve —
              // this class driven standalone — is refused: only the driver
              // knows the parent's table and wall.
              if (isRemoteReadableIdsSemiJoin(opValue)) {
                const sub = this.readableIdsSubquerySQL(opValue);
                clauses.push(`${column} IN (${sub.sql})`);
                args.push(...sub.args);
                break;
              }
              // [ADR-0155 D2, D4] A fixed-read leaf, in the list's own position.
              if (isFixedReadLeaf(opValue)) {
                const sub = this.fixedInnerReadSQL(opValue);
                clauses.push(`${column} IN (${sub.sql})`);
                args.push(...sub.args);
                break;
              }
              if (isComposedReadableIds(opValue)) {
                throw readableIdsDriverRefusal(
                  'driver-turso',
                  { at: `${path}.${key}.$in`, object: opValue.object, kind: 'unsupported' },
                  'the remote transport compiles it only as TursoDriver resolved it, with the parent\'s table '
                    + 'and tenant wall; drive the read through TursoDriver',
                );
              }
              const inVals = opValue as any[];
              const binds = inVals.map((v: any, i: number) =>
                this.serializeComparand(object, key, `${op}[${i}]`, v),
              );
              clauses.push(`${field} IN (${binds.map(() => '?').join(', ')})`);
              args.push(...binds);
              break;
            }
            case '$nin': {
              const ninVals = opValue as any[];
              const binds = ninVals.map((v: any, i: number) =>
                this.serializeComparand(object, key, `${op}[${i}]`, v),
              );
              // [#5298] NULL-safe: "not among this list" holds vacuously for a
              // value that is not there, which is what every JS backend answers.
              clauses.push(
                this.nullSafeNegative(column, `${field} NOT IN (${binds.map(() => '?').join(', ')})`),
              );
              args.push(...binds);
              break;
            }
            // ── Text predicates ──────────────────────────────────────────
            // All five are asked about the raw stored text, not about an
            // instant, so they stay on the plain `column` — which is what
            // SqlDriver does with the LIKE family locally.
            //
            // Their comparand goes through the same gate (#1058) before
            // `pushLike` stringifies it: `String({ $field: 'x' })` is
            // `'[object Object]'`, so an uncompilable value here produced the
            // same valid-SQL-matching-nothing as the scalar operators did —
            // and refusing it in one family while tolerating it in the other
            // would leave the failure mode alive at a different spelling.
            //
            // [#14079] Each arm asks {@link pushTextOverNonTextColumn} AFTER its
            // own comparand gate and BEFORE its emitter: a comparand the
            // contract refuses is still refused, and a column whose stored
            // value is never text gets the contract's constant instead of a
            // `GLOB` over the number's storage-class spelling.
            case '$contains': {
              const bind = this.serializeComparand(object, key, op, opValue);
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              // [#21178] The MEMBERSHIP reading on a JSON column, ahead of the
              // substring emitter every scalar string column keeps.
              if (this.pushJsonMembership(clauses, args, object, key, column, opValue, false)) break;
              this.pushLike(clauses, args, column, bind, 'contains');
              break;
            }
            // [#5702] `$icontains` — the case-insensitive twin, and what
            // `RETIRED_FILTER_OPERATORS` prescribes in place of `$regex`. Same
            // `pushLike`, so the escape rule cannot fork between the two; the
            // fold is applied to BOTH operands (see {@link pushLike}).
            case '$icontains': {
              // The digits `$search` looks for on a `phone` field, by the same
              // core table the local face compiles them with.
              if (isPhoneDigits(opValue)) {
                if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
                clauses.push(phoneDigitsMatchSql('sqlite', opValue, {
                  column: () => column,
                  value: (v) => { args.push(v); return '?'; },
                }));
                break;
              }
              if (typeof opValue !== 'string' || opValue === '') {
                // [#20039] The comparand when it is an object, else the operator map.
                throw this.icontainsComparand(object, key, opValue, refusalNode(opValue, value));
              }
              const bind = this.serializeComparand(object, key, op, opValue);
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              this.pushLike(clauses, args, column, bind, 'contains', false, false, true);
              break;
            }
            case '$notContains': {
              // [#5298] NULL-safe: `NOT LIKE` is UNKNOWN for a NULL column, and
              // "does not contain" is true of a value that is not there. The
              // guard is applied INSIDE `pushLike` so the LIKE family keeps its
              // single emission point.
              const bind = this.serializeComparand(object, key, op, opValue);
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              // [#21178] The exact complement of `$contains`' membership arm,
              // on the same population and the same construct, NULL-safe.
              if (this.pushJsonMembership(clauses, args, object, key, column, opValue, true)) break;
              this.pushLike(clauses, args, column, bind, 'contains', true, true);
              break;
            }
            case '$startsWith': {
              const bind = this.serializeComparand(object, key, op, opValue);
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              this.pushLike(clauses, args, column, bind, 'starts');
              break;
            }
            case '$endsWith': {
              const bind = this.serializeComparand(object, key, op, opValue);
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              this.pushLike(clauses, args, column, bind, 'ends');
              break;
            }
            // [#7536] `$like` / `$ilike` — the caller's OWN pattern, matched
            // against the whole value. Deliberately NOT `pushLike`: that method
            // escapes the comparand and wraps it in a shape's wildcards, which
            // is the rewrite these two operators exist to avoid. They go through
            // {@link RemoteTransport.pushLikePattern} instead, which shares the
            // spec's LIKE→GLOB translation with the local twin so both
            // transports answer one pattern language.
            case '$like':
            case '$ilike': {
              if (typeof opValue !== 'string') {
                throw this.likePatternComparand(object, key, op, opValue, refusalNode(opValue, value));
              }
              if (hasDanglingLikeEscape(opValue)) {
                throw this.danglingLikeEscape(object, key, op, opValue, value);
              }
              // [#20041] GLOB reads the pattern only up to its first U+0000.
              if (hasNulInLikePattern(opValue)) {
                throw this.nulLikePattern(object, key, op, opValue, value);
              }
              if (this.pushTextOverNonTextColumn(clauses, object, key, op)) break;
              this.pushLikePattern(clauses, args, column, opValue, op === '$ilike');
              break;
            }
            // ── Existence ────────────────────────────────────────────────
            // `{ $null: true }` → IS NULL, `{ $null: false }` → IS NOT NULL;
            // `$exists` is its inverse. Both compare the presence of a value,
            // which no storage form can change, so both read the plain column
            // (same reasoning as the `$eq: null` arm above).
            case '$null':
              // A THIRD value is not a third answer (#1116). The emitter below
              // asks `opValue === false`, so every non-boolean — `'yes'`, `1`,
              // `0`, `null`, `undefined`, `{}` and the string `'false'` — fell
              // to the `NULL` side and compiled to `IS NULL`. Refused instead,
              // per objectstack#5347 / #5368; see
              // {@link nonBooleanNullComparand} for why.
              if (typeof opValue !== 'boolean') {
                throw this.nonBooleanNullComparand(object, key, opValue, value);
              }
              // Written as a TOTAL choice over the two booleans rather than as
              // `=== false ? … : …`. The two spell the same thing only while
              // the guard above holds; the bisecting spelling has a DEFAULT
              // side, and a default side is what silently resumed answering
              // for a third value. framework tightened its twin the same way
              // and for the same reason (objectstack#5368).
              clauses.push(`${column} IS ${opValue ? 'NULL' : 'NOT NULL'}`);
              break;
            case '$exists':
              // [#5369 → #5903] The fence this arm used to carry is DOWN. It
              // read: "deliberately NOT given the same guard — whether `exists`
              // means 'key present' or 'has a value' is #5299's open question,
              // and tightening it here ALONE would manufacture a local/remote
              // fork rather than close one." Both halves of that reasoning have
              // since been answered, in the caller's favour:
              //
              //  - #5298's four-point ruling (2026-08-06) settled the semantics
              //    on **has a value** — field existence is a property of the
              //    SCHEMA, not of a record — so `$exists` and `$null` are strict
              //    mirrors. This arm's `IS NULL` / `IS NOT NULL` was already
              //    that reading and does not move.
              //  - PR #5962 landed the non-boolean refusal on `driver-sql`, so
              //    LOCAL mode now refuses what this arm still answered. The fork
              //    the fence was protecting against EXISTS TODAY, pointing the
              //    other way: measured on `origin/main`, `{ $exists: 'yes' }`
              //    threw `INVALID_FILTER` locally and returned the valued rows
              //    remotely. Closing it is what this guard does.
              //
              // Refused for the reason `$null` is (#5347-A): `opValue === false`
              // is a BISECTION, so every non-boolean — `'yes'`, `1`, `0`, `null`,
              // `undefined`, `{}` and the string `'false'` — landed on the
              // `NOT NULL` side and answered as if `true` had been written.
              if (typeof opValue !== 'boolean') {
                throw this.nonBooleanExistsComparand(object, key, opValue, value);
              }
              // Left as the `=== false` identity test rather than rewritten to a
              // total two-way choice the way the `$null` arm above was. The two
              // are not the same edit: `$null`'s emitter had `true` on its
              // DEFAULT side, so a third value read as "the caller asked for
              // null"; here `false` is the value being tested FOR, and with the
              // guard holding there is no third value left for a default to
              // catch. Its polarity twin (this transport's
              // `nullValueSatisfiesOperator` then; since #20822 the shared
              // lowering's) is spelled `value === false` for exactly the same reason —
              // `$null: true` and `$exists: false` are one question asked twice.
              clauses.push(`${column} IS ${opValue === false ? 'NULL' : 'NOT NULL'}`);
              break;
            // [#20444] `$empty` — the emptiness flag, answered by the
            // field's DECLARED row of the ruled table on the plain column (a
            // presence question like the two above, so no storage form applies).
            // Refused, as its two siblings are, unless the comparand is boolean.
            case '$empty':
              if (typeof opValue !== 'boolean') {
                throw this.nonBooleanEmptyComparand(object, key, opValue, value);
              }
              this.pushEmptyOperator(clauses, args, object, key, column, opValue, value);
              break;
            default:
              // Declared = enforced. This arm used to compile ANY unknown
              // operator to `column = ?` against its comparand — so a
              // `$startsWith` prefix, an `$exists` boolean or a typo'd
              // operator each produced valid SQL that matched nothing, which
              // reads exactly like "no rows matched" (#1004). An operator this
              // transport cannot compile is a programming error and must say
              // so.
              // [#20020] `value` — this field's operator map — is the node the
              // entry seam resolves the refusal's provenance against.
              throw this.unsupportedOperator(object, key, op, Object.keys(value as object), value);
          }
        }
        if (clauses.length === clausesBefore) {
          // [#20039] `value` — the empty operator map — is an object, markable.
          throw this.emptyFieldFilter(object, key, value);
        }
      } else if (value === null) {
        // [#6050] `=== null` only — `{ field: undefined }` is refused by
        // {@link RemoteTransport.assertDefinedComparands} before this loop, and
        // it was THE shape the issue opened on: `{ owner_id: ctx.user?.id }`
        // with a missing id landed here and compiled `owner_id IS NULL`,
        // matching every env-wide row. `null` keeps this arm untouched.
        //
        // Null equality MUST use `IS NULL` — `col = NULL` is always UNKNOWN
        // in SQL, so it matches zero rows. Env-wide metadata (and drafts) are
        // stored with `organization_id IS NULL`; emitting `= ?` here is what
        // made every env-wide draft read come back empty even though the row
        // was written. (Knex special-cases this; this hand-rolled builder did not.)
        //
        // [#21178] Still the bare equality spelling, so a JSON column refuses
        // it here exactly as it refuses `{ field: 'u1' }` below and
        // `{ field: { $eq: null } }` above: the local face's bare-value
        // positions ask the column-type gate whatever the comparand, `null`
        // included. Measured on this harness: local refused `{ owners: null }`
        // with `INVALID_FILTER` / 400 while this branch answered the NULL row —
        // a different answer from one driver by connection string. `$null: true`
        // is the presence spelling, and both faces answer it.
        const jsonClass = this.jsonColumnFieldClass(object, key);
        if (jsonClass !== undefined) {
          throw this.jsonColumnOperator(key, '=', true, jsonClass, filters);
        }
        const column = quoteSqliteIdentifier(this.mapSortField(key));
        clauses.push(`${column} IS NULL`);
      } else {
        // Simple equality: { name: 'Alice' }, and every comparand that is a
        // VALUE despite being an object — today `Date` (#1066), which lands
        // here rather than in the operator-map branch above and compiles to
        // exactly what its explicit `{ $eq: date }` spelling always did.
        //
        // What can still arrive here and NOT be bindable is an array (the one
        // object form the router leaves alone, since `$in`'s array is an
        // OPERATOR's shape, not a comparand). It is no more bindable in
        // implicit-equality position than in explicit `$eq` position, so it
        // takes the same gate (#1058); a plain object was read as an operator
        // map above and a bad one already threw (#1004).
        const column = quoteSqliteIdentifier(this.mapSortField(key));
        const bind = this.serializeComparand(object, key, '$eq', value);
        // [#21178] The bare `{ field: value }` spelling is an implicit `=`, so
        // the column-type gate applies here too — after the comparand gate, the
        // order the local face's bare-value positions run their two gates in.
        // [#8220] A bare comparand is usually a primitive, so `filters` — the
        // node carrying `key` — is what carries the mark.
        const jsonClass = this.jsonColumnFieldClass(object, key);
        if (jsonClass !== undefined) {
          throw this.jsonColumnOperator(key, '=', true, jsonClass, refusalNode(value, filters));
        }
        // [#43784] A key text the column would round is refused, never compared.
        this.assertKeyText(object, key, '=', value, refusalNode(value, filters));
        clauses.push(`${this.comparisonColumn(object, key, column)} = ?`);
        args.push(bind);
      }
    }

    return {
      whereClauses: clauses.join(' AND '),
      args,
    };
  }

  /**
   * [#14079] If `field` on `object` is a column whose stored value is never
   * text (per the driver's injected {@link NonTextColumnResolver}), append the
   * contract's constant — `1 = 0` for a positive text operator, `1 = 1` for
   * `$notContains` — and answer `true` so the caller skips its emitter. `false`
   * means "text column, or no rule injected": compile as before.
   *
   * The constants are the maintainer's 2026-09-05 ruling on #14079 compiled: a
   * stored value that is not a string never satisfies a positive text operator
   * and always satisfies `$notContains`, on every face. Measured before it,
   * this transport's `GLOB` coerced a REAL `5` to `'5.0'` and searched THAT —
   * an answer in the storage class's spelling to a query nobody wrote — while
   * the local transport's Postgres cell refused the same filter with a 500.
   * `SqlDriver.applyTextOperatorOverNonTextColumn` is the local twin, and the
   * `turso-local-remote-text-parity` suite holds the two to one row set; its
   * docblock carries why the constants compose with the NULL rules (#5298)
   * and the `$not` rewrite instead of fighting them — the same argument holds
   * here, since both faces receive the same seam-lowered operand (the shared
   * lowering's rule 3; #20822 deleted each face's own copy of the rewrite).
   *
   * No binding is appended, so `args` stays aligned with the `?`s that ARE
   * emitted; the `clausesBefore` invariant (#1066) is satisfied because a
   * constant is a clause.
   */
  private pushTextOverNonTextColumn(clauses: string[], object: string, field: string, op: string): boolean {
    if (!this.nonTextColumn || !this.nonTextColumn(object, field)) return false;
    clauses.push(op === '$notContains' ? '1 = 1' : SQL_FALSE);
    return true;
  }

  /**
   * [#21178] Is `field` on `object` stored as a JSON TEXT column, per the
   * driver's injected {@link JsonColumnResolver}? `false` when no rule was
   * injected — never a guess from the value.
   */
  private isJsonColumn(object: string, field: string): boolean {
    return this.jsonColumnFieldClass(object, field) !== undefined;
  }

  /**
   * [#21236] WHICH class of JSON column `field` on `object` is, per the driver's
   * injected {@link JsonColumnResolver}, or `undefined` when it is not one or
   * no rule was injected. The local face's `SqlDriver.jsonColumnFieldClass`,
   * read through the resolver, so {@link jsonColumnOperator} words the same
   * refusal on both faces.
   */
  private jsonColumnFieldClass(object: string, field: string): JsonColumnFieldClass | undefined {
    return this.jsonColumn === null ? undefined : this.jsonColumn(object, field);
  }

  /**
   * [#21178] The refusal an operator in `JSON_COLUMN_INCOMPATIBLE_OPERATORS`
   * gets on a JSON column — the local face's `jsonColumnOperatorError`, one
   * package over. ADR-0112 class 1, `INVALID_FILTER` / 400.
   *
   * Both texts are `@objectstack/core`'s {@link jsonColumnOperatorRefusalText},
   * byte for byte what the local face prints, with no `[RemoteTransport]`
   * prefix: one mistake reads one sentence whichever face answered it. The
   * caller-visible `message` withholds the field and the operator (on a read
   * scope the predicate is an administrator's, #7929 / #8197); the `diagnostic`
   * naming both goes to the diagnostic sink, and the entry seam swaps it back
   * onto the wire only for a positively `'author'`-marked `subtree` (#8220) —
   * the local face's `withheldFilterError` contract, with the same carrier keys.
   *
   * `bare` is the implicit-equality spelling `{ field: value }`, whose operator
   * the diagnostic names as `=`.
   *
   * [#21236] `fieldClass` is the column's class ({@link jsonColumnFieldClass}),
   * so a single-value file-class field reads the media-column move here, as it
   * does locally, rather than a `$contains` repair that answers no rows on it.
   */
  private jsonColumnOperator(
    field: string,
    op: string,
    bare: boolean,
    fieldClass: JsonColumnFieldClass,
    subtree: unknown,
  ): Error {
    const { message, diagnostic } = jsonColumnOperatorRefusalText(this.mapSortField(field), op, bare, fieldClass);
    return this.withheldRefusal(message, subtree, diagnostic);
  }

  /**
   * [#21178] Emit the MEMBERSHIP reading of `$contains` / `$notContains` when
   * the column they were aimed at is a JSON column, and say whether it did —
   * the local face's `SqlDriver.applyJsonMembership`, one package over.
   * `false` leaves the caller on its substring emitter, which is what every
   * scalar string column keeps: on such a column `$contains` IS the substring
   * test (the spec's `FILTER_OPERATORS.$contains` docblock states both halves).
   *
   * The construct is `@objectstack/core`'s {@link jsonMembershipPredicate},
   * `'sqlite'` dialect — libSQL is SQLite — so it asks whether the comparand's
   * JSON value is an ELEMENT of the stored array: `u1` no longer answers the
   * row holding `["u10"]`, and a stored object or scalar answers no member at
   * all, exactly as locally. Measured before this arm on the libsql stub: the
   * substring reading matched `["u10"]` for `u1`, `$notContains: 'u1'` dropped
   * that row, and a `json`-typed field's `$contains` matched text inside the
   * serialized object — three row sets the local face did not return.
   *
   * The column is the PLAIN quoted identifier (no storage-form rewrite applies
   * to a JSON column), emitted by reference; each candidate value is bound
   * through `?` in placeholder order, so `args` stays aligned with the SQL. The
   * comparand is handed over AS WRITTEN — the caller has already run it through
   * {@link serializeComparand}'s gate — because the construct reads its text
   * rendering itself, exactly as the local face hands it the raw comparand.
   *
   * The negated spelling composes with the NULL rule rather than replacing it:
   * a row with no value satisfies `$notContains` (#5298), and the `json_each`
   * scan answers NULL — not FALSE — for a NULL column, so {@link nullSafeNegative}
   * is doing real work here.
   */
  private pushJsonMembership(
    clauses: string[],
    args: any[],
    object: string,
    field: string,
    column: string,
    value: unknown,
    negate: boolean,
  ): boolean {
    if (!this.isJsonColumn(object, field)) return false;
    const bound: unknown[] = [];
    const sql = jsonMembershipPredicate(
      'sqlite',
      {
        column: () => column,
        value: (v) => {
          bound.push(v);
          return '?';
        },
      },
      value,
    );
    if (sql === null) {
      // Unreachable: `'sqlite'` always has a construct, and only `'unknown'`
      // answers `null`. Said out loud rather than falling back to the substring
      // emitter, which would be the very answer this arm exists to replace.
      throw new Error('[RemoteTransport] jsonMembershipPredicate returned no construct for the sqlite dialect');
    }
    clauses.push(negate ? this.nullSafeNegative(column, `NOT ${sql}`) : sql);
    args.push(...bound);
    return true;
  }

  /**
   * Append one parameterized text-match predicate for the `$contains` family
   * and `$icontains`.
   *
   * The comparand's metacharacters are escaped so it matches literally:
   * unescaped, a value of `%` expands to `%%%` and matches every row — a filter
   * bypass, and a P0 the framework already paid for
   * (`sql-driver-like-escape.test.ts`).
   *
   * # [#6518] Why this emits `GLOB`, not `LIKE`
   *
   * `$contains` / `$notContains` / `$startsWith` / `$endsWith` are
   * case-SENSITIVE by contract (#4706 Q2 = A). SQLite's `LIKE` folds ASCII case
   * unconditionally, and libSQL is SQLite — so this transport used to answer
   * `{name: {$contains: 'acme'}}` with the `ACME Corp` row too, which is
   * over-matching rather than a near miss. The fold cannot be switched off per
   * statement (`PRAGMA case_sensitive_like` is connection-global, so one query
   * would silently redefine every other query on the same connection), and
   * `CAST(col AS BLOB) LIKE ?` cannot replace it either: whether `LIKE` is false
   * for a BLOB operand is fixed when SQLite is COMPILED, by
   * `SQLITE_LIKE_DOESNT_MATCH_BLOBS`, so the construct means two DIFFERENT
   * things on the two SQLite builds this repo ships. Measured over the shared
   * `FILTER_TEXT_ROWS` fixture, `{name: {$contains: 'acme'}}` compiled to it:
   * better-sqlite3 13.0.3 (SQLite 3.53.4, flag compiled in) answers `[]`, and
   * sql.js 1.14.1 (SQLite 3.49.1, flag absent) answers `['1','2']` — the very
   * over-match described above. `typeof CAST(name AS BLOB)` is `'blob'` on BOTH,
   * so the CAST is not the part that differs; `LIKE`'s blob rule is. That
   * divergence disqualifies it here without any claim about return values, and
   * it bites hardest on THIS face: a remote transport cannot pin the build its
   * libSQL server was compiled from, so the flag is not merely upstream, it is
   * across the wire. `GLOB` carries no such dependency — measured, it answers
   * `['2']` on both builds. It is
   * SQLite's case-exact pattern operator and is what both SQLite faces now
   * emit — `SqlDriver.applyLike`'s `textMatchPredicate` reaches the identical
   * decision for the local transport, and `turso-local-remote-*` parity suites
   * are what hold the two to the same rows.
   *
   * The escaped character class moves WITH the operator, which is the part a
   * second implementation gets wrong: GLOB's metacharacters are `*`, `?` and
   * `[` (escaped as self-closing classes `[*]`, `[?]`, `[[]`, because GLOB has
   * no `ESCAPE` clause in SQLite's grammar), while `%` and `_` are ordinary
   * characters to it. So this method no longer emits an `ESCAPE` clause at all.
   *
   * `fold` still wraps BOTH operands, now in `lower()` around `GLOB` — folding
   * only the comparand would compare a folded needle against a raw column and
   * silently match just the rows that were already lower-case. `lower()` on
   * SQLite folds ASCII ONLY, which is the contract (#4706 Q1 = A) rather than a
   * limitation to work around: measured, `lower('CAFÉ')` is `'cafÉ'`, so
   * `$icontains: 'café'` answers the `café` row and not the `CAFÉ` one.
   *
   * This is still the ONE place the family is built, which is the point: five
   * operators sharing one escape rule cannot drift between `$contains` and
   * `$startsWith` because there is only one of it. It restates the framework's
   * rule (which lives in `SqlDriver`, whose emitter is a private module
   * function with no reusable export), so the two must be read together; the
   * row-level suite in `remote-transport-text-predicates.test.ts` is what pins
   * them to the same answers.
   *
   * # [#19999, #20024] Only a `starts` comparand free of U+0000 reaches `GLOB`
   *
   * SQLite's `glob()` reads its pattern and the stored value as C strings, so
   * each is cut at its first U+0000 — measured on this transport (on
   * `makeLibsqlSqliteStub` and on a local libSQL engine, SQLite 3.45.1):
   * `$contains` / `$endsWith` of a comparand starting with U+0000 matched every
   * row (#19999), and with a comparand free of U+0000 `$contains: 'b'` missed
   * the stored `'a'` + U+0000 + `'b'` while `$endsWith: 'a'` returned it
   * (#20024). So every `contains` / `ends` comparand, and a `starts` comparand
   * holding U+0000, is compared whole instead, by the length-aware constructs
   * `SqlDriver`'s `sqliteLengthAwareTextMatch` emits locally, each measured
   * NUL-safe first: `instr(col, ?) > 0` for `contains`, `instr(col, ?) = 1` for
   * `starts`, and a byte suffix over BLOB for `ends` (`length()` and `substr()`
   * over TEXT stop at U+0000; over BLOB they count bytes), which falls back to
   * the value itself through `coalesce()` because `substr()` over a zero-length
   * BLOB is NULL — so `''` answers false, not NULL, and a `$not` over it keeps
   * the row. An EMPTY `ends` comparand takes `instr(col, '') > 0` instead: the
   * suffix construct's `-length('')` is `-0`, which `substr()` reads as "from
   * the start", while `instr(col, '')` is 1 for every non-NULL value — the
   * `GLOB '*'` answer. None of these has a pattern language, so nothing is
   * escaped and the comparand is bound as written. A `starts` comparand free of
   * U+0000 keeps `GLOB`, byte for byte: the value's cut cannot change a prefix
   * answer, and the prefix pattern is the one an index can serve.
   * `turso-19999-glob-nul-comparand.test.ts` and
   * `turso-20024-glob-stored-nul.test.ts` hold this emitter and the local one to
   * the same rows.
   */
  private pushLike(
    clauses: string[],
    args: any[],
    column: string,
    value: unknown,
    shape: LikeShape,
    negate = false,
    nullSafe = false,
    fold = false,
  ): void {
    const lhs = fold ? `lower(${column})` : column;
    const rhs = fold ? 'lower(?)' : '?';
    const text = String(value);
    if (shape !== 'starts' || text.includes(NUL_CHARACTER)) {
      const suffix = shape === 'ends' && text !== '';
      const positive = suffix
        ? `coalesce(substr(CAST(${lhs} AS BLOB), -length(CAST(${rhs} AS BLOB))), CAST(${lhs} AS BLOB))`
          + ` = CAST(${rhs} AS BLOB)`
        : `instr(${lhs}, ${rhs}) ${shape === 'starts' ? '= 1' : '> 0'}`;
      const predicate = negate ? `NOT (${positive})` : positive;
      clauses.push(nullSafe ? this.nullSafeNegative(column, predicate) : predicate);
      args.push(...(suffix ? [text, text] : [text]));
      return;
    }
    const escaped = text.replace(/[*?[]/g, '[$&]');
    const pattern = shape === 'starts' ? `${escaped}*` : shape === 'ends' ? `*${escaped}` : `*${escaped}*`;
    const predicate = `${lhs} ${negate ? 'NOT GLOB' : 'GLOB'} ${rhs}`;
    clauses.push(nullSafe ? this.nullSafeNegative(column, predicate) : predicate);
    args.push(pattern);
  }

  /**
   * [#7536] Append one parameterized `$like` / `$ilike` predicate.
   *
   * The sibling of {@link RemoteTransport.pushLike}, and a separate method for
   * the reason that one's docblock makes unavoidable: `pushLike` ESCAPES the
   * comparand's metacharacters and WRAPS it in the shape's wildcards, because
   * its operators take text. `$like` takes a pattern, so both of those steps
   * are exactly wrong here — the `%` and `_` in it are the caller's wildcards,
   * and the match is against the whole value, not a substring of it.
   *
   * `GLOB` for the same reason the sibling emits it (#6518): libSQL is SQLite,
   * SQLite's `LIKE` folds ASCII case unconditionally, and `$like` is
   * case-SENSITIVE by contract. Because GLOB speaks a different pattern
   * language, the comparand is TRANSLATED rather than escaped —
   * `likePatternToGlobPattern` is the spec's one definition of that
   * translation, shared with `SqlDriver`'s local emitter so the two transports
   * cannot answer one pattern two ways.
   *
   * `fold` wraps BOTH operands in `lower()`, the `$ilike` fold: folding only the
   * pattern would compare a folded needle against a raw column and match just
   * the rows that were already lower-case. `lower()` on SQLite folds ASCII only,
   * which IS the contract (#4706 Q1 = A) rather than a limitation.
   *
   * # [#20024] A stored value holding U+0000 is read whole
   *
   * `glob()` reads the stored value only up to its first U+0000, so a NUL-free
   * pattern answered a different question over such a value (`$like: 'a'`
   * matched `'a'` + U+0000 + `'b'`), measured on this transport over a real
   * `@libsql/client` engine (SQLite 3.45.1) exactly as on the local one. This
   * method restates `SqlDriver`'s `sqliteLikePatternMatch`, whose docblock
   * carries the argument, and `turso-20024-like-stored-nul.test.ts` holds the
   * two to the same statement text and the same rows:
   *
   * - a value without U+0000 takes `col GLOB ?`, as before;
   * - a value holding U+0000 has each U+0000 replaced, by a recursive CTE over
   *   BLOB, with one character that is not a literal of the pattern, not an
   *   ASCII letter and not U+0000, and is then handed to the same `GLOB`. A
   *   U+0000 can only be matched by a `%` or a `_`, and so can that character,
   *   so the answer cannot move;
   * - a pattern that is its literal prefix plus trailing `%`s keeps the bare
   *   `col GLOB ?`, because the cut cannot change a prefix answer;
   * - any other case-exact pattern with a literal prefix leads with `col GLOB
   *   '<prefix>*'`, which every match satisfies and which keeps the index range.
   */
  private pushLikePattern(
    clauses: string[],
    args: any[],
    column: string,
    pattern: string,
    fold: boolean,
  ): void {
    const lhs = fold ? `lower(${column})` : column;
    const rhs = fold ? 'lower(?)' : '?';
    const glob = likePatternToGlobPattern(pattern);
    // Read the pattern: its literal prefix, whether only `%` follows it, and
    // the literal characters the U+0000 stand-in must avoid.
    const literals = new Set<number>();
    let prefixEnd = pattern.length;
    let sawWildcard = false;
    let onlyPercentAfterPrefix = true;
    for (let i = 0; i < pattern.length; i++) {
      const escaped = pattern[i] === '\\';
      if (escaped) i++;
      if (!escaped && (pattern[i] === '%' || pattern[i] === '_')) {
        if (!sawWildcard) prefixEnd = i;
        sawWildcard = true;
        if (pattern[i] === '_') onlyPercentAfterPrefix = false;
        continue;
      }
      if (sawWildcard) onlyPercentAfterPrefix = false;
      literals.add(pattern.charCodeAt(i));
    }
    if (sawWildcard && onlyPercentAfterPrefix) {
      clauses.push(`${lhs} GLOB ${rhs}`);
      args.push(glob);
      return;
    }
    const isAsciiLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
    let sentinel = 0x01;
    while (literals.has(sentinel) || isAsciiLetter(sentinel) || (sentinel >= 0xd800 && sentinel <= 0xdfff)) {
      sentinel++;
    }
    const wholeValue =
      `(WITH RECURSIVE os_like_nul(os_rest, os_head) AS (SELECT CAST(${lhs} AS BLOB), X'' UNION ALL `
      + `SELECT substr(os_rest, instr(os_rest, X'00') + 1), `
      + `os_head || substr(os_rest, 1, instr(os_rest, X'00') - 1) || char(${sentinel}) `
      + `FROM os_like_nul WHERE instr(os_rest, X'00') > 0) `
      + `SELECT (os_head || os_rest) GLOB ${rhs} FROM os_like_nul WHERE instr(os_rest, X'00') = 0)`;
    const predicate = `CASE WHEN instr(CAST(${column} AS BLOB), X'00') > 0 THEN ${wholeValue} ELSE ${lhs} GLOB ${rhs} END`;
    if (fold || prefixEnd === 0) {
      clauses.push(predicate);
      args.push(glob, glob);
      return;
    }
    clauses.push(`(${lhs} GLOB ${rhs} AND ${predicate})`);
    args.push(`${likePatternToGlobPattern(pattern.slice(0, prefixEnd))}*`, glob, glob);
  }

  /**
   * [#7536] The error for a `$like` / `$ilike` comparand that is not a string.
   *
   * The remote twin of `driver-sql`'s `likePatternComparandError`. Coercion is
   * worse here than for the text operators: `String({})` is `[object Object]`,
   * whose `[` OPENS a GLOB character class, so the query would run a pattern the
   * caller never wrote instead of merely comparing text they never wrote.
   */
  private likePatternComparand(
    object: string,
    field: string,
    op: string,
    value: unknown,
    subtree?: unknown,
  ): Error {
    // [#20039, the #8220 contract] Which of the two pattern operators it was,
    // the target and the comparand are the predicate's. `driver-sql`'s withheld
    // sentence behind this file's prefix.
    return this.withheldRefusal(
      '[RemoteTransport] A pattern operator ("$like" / "$ilike") in this filter requires a string ' +
        'comparand. It takes a PATTERN — "%" matches any sequence, "_" matches one character, and a ' +
        'backslash escapes either — so a non-string comparand cannot be coerced without inventing ' +
        'wildcards the caller never wrote. For a literal substring search write "$contains", whose ' +
        'comparand IS text. Which operator it was, the field it was aimed at and the value it ' +
        'received are withheld from the message; the full diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Operator "${op}" on '${object}.${field}' requires a string comparand. ` +
        `Received ${typeof value} (${preview(value)}). "${op}" takes a PATTERN — "%" matches any ` +
        `sequence, "_" matches one character, a backslash escapes either — so a non-string ` +
        `comparand cannot be coerced without inventing wildcards. For a literal substring search ` +
        `write "$contains", whose comparand IS text. @objectstack/spec StringOperatorSchema ` +
        `declares ${op} as a string.`,
    );
  }

  /**
   * [#7536] The error for a `$like` / `$ilike` pattern ending in a lone
   * unpaired backslash — refused because no meaning survives every backend
   * (Postgres rejects such a pattern outright; GLOB has no escape character at
   * all). `hasDanglingLikeEscape` is the spec's shared test, so this transport
   * refuses the same patterns as its local twin and the JS faces.
   */
  private danglingLikeEscape(
    object: string,
    field: string,
    op: string,
    pattern: string,
    subtree?: unknown,
  ): Error {
    // [#20039, the #8220 contract] The pattern is the predicate's literal.
    return this.withheldRefusal(
      '[RemoteTransport] A pattern operator ("$like" / "$ilike") in this filter has a pattern ' +
        'ending in a lone unpaired backslash. A backslash escapes the character after it, so a ' +
        'trailing one escapes nothing and the backends disagree about what it means — Postgres ' +
        'rejects the pattern outright, SQLite\'s GLOB has no escape character to reject. Write ' +
        '"\\\\\\\\" to match a literal backslash, or drop the trailing one. Which operator it was, the ' +
        'field it was aimed at and the pattern are withheld from the message; the full diagnostic is ' +
        'in the server log.',
      subtree,
      `[RemoteTransport] Operator "${op}" on '${object}.${field}' has a pattern ending in a lone ` +
        `unpaired backslash (${JSON.stringify(pattern)}). A backslash escapes the character after ` +
        `it, so a trailing one escapes nothing and the backends disagree about what it means. ` +
        `Write "\\\\\\\\" to match a literal backslash, or drop the trailing one.`,
    );
  }

  /**
   * [#20041] The error for a `$like` / `$ilike` pattern holding U+0000 (NUL).
   * {@link pushLikePattern} sends it as a `GLOB` operand, and SQLite reads a
   * pattern only up to its first U+0000, so the pattern was cut there and
   * matched a different set of rows than the JS faces (measured on a real
   * libSQL engine, identical to the local twin). `hasNulInLikePattern` is the
   * spec's shared test, asked right after the dangling escape, so this
   * transport refuses the same patterns as its local twin and the JS faces.
   * The withheld sentence is `driver-sql`'s behind this file's prefix.
   */
  private nulLikePattern(
    object: string,
    field: string,
    op: string,
    pattern: string,
    subtree?: unknown,
  ): Error {
    // [#20041, the #8220 contract] The pattern is the predicate's literal.
    return this.withheldRefusal(
      '[RemoteTransport] A pattern operator ("$like" / "$ilike") in this filter has a pattern ' +
        'holding the NUL character U+0000. SQLite reads a pattern only up to its first NUL, so such ' +
        'a pattern would match a different set of rows there than on the other backends, and no ' +
        'escape makes the character portable. Remove it from the pattern. Which operator it was, ' +
        'the field it was aimed at and the pattern are withheld from the message; the full ' +
        'diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Operator "${op}" on '${object}.${field}' has a pattern holding the NUL ` +
        `character U+0000 (${JSON.stringify(pattern)}). SQLite reads a pattern only up to its ` +
        `first NUL, so such a pattern would match a different set of rows there than on the other ` +
        `backends, and no escape makes the character portable. Remove it from the pattern.`,
    );
  }

  /**
   * [#5298] Wrap a negative-polarity value test so a row whose column has no
   * value SATISFIES it: `(col IS NULL OR <test>)`.
   *
   * The remote twin of `driver-sql`'s `applyNullSafeNegative` and
   * `read-scope-sql`'s `nullSafeNegative`, and the only shape all three use:
   * OR-expansion, never `IS DISTINCT FROM` / `IS NOT` / `<=>`. The three reasons
   * are recorded on the driver-side twin and every one of them applies here with
   * force — `NOT LIKE` has no such form at all, so `$notContains` would need the
   * OR shape anyway and this compiler would carry two shapes for one ruling; the
   * SQLite spelling depends on an engine version nothing pins (this transport
   * talks to whatever libSQL the remote endpoint runs, which is further outside
   * this repo's control than the local `sql.js`/`better-sqlite3` pair); and the
   * measured query plans are identical either way, because `<>`, `NOT IN` and
   * `NOT LIKE` were already full scans.
   *
   * **The parentheses are not optional.** {@link RemoteTransport.buildWhereSQL}
   * joins a node's clauses with a bare ` AND `, so an unwrapped `col IS NULL OR
   * …` would bind LOOSER than that AND: `a = ? AND b IS NULL OR b <> ?` parses as
   * `(a = ? AND b IS NULL) OR b <> ?`, which returns rows the caller's `a`
   * predicate excludes. A silently WIDENED filter is the bypass class this file
   * keeps paying for (#1004, #1058, #1073), reached from a fourth direction.
   *
   * `column` is the PLAIN quoted column, never the {@link comparisonColumn}
   * rewrite: whether a value is there is not something a storage form can
   * change, which is the same reasoning the `$null` / `$exists` arms already use.
   */
  private nullSafeNegative(column: string, test: string): string {
    return `(${column} IS NULL OR ${test})`;
  }

  /**
   * The error for a `$null` whose comparand is not a boolean (#1116).
   *
   * `@objectstack/spec`'s `FieldOperatorsSchema` declares `$null: z.boolean()`,
   * and nothing between an authored `where` and this transport validates against
   * it — so a non-boolean really does arrive here. The emitter asked
   * `opValue === false`, which is a BISECTION: `false` on one side, everything
   * else on the other. Measured on real SQLite (`makeLibsqlSqliteStub`) against
   * one row with `stage: 'won'` and one with `stage: null`:
   *
   * | filter | compiled to | rows |
   * |---|---|---|
   * | `{ $null: true }`    | `IS NULL`     | the NULL row  |
   * | `{ $null: false }`   | `IS NOT NULL` | the valued row |
   * | `{ $null: 'yes' }` / `1` / `0` / `null` / `undefined` / `{}` / `'false'` | `IS NULL` | the NULL row |
   *
   * Every third value answered as if `true` had been written. The trap in that
   * list is the STRING `'false'`: it is truthy, so the one spelling most likely
   * to arrive from a JSON round-trip or a template concatenation compiled to the
   * exact OPPOSITE of what its author meant.
   *
   * Refused rather than coerced, per the maintainer's ruling on the identical
   * shape in objectstack#5347 — landed across framework's four backends in
   * objectstack#5368. The reasoning is not "this transport picked the wrong
   * side": there is no side to pick. The backends read a non-boolean in
   * OPPOSITE directions (this transport, `driver-sql`, `driver-sqlite-wasm` and
   * Turso LOCAL said `IS NULL`; `driver-memory`'s query path and
   * `driver-mongodb` said `IS NOT NULL`; `driver-memory`'s reference matcher
   * dropped the constraint entirely and matched BOTH rows — a widening, i.e. a
   * bypass on an RLS read scope). Three answers to one declared operator, none
   * of them a rule anyone wrote down; all three are just what a two-branch
   * conditional does with a third value. So the transport stops guessing.
   *
   * Until #5368 this transport was one of two faces of the SAME `TursoDriver`
   * giving different answers to one filter depending only on whether `url` sent
   * it down the local or the remote path. This closes it from the remote side;
   * the local side inherits `SqlDriver`'s refusal the moment `.objectstack-sha`
   * moves past `9c5abf4e9`.
   *
   * The leading sentence is copied VERBATIM from the framework twins (identical
   * word-for-word across `driver-sql`, `driver-memory` and `driver-mongodb`), so
   * a caller who hits this on Turso reads the same sentence they would read on
   * Postgres. Only the location is spelled in this transport's own convention —
   * it names `'object.field'` rather than threading a `filter.…` path.
   */
  private nonBooleanNullComparand(object: string, field: string, value: unknown, subtree?: unknown): Error {
    // `describeValue` calls `null` "an object" and `undefined` "a undefined" —
    // both are the two comparands most likely to arrive here, so they are named
    // outright, exactly as {@link uncompilableSubFilter} does one level up.
    const shown = value === null ? 'null' : value === undefined ? 'undefined' : describeValue(value);
    // [#20020, the #8220 contract] The field, the value and the location are
    // the predicate's: they reach the wire only for a positively
    // `'author'`-marked `subtree` (the field's operator map), resolved at the
    // `buildWhereSQL` entry seam, and go to the diagnostic sink always.
    return this.withheldRefusal(
      nonBooleanFlagWithheldMessage('$null'),
      subtree,
      `[RemoteTransport] Operator "$null" on field "${field}" requires a boolean comparand (true or ` +
        `false). Received ${shown} (${preview(value)}) at '${object}.${field}'.$null. ` +
        `@objectstack/spec FieldOperatorsSchema declares $null as a boolean. It is refused rather than ` +
        `coerced because the backends read a non-boolean in OPPOSITE directions — this transport ` +
        `(with driver-sql, driver-sqlite-wasm and Turso local) compiled IS NULL (anything but false), ` +
        `driver-memory's query path and driver-mongodb compiled IS NOT NULL (anything but true), and ` +
        `driver-memory's matcher dropped the constraint entirely. Note "false" the STRING is truthy, ` +
        `so it landed on the side opposite the false it was written to mean. Every driver now ` +
        `refuses it, so one filter no longer gets a different answer per backend.`,
    );
  }

  /**
   * [#20020] Compose a refusal whose caller-visible text is `message` and whose
   * operand-naming text is `diagnostic`: the diagnostic goes to the diagnostic
   * sink, and the entry seam ({@link resolveWithheldFilterRefusal}) swaps it
   * back onto the wire only for a positively `'author'`-marked `subtree`. The
   * same order {@link uncompilableComparand} spells inline.
   */
  private withheldRefusal(message: string, subtree: unknown, diagnostic: string): Error {
    this.diagnosticSink?.(diagnostic);
    return withheldInvalidFilterError(message, diagnostic, subtree);
  }

  /**
   * [#5702] The error for an `$icontains` whose comparand is not a NON-EMPTY
   * string.
   *
   * The remote twin of `driver-sql`'s `icontainsComparandError`, and the two
   * rejections it covers are one mistake at one position:
   *
   * - **empty string** — `LOWER(col) LIKE '%%'` is TRUE of every row with a
   *   value, i.e. a predicate that constrains nothing. A dropped constraint
   *   WIDENS a result set, and on an RLS read scope that is a permission bypass
   *   rather than a degraded filter (#3948) — the widening class this file has
   *   already paid for from three other directions (#1004, #1058, #1073).
   * - **non-string** — `StringOperatorSchema` declares `$icontains: z.string()`.
   *   `pushLike` reaches its comparand through `String(value)`, so a number
   *   would compile to a text search nobody wrote.
   *
   * Guarded in the ARM rather than inside `pushLike`, because `pushLike` serves
   * the four operators whose comparand rules #1058 already settled; adding a
   * fifth rule inside it would make one method answer two different questions.
   */
  private icontainsComparand(object: string, field: string, value: unknown, subtree?: unknown): Error {
    const shown = typeof value === 'string' ? 'the empty string' : describeValue(value);
    // [#20039, the #8220 contract] The target and the comparand are the
    // predicate's; the operator is the class. `driver-sql`'s withheld sentence
    // behind this file's prefix.
    return this.withheldRefusal(
      '[RemoteTransport] Operator "$icontains" in this filter requires a NON-EMPTY string ' +
        'comparand. "$icontains" is a case-insensitive LITERAL substring search, so its comparand is ' +
        'the text to look for — an empty one matches every row (a predicate that constrains ' +
        'nothing), and a non-string one would have to be coerced into text this query never asked ' +
        'for. The field it was aimed at and the value it received are withheld from the message; ' +
        'the full diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Operator "$icontains" on '${object}.${field}' requires a NON-EMPTY string ` +
        `comparand. Received ${shown} (${preview(value)}). "$icontains" is a case-insensitive ` +
        `LITERAL substring search, so its comparand is the text to look for: an empty one matches ` +
        `every row that has a value (a predicate that constrains nothing), and a non-string one ` +
        `would be coerced into text this query never asked for. @objectstack/spec ` +
        `StringOperatorSchema declares $icontains as a string.`,
    );
  }

  /**
   * The error for an `$exists` whose comparand is not a boolean (#5369, landed
   * on this face by #5903).
   *
   * The twin of {@link nonBooleanNullComparand} one method up, and written as a
   * separate method rather than folded into a shared two-name helper on purpose:
   * each operator's message names its OWN emitter's default direction, and one
   * loop over `['$null', '$exists']` is where those two messages would start
   * drifting into one imprecise sentence.
   *
   * The leading sentence is `driver-sql`'s `nonBooleanExistsComparandError`,
   * verbatim, so a caller who hits this on Turso remote reads exactly what they
   * would read on Postgres or on Turso LOCAL. Only the location is spelled in
   * this transport's own convention — it names `'object.field'` rather than
   * threading a `filter.…` path, matching every other refusal in this file.
   *
   * Measured on `origin/main` before this gate, against the shared conformance
   * fixture (rows 1-2 valued, rows 3-4 NULL): `{ d: { $exists: v } }` for `v` in
   * `'yes'`, `1`, `0`, `null`, `{}` each returned `['1','2']` — the answer for
   * `$exists: true` — while the same five filters threw `INVALID_FILTER` on
   * LOCAL mode. Five wrong answers and one right one, chosen by `url`.
   */
  private nonBooleanExistsComparand(object: string, field: string, value: unknown, subtree?: unknown): Error {
    // `describeValue` calls `null` "an object" and `undefined` "a undefined" —
    // both are among the comparands most likely to arrive here, so they are
    // named outright, exactly as the `$null` twin does.
    const shown = value === null ? 'null' : value === undefined ? 'undefined' : describeValue(value);
    // [#20020] Withheld unless author-marked, as the `$null` twin above.
    return this.withheldRefusal(
      nonBooleanFlagWithheldMessage('$exists'),
      subtree,
      `[RemoteTransport] Operator "$exists" on field "${field}" requires a boolean comparand (true or ` +
        `false). Received ${shown} (${preview(value)}) at '${object}.${field}'.$exists. ` +
        `@objectstack/spec FieldOperatorsSchema declares $exists as a boolean. It is refused rather ` +
        `than coerced for the same reason $null is: a non-boolean lands on ` +
        `whichever side the backend's two-branch conditional happens to default to, and those ` +
        `defaults point in OPPOSITE directions — this transport's \`=== false\` test compiled ` +
        `IS NOT NULL for anything but false, a \`=== true\` test compiles IS NULL for anything but ` +
        `true. Note "false" the STRING is truthy, so it landed on the side opposite the false it was ` +
        `written to mean.`,
    );
  }

  /**
   * [#20444] The error for an `$empty` whose comparand is not a boolean —
   * `driver-sql`'s `nonBooleanEmptyComparandError`, one package over, in this
   * transport's location convention. `FieldOperatorsSchema` declares
   * `$empty: z.boolean()`, and the spec's save door refuses anything else.
   */
  private nonBooleanEmptyComparand(object: string, field: string, value: unknown, subtree?: unknown): Error {
    const shown = value === null ? 'null' : value === undefined ? 'undefined' : describeValue(value);
    return this.withheldRefusal(
      '[RemoteTransport] Operator "$empty" in this filter requires a boolean comparand (true or ' +
        'false). @objectstack/spec FieldOperatorsSchema declares $empty as a boolean, and a ' +
        'non-boolean is refused rather than coerced: true asks for the empty rows, false for their ' +
        'exact complement, and any other value would land on whichever side a compiler defaults to. ' +
        'The field it was aimed at and the value it received are withheld from the message; the ' +
        'full diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Operator "$empty" on field "${field}" requires a boolean comparand (true or ` +
        `false). Received ${shown} (${preview(value)}) at '${object}.${field}'.$empty. ` +
        `@objectstack/spec FieldOperatorsSchema declares $empty as a boolean: true asks for the ` +
        `empty rows, false for their exact complement.`,
    );
  }

  /**
   * [#20444] Compile `{ field: { $empty: true | false } }` by the field's
   * DECLARED row of the ruled 「is empty」 table — ruling B on #20311 (record
   * 5861435168), spelled as this operator by ruling A on #20399 (record
   * 5865693155) — through the spec's one expansion, `expandEmptyOperator`:
   *
   * | declared row | `$empty: true` | `$empty: false` — the exact complement |
   * |---|---|---|
   * | `null_only` | `col IS NULL` | `col IS NOT NULL` |
   * | `text` | `(col IS NULL OR col = ?)`, `''` bound | `(col IS NOT NULL AND col <> ?)` |
   * | `multi_value` | `(col IS NULL OR L)` | `(col IS NOT NULL AND NOT L)` |
   *
   * The SQL is the local twin's (`SqlDriver.applyEmptyOperator`) on its SQLite
   * dialect — libSQL IS SQLite, where a multi-value field is a TEXT column
   * holding JSON — so `L` is `driver-sql`'s SQLite construct, `json_valid`
   * asked first inside a lazily evaluated `CASE` so a malformed cell answers
   * FALSE rather than failing the statement, `json_type` beside
   * `json_array_length` so a non-array JSON value is not an empty list. The
   * `turso-local-remote-*` parity suites hold the two faces to one row set.
   *
   * Every clause is parenthesised as ONE conjunct — this transport joins a
   * node's clauses with a bare ` AND `, so a loose `OR` would bind looser than
   * it and widen the filter — and TOTAL (never UNKNOWN), so the `$not` rewrite
   * needs no guard for it (the shared lowering's polarity table reads it as total).
   *
   * Refused, before anything is pushed: a field whose declaration the driver
   * does not hold (or a transport nobody handed the resolver), because a row
   * of the table cannot be read off a value this transport sees only at run
   * time.
   */
  private pushEmptyOperator(
    clauses: string[],
    args: any[],
    object: string,
    field: string,
    column: string,
    empty: boolean,
    subtree: unknown,
  ): void {
    const shape = this.declaredValueShape?.(object, field);
    if (!shape) throw this.undeclaredEmptyOperatorField(object, field, subtree);
    const expansion = expandEmptyOperator(shape);
    switch (expansion.arm) {
      case 'null_only':
        clauses.push(`${column} IS ${empty ? 'NULL' : 'NOT NULL'}`);
        return;
      case 'text':
        clauses.push(empty ? `(${column} IS NULL OR ${column} = ?)` : `(${column} IS NOT NULL AND ${column} <> ?)`);
        args.push('');
        return;
      case 'multi_value': {
        const list =
          `(CASE WHEN json_valid(${column}) THEN json_type(${column}) = 'array' ` +
          `AND json_array_length(${column}) = 0 ELSE 0 END)`;
        clauses.push(empty ? `(${column} IS NULL OR ${list})` : `(${column} IS NOT NULL AND NOT ${list})`);
        return;
      }
      default: {
        // A closed union of three rows; a fourth is a spec change this
        // transport was not taught, and it must fail loudly.
        const unknownArm: never = expansion.arm;
        throw new Error(`[RemoteTransport] no $empty arm for the declared row ${JSON.stringify(unknownArm)}`);
      }
    }
  }

  /**
   * [#20444] `$empty` aimed at a field whose declaration this transport was not
   * handed — `driver-sql`'s `undeclaredEmptyOperatorFieldError`, whose withheld
   * sentence this one is behind the `[RemoteTransport]` prefix (the declaration
   * the caller is missing is the DRIVER's registry, which this transport reads),
   * in this transport's location convention.
   */
  private undeclaredEmptyOperatorField(object: string, field: string, subtree?: unknown): Error {
    const why =
      "What counts as empty is the field's DECLARED row of the ruled table — null or '' for a " +
      'text-like type, null or [] for a multi-value field, null only for every other type — so ' +
      'the operator is refused rather than guessed. Filter on a declared field, or use "$null" for ' +
      '"has no value".';
    return this.withheldRefusal(
      '[RemoteTransport] Operator "$empty" in this filter targets a field whose declaration this ' +
        `driver does not hold (no declared type). ${why} The field is withheld from the message; ` +
        'the full diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Operator "$empty" on field '${object}.${field}' targets a field whose ` +
        `declaration this driver does not hold (no declared type). ${why}`,
    );
  }

  /**
   * The error for an operator this transport does not compile.
   *
   * `$between` gets its own sentence because it is not missing by oversight:
   * `TursoDriver.toRemoteFieldSpec` splits it into `$gte`/`$lte` (#1003), so
   * this transport compiles one spelling of a range. (The calendar-day
   * upper-bound rule is not applied there any more: the shared lowering applies
   * it at the seams, before the driver sees the filter — ADR-0053 D-D1,
   * amended; #20822.) Growing a `$between` arm here would be a second range
   * spelling — so a well-formed range reaching this point means the split was
   * bypassed, and saying which step it was is the whole value of the
   * message. [#20094] A range that is NOT two bounds is the other way to arrive:
   * the lowering hands it over as written, and it gets the sentence `driver-sql`
   * gives the same mistake instead — a malformed range, not a skipped step.
   */
  private unsupportedOperator(
    object: string,
    field: string,
    op: string,
    siblings: readonly string[] = [],
    subtree?: unknown,
  ): Error {
    const target = `'${object}.${field}'`;
    // [#5702] A RETIRED spelling is not an unknown name — it is one this
    // transport ANSWERED until #4706 retired it, so its author needs the
    // replacement rather than the vocabulary list. The prescription is the
    // spec's `RETIRED_FILTER_OPERATORS[op].why`, printed verbatim so that this
    // transport, `SqlDriver`, `driver-memory` and `driver-mongodb` say ONE
    // thing about the same retirement. Every retired SIBLING is named too:
    // `{ $regex, $options }` is one mistake with one fix.
    const retired = RETIRED_FILTER_OPERATORS[op];
    if (retired) {
      const replacement = retired.to ? ` Write "${retired.to}" instead.` : '';
      const alsoRetired = siblings.filter((key) => key !== op && RETIRED_FILTER_OPERATORS[key]);
      const also = alsoRetired.length
        ? ` The same field constraint also carries the retired ` +
          `${alsoRetired.map((key) => `"${key}"`).join(', ')} — one "${retired.to}" replaces the ` +
          `whole shape, so this is ONE mistake with ONE fix, not one per key.`
        : '';
      // [#20020, the #8220 contract] The operator, the target, the replacement
      // and the retirement note are the predicate's; the class is not.
      return this.withheldRefusal(
        '[RemoteTransport] A filter operator in this filter is RETIRED and is no longer compiled ' +
          'in remote mode. The operator, the field it was aimed at and the operator that replaces ' +
          'it are withheld from the message; the full diagnostic is in the server log.',
        subtree,
        `[RemoteTransport] Filter operator "${op}" on ${target} is RETIRED and is no longer ` +
          `compiled in remote mode.${replacement} ${retired.why}${also}`,
      );
    }
    if (op === '$between') {
      // [#20094] A range that is not two bounds — `[x]`, `[x, y, z]`, `[]`, a
      // scalar, `null`, an object. `TursoDriver.toRemoteFieldSpec` lowers only a
      // two-bound range and hands every other one over as written, so THIS is
      // where the remote face refuses it: through the seam, `INVALID_FILTER` /
      // 400 like every refusal here, with `driver-sql`'s class statement for
      // the same mistake (`betweenArityError`) behind this file's prefix, less
      // the tracker id that sentence carries (runtime text carries none). The
      // field and the comparand go to the sink only. `subtree` is this field's
      // operator map (the one call site hands over `value`), so the range is
      // read off it; the refusal resolves against the range itself when it is
      // an object, else against the map — `driver-sql`'s `refusalSubtree` rule.
      const operatorMap =
        subtree !== null && typeof subtree === 'object' && !Array.isArray(subtree)
          ? (subtree as Record<string, unknown>)
          : null;
      const range = operatorMap?.[op];
      if (operatorMap !== null && !(Array.isArray(range) && range.length === 2)) {
        return this.withheldRefusal(
          '[RemoteTransport] Operator "$between" in this filter requires a [min, max] value array. ' +
            'The field it was aimed at is withheld from the message; the full diagnostic is in the ' +
            'server log.',
          refusalNode(range, operatorMap),
          `[RemoteTransport] Operator "$between" on field ${target} requires a [min, max] value ` +
            `array, got ${preview(range)}. Refusing rather than widening the query silently.`,
        );
      }
      // [#20039, the #8220 contract] A WELL-FORMED range is unreachable through
      // `TursoDriver`, which splits every two-bound `$between` before this
      // transport sees it — and withheld all the same, so that EVERY refusal
      // `buildWhereSQL` can raise goes through the seam and the enumeration pin
      // has no exception to carry.
      return this.withheldRefusal(
        '[RemoteTransport] A $between in this filter must be lowered to $gte/$lte before it reaches ' +
          'the transport — TursoDriver.toRemoteFieldSpec splits every two-bound range, and this ' +
          'transport compiles no range of its own. Refusing rather than compiling a second range ' +
          'spelling. The field it was aimed at is withheld from the message; the full diagnostic is ' +
          'in the server log.',
        subtree,
        `[RemoteTransport] $between on ${target} must be lowered to $gte/$lte before it reaches the ` +
          `transport — TursoDriver.toRemoteFieldSpec splits every two-bound range, and this transport ` +
          `compiles no range of its own. Refusing rather than compiling a second range spelling.`,
      );
    }
    // [#20020, the #8220 contract] The two arms below name the target and the
    // key or operator the predicate wrote; the vocabulary is the capability
    // statement and stays on the wire either way.
    if (!op.startsWith('$')) {
      return this.withheldRefusal(
        `[RemoteTransport] A field filter in this query has an object comparand with a key that is ` +
          `not an operator. A field's filter must be a scalar (equality) or an object of $-operators ` +
          `(${SUPPORTED_FILTER_OPERATORS.join(', ')}). The field and the key are withheld from the ` +
          `message; the full diagnostic is in the server log.`,
        subtree,
        `[RemoteTransport] Filter on ${target} has an object comparand whose key "${op}" is not an ` +
          `operator. A field's filter must be a scalar (equality) or an object of $-operators ` +
          `(${SUPPORTED_FILTER_OPERATORS.join(', ')}).`,
      );
    }
    return this.withheldRefusal(
      `[RemoteTransport] A filter operator in this filter is not compiled in remote mode. Supported: ` +
        `${SUPPORTED_FILTER_OPERATORS.join(', ')}. Refusing rather than compiling it to an equality, ` +
        `which would read exactly like "no rows matched". The operator and the field it was aimed at ` +
        `are withheld from the message; the full diagnostic is in the server log.`,
      subtree,
      `[RemoteTransport] Unsupported filter operator "${op}" on ${target} in remote mode. Supported: ` +
        `${SUPPORTED_FILTER_OPERATORS.join(', ')}. Refusing rather than compiling it to an equality — a ` +
        `silent degradation is indistinguishable from "no rows matched".`,
    );
  }

  /**
   * The error for a `$`-key in a NODE position that is not a declared
   * combinator (#5769).
   *
   * The leading sentence is `driver-sql`'s and `driver-memory`'s, verbatim —
   * they are word-for-word identical to each other because #5240 ruled that one
   * condition speaks one wording, and this is the same condition on a third
   * backend. Only the tail differs, and it says what THIS transport used to do
   * with the key, because what it used to do is not what the others used to do:
   * they handed it to knex or to mingo, this one quoted it into SQL as a column
   * name.
   *
   * ## Two tails, one verdict
   *
   * A node-position `$eq` and a node-position `$where` are not the same
   * mistake. The first is a real operator ONE LEVEL too high — the author wrote
   * `{ $eq: 'won' }` where `{ stage: { $eq: 'won' } }` was meant, which is the
   * single most likely way to arrive here from a hand-written or AI-authored
   * filter — and the repair is to name the field. The second names nothing this
   * protocol declares at any level, and its repair is to stop using it. Telling
   * a misplaced `$eq`'s author "$eq is not a combinator" is true and useless.
   *
   * Both are refused, with the same `INVALID_FILTER` / 400 and the same first
   * sentence; only the closing direction differs. Nothing branches on the
   * distinction — see {@link MISPLACED_FIELD_OPERATORS} for why it must stay
   * that way.
   */
  private undeclaredCombinator(object: string, key: string, path: string, subtree?: unknown): Error {
    const shared =
      `[RemoteTransport] Unsupported filter combinator "${key}" at ${path} on '${object}'. A filter ` +
      `node's $-prefixed keys are the declared logical operators $and, $or and $not ` +
      `(@objectstack/spec LOGICAL_OPERATORS); every other key is a field name. It is refused rather ` +
      `than compiled as a COLUMN of that name, which is what this transport used to do — SQLite ` +
      `degrades a double-quoted name that matches no column into a string literal, so the statement ` +
      `compiled, ran and matched nothing, and a caller could not tell "no rows matched" from "the ` +
      `filter never compiled"`;
    // [#20039, the #8220 contract] The key and its position are the predicate's,
    // and so is which of the two tails applies (it says whether the key is a
    // field operator). ONE withheld sentence for both — `driver-sql`'s, behind
    // this file's prefix — and the node CARRYING the key decides.
    const withheld =
      '[RemoteTransport] A filter node in this filter carries a $-prefixed key that is not a ' +
      'declared combinator. A filter node\'s $-prefixed keys are the declared logical operators ' +
      '$and, $or and $not (@objectstack/spec LOGICAL_OPERATORS); every other key is a field name. ' +
      'It is refused rather than compiled as a COLUMN of that name, which would produce a ' +
      'predicate that matched no row and reported nothing. The key and where it sits are withheld ' +
      'from the message; the full diagnostic is in the server log.';
    if (MISPLACED_FIELD_OPERATORS.has(key)) {
      return this.withheldRefusal(
        withheld,
        subtree,
        `${shared}. "${key}" IS a field operator, one level down: write ` +
          `{ <field>: { "${key}": <value> } } — e.g. { stage: { "${key}": … } } — rather than putting ` +
          `it at the condition level.`,
      );
    }
    return this.withheldRefusal(
      withheld,
      subtree,
      `${shared}. The Filter Protocol declares no "${key}" at any level; on a read it cost an empty ` +
        `page, and on deleteMany/updateMany the predicate is constantly false or constantly true ` +
        `depending on which side of the comparison the literal lands.`,
    );
  }

  /**
   * The error for `$and` / `$or` carrying something other than a list (#5769).
   *
   * Split from {@link undeclaredCombinator} because the key is not the mistake:
   * `$and` is declared, it is spelled correctly, and its VALUE is wrong. Told
   * "unsupported combinator", its author would go looking for a typo that is
   * not there.
   *
   * It belongs to #5769 all the same, because the OLD ending was identical:
   * both branches below tested `Array.isArray` before claiming the key, so a
   * non-list `$and` fell straight through them into the field arms and compiled
   * to `WHERE "$and" = ?` — measured on `origin/main`, the same silent empty set
   * as `{ $eq: 'won' }`. `SqlDriver` refuses it on its walk
   * (`assertFilterNodeList`), so local and remote now agree here too.
   *
   * The requirement sentence is `driver-sql`'s, so the two read alike.
   */
  private nonListCombinator(
    object: string,
    key: string,
    value: unknown,
    path: string,
    enclosing?: unknown,
  ): Error {
    const shown = value === null ? 'null' : value === undefined ? 'undefined' : describeValue(value);
    // [#20020, the #8220 contract] The operand's preview and the position are
    // the predicate's. The node whose mark decides is the operand when it is an
    // object, and otherwise `enclosing` — the node carrying the key, whose
    // provenance a primitive operand inherits.
    return this.withheldRefusal(
      '[RemoteTransport] A filter combinator ("$and" / "$or") in this filter requires an array of ' +
        'filter conditions. @objectstack/spec FilterConditionSchema declares both as ' +
        'FilterCondition[]. Which one it was, where it sits and the value it received are withheld ' +
        'from the message; the full diagnostic is in the server log.',
      value !== null && typeof value === 'object' ? value : enclosing,
      `[RemoteTransport] Filter combinator "${key}" at ${path} on '${object}' requires an array of ` +
        `filter conditions, but received ${shown} (${preview(value)}). @objectstack/spec ` +
        `FilterConditionSchema declares "${key}" as FilterCondition[]. Refusing rather than falling ` +
        `through to the field path, which read '${key}' as a COLUMN NAME and compiled a predicate ` +
        `against a column that cannot exist.`,
    );
  }

  /**
   * Compile ONE sub-filter of a logical operator — an element of `$and` / `$or`
   * (#1073), or the whole operand of `$not` (#1076).
   *
   * The gate that gives `buildWhereSQL`'s empty return its meaning. A filter
   * NODE that compiles to no SQL is vacuously TRUE and the caller applies the
   * operator's rule to it (drop it under `$and`, absorb the group under `$or`,
   * invert it to FALSE under `$not`); ANYTHING ELSE that compiles to no SQL is a
   * shape this transport failed to compile, and must not borrow that meaning —
   * `$or: [null]` silently became `$or: []` before this, and would silently
   * become "match every row" after it, which is worse.
   *
   * So the two are separated by FORM, before compilation: a non-node operand is
   * refused here, and everything that gets past is a node whose `''` is provably
   * TRUE (see the invariant on {@link buildWhereSQL}).
   *
   * `index` is the element's position for the array operators, and `null` for
   * `$not`, which takes a single operand rather than a list.
   *
   * `path` is the ENCLOSING node's position; this method extends it with the
   * branch it is descending into, so a #5769 refusal raised further down can
   * name the disjunct it came from (`where.$or[1].$where`) rather than only the
   * key. Nothing else reads it — see {@link buildWhereSQL}.
   */
  /**
   * [#6050] Refuse every `undefined` sitting in a COMPARAND position anywhere in
   * one filter subtree.
   *
   * Ruled REFUSED on 2026-08-07 (ruling B on #6050) — the disposition #5347-A
   * gave a non-boolean `$null`, applied to the one value JavaScript cannot tell
   * apart from an absent key. Measured on `origin/main` (`cba7454df`) against
   * the shared conformance fixture, the SAME `TursoDriver` answered these two
   * ways depending only on the `url` it was constructed with:
   *
   * | filter | LOCAL (`SqlDriver`) | REMOTE (here) |
   * |---|---|---|
   * | `{ d: undefined }`             | bare knex `Undefined binding(s)` | `['3','4']` |
   * | `{ d: { $eq: undefined } }`    | bare knex `Undefined binding(s)` | `['3','4']` |
   * | `{ $not: { d: undefined } }`   | bare knex `Undefined binding(s)` | `['1','2']` |
   * | `{ $not: { d: { $ne: undefined } } }` | `[]`                      | `['3','4']` |
   * | `{ d: { $in: [undefined] } }`  | bare knex `Undefined binding(s)` | `[]` |
   *
   * This transport's half was the SILENT half, and it is the dangerous one:
   * `undefined` cannot survive a JSON round trip, so it only ever arrives from
   * in-process code — `{ owner_id: ctx.user?.id }` with a missing id compiled to
   * `owner_id IS NULL` and returned every env-wide row, which is a read the
   * caller's own filter was written to prevent.
   *
   * ⛔ `null` is untouched, in every position: `{ f: null }` / `{ $eq: null }`
   * stay `IS NULL`, `{ $ne: null }` stays `IS NOT NULL`, `$null` is unchanged.
   * `null` IS a declared comparand. `undefined` is not, and `{ f: undefined }`
   * versus `{}` — a predicate versus no constraint at all — is a distinction the
   * language does not preserve, so any compilation of it is a guess.
   *
   * The positions, enumerated rather than swept (comparand is a POSITION, not a
   * type): the direct comparand, an operator's comparand, and each MEMBER of a
   * list operator's array. `$null` / `$exists` are skipped — their comparand is
   * a declared BOOLEAN and {@link RemoteTransport.nonBooleanNullComparand} /
   * {@link RemoteTransport.nonBooleanExistsComparand} already refuse `undefined`
   * there by naming the declared domain, which is the better message for that
   * mistake and the one #5240 says must stay the only one.
   *
   * Node positions are recursed, never judged: a `$not` operand or an `$and`
   * element that is not a filter node keeps reaching its own refusal
   * ({@link RemoteTransport.uncompilableSubFilter}) with the shape the caller
   * actually sent.
   */
  private assertDefinedComparands(object: string, node: Record<string, unknown>, path: string): void {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$and' || key === '$or') {
        if (!Array.isArray(value)) continue;
        value.forEach((element, index) => {
          if (isFilterNode(element)) {
            this.assertDefinedComparands(object, element, `${path}.${key}[${index}]`);
          }
        });
        continue;
      }
      if (key === '$not') {
        if (isFilterNode(value)) this.assertDefinedComparands(object, value, `${path}.${key}`);
        continue;
      }
      // Any other `$`-key is an undeclared combinator, refused by name in the
      // compile loop (#5769). Leaving it alone here keeps that message.
      if (key.startsWith('$')) continue;

      const here = `${path}.${key}`;
      // [#20039] The nearest OBJECT holding the `undefined` decides: this node
      // for a direct comparand, the operator map, or the list.
      if (value === undefined) throw this.undefinedComparand(object, key, here, node);
      // `isOperatorMap` and NOT `isFilterNode`, because this must walk exactly
      // what the compile loop below ROUTES to its operator arms — a `Date` is a
      // value comparand on both tests, but a class instance is an operator map
      // to the router and not a filter node, and its entries do reach the
      // operator loop (#1066's routing seam).
      if (!isOperatorMap(value)) continue;
      for (const [op, opValue] of Object.entries(value as Record<string, unknown>)) {
        if (op === '$null' || op === '$exists') continue;
        const opPath = `${here}.${op}`;
        if (opValue === undefined) throw this.undefinedComparand(object, key, opPath, value);
        if (!Array.isArray(opValue)) continue;
        opValue.forEach((member, index) => {
          if (member === undefined) {
            throw this.undefinedComparand(object, key, `${opPath}[${index}]`, opValue);
          }
        });
      }
    }
  }

  /**
   * The error for an `undefined` comparand (#6050).
   *
   * The requirement sentence is `driver-sql`'s
   * ({@link undefinedComparandError}), word for word from "Comparand at" to
   * "matched every env-wide row instead of failing" — one condition, one
   * wording, whichever transport the caller happened to reach (#5240). Only the
   * `[RemoteTransport]` prefix and the `'<object>'` qualifier are added, exactly
   * as {@link RemoteTransport.undeclaredCombinator} adds them to its own shared
   * sentence.
   */
  private undefinedComparand(object: string, field: string, path: string, subtree?: unknown): Error {
    // [#20039, the #8220 contract] The field and the position are the
    // predicate's; the repair keeps a PLACEHOLDER name. `driver-sql`'s withheld
    // sentence behind this file's prefix.
    return this.withheldRefusal(
      '[RemoteTransport] A comparand in this filter is undefined. @objectstack/spec ' +
        'FieldOperatorsSchema declares no undefined comparand, and in JavaScript { "FIELD": undefined } ' +
        'cannot be told apart from omitting the key — yet the two mean OPPOSITE things (a predicate ' +
        'versus no constraint at all), so there is no reading of it that is not a guess. Write null ' +
        'if you meant the null predicate ({ "FIELD": null } or { "FIELD": { "$null": true } }), or ' +
        'omit the key when the value is genuinely absent. The field it was aimed at and where it ' +
        'sits are withheld from the message; the full diagnostic is in the server log.',
      subtree,
      `[RemoteTransport] Comparand at ${path} on '${object}' is undefined. @objectstack/spec ` +
        `FieldOperatorsSchema declares no undefined comparand, and in JavaScript ` +
        `{ "${field}": undefined } cannot be told apart from omitting the key — yet the two mean ` +
        `OPPOSITE things (a predicate versus no constraint at all), so there is no reading of it ` +
        `that is not a guess. Write null if you meant the null predicate ({ "${field}": null } or ` +
        `{ "${field}": { "$null": true } }), or omit the key when the value is genuinely absent ` +
        `(e.g. \`if (id !== undefined) where.${field} = id\`). It is refused rather than compiled ` +
        `because the backends disagreed: driver-sql handed it to knex and got a bare "Undefined ` +
        `binding(s)" Error carrying no code, while Turso's remote transport compiled it to IS NULL ` +
        `— so \`{ owner_id: ctx.user?.id }\` with a missing id silently matched every env-wide row ` +
        `instead of failing.`,
    );
  }

  private buildSubFilterSQL(
    object: string,
    branch: '$and' | '$or' | '$not',
    index: number | null,
    sub: unknown,
    path = 'where',
    // [#20039] What ENCLOSES `sub`: the `$and` / `$or` list, or the node
    // carrying `$not` — the provenance a primitive operand inherits.
    enclosing?: unknown,
  ): { whereClauses: string; args: any[] } {
    if (!isFilterNode(sub)) {
      throw this.uncompilableSubFilter(object, branch, index, sub, refusalNode(sub, enclosing));
    }
    return this.buildWhereSQL(object, sub, index === null ? `${path}.${branch}` : `${path}.${branch}[${index}]`);
  }

  /**
   * The error for a logical operator's operand that is not a filter node.
   *
   * Same family as {@link emptyFieldFilter}, one level up: the old code pushed a
   * sub-clause only `if (sc)`, so a `null`, a bare string, a nested AST array or
   * a `Date` in a logical array left NO trace — the branch compiled as if that
   * element had never been written. In `$or` that silently NARROWS the result
   * (the missing disjunct's rows disappear); in `$and` it silently WIDENS it.
   * Both are "valid SQL, zero errors, wrong answer" (#1004, #1058, #1066).
   *
   * Under `$not` (#1076) the same non-node operand has a THIRD ending, and it is
   * why the branch above compiles every `$not` rather than only the well-shaped
   * ones: left to fall through, `$not: null` became `WHERE "$not" IS NULL` and
   * `$not: 'won'` became `WHERE "$not" = ?` — a predicate on a column that
   * cannot exist, reported (if at all) as a missing FIELD.
   */
  private uncompilableSubFilter(
    object: string,
    branch: '$and' | '$or' | '$not',
    index: number | null,
    sub: unknown,
    subtree?: unknown,
  ): Error {
    const shown = sub === null ? 'null' : sub === undefined ? 'undefined' : describeValue(sub);
    const location = index === null ? branch : `${branch}[${index}]`;
    const requirement =
      branch === '$not'
        ? `$not takes exactly ONE condition, and it must be a plain object of conditions (spec ` +
          `FilterConditionSchema declares \`$not: FilterConditionSchema\`). Refusing rather than ` +
          `reading '${branch}' as a COLUMN NAME — that is the bug this branch exists to close: it ` +
          `compiled a predicate against a column that cannot exist, and named it as a field of ` +
          `'${object}' when it complained. A negation of "no condition" is written ` +
          `\`{ $not: {} }\`, which matches zero rows.`
        : `Every element of ${branch} must be a plain object of conditions (spec ` +
          `FilterConditionSchema). Refusing rather than skipping it — a dropped element leaves ` +
          `valid SQL that answers a DIFFERENT question: narrower in $or, wider in $and. An ` +
          `intentionally unconstrained branch is written \`{}\`.`;
    // [#20039, the #8220 contract] The position, the kind and the preview are
    // the predicate's (a policy's literal, measured) — and so is which of the
    // three combinators it sat under, since the requirement sentence names it.
    // `driver-sql`'s withheld sentence behind this file's prefix.
    return this.withheldRefusal(
      '[RemoteTransport] A filter node in this filter is not a filter condition object. Every ' +
        'element of "$and"/"$or" and the operand of "$not" must be a plain object of field ' +
        'constraints (e.g. { "status": "active" }) or nested combinators — @objectstack/spec ' +
        'FilterConditionSchema declares this position as a FilterCondition. It is refused rather ' +
        'than skipped because skipping it would silently change which rows match. Where it sits, ' +
        'what it is and its value are withheld from the message; the full diagnostic is in the ' +
        'server log.',
      subtree,
      `[RemoteTransport] ${location} on '${object}' is ${shown}, not a filter condition: ` +
        `${preview(sub)}. ${requirement}`,
    );
  }

  /**
   * The error for a TOP-LEVEL `where` that is not a filter condition (#1075).
   *
   * The same refusal as {@link uncompilableSubFilter}, one level UP — and the
   * level where the consequence is largest, because there is no surrounding
   * filter left to constrain the statement: the WHERE clause does not lose a
   * conjunct, it never exists. `find`/`count` hand back the rows the filter was
   * written to exclude, and `deleteMany`/`updateMany` run against every row in
   * the table.
   *
   * An ARRAY gets its own sentence because it is the shape that actually
   * arrives rather than a typo. `parseFilterAST()` converts a filter AST to the
   * object form ONLY when `isFilterAST()` accepts it; an operator outside
   * `VALID_AST_OPERATORS` — `before`, `after`, `equals` and five more canonical
   * view operators — makes it refuse, and the raw array is then assigned to
   * `where` unconverted (framework#3948, whose fix made `driver-sql` and
   * `driver-memory` throw on the shapes they could not compile). `driver-sql`
   * does still compile its own legacy INFIX array form, so a caller may find
   * one that works locally and throws here: that is deliberate. The spec
   * declares `where` as an object (`QueryASTSchema.where: FilterConditionSchema`
   * — `z.record(z.string(), z.unknown())` and friends), and re-implementing an
   * undeclared array dialect inside this transport would be the second,
   * drifting implementation ADR-0053 D-A1 exists to prevent. Answering out loud
   * is the repairable failure; answering with the whole table is not.
   */
  private uncompilableWhere(object: string, filters: unknown): Error {
    const requirement = Array.isArray(filters)
      ? `A query's \`where\` must be a plain object of conditions (spec QueryASTSchema declares ` +
        `\`where: FilterConditionSchema\`, a record) — this transport does not compile the filter ` +
        `AST array form. Convert it first (\`parseFilterAST\`), or write the object spelling: ` +
        `[["stage","=","won"]] is { stage: 'won' }.`
      : `A query's \`where\` must be a plain object of conditions (spec QueryASTSchema declares ` +
        `\`where: FilterConditionSchema\`, a record).`;
    // [#20039, the #8220 contract] The preview is the WHOLE predicate. `filters`
    // is the `where` root: an array can carry its own mark, and a primitive
    // cannot, so it is withheld for every caller — the fail-closed direction.
    return this.withheldRefusal(
      '[RemoteTransport] The where of this query is not a filter condition. A query\'s `where` must ' +
        'be a plain object of conditions (spec QueryASTSchema declares `where: FilterConditionSchema`, ' +
        'a record); this transport does not compile the filter AST array form — convert it first ' +
        '(`parseFilterAST`). Refusing rather than compiling it to NO WHERE clause — a filter that ' +
        'vanishes WIDENS the statement to the whole table. "No filter" is written `{}`, or by ' +
        'omitting `where`. What it is and its contents are withheld from the message; the full ' +
        'diagnostic is in the server log.',
      filters,
      `[RemoteTransport] where on '${object}' is ${describeValue(filters)}, not a filter condition: ` +
        `${preview(filters)}. ${requirement} Refusing rather than compiling it to NO WHERE clause — ` +
        `a filter that vanishes WIDENS the statement to the whole table, so a read returns exactly ` +
        `the rows the filter was written to exclude and deleteMany/updateMany touch every row. ` +
        `"No filter" is written \`{}\`, or by omitting \`where\`.`,
    );
  }

  /**
   * The error for a field filter that compiles to no predicate at all.
   *
   * The third face of #1004's rule, and the one that fails OPEN. An unknown
   * operator (#1004) and an unbindable comparand (#1058) both produced valid SQL
   * that matched NOTHING; an operator map with no operators in it produces no
   * SQL — the WHERE clause loses a conjunct, and a statement missing a conjunct
   * is WIDER than the one that was asked for. On a read that is rows the caller
   * filtered out; on `deleteMany`/`updateMany` it is rows the caller never meant
   * to touch.
   *
   * `{}` is the spelling that gets here on purpose. A bare `Date` used to get
   * here by accident — `Object.entries(new Date())` is empty — which is what
   * #1066 was; that is now routed to implicit equality, so anything still
   * reaching this point genuinely carries no operator. A top-level `where: {}`
   * is a different statement ("no filter at all") and keeps its early return.
   */
  private emptyFieldFilter(object: string, field: string, value: unknown): Error {
    // [#20039, the #8220 contract] `driver-sql`'s twin of this refusal
    // (`emptyFieldConstraintError`) has withheld its field since #8197; this
    // one still named it. `value` — the operator map — is the node.
    return this.withheldRefusal(
      '[RemoteTransport] A field constraint in this filter is an object comparand that compiles to ' +
        `NO predicate. An operator map must carry at least one operator ` +
        `(${SUPPORTED_FILTER_OPERATORS.join(', ')}); to compare against a value, write the value ` +
        'itself. Refusing rather than dropping the condition — a predicate that vanishes WIDENS the ' +
        'statement to the whole table. The field it was aimed at and its value are withheld from ' +
        'the message; the full diagnostic is in the server log.',
      value,
      `[RemoteTransport] Filter on '${object}.${field}' is an object comparand that compiles to NO ` +
        `predicate: ${preview(value)}. An operator map must carry at least one operator ` +
        `(${SUPPORTED_FILTER_OPERATORS.join(', ')}); to compare against a value, write the value ` +
        `itself. Refusing rather than dropping the condition — a predicate that vanishes WIDENS the ` +
        `statement to the whole table, so the caller gets back exactly the rows the filter was ` +
        `written to exclude.`,
    );
  }

  /**
   * A filter comparand in the form this transport can BIND — or an error.
   *
   * The read half of {@link serializeValue}'s job, split off because the two
   * halves want opposite answers for the same input (#1058). On the WRITE path
   * an object is a JSON column's value and `JSON.stringify` is exactly right.
   * On the FILTER path it is a value the transport cannot compile: stringifying
   * it produced valid SQL that binds the JSON TEXT of the object, and in
   * SQLite's type ordering every number sorts below every string, so
   * `"amount" > '{"$field":"budget"}'` is false for every row — zero rows, zero
   * errors, indistinguishable from "nothing matched".
   *
   * That is the failure mode #1004 already refused in the OPERATOR position
   * (`default:` above). It stayed open in the VALUE position, so the same
   * mistake threw or degraded depending only on how deeply it was nested:
   * `{ amount: { $field: 'budget' } }` threw, `{ amount: { $gt: { $field:
   * 'budget' } } }` returned an empty page. Declared = enforced applies to both
   * halves of a comparison.
   *
   * The accepted set is an ALLOW-list of what libsql binds and SQLite compares
   * meaningfully — `string` / `number` / `bigint` / `boolean` / `null`, plus
   * `Date` as the one declared conversion (→ ISO 8601, the storage form
   * `TursoDriver.toRemoteWriteForms` wrote). Everything else — plain objects,
   * arrays, `Uint8Array`, functions — is refused by name. An allow-list is the
   * point: a deny-list would silently re-admit whatever value form is invented
   * next, which is precisely how this bug survived #1004.
   *
   * The object half of that allow-list is {@link isBindableObjectComparand},
   * shared with `buildWhereSQL`'s routing test so a form cannot be a VALUE here
   * and an OPERATOR MAP there (#1066).
   */
  private serializeComparand(object: string, field: string, op: string, value: unknown): any {
    // [#6050] `undefined` no longer maps silently to a `null` bind. That
    // mapping is how `{ $gt: undefined }` became `col > NULL` (UNKNOWN for
    // every row — a filter that answers the empty page and reports nothing);
    // the comparand is refused upstream, and if one ever reached here it now
    // falls to the allow-list below and is named rather than laundered.
    if (value === null) return null;
    if (isBindableObjectComparand(value)) return value.toISOString();
    // [#7872] The remaining scalar membership (string / number / bigint /
    // boolean — null and Date answered above) is the shared door's set, asked
    // of the one predicate every face now shares instead of this transport's
    // own copy of it.
    if (isAcceptedFilterComparand(value)) return value;
    throw this.uncompilableComparand(object, field, op, value);
  }

  /**
   * The error for a comparison value this transport cannot bind.
   *
   * `{ $field: … }` gets its own sentence for the same reason `$between` does in
   * {@link unsupportedOperator}: it is not a typo but a spec-declared construct
   * (`FieldReferenceSchema`, `data/filter.zod.ts`) that asks for a cross-field
   * comparison — `amount > budget` rather than `amount > 1000`. No executor
   * cloud runs compiles it (#1051), so the repair is never "use a different
   * operator" (every one fails identically); it is to compare against a literal,
   * or to compare the two columns after the rows come back. `service-ai` refuses
   * the same shape by name at the tool boundary (#1059) — this is the same
   * refusal for every OTHER entry point (REST filters, RLS pushdown, internal
   * calls), which is why both exist.
   */
  private uncompilableComparand(object: string, field: string, op: string, value: unknown): Error {
    const target = `'${object}.${field}'`;
    const shown = `${op} ${preview(value)}`;
    if (isFieldReference(value)) {
      // [#7929] Both operands are withheld, not just the referenced one. On a
      // read-scope refusal the administrator wrote the target column as surely
      // as the reference — `{ amount: { $gt: { $field: 'secret_policy_col' } } }`
      // is one predicate, authored once — so echoing `'deal.amount'` while
      // hiding the reference would leave half the policy on the wire.
      const diagnostic =
        `[RemoteTransport] Cross-field comparison is not supported in remote mode: ${target} ` +
        `${shown} compares a column against another column instead of against a value.`;
      this.diagnosticSink?.(diagnostic);
      // [#8220] `value` is the `{ $field }` node itself — the reference the
      // provenance resolver can locate under the query's `where` root, so an
      // author-marked subtree gets the naming half back at the entry seam.
      return withheldInvalidFilterError(
        `[RemoteTransport] Cross-field comparison is not supported in remote mode: this filter ` +
          `compares a column against another column instead of against a value. The query DSL ` +
          `declares this form (spec FieldReferenceSchema) but no executor compiles it, so it is ` +
          `refused here rather than bound as the marker's JSON text — which is valid SQL that ` +
          `matches nothing. Compare against a literal, or select both columns and compare ` +
          `after retrieval. The columns and the operator this filter used are withheld from the ` +
          `message; the full diagnostic is in the server log.`,
        diagnostic,
        value,
        `${diagnostic} No executor compiles this form in remote mode — compare against a ` +
          `literal, or select both columns and compare after retrieval.`,
      );
    }
    // [#8197, maintainer ruling 2026-08-15] The non-reference half of this
    // refusal joins the withhold too, for the reason the `$field` half already
    // did one branch up: `${target}` is `'object.field'`, and on a read-scope
    // predicate that column is the administrator's. `driver-sql`'s twin
    // (`unbindableComparandError`) redacts the same three things — the target,
    // the operator and the comparand preview — so the guard does not disagree
    // with itself across the two compilers of ONE driver, which is what
    // `TursoDriver` would otherwise make a property of the connection string.
    //
    // `value` is the comparand the throw site holds; a non-object one cannot
    // carry a mark and resolves to `null`, i.e. withheld.
    const diagnostic =
      `[RemoteTransport] Filter comparand ${target} ${shown} is ${describeValue(value)}, which this ` +
      `transport cannot bind. A comparison value must be ` +
      `${ACCEPTED_FILTER_COMPARAND_TYPES_SENTENCE}. Refusing rather than binding its JSON text ` +
      `— that compiles to valid SQL matching zero rows, which is indistinguishable from ` +
      `"no rows matched".`;
    this.diagnosticSink?.(diagnostic);
    return withheldInvalidFilterError(
      `[RemoteTransport] A filter comparand in this query is a value this transport cannot bind. ` +
        `A comparison value must be ${ACCEPTED_FILTER_COMPARAND_TYPES_SENTENCE}. Refusing rather ` +
        `than binding its JSON text — that compiles to valid SQL matching zero rows, which is ` +
        `indistinguishable from "no rows matched". The field, the operator and the ` +
        `value this filter used are withheld from the message; the full diagnostic is in ` +
        `the server log.`,
      diagnostic,
      value,
    );
  }

  /**
   * Map camelCase field names to snake_case DB columns.
   */
  private mapSortField(field: string): string {
    if (field === 'createdAt') return 'created_at';
    if (field === 'updatedAt') return 'updated_at';
    return field;
  }

  /**
   * Serialize a WRITTEN value for @libsql/client args.
   * - `Date` → ISO 8601 string (avoids libsql HTTP transport coercing the
   *   value to a REAL column and round-tripping it as `"<epoch>.0"`).
   * - JSON objects/arrays are stringified.
   * - booleans are kept as-is (libsql handles them).
   *
   * INSERT / UPDATE / UPSERT payloads only. A comparison value goes through
   * {@link serializeComparand}, which refuses the object forms this one
   * stringifies: on the write path an object is a JSON column's value, on the
   * filter path it is a value that cannot be compiled (#1058).
   */
  private serializeValue(value: unknown): any {
    if (value === null || value === undefined) return null;
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
    return value;
  }

  /**
   * Convert a ResultSet from @libsql/client into plain Record objects.
   */
  private mapRows(result: ResultSet): Record<string, unknown>[] {
    return result.rows.map((row) => {
      const record: Record<string, unknown> = {};
      for (const col of result.columns) {
        record[col] = (row as any)[col];
      }
      return record;
    });
  }
}
