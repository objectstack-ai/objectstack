// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The Filter Protocol's operator vocabulary — the keys every backend
 * evaluates, and the prescriptions a retired operator is refused with.
 *
 * Zod-free on purpose (#40029): the console's first load reads the vocabulary
 * to judge a filter it evaluates in memory, and a module that imported the
 * filter SCHEMAS would carry the whole schema graph onto that load.
 * `filter.zod.ts` re-exports every name here, so `@objectstack/spec/data`
 * serves the same objects as before; `@objectstack/spec/browser-safe` serves
 * them too.
 */

// ============================================================================
// Constants & Metadata
// ============================================================================

/**
 * The operator keys every backend is expected to EVALUATE.
 *
 * ## This list is a runtime allowlist, not a word list (#5701)
 *
 * It reads like documentation and is used like a gate. Two consumers derive
 * enforcement from it rather than restating it — which is the right design, and
 * is exactly why an entry here is a claim about implementations, not about
 * vocabulary:
 *
 * - `driver-memory`'s `SUPPORTED_FIELD_OPERATORS` (`filter-refusal.ts`) is
 *   `new Set([...FILTER_OPERATORS, '$regex', '$options'])` — the set its shape
 *   gate ACCEPTS. Its matcher's `default:` arm then `break`s, on the documented
 *   assumption that the gate already refused anything unimplemented.
 * - `service-analytics`' `objectql-echo-operator-coverage.test.ts` asserts its
 *   compiler renders a predicate for every member.
 *
 * So a name added here before any backend implements it does not merely
 * document an intention. Measured on this branch by adding `$icontains` to this
 * array and rebuilding: `SUPPORTED_FIELD_OPERATORS.has('$icontains')` became
 * `true`, driver-memory's gate stopped refusing it, and
 * `match({ name: 'zzz' }, { name: { $icontains: 'acme' } })` returned **`true`**
 * — the predicate silently dropped, every row matched. A dropped predicate does
 * not narrow a query, it WIDENS it, and on an RLS read scope that is a
 * permission bypass rather than a degraded feature (#3948).
 *
 * ## `$icontains` JOINED this array in #6520 — the staging is over
 *
 * It was declared by `StringOperatorSchema` (`./filter.zod.ts`) and deliberately absent here
 * from #5701 until #6520, and that gap was the mechanism described above rather
 * than an oversight: adding the name while `driver-memory`'s matcher had no arm
 * flipped a loud refusal into the silent widening measured above.
 *
 * The gap closed the only way it could — **in ONE PR with the arms**, which is
 * the constraint the #6520 ruling made binding (maintainer, 2026-08-08: the word
 * list must not land ahead of the evaluators). #6520 gave every JS evaluation
 * face an ASCII fold (`foldAsciiCase` (`./filter-text-match.ts`)) in the same commit that added the
 * name here: `driver-memory` (query path, reference matcher and analytics face),
 * `driver-mongodb`, objectql's `having`, `@objectstack/formula`, and
 * `service-analytics`' three SQL compilers. So the claim this array makes —
 * *backends implement this operator* — is true of `$icontains` for the first
 * time.
 *
 * What that means for the NEXT operator is unchanged, and is the reason the
 * measurement above is kept: stage it in `FieldOperatorsSchema` (`./filter.zod.ts`) alone,
 * record it in `filter-operator-vocabulary.test.ts`, and add it here only when
 * every face can answer it. That pin now asserts an EMPTY difference between the
 * declaration and enforcement surfaces, so a name added to one and not the other
 * fails in either direction.
 *
 * ## `$like` / `$ilike` are STAGED here, on purpose (#7536)
 *
 * They are declared by `StringOperatorSchema` (`./filter.zod.ts`) and
 * `FieldOperatorsSchema` (`./filter.zod.ts`) and deliberately ABSENT from this array, which
 * is the staging direction the `$icontains` paragraph above prescribes — and
 * for exactly the mechanism it measured. Membership here is what makes
 * `driver-memory`'s `SUPPORTED_FIELD_OPERATORS` ACCEPT a name; adding `$like`
 * before that driver's matcher has an arm would turn its loud refusal into a
 * dropped predicate, i.e. every row.
 *
 * What is implemented today, and what refuses:
 *
 * | face | `$like` / `$ilike` |
 * |---|---|
 * | `driver-sql` (and `driver-sqlite-wasm`, which inherits its compiler) | ANSWERS — `LIKE` / `GLOB` per dialect, caller-bound wildcards |
 * | `driver-turso` — local (inherits `SqlDriver`) and remote (its own compiler) | ANSWERS on both transports |
 * | `driver-memory` — query path (its reference matcher answered too until commit `8fec76a2b` retired it) | ANSWERS — it widens its own `SUPPORTED_FIELD_OPERATORS` by hand, the way `driver-turso`'s remote transport has carried `$icontains` since #5702. It is the in-memory DOUBLE: an app whose tests run there and whose production runs SQL must not get a 400 for a filter that works |
 * | `@objectstack/formula` `matchesFilterCondition` | ANSWERS — `matchesLikePattern` (`./filter-text-match.ts`), so a write-side `check` agrees with the read-side SQL |
 * | `driver-mongodb`, `objectql` `having`, `service-analytics` | REFUSE, loudly, in the ADR-0112 `INVALID_FILTER` envelope — they derive acceptance from THIS array, which does not name the operator |
 *
 * That split is the point rather than a gap: #7536 exists because a `like`
 * predicate was being SILENTLY given `$contains`' meaning, and a face that
 * quietly answers a different question is strictly worse than one that
 * refuses. Clearing the staging means arms on the remaining faces in ONE PR,
 * the #6520 direction — tracked as the follow-up filed on #7536.
 *
 * ## `$empty` JOINED this array in #20446 — its staging is over
 *
 * Declared by `SpecialOperatorSchema` (`./filter.zod.ts`) and `FieldOperatorsSchema` (`./filter.zod.ts`),
 * its description the ruled per-type 「is empty」 table (ruling B on #20311,
 * record 5861435168; the spelling is ruling A on #20399, record 5865693155),
 * with `expandEmptyOperator` / `isEmptyFilterValue`
 * (`./filter-empty-operator.ts`) as the one expansion every face calls. It was
 * staged out of this array (the maintainer's amendment of ruling A, record
 * 5868169573: 「照 $like 先例分阶段」) for the mechanism measured above, until one
 * compile-surface lane card per face (#20444, #20445) had given every face its
 * arm. #20446 added it here — measured first, with `$empty` in this array and
 * no other change, on every face: no face drops the predicate — and flipped the
 * `is_empty` / `is_not_empty` lowering from `$null` to `$empty` in the same
 * commit.
 *
 * | face | `$empty` |
 * |---|---|
 * | `driver-sql` (and `driver-sqlite-wasm`, `driver-turso`'s local transport) | the field's DECLARED row, from `initObjects` / `registerObjectMetadata` / `registerExternalObject` |
 * | `driver-turso` remote transport | the declared row, through the resolver `TursoDriver` wires |
 * | `driver-memory` query path, `driver-mongodb` | the declared row, from `syncSchema` |
 * | `service-analytics` — `where` and read-scope SQL | the declared row, from the host's `sourceFieldMeta` |
 * | objectql `having`, `@objectstack/formula` `matchesFilterCondition` (and `driver-memory`'s reference matcher until commit `8fec76a2b` retired it) | by VALUE — null, `''` and `[]` are empty (they hold no declarations) |
 * | `driver-memory` analytics (cube) face | REFUSES — `INVALID_FILTER` / 400, as it refuses `$null` |
 *
 * A declared-row face asked about a column it holds NO declaration for refuses
 * the operator loudly (`INVALID_FILTER` / 400; `READ_SCOPE_COMPILE_FAILED` /
 * 500 on a read scope) and prescribes `$null`, rather than guessing a row. The
 * flip made that refusal reachable from a stored view rule, where `$null`
 * answered before: the built-in `id`, a federated object on a driver with no
 * `registerExternalObject` (the boot reports it unbound), an analytics host
 * built without `sourceFieldMeta`, and a multi-value column over a SQL dialect
 * `driver-sql` does not model. The changeset declares it as a narrowing.
 *
 * Retired operators (`$regex`, `$options`) are not here either, and never were.
 * Their prescriptions live in {@link RETIRED_FILTER_OPERATORS}.
 */
export const FILTER_OPERATORS = [
  // Equality
  '$eq', '$ne',
  // Comparison
  '$gt', '$gte', '$lt', '$lte',
  // Set & Range
  '$in', '$nin', '$between',
  // String
  '$contains', '$notContains', '$startsWith', '$endsWith', '$icontains',
  // Special
  '$null', '$exists', '$empty',
] as const;

/**
 * Logical operator keys.
 */
export const LOGICAL_OPERATORS = ['$and', '$or', '$not'] as const;

/**
 * All operator keys (field + logical).
 */
export const ALL_OPERATORS = [...FILTER_OPERATORS, ...LOGICAL_OPERATORS] as const;

export type FilterOperatorKey = typeof FILTER_OPERATORS[number];
export type LogicalOperatorKey = typeof LOGICAL_OPERATORS[number];
export type OperatorKey = typeof ALL_OPERATORS[number];

// ============================================================================
// Retired Operators — the prescriptions a refusal prints (#5701)
// ============================================================================

/** The prescription for one retired filter operator. */
export interface RetiredFilterOperatorGuidance {
  /**
   * The operator that replaces it, when one does. Absent when the retirement
   * has no successor and the fix is to restructure the query.
   */
  readonly to?: string;
  /**
   * The upgrade prescription, written as an instruction. This string IS the
   * migration doc for whoever hits it — a refusal is expected to print it
   * verbatim rather than paraphrase, so that five refusal sites say one thing.
   *
   * [#27098] PRESCRIPTION FIRST, history after. A client reads at most 500
   * characters of a refusal (`CLIENT_MESSAGE_MAX` in `@objectstack/types`), and
   * each site prints this string after a lead-in of its own naming the
   * operator, the field and {@link to}. So everything an author must WRITE —
   * every replacement operator and every "there is none, do this instead" —
   * goes in the opening sentences; why the operator was retired follows, and
   * may be cut.
   */
  readonly why: string;
}

/**
 * Filter operators that were REMOVED from the protocol, and what to write
 * instead (#5701, the #4706 ruling's contract half).
 *
 * ## What this is, and what it deliberately is not
 *
 * It is **data**: a lookup table, no behaviour (Prime Directive #2). It does
 * not reject anything, and this file's schemas are unchanged by its existence —
 * `FilterConditionSchema` (`./filter.zod.ts`) still accepts any `$`-key, because narrowing it
 * to a closed vocabulary is structurally impossible here (a nested relation
 * constraint `{ profile: { verified: true } }` and an operator object are the
 * same shape) and would reach every filter consumer at once. The #4706 ruling
 * took that trade explicitly: the spec declares, the existing refusal sites
 * enforce.
 *
 * Those sites are the five that refuse unknown operators —
 * `driver-sql`'s `default:` arm, `driver-turso`'s remote transport,
 * `driver-memory`'s `filter-refusal.ts`, `driver-mongodb`'s
 * `translateFieldOperators`, and `objectql`'s `having` — and the point of one
 * table is that they stop each writing their own sentence. When this block was
 * written, wiring them was deliberately deferred behind a hard order ("#5710
 * flips the producer, then #5702 turns these strings into refusals"), because
 * `$regex` still had one live producer on the authentication path. Both gates
 * have fired since — #5710 flipped `plugin-auth`'s adapter to `$contains`,
 * #5702 wired all five sites — so that ordering is shipped history, not
 * pending advice. Census per face, by executing `{ $regex }` and a dangling
 * `{ $options }` against each (re-verified 2026-08, #6993): all five print
 * this table's `why` verbatim; the four driver faces throw it in the ADR-0112
 * envelope (`INVALID_FILTER` / 400 — `driver-sqlite-wasm` and both turso
 * transports inherit or mirror it), while `having`'s refusal is still a bare
 * `Error` carrying the sentence without `code`/`status` — the one open half,
 * tracked as #7047.
 *
 * ## Why `$regex` was retired rather than implemented (#4706)
 *
 * It was never in {@link FILTER_OPERATORS} — it was an undeclared operator that
 * one producer emitted and four consumers grew arms for, each reading it
 * differently. `driver-sql` compiled it to a substring `LIKE` with the value
 * LIKE-escaped, so it was not a regex at all: `a.b` matched only the literal
 * `a.b`. `driver-memory` ran it as a real `RegExp`, so the same filter matched
 * `axb` too, and an invalid pattern was caught and answered `false` — zero rows,
 * in silence. Implementing a real regex on all five was rejected as
 * structurally impossible: turso's remote transport speaks a wire protocol with
 * no way to register a SQLite `REGEXP` function.
 *
 * The replacement is the case-insensitive containment the one real producer
 * actually wanted: `StringOperatorSchema` (`./filter.zod.ts`)'s `$icontains`.
 */
export const RETIRED_FILTER_OPERATORS: Readonly<
  Record<string, RetiredFilterOperatorGuidance>
> = Object.freeze({
  $regex: {
    to: '$icontains',
    why:
      'Use `$icontains` for the case-insensitive substring search `$regex` was almost always used '
      + 'for, or `$contains` for a case-sensitive one; a pattern that genuinely needs a regex has no '
      + 'filter-level replacement, so narrow with the declared operators and match in application '
      + 'code. Both match the comparand literally, so "." and "%" are ordinary characters, and '
      + '`$icontains` folds ASCII case. `$regex` was never declared by the Filter Protocol and is '
      + 'retired under ADR-0049 enforce-or-remove: it is refused here, never reinterpreted. It could '
      + 'not mean one thing across the backends: driver-sql compiled it to a LIKE-escaped substring '
      + 'match (so "a.b" matched only the literal "a.b"), driver-memory evaluated it as a real '
      + 'RegExp (so it also matched "axb", and an invalid pattern silently matched nothing), and '
      + 'a real regex is not implementable on all five — driver-turso\'s remote transport cannot '
      + 'register a SQLite REGEXP function over its wire protocol.',
  },
  $options: {
    to: '$icontains',
    why:
      'Delete `$options`, and write `$icontains` for the case-insensitive match `$options: "i"` '
      + 'asked for: it says that in the operator name and folds ASCII case on every backend. '
      + '`$options` was never a predicate — it was the regex-flags companion to `$regex`, which is '
      + 'retired under ADR-0049 enforce-or-remove — and on its own, with no `$regex` beside it, it '
      + 'never constrained anything.',
  },
});
