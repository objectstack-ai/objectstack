// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The filter AST array format — its operator vocabulary, the detector
 * (`isFilterAST`) and the lowering to a `FilterCondition` (`parseFilterAST`) —
 * the plain half of `./filter.zod.ts`.
 *
 * Moved verbatim out of `./filter.zod.ts` (#40029) so a browser consumer can
 * read it without linking zod: `./filter.zod.ts` re-exports every public name
 * from here, so `@objectstack/spec/data` serves the SAME objects it always did,
 * and `@objectstack/spec/browser-safe` serves them too. This module is in the
 * `./browser-safe` graph, which `check:browser-reachable-entries` holds zod-free
 * across every chunk it reaches — ⛔ no `zod` import here, direct or through a
 * relative hop (`./filter.zod` is reached by `import type` only, erased).
 *
 * `{@link}` targets that are not declared here (`FieldReferenceSchema`,
 * `FilterArraySchema`, the `FilterArray*` types, `isFieldReferenceShape`) are
 * declared in `./filter.zod.ts`.
 */

import { assertListComparandShapes } from './filter-comparand-shape';
import { normalizeFilterComparandTypes } from './filter-comparand-type';
import { fixedInnerReadOf, fixedReadLeafNameOf, isFixedReadLeaf } from './fixed-read-leaf';
import { isComposedReadableIds } from './readable-ids';
import type { FilterCondition } from './filter.zod';

/**
 * [#25808] Is `value` shaped like a `$now` anchor — a non-array object carrying
 * a `$now` key? SHAPE only, as {@link isFieldReferenceShape} is for a
 * reference: the author's intent is recognised so a malformed anchor is
 * refused by its own sentence rather than as a plain object. The resolved form
 * the engine hands the executors (`$now` holding the pinned ISO instant) is
 * the same shape.
 */
export function isNowAnchorShape(value: unknown): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) && '$now' in value;
}

// ============================================================================
// AST Array Format Detection & Validation
// ============================================================================

/**
 * Operator mapping from AST infix operators to FilterCondition `$`-prefixed
 * operators. **This is the single source of truth for the AST vocabulary** —
 * {@link VALID_AST_OPERATORS} is derived from its keys, so an operator cannot be
 * accepted by `isFilterAST()` without also having a lowering, which is how the
 * two lists silently disagreed before (#3948).
 *
 * Keys are matched case-insensitively (`convertComparison` lowercases), so only
 * lowercase spellings belong here — but underscores are NOT stripped, so a
 * spelling that exists in both `snake_case` and squashed form needs both.
 *
 * Must lower every member of `VIEW_FILTER_OPERATORS` and every key of
 * `VIEW_FILTER_OPERATOR_ALIASES` (`ui/view.zod.ts`) — those are the spellings an
 * author can declare on a `ViewFilterRule` and that stored view metadata
 * carries. `ui/` imports `data/`, so this file cannot import that vocabulary to
 * derive from it; `filter-view-operator-parity.test.ts` asserts the coverage
 * instead. Do not hand-add a view operator without running it.
 *
 * Typed with `satisfies` rather than an `Record< string, string >` annotation so
 * the KEY SET survives inference: {@link FilterArrayOperator} is
 * `keyof typeof AST_OPERATOR_MAP`, which is how the authoring type for a
 * comparison node's operator position stays derived from this one table instead
 * of becoming the third hand-written copy of the vocabulary (#3948 is what two
 * copies cost). Lookups by a runtime `string` go through
 * {@link astOperatorLowering}.
 */
export const AST_OPERATOR_MAP = {
  '=': '$eq',
  '==': '$eq',
  'equals': '$eq',
  'eq': '$eq',
  '!=': '$ne',
  '<>': '$ne',
  'ne': '$ne',
  'neq': '$ne',
  'not_equals': '$ne',
  'notequals': '$ne',
  '>': '$gt',
  'gt': '$gt',
  'greater_than': '$gt',
  'greaterthan': '$gt',
  '>=': '$gte',
  'gte': '$gte',
  'greater_than_or_equal': '$gte',
  'greaterthanorequal': '$gte',
  'greaterorequal': '$gte',
  '<': '$lt',
  'lt': '$lt',
  'less_than': '$lt',
  'lessthan': '$lt',
  '<=': '$lte',
  'lte': '$lte',
  'less_than_or_equal': '$lte',
  'lessthanorequal': '$lte',
  'lessorequal': '$lte',
  // Date comparisons. Canonical `VIEW_FILTER_OPERATORS` members with no infix
  // spelling of their own; a stored view legitimately carries them, and before
  // #3948 they had no lowering, so `isFilterAST()` refused the filter and it was
  // dropped rather than applied.
  'before': '$lt',
  'after': '$gt',
  'in': '$in',
  'nin': '$nin',
  'not_in': '$nin',
  'notin': '$nin',
  'contains': '$contains',
  'notcontains': '$notContains',
  'not_contains': '$notContains',
  // [#7536] `like`/`ilike` lower to their OWN operators, not `$contains`.
  // The former `'like': '$contains'` entry silently rewrote what the query
  // means: `$contains` LIKE-escapes the comparand and wraps it in `%…%`, so a
  // caller's own wildcards bound as literals (`%Industries` matched nothing)
  // and a wildcard-free comparand became a substring match nobody asked for.
  // `canonicalAstOperator` below always exempted these two spellings for
  // exactly that reason; the lowering the wire path takes now agrees with it.
  // (`ilike` had NO entry at all, so `isFilterAST` refused it — it enters the
  // vocabulary here with its lowering, per the #3948 single-table rule.)
  'like': '$like',
  'ilike': '$ilike',
  // [#8934] `icontains` gives the infix (and, through the parity contract, the
  // view) vocabulary the case-insensitive CONTAINS every driver already
  // executes as `$icontains` (#5702/#6520) — before this row, the capability
  // was authorable from exactly one of the three dialects. It lowers to its
  // OWN operator for the reason the [#7536] note above records one entry up:
  // `$icontains` LIKE-escapes the comparand and wraps it in `%…%` (a caller's
  // `%` is a LITERAL character), while `$ilike` passes a raw pattern. That is
  // a semantic boundary, not two spellings of one thing — `icontains` must
  // never be folded onto `ilike`/`$ilike` in either vocabulary, nor the
  // reverse. No `noticontains`: the `$` dialect has no `$notIcontains`, and
  // this table mirrors the executed set rather than widening it.
  'icontains': '$icontains',
  'startswith': '$startsWith',
  'starts_with': '$startsWith',
  'endswith': '$endsWith',
  'ends_with': '$endsWith',
  'between': '$between',
  'is_null': '$null',
  'is_not_null': '$null',
  'isnull': '$null',
  'isnotnull': '$null',
  'is_empty': '$empty',
  'is_not_empty': '$empty',
  'isempty': '$empty',
  'isnotempty': '$empty',
} satisfies Record<string, string>;

/**
 * `$`-operator lowering for one infix spelling, or `undefined` when the spelling
 * is not in the vocabulary.
 *
 * {@link AST_OPERATOR_MAP} keeps its literal key set (see its note), so it can
 * no longer be indexed by an arbitrary runtime `string`. This is the one place
 * that widens it back, so the widening is visible instead of scattered.
 */
function astOperatorLowering(op: string): string | undefined {
  return (AST_OPERATOR_MAP as Record<string, string>)[op];
}

/**
 * Set of valid AST comparison operators (case-insensitive).
 * Used by `isFilterAST()` to validate AST structure beyond `Array.isArray`.
 *
 * Derived from {@link AST_OPERATOR_MAP} rather than restated. The two were
 * separate hand-written lists that happened to agree; nothing enforced it, and
 * an operator in one but not the other is invisible — a name in the Set with no
 * lowering hits `convertComparison`'s `$${op}` fallback and reaches the driver
 * as an unknown `$`-operator, while a name in the Map but not the Set makes
 * `isFilterAST()` refuse the filter entirely. #3948.
 */
export const VALID_AST_OPERATORS = new Set(Object.keys(AST_OPERATOR_MAP));

/**
 * Canonical infix spelling for every accepted AST operator.
 *
 * `VALID_AST_OPERATORS` accepts many spellings of one comparison (`>`, `gt`,
 * `greater_than`, `greaterthan`, `after`). A driver's array-format handler wants
 * to `switch` on ONE of them, and each driver growing its own alias list is how
 * the vocabularies drifted apart in the first place. Fold here instead.
 *
 * Returns the input lowercased and unchanged when it is not a known operator, so
 * a caller's own `default:` still reports it.
 */
const CANONICAL_INFIX: Record<string, string> = {
  '$eq': '=', '$ne': '!=', '$gt': '>', '$gte': '>=', '$lt': '<', '$lte': '<=',
  '$in': 'in', '$nin': 'nin', '$contains': 'contains', '$icontains': 'icontains',
  '$notContains': 'not_contains', '$startsWith': 'starts_with',
  '$endsWith': 'ends_with', '$between': 'between',
  '$like': 'like', '$ilike': 'ilike',
};

export function canonicalAstOperator(op: string): string {
  const lower = String(op).toLowerCase();
  // Null and empty predicates carry a DIRECTION that their shared `$null` /
  // `$empty` lowering erases, so they cannot round-trip through
  // CANONICAL_INFIX — fold them by name. [#20446] The empty pair is its OWN
  // canonical name now, not `is_null` / `is_not_null`: it lowers to `$empty`
  // (the field's declared row of the 「is empty」 table), which is a different
  // question from `$null` on a text or multi-value field.
  if (lower === 'is_null' || lower === 'isnull') return 'is_null';
  if (lower === 'is_not_null' || lower === 'isnotnull') return 'is_not_null';
  if (lower === 'is_empty' || lower === 'isempty') return 'is_empty';
  if (lower === 'is_not_empty' || lower === 'isnotempty') return 'is_not_empty';
  // `like`/`ilike` used to need a hand-written exemption here: they SHARED the
  // `$contains` lowering while not being substring matches, so the generic
  // round-trip below would have folded them onto `contains` and silently
  // wrapped the value in `%…%`. #7536 gave them their own lowerings
  // (`$like`/`$ilike`), so the generic path now answers `like`/`ilike` by
  // construction — the exemption is retired, not the rule it protected.
  const dollar = astOperatorLowering(lower);
  if (!dollar) return lower;
  return CANONICAL_INFIX[dollar] ?? lower;
}

/**
 * The `$`-spelled field operator one operator spelling names, or `undefined`
 * for a spelling outside the vocabulary.
 *
 * An infix or view spelling ({@link VALID_AST_OPERATORS}, case-insensitive:
 * `contains`, `not_contains`, `notContains`, `>`, `before`, …) is lowered
 * through {@link AST_OPERATOR_MAP}, the table {@link canonicalAstOperator}
 * folds through. A `$` spelling is handed back as written: which `$` names a
 * consumer accepts is that consumer's vocabulary, not this lowering's.
 *
 * The lowering erases a direction on two pairs, as every lowering here does:
 * `is_null` and `is_not_null` both name `$null`, `is_empty` and `is_not_empty`
 * both name `$empty`. A consumer that judges by operator CLASS (which operator
 * a declared field type admits) reads this; one that needs the direction reads
 * {@link canonicalAstOperator}.
 */
export function dollarFilterOperatorOf(op: string): string | undefined {
  const spelled = String(op);
  if (spelled.startsWith('$')) return spelled;
  return astOperatorLowering(spelled.toLowerCase());
}

/**
 * Detect whether a value is a valid Filter AST array structure.
 *
 * A valid AST is one of:
 * - Comparison node: `[field: string, operator: string, value: unknown]` where operator is a known operator
 * - Logical node: `["and" | "or", ...children]` where children are valid AST nodes
 * - Legacy flat array: `[[cond], [cond], ...]` where all elements are sub-arrays (each a valid AST node)
 *
 * This replaces the naïve `Array.isArray(filter)` check, preventing accidental
 * misidentification of arbitrary arrays as filter ASTs.
 *
 * @example
 * isFilterAST(["status", "=", "active"])              // true
 * isFilterAST(["and", ["a", "=", 1], ["b", ">", 2]]) // true
 * isFilterAST([["a", "=", 1], ["b", "=", 2]])         // true (legacy)
 * isFilterAST([1, 2, 3])                               // false
 * isFilterAST("not an array")                           // false
 * isFilterAST({ status: "active" })                     // false
 */
export function isFilterAST(filter: unknown): boolean {
  if (!Array.isArray(filter) || filter.length === 0) return false;

  const first = filter[0];

  // Logical node: ["and", ...] or ["or", ...]
  if (typeof first === 'string') {
    const lower = first.toLowerCase();
    if (lower === 'and' || lower === 'or') {
      return filter.length >= 2 && filter.slice(1).every((child: unknown) => isFilterAST(child));
    }

    // Comparison node: [field, operator, value]
    if (filter.length >= 2 && typeof filter[1] === 'string') {
      return VALID_AST_OPERATORS.has(filter[1].toLowerCase());
    }
  }

  // Legacy flat array: [[cond], [cond], ...]
  if (filter.every((item: unknown) => isFilterAST(item))) {
    return filter.length > 0;
  }

  return false;
}

// ============================================================================
// AST Array → FilterCondition Conversion
// ============================================================================

/**
 * [#7597] Is this comparand a Filter Protocol FIELD REFERENCE — the
 * {@link FieldReferenceSchema} shape `{ $field: 'other_column' }`?
 *
 * The `$field` value must be a STRING, which is what the schema declares. The
 * predicate deliberately matches `driver-sql`'s `fieldReferenceOf`: a comparand
 * whose `$field` is not a string is not a field reference on any path, so it
 * keeps the literal lowering below and is refused downstream as the
 * uncompilable object it is — rather than being promoted here into a `$eq` the
 * drivers would then have to un-recognise.
 */
function isFieldReferenceComparand(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  return typeof (value as Record<string, unknown>).$field === 'string';
}

/**
 * Convert a single AST comparison node `[field, operator, value]` to a FilterCondition object.
 */
function convertComparison(node: [string, string, unknown]): FilterCondition {
  const [field, operator, value] = node;
  const op = operator.toLowerCase();

  // Special case: equality shorthand. `equals`/`eq` are the view vocabulary's
  // spellings of the same thing and must produce the same output, or one filter
  // would compile two different ways depending on how the author spelled it.
  //
  // [#7597] …with ONE comparand excepted: a `{ $field }` reference. The
  // implicit-equality form `{ field: comparand }` says "equals" only because a
  // LITERAL sitting in a field's value position means equality. A field
  // reference sitting there produces `{ amount: { $field: 'budget' } }` — an
  // object whose only key starts with `$`, which every consumer reads as an
  // OPERATOR SPEC named `$field`, not as a comparand. Nothing implements that
  // operator: the in-memory evaluator (`matches-filter.ts` `evalField` →
  // `evalOp`) has no arm for it and answers its fail-closed `false`, so the
  // filter silently matched NO record, while `['amount', '>', ref]` — which
  // keeps its operator — worked on both paths. Two spellings of one intent,
  // two fates, and the losing one is silent.
  //
  // So the reference comparand is lowered to the EXPLICIT `$eq` spelling, which
  // is the spelling both evaluation paths already implement (the memory
  // evaluator resolves the reference in `resolveValue`; `driver-sql` compiles it
  // to a column-to-column comparison, #5222). This is a change to what the ARRAY
  // SUGAR produces and nothing else — a hand-authored bare
  // `{ field: { $field: … } }` FilterCondition keeps exactly today's fate
  // (memory fail-closed `false`; SQL's refusal naming `$eq`), because the
  // evaluator's unknown-operator posture is #6520's decision and stands.
  //
  // All four `$eq` spellings of {@link AST_OPERATOR_MAP} are covered — the
  // condition below is that key set, and `filter.test.ts` pins the two lists
  // together so a fifth spelling cannot enter the map and miss this branch.
  // [#25808] …and a `$now` anchor, for the same reason: `{ at: { $now: true,
  // addDays: 1 } }` reads as an operator spec named `$now`, which nothing
  // implements, so the anchor is lowered to the explicit `$eq` too.
  if (op === '=' || op === '==' || op === 'equals' || op === 'eq') {
    return isFieldReferenceComparand(value) || isNowAnchorShape(value)
      ? ({ [field]: { $eq: value } } as FilterCondition)
      : ({ [field]: value } as FilterCondition);
  }

  // Null / empty predicates — direction comes from the operator NAME, not the
  // (filler) value: the ObjectUI client sends a truthy placeholder value for
  // both `isnull` and `isnotnull`, so keying off `value` would collapse them.
  // [#20446] The empty pair lowers to `$empty`, its ruled spelling (ruling A
  // on #20399, record 5865693155), typelessly: each face expands it by the
  // field's DECLARED row (`expandEmptyOperator`), so a stored 「is empty」 on a
  // text field also finds `''` and on a multi-value field also finds `[]`
  // (ruling B on #20311). It lowered to `$null` while `$empty` was staged out
  // of `FILTER_OPERATORS`; the face that holds no declaration for the column
  // now refuses it loudly (prescribing `$null`) where `$null` answered.
  if (op === 'is_null' || op === 'isnull') {
    return { [field]: { $null: true } } as FilterCondition;
  }
  if (op === 'is_not_null' || op === 'isnotnull') {
    return { [field]: { $null: false } } as FilterCondition;
  }
  if (op === 'is_empty' || op === 'isempty') {
    return { [field]: { $empty: true } } as FilterCondition;
  }
  if (op === 'is_not_empty' || op === 'isnotempty') {
    return { [field]: { $empty: false } } as FilterCondition;
  }

  const mapped = astOperatorLowering(op);
  if (mapped) {
    return { [field]: { [mapped]: value } } as FilterCondition;
  }

  // Fallback: use the operator as-is with $ prefix
  return { [field]: { [`$${op}`]: value } } as FilterCondition;
}

/**
 * Parse a filter from AST array format to FilterCondition object format.
 *
 * The AST array format is used by the ObjectUI client and the `FilterBuilder`:
 * - Comparison: `[field, operator, value]` → `{ field: value }` or `{ field: { $op: value } }`
 * - Logical AND: `["and", cond1, cond2, ...]` → `{ $and: [...] }`
 * - Logical OR: `["or", cond1, cond2, ...]` → `{ $or: [...] }`
 *
 * If the input is already a FilterCondition object (not an array), it is returned as-is.
 * If the input is `null` or `undefined`, it is returned as-is.
 *
 * ## This is the comparand SHAPE door (#5869) and TYPE door (#7872)
 *
 * [#9228] Whatever this function returns has first passed
 * {@link assertListComparandShapes}: `$in` / `$nin` carry an ARRAY and
 * `$between` a `[min, max]` pair, or the call is refused with the
 * `INVALID_FILTER` / 400 envelope (for a condition carrying a fixed-read leaf,
 * `INTERNAL_ERROR` / 500 instead: the exception at the end of this section). That gate used to run only at the engine's
 * lowering seam, so a caller that lowered a filter here and handed it straight
 * to a driver (`InMemoryDriver.find()` — an embedder, and this repo's own
 * driver conformance suites) met nothing: the shape was carried by mingo's
 * coercion of a non-array `$in`/`$nin` operand until mingo 7.2.3 removed it,
 * and from 7.2.4 on it escapes as a raw third-party `TypeError` with no `code`
 * and no `status`. Shape first, then type — the same order the engine's own
 * seam applies, so one input gets one verdict whichever door it came in by.
 *
 * Whatever this function returns — the lowered AST form or the object
 * passthrough — has then passed {@link normalizeFilterComparandTypes}: every
 * LITERAL comparand is one of the accepted six types
 * (`string | number | bigint | boolean | null | Date`), an exact-range
 * `bigint` has been narrowed to its number (copy-on-write, so the object
 * passthrough returns the same reference unless a bigint was narrowed), and
 * everything else has been refused with the `INVALID_FILTER` / 400 envelope.
 * The object form used to pass through this function UNEXAMINED, which is how
 * five drivers came to answer an unsupported comparand type five ways
 * (#7956's divergence matrix); the door module's header carries the ruling.
 *
 * [ADR-0155 D4] The one exception to both doors' envelope: when either refuses
 * a condition that carries a fixed-read leaf, the refusal is `INTERNAL_ERROR` /
 * 500, naming the leaf and not its inputs ({@link refuseFixedReadLeafAtParse}).
 *
 * @example
 * // Simple condition
 * parseFilterAST(["status", "=", "active"])
 * // → { status: "active" }
 *
 * @example
 * // Compound AND
 * parseFilterAST(["and", ["priority", "=", "high"], ["status", "=", "active"]])
 * // → { $and: [{ priority: "high" }, { status: "active" }] }
 *
 * @example
 * // Object passthrough
 * parseFilterAST({ status: "active" })
 * // → { status: "active" }
 */
export function parseFilterAST(filter: unknown, context?: string): FilterCondition | undefined {
  const lowered = lowerFilterAST(filter);
  if (lowered === undefined) return undefined;
  // [#9228] `context` is the optional caller prefix (`find('deal')`) both doors
  // already take — the engine's #5346 refusal-wording contract. It is passed
  // through rather than minted here so the engine's array branch keeps the
  // exact message it has pinned since #6209, now that the shape gate refuses
  // one step earlier than the engine's own call to it.
  try {
    assertListComparandShapes(lowered, context);
    return normalizeFilterComparandTypes(lowered, context);
  } catch (refused) {
    // [ADR-0155 D4, plan step 5] A condition carrying a fixed-read leaf is
    // refused in D4's envelope instead, whichever door refused it; see
    // {@link refuseFixedReadLeafAtParse}.
    refuseFixedReadLeafAtParse(lowered, context);
    throw refused;
  }
}

/**
 * [ADR-0155 D4, plan step 5: the array-form `in` / `nin` decision] When either
 * door of {@link parseFilterAST} refuses what it lowered and the condition
 * carries a fixed-read leaf (`SharedRecordIds`), the refusal is ADR-0139 D3's
 * envelope, `INTERNAL_ERROR` / 500, naming the first leaf, ⛔ not the door's
 * `INVALID_FILTER` / 400. The shape door refuses the leaf as an array-form
 * `in` / `nin` comparand (a non-list); the type door refuses it as a list
 * member, or as a scalar operator's comparand (`!=`, `>` and the rest), where
 * it reads as a plain object.
 *
 * No request can spell the leaf (its brand is a symbol no JSON carries) and its
 * one producer places it in the object form at the engine's seam, never in the
 * array form this function lowers, so a leaf here is the in-process code that
 * wrote it: D4's reason for the envelope. The 400 was also the wrong answer to
 * relay: a 4xx message reaches the caller, and both doors' messages printed
 * the leaf's inputs, a principal's id among them. This message names the leaf
 * by its name and table only. A leaf neither door refuses (an array-form `=`)
 * is lowered by reference and refused at the engine's seam, as before.
 */
function refuseFixedReadLeafAtParse(condition: unknown, context: string | undefined): void {
  const onPath = new Set<object>();
  const find = (value: unknown, at: string): { at: string; leaf: unknown } | null => {
    if (isFixedReadLeaf(value)) return { at, leaf: value };
    if (isComposedReadableIds(value)) return find(value.scope, `${at}.scope`);
    if (value === null || typeof value !== 'object' || onPath.has(value)) return null;
    onPath.add(value);
    try {
      const entries: [string, unknown][] = Array.isArray(value)
        ? value.map((item, i) => [`${at}[${i}]`, item])
        : Object.keys(value).map((key) => [`${at}.${key}`, (value as Record<string, unknown>)[key]]);
      for (const [path, item] of entries) {
        const found = find(item, path);
        if (found) return found;
      }
      return null;
    } finally {
      onPath.delete(value);
    }
  };
  const found = find(condition, 'where');
  if (found === null || !isFixedReadLeaf(found.leaf)) return;
  const err = new Error(
    `${context ? `${context}: ` : ''}${found.at} holds a ${fixedReadLeafNameOf(found.leaf)} leaf, a fixed read of ` +
      `'${fixedInnerReadOf(found.leaf).table}', in a condition parseFilterAST refuses: only the engine's seam places ` +
      'such a leaf, in the object form { id: { $in: leaf } } (ADR-0155 D1, D4). Refused rather than read as a ' +
      'comparand; write the leaf into the object-form where the engine is handed.',
  ) as Error & { code: 'INTERNAL_ERROR'; status: 500; httpStatus: 500 };
  err.code = 'INTERNAL_ERROR';
  err.status = 500;
  err.httpStatus = 500;
  throw err;
}

/**
 * The lowering half of {@link parseFilterAST} — exactly its historical body,
 * recursion included, split out so the comparand-type door (#7872) runs ONCE
 * over the finished condition rather than once per recursion level.
 */
function lowerFilterAST(filter: unknown): FilterCondition | undefined {
  if (filter == null) return undefined;
  if (!Array.isArray(filter)) return filter as FilterCondition;
  if (filter.length === 0) return undefined;

  const first = filter[0];

  // Logical node: ["and", cond1, cond2, ...] or ["or", cond1, cond2, ...]
  if (typeof first === 'string' && (first.toLowerCase() === 'and' || first.toLowerCase() === 'or')) {
    const logicOp = `$${first.toLowerCase()}` as '$and' | '$or';
    const children = filter.slice(1).map((child: unknown) => lowerFilterAST(child)).filter(Boolean) as FilterCondition[];
    if (children.length === 0) return undefined;
    if (children.length === 1) return children[0];
    return { [logicOp]: children } as FilterCondition;
  }

  // Comparison node: [field, operator, value]
  if (filter.length >= 2 && typeof first === 'string') {
    return convertComparison(filter as [string, string, unknown]);
  }

  // Legacy flat array: [[field, op, val], [field, op, val], ...]
  // All elements are sub-arrays → treat as implicit AND
  if (filter.every((item: unknown) => Array.isArray(item))) {
    const children = filter.map((child: unknown) => lowerFilterAST(child)).filter(Boolean) as FilterCondition[];
    if (children.length === 0) return undefined;
    if (children.length === 1) return children[0];
    return { $and: children } as FilterCondition;
  }

  return undefined;
}
