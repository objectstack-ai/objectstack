/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: a filter on one field of a related record is a condition
 * row on the path `<lookup>.<field>`, sent in the nested-relation form the
 * server reads, and read back from that form as the same row.
 */

import { describe, expect, it } from 'vitest';
import { ViewFilterRuleSchema } from '@objectstack/spec/ui';
import { isFilterAST, parseFilterAST, VIEW_FILTER_OPERATORS } from '@objectstack/spec/browser-safe';
import {
  comparesDottedName,
  lowerRelatedConditions,
  omitRelatedConditions,
  relatedConditionPaths,
  relatedConditionRow,
  toFilterNode,
} from '../filter-converter';
import type { FieldContainerLike } from '../predicate-record';

const FIELDS = {
  name: { type: 'text' },
  stage: { type: 'select' },
  account: { type: 'lookup', reference: 'crm_account' },
  parent_order: { type: 'master_detail', reference: 'sales_order' },
  contacts: { type: 'lookup', reference: 'crm_contact', multiple: true },
  owner: { type: 'user' },
  address: { type: 'address' },
} as unknown as FieldContainerLike;

/** What each operator the filter offers asks of the related field, and the value a row on it holds. */
const OPERATORS: ReadonlyArray<[operator: string, value: unknown, condition: unknown]> = [
  ['equals', 'technology', 'technology'],
  ['not_equals', 'technology', { $ne: 'technology' }],
  ['in', ['technology', 'finance'], { $in: ['technology', 'finance'] }],
  ['not_in', ['technology'], { $nin: ['technology'] }],
  ['contains', 'tech', { $contains: 'tech' }],
  ['not_contains', 'tech', { $notContains: 'tech' }],
  ['icontains', 'tech', { $icontains: 'tech' }],
  ['starts_with', 'te', { $startsWith: 'te' }],
  ['ends_with', 'gy', { $endsWith: 'gy' }],
  ['greater_than', 5, { $gt: 5 }],
  ['less_than', 5, { $lt: 5 }],
  ['greater_than_or_equal', 5, { $gte: 5 }],
  ['less_than_or_equal', 5, { $lte: 5 }],
  ['between', [1, 5], { $between: [1, 5] }],
  ['is_empty', undefined, { $empty: true }],
  ['is_not_empty', undefined, { $empty: false }],
  ['is_null', undefined, { $null: true }],
  ['is_not_null', undefined, { $null: false }],
];

describe('a condition on a related field, sent and read back', () => {
  it.each(OPERATORS)('%s goes out nested under the lookup and reads back as the same row', (operator, value, condition) => {
    const row = { field: 'account.industry', operator, ...(value === undefined ? {} : { value }) };
    // A view keeps the row in the rule form the spec already declares, as it is.
    expect(ViewFilterRuleSchema.parse(row)).toEqual(row);
    const node = lowerRelatedConditions(toFilterNode([row]), FIELDS);
    expect(node).toEqual([['account', '=', { industry: condition }]]);
    expect(isFilterAST(node)).toBe(true);
    expect(parseFilterAST(node)).toEqual({ account: { industry: condition } });
    expect(relatedConditionRow('account', { industry: condition })).toEqual(row);
  });

  it('covers every operator a view filter may store that this row can hold', () => {
    const covered = new Set(OPERATORS.map(([operator]) => operator));
    expect(VIEW_FILTER_OPERATORS.filter((operator) => !covered.has(operator))).toEqual(['before', 'after']);
    expect(lowerRelatedConditions(['account.since', 'before', '2026-01-01'], FIELDS))
      .toEqual(['account', '=', { since: { $lt: '2026-01-01' } }]);
  });

  it('rewrites inside groups, beside conditions of the list itself', () => {
    const node = toFilterNode([
      { field: 'stage', operator: 'equals', value: 'won' },
      { or: [{ field: 'account.industry', operator: 'equals', value: 'a' }, { field: 'parent_order.total', operator: 'is_empty' }] },
    ]);
    expect(lowerRelatedConditions(node, FIELDS)).toEqual([
      ['stage', 'equals', 'won'],
      ['or', ['account', '=', { industry: 'a' }], ['parent_order', '=', { total: { $empty: true } }]],
    ]);
  });

  it.each([
    ['a field of the object', ['stage', '=', 'won']],
    ['a key of a JSON field', ['address.city', '=', 'Paris']],
    ['a list of records', ['contacts.email', '=', 'x']],
    ['a person', ['owner.email', '=', 'x']],
    ['two hops', ['account.owner.name', '=', 'x']],
    ['a comparison with a field of this row', ['account.industry', '=', { $field: 'stage' }]],
    ['a comparand the spec refuses', ['account.industry', 'in', 'technology']],
    ['a condition already nested', ['account', '=', { industry: 'technology' }]],
  ])('leaves %s as it was written', (_label, node) => {
    expect(lowerRelatedConditions(node, FIELDS)).toBe(node);
  });

  it('leaves every path as it was written while the fields are not known', () => {
    const node = ['account.industry', '=', 'technology'];
    expect(lowerRelatedConditions(node, undefined as unknown as FieldContainerLike)).toBe(node);
  });

  it.each([
    ['several fields', { industry: 'a', rating: 'b' }],
    ['several operators', { revenue: { $gte: 1, $lt: 9 } }],
    ['a relation of the related record', { owner: { name: 'x' } }],
    ['no value', { industry: null }],
    ['an operator on the lookup itself', { $in: ['a'] }],
    ['an operator nobody declares', { industry: { $like: 'a' } }],
    ['a flag that is no flag', { industry: { $empty: 'yes' } }],
  ])('reads no row from %s', (_label, condition) => {
    expect(relatedConditionRow('account', condition)).toBeUndefined();
  });
});

describe('leaving related conditions out', () => {
  const node = [
    'and',
    ['stage', '=', 'won'],
    ['account', '=', { industry: 'a', old: 'b' }],
    ['or', ['account', '=', { old: { $empty: true } }], ['parent_order', '=', { total: 5 }]],
    ['account', '=', 'acc-1'],
    ['account.region', '=', 'emea'],
  ];

  it('names every path the filter compares', () => {
    expect(relatedConditionPaths(node)).toEqual(['account.industry', 'account.old', 'parent_order.total', 'account.region']);
    expect(relatedConditionPaths(['account', '=', { $in: ['a'] }])).toEqual([]);
    expect(relatedConditionPaths(undefined)).toEqual([]);
  });

  it('says whether a filter compares a dotted name, and a nested condition is none', () => {
    expect(comparesDottedName(node)).toBe(true);
    expect(comparesDottedName([['stage', '=', 'won'], ['or', ['a', '=', 1], ['account.owner.name', '=', 'x']]])).toBe(true);
    expect(comparesDottedName(node.slice(0, -1))).toBe(false);
    expect(comparesDottedName(['stage', '=', 'a.b'])).toBe(false);
    expect(comparesDottedName(undefined)).toBe(false);
  });

  it('drops the named paths and keeps every other condition', () => {
    expect(omitRelatedConditions(node, new Set(['account.old', 'account.region']))).toEqual([
      'and',
      ['stage', '=', 'won'],
      ['account', '=', { industry: 'a' }],
      ['parent_order', '=', { total: 5 }],
      ['account', '=', 'acc-1'],
    ]);
  });

  it('answers no filter when nothing is left, and the same filter when nothing was named', () => {
    expect(omitRelatedConditions([['account', '=', { old: 1 }]], new Set(['account.old']))).toBeUndefined();
    expect(omitRelatedConditions(node, new Set(['account.city']))).toBe(node);
  });
});
