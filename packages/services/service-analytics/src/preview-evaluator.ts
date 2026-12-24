// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0037 Phase 3 — draft data preview: evaluate an AnalyticsQuery over an
// in-memory row set (the pending `seed` draft's records) instead of the real
// data engine. This is what lets a Live Canvas dashboard chart REAL numbers
// from the DRAFTED sample data before anything is published — and because
// publish materializes the *same* seed, the numbers are continuous across
// the publish boundary.
//
// Scope (deliberately the dataset-query subset, not a general engine):
//   • Mongo-style `where` filters ($eq implicit, $ne/$gt/$gte/$lt/$lte/
//     $between/$in/$nin/$contains/$notContains/$null, $and/$or/$not), and
//     a `{ $field }` comparand under the six scalar operators (#36677)
//   • timeDimensions date-range filtering + granularity bucketing
//     (day/week/month/quarter/year)
//   • group-by dimensions; count / count_distinct / sum / avg / min / max
//   • order + limit/offset
// Anything beyond (joins via `include`, raw SQL) is not evaluated here. A
// member read through a relationship path is refused before this evaluator
// runs, `INVALID_FIELD` / 400 (#28555, `AnalyticsService`'s
// `assertPreviewJoinsNothing`): the rows are the base object's alone.
//
// [#19810] "Doesn't claim it" is a FALL-BACK only where a fall-back exists. A
// `where` operator outside the subset above has none: the rows being charted
// live only in the pending seed draft, so there is no live path to hand the
// query to. It is REFUSED — `INVALID_FILTER` / 400, the envelope this package's
// `where` door already speaks — and never answered true. See
// PREVIEW_FIELD_OPERATORS. [#19835] So is a field constraint carrying ZERO
// operators (`{ name: {} }`), at any depth — see isEmptyFieldConstraint.
// [#19888] And a list in the equality slot (`{ stage: ['won', 'lost'] }`,
// `{ stage: { $eq: [...] } }`), through the published door's own gate.
// [#20010] Which now carries every arm of the shared comparand-shape face.
// [#20035] And the shared comparand-TYPE face after it, whose narrowed
// condition is the one this face evaluates.

import {
  bucketDateKey,
  resolveAnalyticsDateRangeString,
  utcInstantMs,
  compensatedSum,
  jsonMembershipCandidates,
  temporalComparandKind,
  temporalStorageForm,
  type BucketGranularity,
  type JsonColumnFieldClass,
  type TemporalComparandKind,
} from '@objectstack/core';
import { explicitDateRangeWindow } from './date-range-array-arm.js';
import { dateRangeWindowBounds } from './dataset-executor.js';
import { DATASET_DURATION_UNIT_SECONDS } from '@objectstack/spec/ui';
import { durationMeasureIn } from './duration-measure-sql.js';
import { invalidMemberError } from './dataset-refusal.js';
import { projectedDimensions } from './order-key-door.js';
import type { DurationMeasureSpec } from './strategies/types.js';
// [#19810] The `where` door's refusal envelope — `INVALID_FILTER` / 400,
// EXPORTED by `filter-normalizer` precisely so a sibling in this package cannot
// invent a second spelling of it. A draft-preview filter is a `where`-door
// refusal in every respect that matters: the caller authored the predicate and
// the repair is theirs. [#19888] So is the equality-slot list gate, for the
// same reason: one rule, one spelling, on both faces. [#20010] And, through
// the same gate, every other arm of the shared comparand-shape face. [#20035]
// And the comparand-TYPE face, through the same gate again.
import { invalidFilterError, normalizeWhereComparands } from './strategies/filter-normalizer.js';
import { comparisonColumnClass, refusePreviewJsonColumnComparisons } from './json-column-comparison-refusal.js';
// [#36677] A `{ $field }` comparand: resolved against the row's own column
// under the six scalar operators, and refused where the live faces refuse it.
import { isFieldReference } from './comparand-shape.js';
import {
  assertPreviewFieldReferencesEvaluable,
  fieldReferencePredicate,
  refusePreviewFieldReferenceClasses,
} from './preview-field-reference.js';
import type { AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import { emptyGroupValueFor, lowerFilterCondition, type Cube, type FilterLoweringOptions, type ValueShapeFieldDef } from '@objectstack/spec/data';

type Row = Record<string, unknown>;

// ── Filters (the unified Query DSL subset) ──────────────────────────────────

/**
 * Order two operands the way every other filter backend orders them.
 *
 * The `Date` arm is load-bearing rather than defensive: `String(new Date())`
 * is `'Mon Jul 27 2026 …'`, which under the plain string ordering below sorts
 * AFTER every `'2026-…'` comparand — so a preview row carrying an instant both
 * disappeared from windows it belongs in and appeared in ones it does not.
 * Measured against the shared matrix, 10 of 16 cases diverged, and unlike the
 * cross-type silence on the drivers this direction ADDS rows: a drafted chart
 * showed numbers no published chart would.
 *
 * The population is real. `Field.datetime`'s storage form is a BSON `Date` on
 * `driver-mongodb` (ADR-0053 D-E2), so rows fetched from a mongo-backed dataset
 * arrive here as `Date` objects, while the comparands are wire text.
 * {@link utcInstantMs} is the same primitive `formula`'s write-side evaluator
 * uses for the same pairing, so the two type-blind surfaces cannot drift.
 *
 * Deliberately narrow: the lift runs only when one side is a `Date` and both
 * read as instants, so string-vs-string keeps ISO lexicographic ordering and a
 * `Field.time` wall clock — which denotes no instant — is left untouched.
 */
function compare(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (a instanceof Date || b instanceof Date) {
    const ai = utcInstantMs(a);
    const bi = utcInstantMs(b);
    if (ai !== null && bi !== null) return ai - bi;
  }
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}

/**
 * One field operator's predicate, over one row's value. `shape` is the host's
 * declared value shape of the column the value was read from, and `stored` the
 * storing driver's JSON-column class for it ([#36862]), when the caller can
 * name them; only the `$contains` pair reads them.
 */
type PreviewPredicate = (
  value: unknown,
  expected: unknown,
  shape?: ValueShapeFieldDef,
  stored?: JsonColumnFieldClass,
) => boolean;

/**
 * [#36189] The un-negated test `$contains` asks of one drafted row's value —
 * `$notContains` is its exact complement — answered as every live face of the
 * dataset door answers the same filter.
 *
 * - **A JSON column ({@link comparisonColumnClass}: declared multi-valued or
 *   JSON-stored, or [#36862] a single-value media column the storing driver
 *   keeps as JSON — the population the native `where` compile and the
 *   JSON-column refusal read) → MEMBERSHIP**: some element of the drafted array IS a member the
 *   comparand names. The members are `@objectstack/core`'s
 *   `jsonMembershipCandidates`, the comparand half every SQL face binds, and an
 *   element is compared by its JSON text, the text the SQLite construct
 *   compares (`json_quote` of the element), so `'1'` names the string `'1'` or
 *   the number `1` here as there. A value that is not an array has no member,
 *   as on every face (their constructs are array-only): a drafted single-value
 *   media row holds the bare id, which the live faces store as one JSON string
 *   and find no member in, so `$contains` matches it on no face.
 * - **Anything else → the case-EXACT literal substring**, of a stored STRING
 *   only: the `$contains` family is case-sensitive by ruling (#4706 Q2 = A,
 *   `FILTER_TEXT_CASES` in `@objectstack/spec`), and a stored value that is not
 *   a string never contains a substring (#14079, the same table).
 *
 * ⛔ It used to be `String(value).toLowerCase().includes(…)` on every column.
 * On a drafted list that asked about the list's string form, so `'a'` matched
 * `['ab']`, `'A'` matched `['a']` and `'a,b'` matched `['a', 'b']` — rows the
 * published dataset does not count; and on a text column it folded case (the
 * full Unicode fold, wider even than `$icontains`'s ASCII one) and searched a
 * number's rendering. A host that names no declaration keeps the substring
 * reading, as the native compile does: without one a list cannot be told
 * from text.
 */
function previewContains(
  value: unknown,
  expected: unknown,
  shape: ValueShapeFieldDef | undefined,
  stored: JsonColumnFieldClass | undefined,
): boolean {
  if (comparisonColumnClass(shape, stored) !== undefined) {
    if (!Array.isArray(value)) return false;
    const members = jsonMembershipCandidates(expected);
    return value.some((element) => members.includes(JSON.stringify(element)));
  }
  return typeof value === 'string' && value.includes(String(expected ?? ''));
}

/**
 * [#19810] The field operators this face EVALUATES — and, because the refusal
 * below derives its vocabulary from these keys, the complete statement of what
 * the draft preview accepts.
 *
 * ⛔ This was a `switch` whose `default` arm answered `return true` — "unknown
 * operator — permissive (preview, reads only)". Permissive is the one thing a
 * filter must never be: a predicate that answers true for every row does not
 * narrow the query, it WIDENS it (#3948, #4286/ADR-0078, #5345). So a drafted
 * chart carrying `name $icontains 'acme'` charted the WHOLE dataset and looked
 * exactly like a working chart, until publish — where the real filter doors do
 * apply the operator — changed the numbers under the author. Every declared
 * operator with no row below was in that state: `$icontains`, `$notContains`,
 * `$startsWith`, `$endsWith`, `$null`, `$exists`, plus `$like` / `$ilike` and
 * any typo. "Reads only" argued the wrong half: the preview writes nothing and
 * reports a NUMBER, and a wrong number is what a chart is.
 *
 * It is the identical shape this file already records twice — `$between` fell
 * to that same `default` and matched every row (#4081), and `dateRange`
 * degenerated to a point window (#16322) — because publish materialises the
 * SAME seed, so any disagreement here makes the numbers jump across the publish
 * boundary for no reason an author can see.
 *
 * Vocabulary and evaluator are ONE table, the shape `memory-analytics`'
 * `MONGO_TO_CUBE_OPERATOR` took for this exact defect (#5345): adding a row
 * here is the only way to widen what this face accepts, and forgetting to add
 * one is a loud refusal rather than a wrong number. A `Map`, not an object
 * literal, so a field constraint naming an `Object.prototype` member
 * (`{ name: { toString: 'x' } }`) cannot resolve to an inherited function and
 * be called as a predicate.
 *
 * ⛔ Widening it is deliberately NOT this card's work, and the ordering is
 * already ruled: the `FILTER_OPERATORS` docblock's #6520 constraint — the word
 * list must not land ahead of the evaluators — reads the same in this
 * direction, so an arm joins this table in the PR that measures it against the
 * shared text/temporal conformance kits, not before. Every row below is
 * byte-for-byte the `case` it replaces, except the `$contains` pair, which
 * #36189 measured against `FILTER_TEXT_CASES` (see {@link previewContains}).
 */
const PREVIEW_FIELD_OPERATORS = new Map<string, PreviewPredicate>([
  ['$eq', (value, expected) => value === expected || String(value) === String(expected)],
  ['$ne', (value, expected) => !(value === expected || String(value) === String(expected))],
  ['$gt', (value, expected) => value != null && compare(value, expected) > 0],
  ['$gte', (value, expected) => value != null && compare(value, expected) >= 0],
  ['$lt', (value, expected) => value != null && compare(value, expected) < 0],
  // [ADR-0053 D-D1, amended — #5930 step 4] `$lte` and `$between` compare the
  // bound they are handed, as every other ordering operator here does. A
  // bare-day upper bound means "through that whole day" (#3777) on a
  // `datetime` column, and the shared lowering has already rewritten such a
  // bound to `$lt` the next day (or, on the last supported day, to
  // `$null: false`) — with the column's declared type in hand — before
  // {@link evaluateAnalyticsQueryOverRows} reads a row. A `$lte` or `$between`
  // that reaches this table is on a column declared something else (`date`,
  // text, a number), where the comparison as written is the typed drivers'
  // answer. This face kept a type-blind copy of the rule (`lteBound`) until
  // #5930 step 4.
  ['$lte', (value, expected) => value != null && compare(value, expected) <= 0],
  ['$between', (value, expected) => {
    // Was absent, so it fell to the permissive `default` and matched EVERY
    // row — a drafted chart with a range filter silently charted the whole
    // dataset, then changed at publish (found by the ADR-0053 D-A3 matrix,
    // #4081). Inclusive at both ends, as written (see the note above).
    if (value == null || !Array.isArray(expected) || expected.length !== 2) return false;
    const [min, max] = expected;
    if (min == null || max == null) return false;
    return compare(value, min) >= 0 && compare(value, max) <= 0;
  }],
  // [ADR-0053 D-D1, amended 2026-09-30 — #5930 step 3] `$null` — the one
  // operator the shared lowering emits that this face did not evaluate: the
  // NULL escape it puts around a negative-polarity leaf (`$ne` of a value,
  // `$nin`, `$notContains`), and the guard it puts on each leaf of a `$not`
  // operand. The flag is a boolean by the time it reaches this table (the
  // `where` door's `assertBooleanNullFlags` refused anything else), and "no
  // value" is `null` or an absent key — the reading `formula` and
  // `driver-memory` give it, measured against `FILTER_LOGIC_CASES`' two `$null`
  // rows. Nothing wider joins with it: `$exists` and `$empty` stay refused.
  ['$null', (value, expected) => (expected === true ? value == null : value != null)],
  ['$in', (value, expected) => Array.isArray(expected) && expected.some((e) => value === e || String(value) === String(e))],
  ['$nin', (value, expected) => Array.isArray(expected) && !expected.some((e) => value === e || String(value) === String(e))],
  // [#36189] The pair, through ONE test ({@link previewContains}): membership
  // on a declared multi-valued or JSON-stored column, the case-exact substring
  // of a stored string elsewhere. `$notContains` joined the table here, measured
  // against `FILTER_TEXT_CASES` (the shared text kit the note above names) in
  // `preview-contains-membership-36189.test.ts`; a row with no value reaches it
  // inside the NULL escape the shared lowering puts around it, and is answered
  // there by `$null`.
  ['$contains', (value, expected, shape, stored) => previewContains(value, expected, shape, stored)],
  ['$notContains', (value, expected, shape, stored) => !previewContains(value, expected, shape, stored)],
]);

/**
 * [#19810] A filter operator this face cannot evaluate, in the ADR-0112
 * envelope every sibling filter refusal in this package speaks.
 *
 * ⛔ REFUSED, not answered-true and not silently excluded from the result. The
 * three candidates are not equivalent: answering true is the defect; excluding
 * the row makes the preview merely DIFFERENT from the published chart — zero
 * rows where publish draws numbers — which is the silent failure #16322
 * abolished on this very evaluator; only a refusal makes the disagreement
 * VISIBLE to the author who can fix it. That is the call
 * `uncompilableFieldOperatorError` states for the analytics cube face, and the
 * posture `service-analytics` already takes for `$like` / `$ilike` (the
 * `FILTER_OPERATORS` face table: "REFUSE, loudly, in the ADR-0112
 * `INVALID_FILTER` envelope").
 *
 * This face is the ONLY door on the path it serves: `queryDataset`'s preview
 * branch evaluates in memory and never reaches a strategy, so no `where` gate
 * runs ahead of it — the same reason `lowerPreviewDateRange` refuses here
 * rather than trusting the schema door behind it.
 */
function previewUnevaluableOperatorError(op: string, field: string): Error {
  const supported = [...PREVIEW_FIELD_OPERATORS.keys()].join(', ');
  return invalidFilterError(
    `[analytics] Filter operator "${op}" on field "${field}" is not evaluated by the draft-data ` +
      `preview. Operators this face evaluates: ${supported}. It is refused rather than answered ` +
      `true for every row: a predicate that matches everything does not narrow the query, it ` +
      `WIDENS it — the drafted chart is drawn over rows the filter excluded and looks like a ` +
      `working chart, until publish applies the operator and the numbers change. Rewrite the ` +
      `predicate with an operator listed above, or publish the seed and chart it live.`,
  );
}

/**
 * [#19835] Is this field spec `{}` — a field constrained by ZERO operators?
 *
 * A plain object with no own enumerable keys, and nothing else — the predicate
 * `driver-memory`, `driver-mongodb`, `driver-sql` and `@objectstack/formula`
 * each apply under the same name. A `Date`, a `RegExp` or a class instance also
 * enumerates to nothing, but it is a COMPARAND rather than a constraint, so the
 * prototype check keeps it out of this refusal exactly as it does there.
 *
 * Mirrored locally, not imported: the exported copy lives in `driver-memory`
 * (`filter-refusal.ts`), a package this service does not depend on, and a
 * dependency on a driver for a four-line predicate is the wrong direction.
 */
function isEmptyFieldConstraint(spec: unknown): boolean {
  if (spec === null || typeof spec !== 'object' || Array.isArray(spec)) return false;
  const proto = Object.getPrototypeOf(spec);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.keys(spec as Row).length === 0;
}

/**
 * [#19835] `{ field: {} }` — a field constrained by ZERO operators — REFUSED,
 * in the same `INVALID_FILTER` / 400 envelope as
 * {@link previewUnevaluableOperatorError}.
 *
 * ⛔ It used to MATCH EVERY ROW, and not by anyone's decision: the per-field
 * loop in {@link matchesWhere} iterates the constraint's entries, an empty
 * object has none, so the loop body never ran and the row fell through to the
 * function's closing `return true`. The operator-vocabulary refusal (#19810)
 * could not reach it either — with no key there is no operator to look up and
 * no lookup to fail.
 *
 * Every shipped backend already refuses this shape (#5240 ruled it: refused
 * everywhere, one wording): `driver-memory`'s and `driver-mongodb`'s
 * `emptyFieldConstraintError`, and `driver-sql`'s at the top level and inside
 * `$and`/`$or`/`$not` alike. This package's own `where` door refuses it too
 * (`filter-normalizer`'s wrapper arm). So the draft preview charted every row
 * for a filter publish never answers at all — the preview/publish divergence
 * this evaluator's other refusals exist to make visible.
 *
 * ⛔ Refused, NOT answered as "matches nothing". `{ status: {} }` does not mean
 * "no rows" — read literally it means "rows whose status is anything", and the
 * shape is almost always an authoring accident (a filter builder that recorded
 * a field and never its operator). Either silent reading hands the author a row
 * count they never asked for; only the refusal names the constraint to repair.
 *
 * The message follows the drivers' wording (constraint, position, the two legal
 * repairs) and carries no tracker number, per the runtime-string rule.
 */
function previewEmptyFieldConstraintError(field: string, path: string): Error {
  return invalidFilterError(
    `[analytics] Field constraint at ${path} carries zero operators ({ "${field}": {} }). A field ` +
      `constraint must name at least one operator (e.g. { "${field}": { "$eq": "value" } }) or be a ` +
      `direct comparand (e.g. { "${field}": "value" }). It is refused rather than evaluated: the ` +
      `draft-data preview used to answer it with EVERY row, while every data driver and the live ` +
      `analytics filter refuse it — so the drafted chart was drawn over rows the published one never ` +
      `returns. It does not mean "no rows" either; name the operator the constraint was meant to carry.`,
  );
}

/**
 * [#19810] Refuse a `where` this face cannot evaluate BEFORE any row is read.
 *
 * Row-independent on purpose. {@link matchOp}'s refusal can only fire if some
 * row reaches it, and a pending seed draft holding ZERO rows — the state a
 * draft is authored in, and the state a `$null` filter over an empty seed lands
 * in — would otherwise answer an unevaluable filter with an empty result and no
 * complaint. `driver-memory`'s `assertFilterConditionShape` runs ahead of that
 * driver's lowering for the same reason: the walk must not be a function of the
 * data.
 *
 * It mirrors {@link matchesWhere}'s own traversal exactly, malformed shapes
 * included — a non-array `$and` is left for `matchesWhere` to fault on as it
 * always has, so this gate widens no refusal beyond the operator vocabulary
 * and the zero-operator constraint.
 *
 * [#19835] The zero-operator constraint is judged HERE, for the whole tree,
 * rather than only where {@link matchesWhere} meets it: that walk
 * short-circuits (`every`/`some`, and a node returns on its first false entry),
 * so a `{ $or: [{ name: 'Globex' }, { amount: {} }] }` would refuse or answer
 * depending on which ROW was being tested. A malformed filter is refused for
 * every row or none — the posture `@objectstack/formula`'s `assertFilterShape`
 * takes for the same shape — and nesting under `$and`/`$or`/`$not` cannot
 * route around it, the position `driver-sql` once dropped it in.
 */
function assertPreviewCanEvaluate(where: Record<string, unknown> | undefined, path = 'where'): void {
  if (!where) return;
  for (const [key, cond] of Object.entries(where)) {
    const here = `${path}.${key}`;
    if (key === '$and' || key === '$or') {
      if (Array.isArray(cond)) cond.forEach((arm, i) => assertPreviewCanEvaluate(arm as Row, `${here}[${i}]`));
    } else if (key === '$not') {
      if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
        assertPreviewCanEvaluate(cond as Row, here);
      }
    } else if (isEmptyFieldConstraint(cond)) {
      throw previewEmptyFieldConstraintError(key, here);
    } else if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      for (const op of Object.keys(cond as Row)) {
        if (!PREVIEW_FIELD_OPERATORS.has(op)) throw previewUnevaluableOperatorError(op, key);
      }
    }
  }
}

function matchOp(
  value: unknown,
  op: string,
  expected: unknown,
  field: string,
  shape?: ValueShapeFieldDef,
  stored?: JsonColumnFieldClass,
): boolean {
  const evaluate = PREVIEW_FIELD_OPERATORS.get(op);
  if (!evaluate) throw previewUnevaluableOperatorError(op, field);
  return evaluate(value, expected, shape, stored);
}

/**
 * Does `row` pass `where`? `shapeOf` names the declared value shape of the
 * column a filter key reads ([#36189] the `$contains` pair asks membership on
 * a multi-valued or JSON-stored one); `storedClassOf` names the storing
 * driver's JSON-column class of that column ([#36862] the pair asks membership
 * on a single-value media column kept as JSON too); a caller that passes
 * neither, or a key it cannot name, is matched type-blind.
 *
 * `columns` is the row a `{ $field }` referent is read from: a referent names a
 * COLUMN, while a key of `row` may be a member laid over the column it resolves
 * to. A caller whose `row` carries columns alone passes none.
 */
export function matchesWhere(
  row: Row,
  where: Record<string, unknown> | undefined,
  shapeOf?: (field: string) => ValueShapeFieldDef | undefined,
  storedClassOf?: (field: string) => JsonColumnFieldClass | undefined,
  columns: Row = row,
): boolean {
  if (!where) return true;
  for (const [key, cond] of Object.entries(where)) {
    if (key === '$and') {
      if (!(cond as Row[]).every((c) => matchesWhere(row, c as Row, shapeOf, storedClassOf, columns))) return false;
    } else if (key === '$or') {
      if (!(cond as Row[]).some((c) => matchesWhere(row, c as Row, shapeOf, storedClassOf, columns))) return false;
    } else if (key === '$not') {
      if (matchesWhere(row, cond as Row, shapeOf, storedClassOf, columns)) return false;
    } else if (isEmptyFieldConstraint(cond)) {
      // [#19835] Zero entries would leave the loop below unrun and fall through
      // to a MATCH. Refused here too, so a direct caller of this matcher gets
      // the same answer the row-independent gate gives a whole query.
      throw previewEmptyFieldConstraintError(key, key);
    } else if (cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      const shape = shapeOf?.(key);
      const stored = storedClassOf?.(key);
      for (const [op, expected] of Object.entries(cond as Row)) {
        // [#36677] A `{ $field }` comparand compares the row's two columns.
        // It used to reach {@link matchOp} as a literal and be compared as the
        // text `[object Object]`. See `preview-field-reference.ts`.
        const byReference = fieldReferencePredicate(key, op, expected);
        if (byReference) {
          if (!byReference(row[key], columns[(expected as { $field: string }).$field], compare)) return false;
          continue;
        }
        if (!matchOp(row[key], op, expected, key, shape, stored)) return false;
      }
    } else if (!(row[key] === cond || String(row[key]) === String(cond))) {
      return false; // implicit equality
    }
  }
  return true;
}

// ── Time bucketing ──────────────────────────────────────────────────────────

/**
 * [#20867] The bucket key of one drafted row's date value: `@objectstack/core`'s
 * `bucketDateKey`, the writer the published path's in-memory grouping delegates
 * to and whose key the drivers' bucket SQL answers. So a draft preview keys a
 * row as the same dataset does once published — the year in four digits
 * (`0050-06`), the ISO week label (`2026-W25`), an epoch-ms number or a `Date`
 * read as its instant — and this face spells no key of its own.
 *
 * ADR-0053 Phase 2: the calendar day is resolved in the reference `timezone`
 * (unset / `'UTC'` / invalid keeps UTC), inside the writer.
 *
 * It replaced a local spelling of every granularity, which wrote a year below
 * 1000 unpadded (`50`, `50-Q2`, `50-06`, `50-06-15`), keyed a week by its
 * Monday's `YYYY-MM-DD` where the runtime writes the ISO week label, re-parsed
 * a `Date` through its string form (a `Date` in 0050 keyed `1950`), and read an
 * epoch-ms number as unparseable (the empty bucket).
 */
export function bucketDate(value: unknown, granularity: BucketGranularity, timezone?: string): string | null {
  return bucketDateKey(value, granularity, timezone);
}

// ── Aggregation ─────────────────────────────────────────────────────────────

/**
 * Read an operand as a number, or `null` for "this is not a number" — the
 * question `Number()` cannot be asked, because it answers `NaN` for a date and
 * `0` for `''` and `null` alike.
 *
 * Numeric TEXT counts (`'800'`): a seed row carries whatever the draft was
 * authored with, and a numeric column written as text is still a numeric
 * column — ordering it lexicographically would put `'1200'` before `'800'`,
 * which no backend does for that column. A `Date` is deliberately NOT numeric
 * here: `Number(new Date())` is an epoch integer, and comparing one against a
 * money amount is a category error rather than an ordering.
 */
function numericOperand(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Order two operands of ONE measure for `min`/`max`.
 *
 * Numbers (in either spelling) order numerically; everything else falls to
 * {@link compare}, this file's shared ordering — so ISO dates order as dates,
 * a BSON `Date` orders as its instant against wire text, and text orders the
 * way `MIN(text_col)` orders on a SQL face.
 *
 * Deliberately NOT folded into {@link compare} itself: that primitive also
 * decides `where` filtering and `order`, whose comparand comes from the QUERY
 * rather than from a sibling row, so widening it would move populations this
 * card never measured.
 */
function compareOperands(a: unknown, b: unknown): number {
  const an = numericOperand(a);
  const bn = numericOperand(b);
  if (an !== null && bn !== null) return an - bn;
  return compare(a, b);
}

/**
 * `min`/`max` over one group: the winning operand **in its own type**.
 *
 * NULLs are skipped (every SQL face aggregates over non-null values), and a
 * group with nothing left answers `null` — `emptyGroupValueFor`
 * (`@objectstack/spec/data`) rules `min`/`max` over nothing unanswerable, never
 * the `0` that reads as a measurement somebody made.
 */
function extremumOf(rows: Row[], field: string, kind: 'min' | 'max'): unknown {
  let winner: unknown;
  let seen = false;
  for (const r of rows) {
    const v = r[field];
    if (v == null) continue;
    if (!seen) {
      winner = v;
      seen = true;
      continue;
    }
    const c = compareOperands(v, winner);
    if (kind === 'min' ? c < 0 : c > 0) winner = v;
  }
  return seen ? winner : null;
}

/**
 * One measure over one group.
 *
 * `metricType` is the cube metric's `type` — `AggregationMetricType`
 * (`spec/data/analytics.zod.ts`), which `dataset-compiler` fills with the
 * dataset measure's own `aggregate` verbatim. That vocabulary is CLOSED, so
 * every member is answered here rather than left to fall through (#16203):
 *
 * | metric type      | answer                                                   |
 * |:-----------------|:---------------------------------------------------------|
 * | `count`          | over `*` the ROW count; over a declared COLUMN that       |
 * |                  | column's NON-NULL count — numeric either way              |
 * | `count_distinct` | the cardinality of the non-null values — numeric          |
 * | `sum`            | arithmetic over the operands that read as numbers         |
 * | `avg`            | the mean of the NON-NULL operands that read as numbers,   |
 * |                  | and `null` when NO ROW CARRIED A VALUE (#16219)           |
 * | `min` / `max`    | the winning operand, IN ITS OWN TYPE ({@link extremumOf}) |
 *
 * Those six are the whole vocabulary: its custom-SQL members (`number` /
 * `string` / `boolean`) were retired from the spec (#21000), and the dataset
 * path never minted them anyway. A type outside the six cannot come from a
 * dataset measure; it is left on the historical numeric `default`.
 *
 * ⭐ `min`/`max` are why this function stopped returning `number`. Coercing
 * every operand with `Number()` and dropping the non-finite ones made a
 * `max` over a `date` field answer `0` — not a mislabelled column but a
 * DIFFERENT, WRONG ANSWER to the same query, silently, on the draft-preview
 * path only. The same value comes back as `'2026-05-12'` from the live path
 * over the same rows. `cross-object-rebucket.ts` settled the identical
 * question for the recombination path (#3797): the value `min`/`max` picks is
 * a value OF the column, so it has to come back in the shape the row carried.
 *
 * ⛔ `sum`/`avg` over a TEMPORAL operand is left exactly as it was — the
 * non-finite operands drop and the answer is the numeric identity. There is no
 * defined answer to invent (the SQL faces disagree with each other on it), and
 * #16099 is the open card for REFUSING an incoherent aggregate/field-type pair
 * — the layer that refuses is that card's ruling, not this file's. ⭐ #16219's
 * empty-group `null` is deliberately NOT that case: it fires only when NO row
 * carried a value, never when the values were present and unreadable as numbers.
 *
 * ⛔ `count`/`count_distinct` stay numeric. Counting `date`s is still counting;
 * the sibling descriptor rule (`measure-result-type.ts`) answers the same way.
 */
function aggregate(rows: Row[], metricType: string, field: string): unknown {
  // `*` is the "no column declared" spelling — `dataset-compiler` writes
  // `sql: m.field ?? '*'` — so a metric over it aggregates over ROWS. Every
  // metric type keeps that reading, exactly as before.
  if (field === '*') return rows.length;
  // [#16218] `count` over a DECLARED column counts that column's non-null
  // values, which is what `COUNT(col)` means. The condition above used to be
  // `metricType === 'count' || field === '*'`, so the field a measure declared
  // was carried in and never read: the preview answered the row count and a
  // drafted chart showed a different number than the published one, silently —
  // the number `count(*)` gives, so the author's choice to count a specific
  // column had no effect on this path at all. The live faces settled the same
  // question the other way round in #10298: `AGGREGATE_SQL.count` in
  // `native-sql-strategy.ts` emits COUNT(*) for the star and COUNT(col) for a
  // real column, and every SQL dialect defines the latter over non-null values.
  //
  // A group with no non-null value counts `0`, never null: `emptyGroupValueFor`
  // (`@objectstack/spec/data`) rules `count` over nothing the identity `0`
  // because counting nothing is a measured fact — the opposite of the
  // `min`/`max` reading in {@link extremumOf}.
  if (metricType === 'count') return rows.filter((r) => r[field] != null).length;
  const nums = rows.map((r) => Number(r[field])).filter((n) => Number.isFinite(n));
  switch (metricType) {
    // The spec's spelling (`AggregationFunction`), which is what the compiler
    // copies through. It used to be spelled `countDistinct` here — a word no
    // producer mints — so the arm was UNREACHABLE and the measure fell to the
    // numeric `default` below, answering a sum of coerced values (or a row
    // count) under the author's `count_distinct` name.
    case 'count_distinct': return new Set(rows.map((r) => r[field]).filter((v) => v != null)).size;
    // [#20544] `sum` and `avg` add with `@objectstack/core`'s `compensatedSum`,
    // the fold SQLite and the engine's rows path add with. A naive `reduce`
    // here answered `0.1 + 0.2 + 0.3` as `0.6000000000000001` over a draft
    // while the published chart on SQLite read `0.6`. Only the addition moved:
    // which rows are operands is each arm's own rule, unchanged, and a `0`
    // operand leaves a compensated sum as it leaves a naive one.
    case 'sum': return compensatedSum(nums);
    // [#16219] Averaging NOTHING has no answer, and this arm used to invent
    // one. The live faces answer SQL NULL over the same rows (`AVG(col)` is
    // defined over non-null values in every dialect), so a drafted chart read
    // `0` where the published chart read blank — and `0` is a PLAUSIBLE
    // average, indistinguishable from one somebody measured.
    //
    // ⭐ Two limbs, and only the second is visible in the line this replaced.
    // `Number(null)` is `0` and `Number.isFinite` accepts it, so `nums` above
    // counts every NULL as a zero OPERAND: a group whose field is NULL in every
    // row took the TRUE branch with `nums = [0, 0]` and averaged the nulls — the
    // `: 0` fallback never ran there at all. The same coercion pulled a group
    // that DOES have values off the live answer too: `(10 + 20 + 0) / 3 = 10`
    // against SQLite's 15. So the operand list is rebuilt here over the rows
    // that carry a value, exactly as {@link extremumOf} (`v == null` → skip) and
    // #16218's `count` arm (`r[field] != null`) already do.
    //
    // ⛔ Scoped to this arm rather than folded into `nums`: `sum` is immune to
    // the coercion (`0` is the additive identity, so both spellings answer the
    // same number) and the numeric `default` below is the historical answer for
    // a type outside the six — the retired custom-SQL metric types once, a
    // value no dataset measure can carry now — which has no live standard to
    // be moved towards. Widening either would be an unrequested value change.
    //
    // ⛔ And the empty answer is not a hard-coded `null`: what an aggregate
    // answers over an empty operand set is the platform's ruling and lives in
    // exactly one place — `emptyGroupValueFor` (`@objectstack/spec/data`), which
    // hands back the identity `0` where counting or summing nothing is a
    // measured fact and `undefined` where there is nothing to answer. It is
    // READ, never restated, by `fillEmptyGroups`, `sql-driver` and
    // `driver-turso`, and #16203 cited it for `min`/`max` in this same function.
    // `?? null` is only the wire spelling of that `undefined` — the same `null`
    // {@link extremumOf} returns and the same one the live faces' SQL NULL
    // arrives as — never a second opinion about the ruling.
    case 'avg': {
      const present = rows.filter((r) => r[field] != null);
      const operands = present.map((r) => Number(r[field])).filter((n) => Number.isFinite(n));
      if (operands.length) return compensatedSum(operands) / operands.length;
      // ⭐ No numeric operand is TWO different situations, and only one of them
      // is "averaging nothing":
      //
      //   • no row carried a value at all — the empty group. That is the
      //     platform's ruled question and `emptyGroupValueFor` answers it.
      //   • rows carried values that do not read as numbers — a `date` column
      //     under `avg`. That is an INCOHERENT aggregate/field-type pair, which
      //     #16099 owns and no layer refuses yet; the answer stays the numeric
      //     identity it has always been. ⛔ Not this card's to move: `avg` over
      //     a temporal operand is pinned as-is by `preview-aggregate-operand-type`
      //     (#16203), and the live face answers a different number again
      //     (SQLite's numeric affinity), so `null` here would invent a third.
      return present.length ? 0 : (emptyGroupValueFor(metricType) ?? null);
    }
    case 'min': return extremumOf(rows, field, 'min');
    case 'max': return extremumOf(rows, field, 'max');
    default: return nums.length ? nums.reduce((a, b) => a + b, 0) : rows.length;
  }
}

/**
 * The window one `timeDimensions[].dateRange` lowers to on this face, reduced
 * to the three facts the closed vocabulary decides: the two bounds, and whether
 * the upper one is excluded.
 *
 * Structurally `@objectstack/core`'s `LoweredDateRangeWindow` — the shared
 * conformance kit's currency — so this face registers in the kit with no
 * translation of its own, and a translation layer cannot become the place the
 * fourth face quietly grows a fourth interpretation.
 */
export interface PreviewDateRangeWindow {
  readonly start: string;
  readonly end: string;
  readonly endExclusive: boolean;
}

/**
 * [#16322] Lower one `dateRange` for the draft-preview face — the FOURTH
 * analytics face, now held to the same closed vocabulary as `driver-memory`'s
 * cube face and both `service-analytics` strategies.
 *
 * ⛔ It used to degenerate to the point window `[range, range]`, exactly the
 * shape this card abolished on the other three: a VALID `last_30_days` filtered
 * `v >= 'last_30_days' && v <= 'last_30_days~'` — **zero rows, silently** —
 * while the published chart beside it answered a real window. That is precisely
 * the continuity a draft preview exists to provide: publish materialises the
 * SAME seed, so a preview that disagrees with the live face makes the numbers
 * jump across the publish boundary for no reason an author can see.
 *
 * The STRING arm is the closed preset vocabulary (#16041), lowered by the ONE
 * shared `resolveAnalyticsDateRangeString` the other three faces call — so this
 * is not a second interpretation but the only one — and REFUSED with the
 * ADR-0112 `400 ANALYTICS_DATE_RANGE_UNRECOGNIZED` envelope when it is not a
 * preset name. ⛔ The refusal PROPAGATES: this evaluator is reached through
 * `queryDataset`, which types its selection from `AnalyticsQuery` and never
 * Zod-parses it, so the schema door is behind it — which is the whole moment a
 * face-side refusal exists for.
 *
 * The ARRAY arm is the CALLER's explicit window and is untouched, bound for
 * bound, with the inclusive upper reading it has always had (#16179). Its
 * bare-day end means the whole day on a `datetime` column (#3777); that is the
 * shared lowering's rule, applied where {@link evaluateAnalyticsQueryOverRows}
 * expresses the window as the `{ $gte, $lte }` pair (ADR-0053 D-D1 item 8), not
 * a translation of this function's.
 *
 * @throws the ADR-0112 envelope for a string outside `DATE_RANGE_PRESETS`.
 */
export function lowerPreviewDateRange(
  dateRange: string | readonly string[],
  timezone?: string,
): PreviewDateRangeWindow {
  if (!Array.isArray(dateRange)) {
    const window = resolveAnalyticsDateRangeString(dateRange as string, { timezone });
    return { start: window.start, end: window.end, endExclusive: window.endExclusive };
  }
  // [commit 86c505286] An oddly-sized array is REFUSED, by the one
  // `explicitDateRangeWindow` every face in this package calls. ⛔ What this
  // replaced left the upper bound UNWRITTEN — `String(undefined)` is
  // `"undefined"`, and every ISO date sorts below it, so a one-entry array
  // admitted every row from `start` onward while the sibling faces read the
  // same document as one day and as all of history.
  const [start, end] = explicitDateRangeWindow(dateRange as readonly unknown[]);
  return { start, end, endExclusive: false };
}

/**
 * [ADR-0053 D-D1, amended — #5930 step 4] The draft preview's column-type
 * reader for the shared lowering (item 7), built from the host's declared type
 * of a column of the dataset's object — `sourceFieldMeta`, the same hook the
 * strategies' `declaredFieldType` reads, handed in by `queryDataset`'s preview
 * branch. Drafted seed rows carry no schema of their own; the object they are
 * drafted for does. A caller that hands no declared type cannot read
 * declarations at all, and every column then reads type-blind.
 *
 * - a column declared `datetime` is rewritten: a bare-day upper bound means
 *   the whole day, and a `$between` splits;
 * - a column declared any other type is compared as written, as the typed
 *   drivers compare it;
 * - a column the host names no type for (an object the registry does not
 *   hold yet, a key that is not a column) is read type-blind, item 7's reading
 *   for a seam that cannot read the declaration.
 *
 * [ADR-0053 D-D1 items 13-14] `timezone` is the query's: a bare day on a column
 * declared `datetime` starts at that zone's day, as the published faces read
 * it, and a column the host names no type for never takes the zone.
 */
export function declaredPreviewLowering(
  declaredType?: (field: string) => string | undefined,
  timezone?: string,
): FilterLoweringOptions {
  return {
    ...(timezone ? { dayZone: { timezone, isDeclaredDatetimeColumn: (field) => declaredType?.(field) === 'datetime' } } : {}),
    isDatetimeColumn: (field) => {
      const type = declaredType?.(field);
      return typeof type !== 'string' || type === '' ? true : type === 'datetime';
    },
  };
}

/**
 * [#21505, ADR-0053 D-A1] The draft preview compares a temporal value in its
 * STORAGE form, on both sides, as `driver-memory` does. The preview has no
 * driver, so its counterpart of the engine door is the rule that door
 * applies, `@objectstack/core`'s `temporalStorageForm`, for the kind
 * `temporalComparandKind` gives the column's declared type. A drafted row
 * keeps whatever spelling its author wrote, so the row value is put in that
 * form too, the way a driver puts it on write.
 *
 * Without it a drafted chart compared the two spellings as text. An instant
 * against a bare day, or a window end written shorter than the stored instant,
 * then counted rows the published chart does not, or missed rows it counts.
 *
 * A column the host names no type for stays as written on both sides.
 */
type PreviewTemporalKind = (field: string) => TemporalComparandKind | null;

function previewTemporalKind(declaredType?: (field: string) => string | undefined): PreviewTemporalKind {
  const kinds = new Map<string, TemporalComparandKind | null>();
  return (field) => {
    if (!kinds.has(field)) kinds.set(field, temporalComparandKind(declaredType?.(field)));
    return kinds.get(field)!;
  };
}

/** The value comparisons whose comparand takes the storage form: `driver-memory`'s arm set. */
const STORAGE_FORM_OPERATORS = new Set(['$eq', '$ne', '$gt', '$gte', '$lt', '$lte', '$in', '$nin', '$between']);

/** `value` in the storage form of `kind`; a list maps its members, as the drivers do. */
function storageForm(value: unknown, kind: TemporalComparandKind): unknown {
  return Array.isArray(value) ? value.map((v) => temporalStorageForm(v, kind)) : temporalStorageForm(value, kind);
}

/** The condition with each value comparison's comparand on a temporal column in its storage form. */
function previewStorageComparands(node: Row | undefined, kindOf: PreviewTemporalKind): Row | undefined {
  if (!node) return node;
  const out: Row = {};
  for (const [key, cond] of Object.entries(node)) {
    const kind = key.startsWith('$') ? null : kindOf(key);
    if ((key === '$and' || key === '$or') && Array.isArray(cond)) {
      out[key] = cond.map((arm) => previewStorageComparands(arm as Row, kindOf));
    } else if (key === '$not' && cond !== null && typeof cond === 'object' && !Array.isArray(cond)) {
      out[key] = previewStorageComparands(cond as Row, kindOf);
    } else if (!kind || cond == null || Array.isArray(cond)) {
      out[key] = cond;
    } else if (typeof cond !== 'object' || cond instanceof Date) {
      out[key] = temporalStorageForm(cond, kind); // implicit equality
    } else {
      out[key] = Object.fromEntries(Object.entries(cond as Row).map(([op, expected]) => [
        op,
        // [#36677] A `{ $field }` comparand names a column, not a value: the
        // referent is read from the row, which is in its storage form already.
        STORAGE_FORM_OPERATORS.has(op) && expected != null && !isFieldReference(expected) ? storageForm(expected, kind) : expected,
      ]));
    }
  }
  return out;
}

/** The row with every declared temporal field in its storage form; the same row when none moved. */
function previewStorageRow(row: Row, kindOf: PreviewTemporalKind): Row {
  let out: Row | undefined;
  for (const [field, value] of Object.entries(row)) {
    const kind = kindOf(field);
    if (!kind) continue;
    const stored = storageForm(value, kind);
    if (stored === value) continue;
    out ??= { ...row };
    out[field] = stored;
  }
  return out ?? row;
}

/** [#25778] The key a row's duration is carried under to {@link aggregate}. */
const DURATION_OPERAND = 'duration';

/**
 * [#25778] One row's duration measure: the time from `duration.from` to
 * `duration.to` in `duration.unit`, as the native-SQL face computes it
 * (`duration-measure-sql.ts`), rounded to the millisecond — or `null` when
 * either column holds no instant, which {@link aggregate} skips as SQL skips a
 * NULL. Each column reads through `utcInstantMs`, the primitive this face
 * orders instants by.
 */
function durationOf(row: Row, duration: DurationMeasureSpec): number | null {
  const from = utcInstantMs(row[duration.from]);
  const to = utcInstantMs(row[duration.to]);
  if (from === null || to === null) return null;
  return Math.round(to - from) / 1000 / DATASET_DURATION_UNIT_SECONDS[duration.unit];
}

/**
 * [#28172] The refusal for a measure {@link evaluateAnalyticsQueryOverRows}
 * is handed but the cube does not carry — the `INVALID_FIELD` / 400 envelope
 * the live faces answer a measure they cannot aggregate with, through this
 * package's one constructor for it.
 */
function undeclaredPreviewMeasureError(member: string, cube: Cube): Error {
  const declared = Object.keys(cube.measures ?? {});
  return invalidMemberError(
    `[Analytics] Measure '${member}' on cube '${cube.name}' is not one the cube carries, so the ` +
      `draft preview has nothing to aggregate for it. Valid measures: ${declared.join(', ') || '(none)'}.`,
    { member, param: 'measures', cube: cube.name },
  );
}

/** [#28977] The draft preview's row filters, lowered by {@link lowerPreviewRowFilters}. */
export interface PreviewRowFilters {
  /** Whether a drafted row passes the `where` and every window. */
  readonly matches: (row: Row) => boolean;
}

/**
 * [#28977] The draft preview's row filters, lowered: the `where`, then each
 * `timeDimensions[].dateRange` window, raising every refusal either carries.
 * {@link evaluateAnalyticsQueryOverRows} matches its rows with them.
 *
 * Exported so the preview can lower them once, where the live ObjectQL
 * strategy lowers its filter and its windows (before its column-asked-twice
 * and date-bucket doors), and hand them to the evaluator. Lowered inside the
 * evaluator, after both doors, an unrecognised `dateRange` beside either
 * fault answered the door's refusal, where both live faces answer the
 * `dateRange`'s. Arguments as {@link evaluateAnalyticsQueryOverRows}'s.
 */
export function lowerPreviewRowFilters(
  query: AnalyticsQuery,
  cube: Cube,
  declaredType?: (field: string) => string | undefined,
  whereColumns?: Readonly<Record<string, string>>,
  declaredShape?: (field: string) => ValueShapeFieldDef | undefined,
  storedJsonClass?: (field: string) => JsonColumnFieldClass | undefined,
): PreviewRowFilters {
  const aliased = Object.entries(whereColumns ?? {});
  const whereType =
    declaredType && aliased.length > 0 ? (field: string) => declaredType(whereColumns![field] ?? field) : declaredType;
  const whereRow = (r: Row): Row => {
    if (aliased.length === 0) return r;
    const out: Row = { ...r };
    for (const [member, column] of aliased) out[member] = r[column];
    return out;
  };
  const lowering = declaredPreviewLowering(whereType, query.timezone);
  // 1. Row-level filters: `where`, then timeDimension dateRanges.
  // [#19810] The operator vocabulary is decided BEFORE the rows are read, so an
  // unevaluable predicate refuses over an empty seed draft too — see
  // {@link assertPreviewCanEvaluate}.
  // [#19888] A list in the equality slot first, through the gate the published
  // `where` door runs: {@link matchesWhere} would otherwise compare each row
  // against the list's STRING form (`'won,lost'`) and chart that, for a filter
  // publish refuses `INVALID_FILTER` / 400 (ruling 乙, #19757).
  // [#20010] Then the shared face's other arms, through the same gate: a null
  // `$in` member, a null ordering comparand, a null or blank `$between` bound,
  // a scalar `$in` / `$nin`. Measured before, {@link matchesWhere} answered
  // them (`{ amt: { $lt: null } }` charted every non-NULL row) for filters
  // publish now refuses.
  // [#20035] Then the shared comparand-TYPE face, through the same gate, and
  // the rows are matched against what it RETURNS — the condition every
  // published face lowers. Measured before: an `undefined` comparand answered
  // NO row here while publish refused it 400; a plain-object or binary `$ne`
  // answered EVERY row; and a bigint within 2^53 was ordered as text
  // (`{ amt: { $gt: 2n } }` lost `amt = 10`), where publish narrows it to its
  // number and serves the right rows.
  // [ADR-0053 D-D1, amended — #5930 steps 3 and 4] Then the shared
  // `FilterCondition → FilterCondition` lowering, on what the door admitted
  // and before the vocabulary gate reads it — the `where` door's seam for this
  // face (the amendment's item 2), with filter tokens already resolved by the
  // `DatasetExecutor` that calls this evaluator (item 3). It is the one source
  // of the whole-day bound, the `$between` split and the NULL guards on this
  // face, read with the reader above: {@link matchesWhere} compares what it is
  // handed. Measured when the NULL guards arrived (step 3), they moved only the
  // rows this face read through `String()` — a row with no value against the
  // text `'null'` or `'undefined'` — onto every driver's answer.
  const lowered = lowerFilterCondition(normalizeWhereComparands(query.where), lowering);
  assertPreviewCanEvaluate(lowered);
  // [#36677] …and every `{ $field }` comparand where this face evaluates one
  // (the six scalar operators, a same-object column, no offset), refused in
  // the live faces' positions otherwise. Row-independent, so before any row.
  assertPreviewFieldReferencesEvaluable(lowered);
  // [#36168] …then a scalar comparison on a field declared multi-valued or
  // JSON-stored, refused as the live faces refuse it: a drafted row holds the
  // list, which never equals a scalar, so `$in` matched no row and `$nin`
  // matched the row it excludes. Judged once, before any row is read.
  // [#36190] …and `storedJsonClass`, the storing driver's own answer, which
  // also names a single-value media column it keeps as JSON: the live faces
  // refuse that class in the media-column words (`comparisonColumnClass`
  // decides which class a column meets, from the two inputs).
  if (declaredShape || storedJsonClass) {
    const classOf = (column: string) => comparisonColumnClass(declaredShape?.(column), storedJsonClass?.(column));
    refusePreviewJsonColumnComparisons(lowered, classOf, (member) => whereColumns?.[member] ?? member);
  }
  // [#36677] …then each `{ $field }` comparison's two columns, as the live
  // faces judge them: both declared, one comparison class
  // (`crossFieldComparisonVerdict`). A host that names no declaration is not
  // judged, and its references are compared type-blind.
  if (declaredShape) {
    refusePreviewFieldReferenceClasses(lowered, (member) => declaredShape(whereColumns?.[member] ?? member), declaredShape);
  }
  // [#21505] …then each value comparison in the temporal STORAGE form, the
  // comparand here and the row value at the match (see {@link previewTemporalKind}).
  const whereKindOf = previewTemporalKind(whereType);
  const where = previewStorageComparands(lowered, whereKindOf);
  // [#36189] …and each `where` member's declared value shape, read from the
  // column it binds to as the refusal above reads it, so `$contains` /
  // `$notContains` ask membership on a multi-valued or JSON-stored field.
  const whereShape = declaredShape
    ? (member: string) => declaredShape(whereColumns?.[member] ?? member)
    : undefined;
  // [#36862] …and the storing driver's class of that column, so the pair asks
  // membership on a single-value media column the driver keeps as JSON, as
  // the data door and the native compile ask it there.
  const whereStoredClass = storedJsonClass
    ? (member: string) => storedJsonClass(whereColumns?.[member] ?? member)
    : undefined;
  // The time window below names columns, so it reads the declarations as written.
  const windowLowering = declaredPreviewLowering(declaredType, query.timezone);
  const kindOf = previewTemporalKind(declaredType);
  const timeDims = query.timeDimensions ?? [];
  const windows: (Row | undefined)[] = [];
  for (const td of timeDims) {
    const dim = cube.dimensions?.[td.dimension];
    const field = String(dim?.sql ?? td.dimension);
    if (!td.dateRange) continue;
    // [#16322] One lowering for both arms — the closed preset vocabulary, or
    // the caller's explicit window — and a refusal for anything else.
    const { start, end, endExclusive } = lowerPreviewDateRange(td.dateRange, query.timezone);
    // [ADR-0053 D-D1 item 8, amended — #5930 step 4] The window is the
    // `{ $gte, $lte }` pair the ObjectQL strategy hands the engine (the
    // `{ $gte, $lt }` pair of a resolved preset that stops before its end),
    // on the column the rows carry, through the same lowering and reader as
    // the `where`, and matched by the same {@link matchesWhere}. So a bare-day
    // explicit end on a `datetime` column, or on one the reader cannot name,
    // covers the whole day (#3777) and drops on the last supported day
    // (#20600), and on a column declared anything else it is inclusive as
    // written. A resolved preset's ends are instants, which the lowering never
    // widens. This face kept its own copy of the rule here until #5930 step
    // 4, with a `'~'`-suffix reading of a full-timestamp end ("inclusive of
    // that instant's own sub-values") that no other face gives.
    // [#27172] On a column declared `date`, a resolved preset is the calendar
    // days it covers in the reference zone — the pair `dateRangeWindowBounds`
    // spells for the published faces, so the draft counts the published days.
    const bounds = dateRangeWindowBounds({ start, end, endExclusive }, query.timezone, declaredType?.(field) === 'date');
    const window = previewStorageComparands(lowerFilterCondition({ [field]: bounds }, windowLowering), kindOf);
    windows.push(window);
  }
  return {
    matches: (r) => {
      const columns = previewStorageRow(r, kindOf);
      return matchesWhere(previewStorageRow(whereRow(r), whereKindOf), where, whereShape, whereStoredClass, columns)
        && windows.every((window) => matchesWhere(columns, window));
    },
  };
}

/**
 * Evaluate `query` over `rows` using the cube's measure/dimension specs.
 * Mirrors the engine strategies' output contract: rows keyed by bare
 * measure/dimension names, `fields` describing each output column.
 *
 * `declaredType` is the host's declared type of a column of the drafted
 * object, which {@link declaredPreviewLowering} turns into this face's reader
 * for the shared lowering; the production caller always passes it. A caller
 * that passes none cannot read declarations, and every column then reads
 * type-blind (ADR-0053 D-D1 item 7).
 *
 * `whereColumns` maps a `where` member to the column the live strategies
 * resolve it to, for each member spelled other than its column
 * (`OBJECT.region`, a dataset dimension `zone` over `region`). The rows carry
 * columns, so the match reads each such member from its column, and the
 * declared type is the column's (#28691). The service builds it with the
 * member resolution the strategies use; a member it does not list is read as
 * written.
 *
 * `rowFilters` is the row filters {@link lowerPreviewRowFilters} lowered from
 * the same arguments, for a caller that lowered them already (#28977);
 * otherwise they are lowered here, first.
 */
export function evaluateAnalyticsQueryOverRows(
  query: AnalyticsQuery,
  cube: Cube,
  rows: Row[],
  declaredType?: (field: string) => string | undefined,
  durations?: Readonly<Record<string, DurationMeasureSpec>>,
  whereColumns?: Readonly<Record<string, string>>,
  rowFilters: PreviewRowFilters = lowerPreviewRowFilters(query, cube, declaredType, whereColumns),
): AnalyticsResult {
  const filtered = rows.filter(rowFilters.matches);
  const timeDims = query.timeDimensions ?? [];

  // 2. Grouping keys: each selected dimension (time dims bucketed).
  // [#28690] The set the live strategies project — every `dimensions` entry,
  // then every bucketed `timeDimensions` entry not already one of them — from
  // the one definition they read (`projectedDimensions`). Reading
  // `query.dimensions` alone dropped a bucketed time dimension the caller did
  // not also list there: the draft answered one total (or regions without
  // months) where both live faces answered one group per bucket.
  const dimensions = projectedDimensions(query);
  const timezone = query.timezone; // ADR-0053 Phase 2: reference tz for bucketing
  const granByDim = new Map(timeDims.filter((t) => t.granularity).map((t) => [t.dimension, t.granularity!]));
  const keyOf = (r: Row): { key: string; values: Row } => {
    const values: Row = {};
    for (const name of dimensions) {
      const dim = cube.dimensions?.[name];
      const field = String(dim?.sql ?? name);
      const raw = r[field];
      const gran = granByDim.get(name) ?? (dim?.type === 'time' && dim.granularities?.length === 1 ? dim.granularities[0] : undefined);
      values[name] = gran ? bucketDate(raw, gran, timezone) : (raw ?? null);
    }
    return { key: JSON.stringify(values), values };
  };

  const groups = new Map<string, { values: Row; rows: Row[] }>();
  for (const r of filtered) {
    const { key, values } = keyOf(r);
    const g = groups.get(key) ?? { values, rows: [] };
    g.rows.push(r);
    groups.set(key, g);
  }
  // No dimensions → a single overall group (even over zero rows: count = 0).
  if (dimensions.length === 0 && groups.size === 0) {
    groups.set('{}', { values: {}, rows: [] });
  }

  // 3. Aggregate each measure per group.
  const out: Row[] = [];
  for (const g of groups.values()) {
    const row: Row = { ...g.values };
    for (const m of query.measures) {
      // [#25778] A dataset duration measure, absent from the cube: its
      // aggregate over each row's duration, through the same arms.
      const duration = durationMeasureIn(durations, m, cube.name);
      if (duration) {
        row[m] = aggregate(g.rows.map((r) => ({ [DURATION_OPERAND]: durationOf(r, duration) })), duration.aggregate, DURATION_OPERAND);
        continue;
      }
      // [#28172] Every other measure is one the cube carries. The service
      // hands this function the cube WITH the measures the published path
      // would mint for this query (`amount_sum` → `SUM(amount)`), having
      // refused the spellings it refuses, so a measure missing here is a
      // caller that skipped that step. It is refused, never read as
      // `count(*)`: that fallback answered a misspelled measure with a
      // plausible row count while both live strategies refused it.
      const metric = cube.measures?.[m];
      if (!metric) throw undeclaredPreviewMeasureError(m, cube);
      row[m] = aggregate(g.rows, String(metric.type ?? 'count'), String(metric.sql ?? '*'));
    }
    out.push(row);
  }

  // 4. Order + paging.
  for (const [col, dir] of Object.entries(query.order ?? {}).reverse()) {
    out.sort((a, b) => (dir === 'desc' ? -1 : 1) * compare(a[col], b[col]));
  }
  const offset = query.offset ?? 0;
  const limited = out.slice(offset, query.limit != null ? offset + query.limit : undefined);

  return {
    rows: limited,
    fields: [
      // A dimension column is described by the CUBE dimension's own type — the
      // same expression `NativeSQLStrategy.buildFieldMeta` and its ObjectQL
      // sibling use (`d?.type || 'string'`), so a `date` dataset dimension is
      // `'time'` here exactly as it is on the live path. Minting `'string'` for
      // every dimension made the same column two different things depending
      // only on whether a pending seed draft existed (#16203 (b)).
      ...dimensions.map((d) => ({ name: d, type: String(cube.dimensions?.[d]?.type || 'string') })),
      // ⛔ A MEASURE column keeps the `'number'` every producer in the platform
      // mints for it, live faces included. Correcting it is one rule owned by
      // `measureResultType` (#15768/#16101) and applied at the ADR-0021
      // descriptor pass; a second copy of it here would be two implementations
      // free to drift, over a question this producer cannot answer anyway (it
      // has the cube, not the source object's declared field types).
      ...query.measures.map((m) => ({ name: m, type: 'number' })),
    ],
  };
}
