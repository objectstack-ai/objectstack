// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45477] A view filter rule whose `value` names another field of the record:
 * `{ field: 'left_to_do', operator: 'greater_than', value: { $field: 'on_order' } }`.
 *
 * The query engine already compares two columns; the rule schema refused the
 * spelling, so "the lines where more is left to do than is on order" needed a
 * stored field kept in step by an automation. These pins hold what the schema
 * now takes, that it lowers to the engine's own comparison, and the sentence
 * each refused shape gets: a union that fails says only "Invalid input".
 */

import { describe, expect, it } from 'vitest';
import { parseFilterAST } from '../data/filter.zod';
import {
  ListViewSchema,
  VIEW_FILTER_FIELD_COMPARISON_OPERATORS,
  VIEW_FILTER_OPERATOR_ALIASES,
  VIEW_FILTER_OPERATORS,
  ViewFilterRuleSchema,
  isViewFilterFieldReference,
  normalizeFilterOperator,
} from './view.zod';

const rule = (operator: string, value: unknown, field = 'left_to_do') => ({ field, operator, value });
const other = { $field: 'on_order' };

/** The issues of a refused rule, as `path: message`. */
const issues = (input: unknown): string[] => {
  const result = ViewFilterRuleSchema.safeParse(input);
  return result.success ? [] : result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
};

describe('[#45477] a filter rule that compares two fields', () => {
  it.each([...VIEW_FILTER_FIELD_COMPARISON_OPERATORS])('"%s" takes another field and keeps it as written', (operator) => {
    expect(ViewFilterRuleSchema.parse(rule(operator, other))).toEqual(rule(operator, other));
  });

  it('takes the alias spellings of those operators', () => {
    const aliases = Object.keys(VIEW_FILTER_OPERATOR_ALIASES)
      .filter((a) => (VIEW_FILTER_FIELD_COMPARISON_OPERATORS as readonly string[]).includes(normalizeFilterOperator(a) as string));
    expect(aliases.length).toBeGreaterThan(0);
    for (const alias of aliases) expect(issues(rule(alias, other)), alias).toEqual([]);
  });

  it('lowers to the comparison of two columns the query engine compiles', () => {
    const comparison = { equals: '$eq', not_equals: '$ne', greater_than: '$gt', less_than: '$lt',
      greater_than_or_equal: '$gte', less_than_or_equal: '$lte', before: '$lt', after: '$gt' } as const;
    expect(Object.keys(comparison).sort()).toEqual([...VIEW_FILTER_FIELD_COMPARISON_OPERATORS].sort());
    for (const [operator, key] of Object.entries(comparison)) {
      const lowered = parseFilterAST(['left_to_do', operator, other]);
      expect(lowered, operator).toEqual({ left_to_do: { [key]: other } });
    }
  });

  it.each(VIEW_FILTER_OPERATORS.filter((o) => !(VIEW_FILTER_FIELD_COMPARISON_OPERATORS as readonly string[]).includes(o)))(
    '"%s" refuses another field, naming the operators that compare two', (operator) => {
      const [first, ...rest] = issues(rule(operator, other));
      expect(rest).toEqual([]);
      expect(first).toMatch(new RegExp(`^value: Operator "${operator}" on field "left_to_do" cannot compare with another field`));
      expect(first).toContain('"greater_than"');
    },
  );

  it.each([
    ['a dotted path', { $field: 'order.on_order' }, 'follows a relationship'],
    ['an empty name', { $field: '' }, 'write its name'],
    ['a shifted date', { $field: 'due_on', addDays: 3 }, '`addDays` is not supported in a view filter'],
    ['the likeliest slip, `field` for `$field`', { field: 'on_order' }, '$field'],
    ['a name that is no text', { $field: 5 }, 'write its name'],
    ['an object that names no field', {}, 'write its name'],
    ['a list of fields', [other], 'A list or a range holds values, never another field'],
  ])('refuses %s with its own sentence', (_label, value, sentence) => {
    const [first, ...rest] = issues(rule('greater_than', value));
    expect(rest).toEqual([]);
    expect(first).toMatch(/^value(\.\$field)?: /);
    expect(first).toContain(sentence);
  });

  it('refuses an unknown key beside the name', () => {
    expect(issues(rule('greater_than', { $field: 'on_order', plus: 1 }))[0]).toContain('plus');
  });

  it('refuses a rule whose own field is a relationship path', () => {
    expect(issues(rule('greater_than', other, 'order.left'))).toEqual([expect.stringMatching(/^field: "order\.left" follows a relationship/)]);
  });

  it('keeps every answer for a value written in the rule', () => {
    expect(issues(rule('greater_than', 5))).toEqual([]);
    expect(issues(rule('in', ['a', 'b']))).toEqual([]);
    expect(issues(rule('equals', null))).toEqual([]);
    expect(issues(rule('greater_than', [5]))).toHaveLength(1);
  });

  it('is taken where a list view keeps its rules, inside an any-of group too', () => {
    const view = { type: 'grid', columns: ['name'], filter: [{ or: [rule('greater_than', other), rule('equals', 0)] }] };
    expect(ListViewSchema.parse(view).filter).toEqual(view.filter);
  });

  it('reads a value as a reference by its `$field` name alone', () => {
    expect(isViewFilterFieldReference({ $field: 'x' })).toBe(true);
    for (const value of [null, 'x', ['x'], {}, { $field: 1 }, [{ $field: 'x' }]]) expect(isViewFilterFieldReference(value)).toBe(false);
  });
});
