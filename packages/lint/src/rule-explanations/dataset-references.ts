// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Dataset references (`validate-dataset-references.ts`) ──────────────────

export const DATASET_INCLUDE_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-include-unknown',
  covers: 'why an include entry must be a relationship',
  paragraphs: [
    'Joins are COMPILED from a dataset\'s `include` (ADR-0021): each entry must be a traversable ' +
      'relationship path — a lookup, master_detail, user or tree field, up to three hops (ADR-0071). An entry that ' +
      'resolves to nothing, or to a field that is not a relationship, produces no join at all, so ' +
      'every dimension or measure written against that prefix addresses nothing. ADR-0021 derives ' +
      'every join from the object graph, so an entry names a relationship field and never an ON clause.',
    'Resolution is the shared object graph\'s, injected columns included: `owner_id` reads as the ' +
      'lookup it is and joins, `created_at` reads as a datetime and does not. Not reported: a dataset ' +
      'whose base object this stack does not define or cannot read the fields of.',
    'To fix it, declare a relationship that exists on the join chain from the dataset\'s object, or ' +
      'drop the entry. Declaring `a.b` implicitly includes `a`. The verdict\'s "Did you mean" names the ' +
      'nearest field of the object the entry was resolved on.',
  ],
};

export const DATASET_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-field-unknown',
  covers: 'what an unresolved field path does to the query',
  paragraphs: [
    'A dimension\'s or measure\'s `field` is compiled into the analytics query as written, so a path ' +
      'that names no column addresses one that does not exist: the surface renders successfully with ' +
      'empty or wrong numbers, and nothing reports the miss. A dimension bound to such a column cannot ' +
      'group by anything; a measure bound to one cannot aggregate anything.',
    'Dashboards and reports bind a dataset\'s dimensions and measures by name, and that consumer end ' +
      'is already guarded (`widget-dimension-unknown`, `widget-measure-unknown`), so this was the quiet ' +
      'hole one level down: every binding resolves, the board renders, and the numbers are wrong. The ' +
      'rule is an error for that reason.',
    'Paths are resolved on the shared object graph — a dotted `relationship.field` path hop by hop — ' +
      'and the verdict names the hop that failed and, when one is close, the nearest declared field ' +
      '("Did you mean"). Not reported: an object this stack does not define, ' +
      'an object with no readable field map (an ADR-0015 external object, an introspected ' +
      'datasource), and a registry-injected system column, which is real at runtime.',
  ],
};

export const DATASET_FIELD_NOT_INCLUDED_EXPLANATION: RuleExplanation = {
  rule: 'dataset-field-not-included',
  covers: 'why a relationship prefix must be in include',
  paragraphs: [
    'ADR-0021 joins ONLY the relationship paths a dataset declares in `include`. A dimension, measure ' +
      'or filter path that resolves on the object graph but whose prefix was never declared compiles ' +
      'to no join, so the column is out of the query\'s reach however real it is.',
    'The path is still compiled into the analytics query as written, so it addresses a column that ' +
      'does not exist: the surface renders successfully with empty or wrong numbers, and nothing ' +
      'reports the miss.',
    'To fix it, add the prefix to `include` (declaring `a.b` implicitly includes `a`), or bind the ' +
      'position to a field on the dataset\'s own object.',
  ],
};

export const DATASET_FILTER_FIELD_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'dataset-filter-field-unknown',
  covers: 'what an unresolved filter key does',
  paragraphs: [
    'A filter KEY — on the dataset\'s scope `filter` or on a measure\'s `filter` — that names no ' +
      'column either widens the scope (the condition is dropped) or empties it (the engine compares a ' +
      'missing column). The path is compiled into the analytics query as written, so the surface ' +
      'renders successfully with empty or wrong numbers, and nothing reports the miss.',
    'All three authored filter shapes are walked — a condition object, `{ field, operator, value }` ' +
      'rules and `[field, op, value]` triples — so a filter written one way is not judged while another ' +
      'is skipped. This rule judges the KEYS; `filter-token-unknown` judges the values in the same ' +
      'position.',
  ],
};

export const DATASET_FILTER_FIELD_VIRTUAL_EXPLANATION: RuleExplanation = {
  rule: 'dataset-filter-field-virtual',
  covers: 'why a dataset cannot filter on a formula field',
  paragraphs: [
    'A `formula` field is computed when a record is read and has no stored column, so the dataset query ' +
      'refuses a filter that names one (`400 INVALID_FIELD`). The dataset\'s own `filter` is part of every ' +
      'query of the dataset, and a measure\'s `filter` of every query that selects the measure, so every ' +
      'report and widget over them shows the error and no numbers.',
    'An error at `os validate`, `os build` and the runtime publish door. Judged on a key that resolves: a ' +
      'bare key, and a dotted path ending on a related object\'s formula. A bare key names the object\'s ' +
      'field first, so a dimension of the same name does not make it filterable. An object of another ' +
      'package that this stack does not carry is not judged.',
    'To fix it, filter on the stored fields the formula reads, or keep the value in a stored field written ' +
      'when its sources change and filter on that. When a dimension of the same name reads a stored field, ' +
      'write that field\'s path as the key (`batch.expires_on`).',
  ],
};
