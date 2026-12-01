// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Empty filter shapes (`validate-empty-combinators.ts`) ──────────────────

/**
 * The identity table both ids rest on (both write it out). The rule derives
 * its row-set words from `reduceFilterVerdict`; `validate-empty-combinators.test.ts`
 * holds this sentence to the same reduction.
 */
const EMPTY_FILTER_IDENTITIES =
  'Every backend reduces an empty shape to its boolean identity through one shared reduction ' +
  '(`reduceFilterVerdict` in `@objectstack/spec/data`): `{ $and: [] }` and `{}` reduce to TRUE ' +
  'and match EVERY row; `{ $or: [] }` and `{ $not: {} }` reduce to FALSE and match NO row. The ' +
  'asymmetry is why each finding\'s fix is per shape: a generic "empty filter" reading teaches ' +
  'the wrong fix half the time.';

/**
 * What both ids judge and what they leave alone (both write it out). The
 * filter keys are held to `FILTER_KEYS` by `validate-empty-combinators.test.ts`.
 */
const EMPTY_FILTER_SCOPE =
  'Judged: a filter literal written in the metadata, under a `filter`, `filters`, ' +
  '`runtimeFilter`, `relatedListFilter`, `filterBy` or `lookupFilters` key anywhere in a ' +
  'dashboard, object, view, report, dataset, page, app or flow (a CRUD node\'s filter included). ' +
  'The runtime is unchanged — a stack that ignores the finding runs exactly as before — and a ' +
  'filter a producer builds while serving a request never enters the metadata, so a read scope ' +
  'whose disjuncts loop down to zero keeps failing closed. Not judged: `{ FIELD: {} }` (a field ' +
  'with zero operators, another rule\'s refusal), a non-array `$and` / `$or` or non-object ' +
  '`$not` operand (the schema and the drivers refuse those by name), the array filter form, and ' +
  'an absent `filter` key, which is the canonical spelling of "no filter".';

export const FILTER_EMPTY_COMBINATOR_EXPLANATION: RuleExplanation = {
  rule: 'filter-empty-combinator',
  covers: 'what an empty combinator matches, and why it is refused',
  paragraphs: [
    EMPTY_FILTER_IDENTITIES,
    'So `$and: []` constrains nothing while it reads as a filter; `$or: []` renders the surface ' +
      'permanently empty and, on a read scope, hides every row (fail-closed by design: an empty ' +
      'disjunction never opens a read scope to the whole table); and `$not: {}` matches NO row, ' +
      'the opposite of the "no filter" an empty operand looks like. An error: no reading of the ' +
      'literal behaves as written, and a literal empty combinator is not an authoring surface.',
    'To express "no filter", DELETE the key — an absent `filter` and a filter that reduces to TRUE run ' +
      'identically, and only the absent key says so to the next reader (and to the next AI author that ' +
      'copies this metadata). If you really do want a predicate that selects nothing, ' +
      '`{ <field>: { $in: [] } }` is the declared spelling for it (an empty `$in` list matches nothing, on ' +
      'every backend) — it says so where an empty combinator only implies it. A PROGRAMMATIC producer that ' +
      'loops to zero operands keeps the runtime identity unchanged — this rule judges only what is written in ' +
      'the metadata.',
    EMPTY_FILTER_SCOPE,
  ],
};

export const FILTER_EMPTY_NODE_EXPLANATION: RuleExplanation = {
  rule: 'filter-empty-node',
  covers: 'what an empty filter node matches where it stands',
  paragraphs: [
    EMPTY_FILTER_IDENTITIES,
    'An empty node is TRUE wherever it stands. As the whole filter it matches EVERY row, exactly ' +
      'as if the key were absent, so a filter is declared and enforces nothing. As a branch of ' +
      '`$or` it is a TRUE disjunct, which ABSORBS the disjunction, so every branch beside it is ' +
      'dead (a compiler that dropped the branch instead would silently narrow the scope to the ' +
      'branches that survive, which is why the runtime absorbs). As a branch of `$and` it is the ' +
      'AND identity and contributes no condition, indistinguishable from a branch whose condition ' +
      'was lost in an edit. An error: no reading of the literal behaves as written.',
    'To express "no filter", DELETE the key — an absent `filter` and a filter that reduces to TRUE run ' +
      'identically, and only the absent key says so to the next reader (and to the next AI author that ' +
      'copies this metadata). If you really do want a predicate that selects nothing, ' +
      '`{ <field>: { $in: [] } }` is the declared spelling for it (an empty `$in` list matches nothing, on ' +
      'every backend). Otherwise delete the empty branch, or write the condition it was meant to carry.',
    EMPTY_FILTER_SCOPE,
  ],
};
