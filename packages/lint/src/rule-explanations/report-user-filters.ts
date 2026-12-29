// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import type { RuleExplanation } from '../rule-explanations.js';

// ── Report user filters (`validate-report-user-filters.ts`) ──────────────────

const REPORT_USER_FILTER_SHARED_PARAGRAPHS: readonly string[] = [
  'A report\'s `userFilters: { dimensions: [...] }` gives its reader one record picker per named ' +
    'dimension of the dataset the report binds, and a choice filters the object field that dimension ' +
    'reads. So each name must be a dimension the dataset declares, and its field must point to records: ' +
    'a `lookup`, `master_detail`, `tree` or `user` field, on the dataset\'s object or over a ' +
    'relationship path.',
  'A named dimension need not be in the report\'s `rows` or `columns`. To let the reader narrow a stock ' +
    'report by item group, declare a dimension over `item.item_group` in the dataset, with `item` in its ' +
    '`include`, and name that dimension.',
  'The report schema parses without the dataset, so it checks only the shape of `userFilters`; this rule ' +
    'is the dataset-aware half and runs on `os validate`, `os build` and when a report is published. Not ' +
    'judged here: a report whose `dataset` resolves to nothing (`chart-dataset-unknown` reports that ' +
    'once), a dimension whose object this stack does not carry, and a `joined` report, whose ' +
    '`userFilters` the schema refuses.',
];

export const REPORT_USER_FILTER_DIMENSION_UNKNOWN_EXPLANATION: RuleExplanation = {
  rule: 'report-user-filter-dimension-unknown',
  covers: 'which dimensions a report can offer its reader as filters',
  paragraphs: REPORT_USER_FILTER_SHARED_PARAGRAPHS,
};

export const REPORT_USER_FILTER_DIMENSION_NOT_REFERENCE_EXPLANATION: RuleExplanation = {
  rule: 'report-user-filter-dimension-not-reference',
  covers: 'why a report filter must point to records',
  paragraphs: REPORT_USER_FILTER_SHARED_PARAGRAPHS,
};
