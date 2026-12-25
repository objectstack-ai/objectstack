// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The view filter-operator vocabulary — the canonical `ViewFilterRule.operator`
 * set, its list- and pair-valued members, the legacy alias table and the fold
 * over it.
 *
 * Moved verbatim out of `./view.zod.ts` (#40029) so a browser consumer can read
 * the vocabulary without linking zod: `./view.zod.ts` re-exports every name
 * from here, so `@objectstack/spec/ui` serves the SAME objects it always did,
 * and `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop.
 */

/**
 * Canonical filter operators for view filter rules.
 *
 * This is the SINGLE authoring vocabulary for `ViewFilterRule.operator`.
 * Exposing it as an enum (rather than a free `z.string()`) lets JSON-Schema
 * consumers — notably ObjectUI's SchemaForm — auto-render an operator
 * dropdown, and rejects genuinely unknown operators at parse time.
 *
 * Unary operators (`is_empty`, `is_not_empty`, `is_null`, `is_not_null`) take
 * no `value`. `before` / `after` are the date-friendly spellings of
 * `less_than` / `greater_than`; `between` expects a two-element `value` array.
 *
 * `icontains` (#8934) is the case-insensitive twin of `contains`: an ASCII-only
 * fold on both sides (#4706 Q1 = A — `café` does NOT match `CAFÉ`), comparand
 * LITERAL (`%`, `_` and regex metacharacters are ordinary characters). It
 * lowers to `$icontains`, which LIKE-escapes the comparand — it is NOT a
 * spelling of `ilike`/`$ilike`, which takes a raw LIKE pattern, and the two
 * must never be aliased onto each other (the #7536 boundary, restated on
 * `AST_OPERATOR_MAP` in `data/filter.zod.ts`). There is deliberately no
 * negative form: the `$` dialect has no `$notIcontains`, and this vocabulary
 * mirrors the executed set rather than widening it.
 *
 * Note: relative-date operators (`this_quarter`, `last_7_days`, …) are NOT
 * filter-rule operators — they are date-range presets and live on dashboard
 * date-range config (`DashboardFilterSchema.defaultRange`), not here.
 */
export const VIEW_FILTER_OPERATORS = [
  'equals', 'not_equals',
  'contains', 'not_contains', 'icontains',
  'starts_with', 'ends_with',
  'greater_than', 'less_than',
  'greater_than_or_equal', 'less_than_or_equal',
  'in', 'not_in',
  'is_empty', 'is_not_empty',
  'is_null', 'is_not_null',
  'before', 'after', 'between',
] as const;

export type ViewFilterOperator = (typeof VIEW_FILTER_OPERATORS)[number];

/**
 * The operators whose `value` is a LIST rather than a scalar (#6227).
 *
 * These are the authoring spellings that lower to `$in` / `$nin`
 * (`AST_OPERATOR_MAP`, `data/filter.zod.ts`), which
 * {@link https://github.com/objectstack-ai/objectstack/issues/5869 | the runtime
 * gate} requires to be arrays. Exported so a producer can ask the question the
 * schema asks instead of hard-coding its own list: `@object-ui`'s filter builder
 * decides `isMultiOperator` from a local `["in", "notIn"]` literal
 * (`components/src/custom/filter-builder.tsx`), a second dialect of exactly this
 * fact that is already one spelling adrift — `notIn` is an alias, not the
 * canonical member. One declared vocabulary, same reasoning as
 * {@link VIEW_FILTER_OPERATOR_ALIASES}.
 */
export const VIEW_FILTER_LIST_VALUE_OPERATORS = [
  'in', 'not_in',
] as const satisfies readonly ViewFilterOperator[];

/**
 * The operators whose `value` is a two-element `[min, max]` array (#6227).
 *
 * Separate from {@link VIEW_FILTER_LIST_VALUE_OPERATORS} because the check is
 * different in kind: membership takes ANY arity (`[]` included), a range takes
 * exactly two bounds.
 */
export const VIEW_FILTER_PAIR_VALUE_OPERATORS = [
  'between',
] as const satisfies readonly ViewFilterOperator[];

/**
 * [#45477] The operators whose `value` may name ANOTHER FIELD of the same
 * record, `{ $field: 'on_order_quantity' }`, instead of a value written in the
 * rule.
 *
 * They are the authoring spellings of the six scalar comparisons the query
 * engine compiles between two columns (`$eq` / `$ne` / `$gt` / `$gte` / `$lt` /
 * `$lte`, `CROSS_FIELD_COMPARISON_OPERATORS` in `@objectstack/driver-sql`);
 * `before` and `after` lower to `$lt` and `$gt`. Every other operator refuses
 * the reference on every read, so the rule schema refuses it at the save.
 */
export const VIEW_FILTER_FIELD_COMPARISON_OPERATORS = [
  'equals', 'not_equals',
  'greater_than', 'less_than',
  'greater_than_or_equal', 'less_than_or_equal',
  'before', 'after',
] as const satisfies readonly ViewFilterOperator[];

/**
 * [#45477] Does this rule `value` name another field of the record,
 * `{ $field: 'on_order_quantity' }`?
 *
 * The one test every reader of a rule asks (the schema, the build checks, the
 * console), so a value one of them reads as a reference no other reads as a
 * plain value. It answers what the value IS, never whether it is allowed: the
 * operator and the named field are judged elsewhere.
 */
export function isViewFilterFieldReference(value: unknown): value is { $field: string } {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && typeof (value as { $field?: unknown }).$field === 'string';
}

/**
 * Legacy operator spellings normalized to the canonical vocabulary above.
 *
 * These are historical shorthand (`eq`, `gt`) and camelCase (`notEquals`,
 * `greaterThan`) forms that older authoring tools and already-stored view
 * metadata may still carry. They are folded to canonical on parse so every
 * downstream consumer sees exactly one vocabulary — one strict contract, not
 * N dialects. Deprecated: new producers MUST emit the canonical forms; these
 * aliases are a migration bridge and may be dropped in a future major.
 *
 * `icontains` (#8934) deliberately has NO rows here: this table bridges
 * spellings that already live in stored metadata, and a canonical operator
 * born after the table has none — inventing "synonyms" for it would widen the
 * authoring surface rather than bridge a legacy one. Single-token canonicals
 * (`contains`, `in`, `between`) carry no camelCase/squashed folds for the same
 * reason: the folds exist per measured legacy spelling, not per operator.
 */
export const VIEW_FILTER_OPERATOR_ALIASES: Record<string, ViewFilterOperator> = {
  eq: 'equals',
  ne: 'not_equals', neq: 'not_equals', notequals: 'not_equals', notEquals: 'not_equals',
  notcontains: 'not_contains', notContains: 'not_contains',
  startswith: 'starts_with', startsWith: 'starts_with',
  endswith: 'ends_with', endsWith: 'ends_with',
  gt: 'greater_than', greaterthan: 'greater_than', greaterThan: 'greater_than',
  lt: 'less_than', lessthan: 'less_than', lessThan: 'less_than',
  gte: 'greater_than_or_equal', greaterorequal: 'greater_than_or_equal',
  greaterOrEqual: 'greater_than_or_equal', greaterThanOrEqual: 'greater_than_or_equal',
  lte: 'less_than_or_equal', lessorequal: 'less_than_or_equal',
  lessOrEqual: 'less_than_or_equal', lessThanOrEqual: 'less_than_or_equal',
  nin: 'not_in', notin: 'not_in', notIn: 'not_in',
  isempty: 'is_empty', isEmpty: 'is_empty',
  isnotempty: 'is_not_empty', isNotEmpty: 'is_not_empty',
  isnull: 'is_null', isNull: 'is_null',
  isnotnull: 'is_not_null', isNotNull: 'is_not_null',
};

/**
 * Fold a legacy operator spelling to its canonical form. Returns canonical
 * operators unchanged, maps known aliases, and returns unknown input verbatim
 * (so the enum's own validation reports it as invalid). Exported so producers
 * and renderers can normalize stored metadata against the SAME canonical map
 * the schema uses, instead of inventing a second dialect.
 */
export function normalizeFilterOperator(op: unknown): string {
  if (typeof op !== 'string') return op as string;
  if ((VIEW_FILTER_OPERATORS as readonly string[]).includes(op)) return op;
  // Own-property guard on BOTH halves. The alias table is a plain object
  // literal, so a bare index resolves `Object.prototype`'s members for an
  // off-vocabulary `op`: `constructor` handed the `Object` FUNCTION, and
  // `toString` / `valueOf` their prototype methods, out of a signature that
  // declares `string`. `op` is uncontrolled here — it arrives from stored
  // metadata and from plain-JS producers, which have no compile-time narrowing
  // at all.
  //
  // This site is the worst member of the family because it indexes the table
  // TWICE, once raw and once lower-cased: the case-folding accident that keeps
  // `toString` / `valueOf` quiet at the sibling sites (`canonicalizeSqlType`,
  // `resolveDiscoveryEnvironment`) does not exist here, so all three prototype
  // methods come back.
  //
  // The refusal value is this function's own declared one — `op` returned
  // verbatim, the trailing `return`, which is exactly what an unknown word like
  // `nope` already gets, so the enum's own validation reports it as invalid.
  // The guard only narrows: every alias that answered before is an own key.
  //
  // ⛔ Not a null-prototype table, for the reason `src/data/type-compat.ts`
  // records: a `__proto__: null` object literal does not type-check against the
  // `Record<…>` annotation at all (TS2353), and the
  // `Object.assign(Object.create(null), …)` spelling that does compile silently
  // COSTS the annotation's VALUE check — `Record<string, ViewFilterOperator>`
  // is an index signature, so it never carried a key-exhaustiveness check to
  // lose. Measured under this package's `tsconfig.json`: a bogus `ne: 'nope'`
  // reports TS2322 as a literal and is silent under `Object.assign`. A quiet
  // failure is worse than a loud one.
  //
  // ⛔ Not a list of prototype member names either — a guard that names words
  // does not survive the next prototype member.
  if (Object.prototype.hasOwnProperty.call(VIEW_FILTER_OPERATOR_ALIASES, op) && VIEW_FILTER_OPERATOR_ALIASES[op]) {
    return VIEW_FILTER_OPERATOR_ALIASES[op];
  }
  const lowered = op.toLowerCase();
  if (
    Object.prototype.hasOwnProperty.call(VIEW_FILTER_OPERATOR_ALIASES, lowered) &&
    VIEW_FILTER_OPERATOR_ALIASES[lowered]
  ) {
    return VIEW_FILTER_OPERATOR_ALIASES[lowered];
  }
  return op;
}
