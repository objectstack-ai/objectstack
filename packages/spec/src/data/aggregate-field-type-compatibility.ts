// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Aggregate × field-type compatibility — the ONE table saying which
 * `AggregationFunction` may be applied to a field of which `FieldType`
 * (#16353; director ruling, decision batch #59, 2026-09-06: "both legs, table
 * in spec"; the boolean rows by decision batch #80, 2026-09-08, commit ed7243d52 — see
 * below). A `DatasetMeasure` pairs an `aggregate` with a `field`; this
 * table is the contract both consumer legs execute — the compile-time refusal
 * in the dataset compiler (#16099) and the authoring-time lint rule — so the
 * two cannot drift into two accounts of one pair. The table has a third
 * reader, the engine's `aggregate` door, which refuses a query-time pair the
 * table refuses, on every row: `count_distinct` since #20808 (the JSON-stored
 * rows below), and `sum`, `avg`, `min` and `max` since #20914 (`count` refuses
 * no type, so its row never refuses there).
 *
 * ## Why this exists
 *
 * Nothing between author and driver correlated a measure's `aggregate` with
 * the field's type. `avg` over a `Field.datetime` compiled to `AVG(col)` and
 * reached the backend, where the answer is a property of the dialect rather
 * than of the data: one SQL family averages whatever the column's storage form
 * is, another rejects the call outright. Two backends, one metadata document,
 * two answers — the shape Prime Directive #12 exists to remove. Which pairs
 * are accepted is therefore a narrowing of a published acceptance set,
 * declared ONCE here and refused at authoring / compile time — never
 * tolerated in a consumer with a fallback.
 *
 * ## The rule
 *
 * | Aggregate | Accepted field types |
 * |---|---|
 * | `count` | every `FieldType` — counting rows reads no arithmetic off the value |
 * | `count_distinct` | every `FieldType` EXCEPT the JSON-stored ones — the structured-JSON class and the multi-option types, whose values no two backends compare for equality alike (#20808, see below) |
 * | `sum` | the numeric class EXCEPT `percent` — a rate does not add (see `isIncoherentAggregate`) — plus the boolean class |
 * | `avg` | the numeric class, `percent` included, plus the boolean class |
 * | `min`, `max` | the numeric class plus the temporal class — both return a value of the field's OWN type (#15768) — plus the boolean class |
 * | every other pair | refused |
 *
 * ## How the ruling's categories resolve against the real membership
 *
 * The ruling named its buckets by category ("numeric", "`integer`-class",
 * "temporal"); this file resolves each against the `FieldType` enum through
 * the `field-value.zod` semantic classes — the sets the SQL DDL actually
 * stores by:
 *
 * - **numeric** = `NUMERIC_VALUE_TYPES`: `number`, `currency`, `percent`,
 *   `rating`, `slider`, `progress`, `summary`. "`integer`-class" is not a
 *   `FieldType` member — `integer` / `int` are driver-internal column aliases
 *   (`type-compat.ts`, `sql-driver.ts`) — so it resolves to the integer-valued
 *   authorable members `rating`, `slider`, `progress`, which the driver stores
 *   as REAL columns beside `number`. `summary` is a roll-up persisted as a
 *   numeric column.
 * - **temporal** = `CALENDAR_DATE_TYPES` ∪ `INSTANT_TYPES` ∪ `CLOCK_TIME_TYPES`:
 *   `date`, `datetime`, `time`. The ruling named the first two; `time` is the
 *   third temporal class and takes the same treatment: its stored form is a
 *   dialect question exactly like the other two (native TIME on Postgres and
 *   MySQL `TIME(3)`, canonical `HH:MM:SS[.fff]` TEXT on SQLite — #3994), the
 *   canonical form orders chronologically on every one of them, and
 *   `AnalyticsResult.fields[].type` already describes `min` / `max` over it as
 *   temporal (#15768, `TEMPORAL_SOURCE_FIELD_TYPES`). So it sits beside the
 *   two members the ruling named.
 * - **boolean** = `BOOLEAN_VALUE_TYPES`: `boolean`, `toggle`. In every
 *   arithmetic / order row on the authority of maintainer ruling #11152
 *   (2026-08-28): booleans aggregate as NUMBERS on every backend, with no
 *   per-aggregate exception. That ruling is pinned by the spec's own
 *   conformance suite (`AGGREGATION_CASES` in `aggregation-conformance.ts`:
 *   `sum(flag)=3`, `avg(flag)=0.5`, `min(flag)=0`, `max(flag)=1`, enrolled on
 *   six backends) and implemented by `driver-sql`, which casts a boolean
 *   aggregand to `int` on Postgres so that the one dialect storing a real
 *   `boolean` column answers the same numbers (#11635). Batch #59's "every
 *   other pair: refused" never named booleans — it was a blanket default —
 *   and the director ruling of decision batch #80 (2026-09-08, commit ed7243d52,
 *   maintainer verbatim 「其他同意」, option A) holds that the specific ruling
 *   #11152 stands over that default: the four rows carry both members and
 *   nothing else moves. `avg(flag)` is the win-rate / SLA-violation-rate
 *   shape (commit 20950404c) — the reason `AGGREGATION_CASES` exists — so a table that
 *   refused it would refuse a pair every backend is REQUIRED to answer.
 * - **everything else** — the text family, option types, references, files,
 *   structured JSON, `vector`, and the computed `formula` / `autonumber` — is
 *   refused for `sum` / `avg` / `min` / `max`, the ruling's "every other pair:
 *   refused". `formula` carries a declared `returnType`, but it is VIRTUAL in
 *   SQL storage (no column is emitted), so no arithmetic aggregate can be
 *   lowered to it whatever that type says; `autonumber` is a formatted string.
 * - **JSON-stored** = `STRUCTURED_JSON_TYPES` (`json`, `composite`,
 *   `repeater`, `record`, `location`, `address`, `vector`) ∪
 *   `MULTI_OPTION_TYPES` (`multiselect`, `checkboxes`, `tags`): the types
 *   every SQL driver stores in a JSON column. They are refused for
 *   `count_distinct` on this table's own ground — "can every backend give one
 *   answer" — because no backend pair does (triage direction on #20808,
 *   2026-09-30: "`AGGREGATE_FIELD_TYPE_COMPATIBILITY` stops accepting it").
 *   Measured through `POST /api/v1/data/:object/query` over three rows, two
 *   of them holding equal values: the in-memory driver counted 3 (each row's
 *   value apart), SQLite counted 2 (equal serialized text), and PostgreSQL 16
 *   refused the statement (`could not identify an equality operator for type
 *   json`, a 500), on every member of both classes. `count` is untouched:
 *   counting rows compares no value. The one other JSON-stored shape, a
 *   multi-capable type flagged `multiple: true` (`select`, `radio`, `lookup`,
 *   `user`, `file`, `image`), is invisible to a per-TYPE table, so the engine's
 *   aggregate door refuses it by the declaration (`isMultiValueField`) beside
 *   this row's verdict. ⛔ No per-backend JSON distinctness is defined to
 *   make the pair answerable: no caller of it was measured.
 *
 * One row the ruling's default covers used to be recorded here as an OVERRIDE
 * of an existing opinion. It is SETTLED GROUND now, and the opinion it
 * overrode is retired rather than left standing beside it:
 *
 * - **The string classes** (`STRING_VALUE_TYPES`, `SINGLE_OPTION_TYPES`,
 *   `REFERENCE_VALUE_TYPES`, `autonumber`) are refused for `min` / `max`, on
 *   the ground the table has always given: the ORDER of strings is
 *   collation-dependent, so two backends can return two different "smallest"
 *   values for one metadata document. `service-analytics`' `measureResultType`
 *   (#15768) used to type those results as a supported `'string'`, which is the
 *   opinion this paragraph recorded as overridden; that branch no longer
 *   exists. The rule now reads the pair off this table before it answers at
 *   all, so a refused pair cannot carry a result type and the two declarations
 *   agree by construction rather than by review.
 *
 * ⛔ Nothing is "awaiting an amendment" here. The director ruling of decision
 * batch #127 (2026-09-13) settled the whole `min` / `max` population in one
 * pass — the string classes stay refused as batch #59 ruled, the non-string
 * classes are refused AND enforced, and `formula` is refused on this table's
 * own storage ground — and the compile leg judges all six aggregates through
 * one door. A pair refused here is refused at the door.
 *
 * ## Relation to `isIncoherentAggregate`
 *
 * That predicate (`aggregation-policy.ts`) is the SEMANTIC opinion — "does
 * this number mean anything" — and `sum` × `percent` is refused here on its
 * authority. It also flags `count_distinct` × `percent`, which this table
 * ACCEPTS: the ruling read `count_distinct` as "any type", the JSON-stored
 * narrowing above does not reach a rate, and counting distinct rates is
 * backend-consistent even where it is odd. The two stay
 * separate on purpose: this table answers "can every backend give one
 * answer", the lint warning answers "is that answer meaningful".
 *
 * ## What this module deliberately does NOT do
 *
 * It refuses nothing itself. The refusals are the consumer legs — the dataset
 * compile leg and the authoring lint leg on every row, and the engine's
 * `aggregate` door at query time, on every row too (#20808, #20914); a
 * consumer that cannot resolve a field's type (a relationship PATH it has no
 * metadata for) must NOT call the predicate with a guess — "cannot answer, do
 * not block" is the consumer's tier, not this table's.
 */

import type { AggregationFunction } from './query.zod';
import type { FieldType } from './field.zod';
// The declared type list, from its zod-free home: `FieldType` is `z.enum(FIELD_TYPES)`.
import { FIELD_TYPES } from './field-types';
import { SEARCH_VIRTUAL_TYPES } from './search-fields';

/**
 * The numeric class — the `NUMERIC_VALUE_TYPES` membership, spelled out here
 * rather than imported so that a type joining that class elsewhere is a
 * DECISION in this file (the pin test holds the two equal), never a silent
 * widening of what a backend is asked to add up.
 */
const NUMERIC_AGGREGATE_FIELD_TYPES = [
  'number', 'currency', 'percent', 'rating', 'slider', 'progress', 'summary',
] as const satisfies readonly FieldType[];

/** The numeric class minus the rate: what `sum` may add. */
const ADDITIVE_AGGREGATE_FIELD_TYPES = [
  'number', 'currency', 'rating', 'slider', 'progress', 'summary',
] as const satisfies readonly FieldType[];

/** The temporal class: `min` / `max` return a value of the field's own type. */
const TEMPORAL_AGGREGATE_FIELD_TYPES = [
  'date', 'datetime', 'time',
] as const satisfies readonly FieldType[];

/**
 * The boolean class — the `BOOLEAN_VALUE_TYPES` membership, spelled out for
 * the same reason as the numeric class above (the pin test holds the two
 * equal). Booleans aggregate as numbers on every backend with no
 * per-aggregate exception (#11152, upheld by decision batch #80 — see the
 * module TSDoc), so the class sits in all four arithmetic / order rows.
 */
const BOOLEAN_AGGREGATE_FIELD_TYPES = [
  'boolean', 'toggle',
] as const satisfies readonly FieldType[];

/** Every declared `FieldType` — the `count` row. */
const ANY_FIELD_TYPE: readonly FieldType[] = Object.freeze([...FIELD_TYPES]);

/**
 * The JSON-stored types — the `STRUCTURED_JSON_TYPES` ∪ `MULTI_OPTION_TYPES`
 * membership, spelled out for the same reason as the numeric class above (the
 * pin test holds the two equal): a type joining either class elsewhere is a
 * DECISION here. No two backends compare these values for equality alike, so
 * the `count_distinct` row is every declared `FieldType` except these (#20808
 * — see the module TSDoc).
 */
const JSON_STORED_AGGREGATE_FIELD_TYPES = [
  'json', 'composite', 'repeater', 'record', 'location', 'address', 'vector',
  'multiselect', 'checkboxes', 'tags',
] as const satisfies readonly FieldType[];

/** Every declared `FieldType` except the JSON-stored ones — the `count_distinct` row. */
const DISTINCT_COMPARABLE_FIELD_TYPES: readonly FieldType[] = Object.freeze(
  FIELD_TYPES.filter((t) => !(JSON_STORED_AGGREGATE_FIELD_TYPES as readonly string[]).includes(t)),
);

/**
 * Which `FieldType`s each `AggregationFunction` may be applied to. Total over
 * `AggregationFunction` (the `Record` key type makes a missing row a `tsc`
 * error) and total over `FieldType` (a type is classified by being in, or out
 * of, every row). Consumers read it through
 * {@link isAggregateCompatibleWithFieldType}; the table is exported so a
 * refusal can NAME the accepted set in its message.
 */
export const AGGREGATE_FIELD_TYPE_COMPATIBILITY: Readonly<Record<AggregationFunction, readonly FieldType[]>> =
  Object.freeze({
    count: ANY_FIELD_TYPE,
    count_distinct: DISTINCT_COMPARABLE_FIELD_TYPES,
    sum: Object.freeze([...ADDITIVE_AGGREGATE_FIELD_TYPES, ...BOOLEAN_AGGREGATE_FIELD_TYPES]),
    avg: Object.freeze([...NUMERIC_AGGREGATE_FIELD_TYPES, ...BOOLEAN_AGGREGATE_FIELD_TYPES]),
    min: Object.freeze([
      ...NUMERIC_AGGREGATE_FIELD_TYPES, ...TEMPORAL_AGGREGATE_FIELD_TYPES, ...BOOLEAN_AGGREGATE_FIELD_TYPES,
    ]),
    max: Object.freeze([
      ...NUMERIC_AGGREGATE_FIELD_TYPES, ...TEMPORAL_AGGREGATE_FIELD_TYPES, ...BOOLEAN_AGGREGATE_FIELD_TYPES,
    ]),
  });

/**
 * May `aggregate` be applied to a field of `fieldType`? The single predicate
 * both consumer legs call, so one pair cannot be accepted at authoring and
 * refused at compile time — and the one the engine's `aggregate` door asks for
 * a query-time pair, on every row of the table (#20808, #20914).
 *
 * Fail-closed on vocabulary AND on shape: a value outside `AggregationFunction`
 * or outside `FieldType` answers `false`, and so does anything that is not a
 * string at all. The second half is load-bearing for a refusal gate: the lint
 * leg judges metadata BEFORE it is parsed, so the value it hands in may be an
 * array or an object, and a property-key lookup alone would coerce
 * `['count']` or `{ toString: () => 'sum' }` to a member spelling and let the
 * pair through. The `string` parameter types are a convenience of the
 * signature, not a tolerance — off-vocabulary or off-shape input is refused,
 * never mapped.
 */
export function isAggregateCompatibleWithFieldType(aggregate: string, fieldType: string): boolean {
  if (typeof aggregate !== 'string' || typeof fieldType !== 'string') return false;
  if (!Object.prototype.hasOwnProperty.call(AGGREGATE_FIELD_TYPE_COMPATIBILITY, aggregate)) return false;
  const row: readonly string[] = AGGREGATE_FIELD_TYPE_COMPATIBILITY[aggregate as AggregationFunction];
  return row.includes(fieldType);
}

/**
 * The aggregates that READ the value they aggregate — the ones a field with no
 * stored value cannot answer. `count` reads no value, and `count_distinct`'s
 * row does not refuse the virtual class, so neither is here.
 */
const VALUE_READING_AGGREGATES: ReadonlySet<string> = new Set(['sum', 'avg', 'min', 'max']);

/**
 * The ONE prescription for `sum` / `avg` / `min` / `max` over a VIRTUAL field
 * — computed on read with no stored column (`SEARCH_VIRTUAL_TYPES`, which is
 * `formula`) — the pair this table refuses on its storage ground whatever the
 * field's declared `returnType` says (see the module TSDoc).
 *
 * The way to a total, an average or an extreme of a computed value is to STORE
 * it, and the platform already does that declaratively: a field of the
 * formula's return type (not a `formula`: `number` for a day count, `currency`
 * for an amount, `date` for a latest date) carrying the same `expression` is a
 * stored computed field — the engine computes it from the row every write
 * stores, on insert, on an update by id and on a batch insert, and stores the
 * result, so a client-sent value never stands (`expression` on `FieldSchema`).
 * It has a column, so the pair is accepted on it wherever the table accepts
 * that type. The RETURN type, never `number` for every formula: a `min` / `max`
 * over a date formula (a list-view group order asks exactly that) has its
 * stored answer in a `date` field, and the same expression on a `number` field
 * computes a date the record validator refuses on every write. The
 * prescription names that mechanism and nothing that needs code: a hook is no
 * answer an author on a hosted tier can always take.
 *
 * Two limits the sentence cannot carry, which the stored field has and the
 * formula did not. Rows stored before the field gained its `expression` hold
 * no value until each is written again (`os migrate stored-expressions
 * --apply` fills them, and the boot names them), so a total over them reads
 * low. And the expression is evaluated once, at the write, with the writer's
 * clock, user and permissions: one reading `now()` / `today()`, the current
 * user or `can()` keeps the value it had then, where a formula re-reads it.
 * A count stays named only as a DIFFERENT question, and by no aggregate name:
 * a count substituted for the total is a plausible wrong number (a "total leave
 * days" tile reading 3 records against a true 10 days), not a way to the
 * total, and the surfaces that print this sentence spell their counts apart (a
 * dataset measure's `count_distinct` is a list-view summary's `count_unique`).
 *
 * The refusals that prescribe a way out of the pair read this one sentence —
 * the dataset compile leg (`service-analytics`) and the authoring lint leg
 * (`@objectstack/lint`: a dataset measure, a list-view column summary or group
 * order, an object-grid aggregation; each rule's `os explain` entry holds it
 * verbatim) — so they cannot drift into several prescriptions. It is at most 200 characters: the
 * lint prints it whole as a one-line `fix:`.
 */
export const VIRTUAL_FIELD_AGGREGATE_REMEDY =
  'Computed on read, the field stores no value: make it a field of its return type with the same `expression` '
  + '(computed and stored on write) and aggregate that. Counting records is a different question.';

/**
 * The prescription a refusal of `aggregate` over a `fieldType` field prints
 * when the field is VIRTUAL — {@link VIRTUAL_FIELD_AGGREGATE_REMEDY} for a
 * refused `sum` / `avg` / `min` / `max` over a type in `SEARCH_VIRTUAL_TYPES`
 * — and `undefined` for every other pair, whose refusal keeps its own class's
 * words. Fail-closed like {@link isAggregateCompatibleWithFieldType}: a
 * non-string, or a pair the table accepts, answers `undefined`. ⛔ A
 * prescription, never a verdict: whether the pair is refused is the table's.
 */
export function virtualFieldAggregateRemedy(aggregate: string, fieldType: string): string | undefined {
  if (typeof aggregate !== 'string' || typeof fieldType !== 'string') return undefined;
  if (!VALUE_READING_AGGREGATES.has(aggregate) || !SEARCH_VIRTUAL_TYPES.has(fieldType)) return undefined;
  if (isAggregateCompatibleWithFieldType(aggregate, fieldType)) return undefined;
  return VIRTUAL_FIELD_AGGREGATE_REMEDY;
}
