// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#43728 — each kind of toolbar chip as the rule a saved view
 * stores for it, and spec's `ListViewSchema`, the server's own judge of a
 * saved view, accepts each one.
 */

import { describe, expect, it } from 'vitest';
import { ListViewSchema } from '@objectstack/spec/ui';
import { foldToolbarConditions, withoutUserFilterDefaults } from './listToolbarFilterFold';

const KINDS: Array<[kind: string, chip: unknown[], rules: unknown[]]> = [
  ['one choice', [['status', 'in', ['done']]], [{ field: 'status', operator: 'in', value: ['done'] }]],
  ['several choices', [['status', 'in', ['done', 'open']]], [{ field: 'status', operator: 'in', value: ['done', 'open'] }]],
  ['yes/no', [['active', 'in', [false]]], [{ field: 'active', operator: 'equals', value: false }]],
  ['yes and no', [['active', 'in', [true, false]]], [{ or: [{ field: 'active', operator: 'equals', value: true }, { field: 'active', operator: 'equals', value: false }] }]],
  ['a date range', [['due', '>=', '2026-12-01'], ['due', '<=', '2026-12-31']], [{ field: 'due', operator: 'between', value: ['2026-12-01', '2026-12-31'] }]],
  ['a relative date range', [['due', '>=', '{today}'], ['due', '<=', '{next_month_end}']], [{ field: 'due', operator: 'between', value: ['{today}', '{next_month_end}'] }]],
  ['a start date', [['due', '>=', '{today}']], [{ field: 'due', operator: 'greater_than_or_equal', value: '{today}' }]],
  ['an end date', [['due', '<=', '2026-12-31']], [{ field: 'due', operator: 'less_than_or_equal', value: '2026-12-31' }]],
  ['text', [['name', 'contains', 'acme']], [{ field: 'name', operator: 'contains', value: 'acme' }]],
  ['a record or person', [['owner', 'in', ['u1', 'u2']]], [{ field: 'owner', operator: 'in', value: ['u1', 'u2'] }]],
  ['a value of a field that holds several (objectstack#43856)', [['people', 'contains', 'u1']], [{ field: 'people', operator: 'contains', value: 'u1' }]],
  ['any of several values of such a field', [['or', ['people', 'contains', 'u1'], ['people', 'contains', 'u2']]], [
    { or: [{ field: 'people', operator: 'contains', value: 'u1' }, { field: 'people', operator: 'contains', value: 'u2' }] },
  ]],
  ['in a queue', [['owner_id', 'is_empty', true], ['queue', 'is_not_empty', true]], [
    { field: 'owner_id', operator: 'is_empty', value: true }, { field: 'queue', operator: 'is_not_empty', value: true },
  ]],
  ['a toggle with no values', [['closed_at', '!=', null]], [{ field: 'closed_at', operator: 'is_not_null', value: '' }]],
  ['a preset tab', [['stage', 'not_equals', 'lost'], ['amount', 'greater_than', 5]], [
    { field: 'stage', operator: 'not_equals', value: 'lost' }, { field: 'amount', operator: 'greater_than', value: 5 },
  ]],
  ['an any-of node', [['or', ['stage', '=', 'won'], ['amount', '>', 5]]], [
    { or: [{ field: 'stage', operator: 'equals', value: 'won' }, { field: 'amount', operator: 'greater_than', value: 5 }] },
  ]],
];

describe('foldToolbarConditions (objectstack#43728)', () => {
  it.each(KINDS)('%s', (_kind, chip, rules) => {
    const folded = foldToolbarConditions(chip);
    expect(folded).toEqual(rules);
    const body = { type: 'grid', columns: ['name'], data: { provider: 'object', object: 'x' }, filter: folded };
    expect(ListViewSchema.safeParse(body).error?.issues ?? []).toEqual([]);
  });

  it('two chips, each with a start date only, stay two conditions', () => {
    expect(foldToolbarConditions([['due', '>=', '2026-12-01'], ['start', '<=', '2026-12-31']])).toEqual([
      { field: 'due', operator: 'greater_than_or_equal', value: '2026-12-01' },
      { field: 'start', operator: 'less_than_or_equal', value: '2026-12-31' },
    ]);
  });

  it('refuses what no rule says, instead of dropping it', () => {
    expect(foldToolbarConditions([['or', ['and', ['a', '=', 1], ['b', '=', 2]], ['c', '=', 3]]])).toBeNull();
    expect(foldToolbarConditions([{ $or: [] }])).toBeNull();
    expect(foldToolbarConditions([['due', '=', '']])).toBeNull();
  });
});

describe('withoutUserFilterDefaults (objectstack#43728)', () => {
  it('takes the authored values out of the chips and keeps the chips', () => {
    expect(withoutUserFilterDefaults({
      element: 'dropdown',
      fields: [{ field: 'status', type: 'select', defaultValues: ['open'] }, { field: 'owner' }],
    })).toEqual({ element: 'dropdown', fields: [{ field: 'status', type: 'select' }, { field: 'owner' }] });
  });

  it('a toggle is its values, so it leaves the bar with them', () => {
    expect(withoutUserFilterDefaults({ element: 'toggle', fields: [{ field: 'status', defaultValues: ['open'] }, { field: 'closed_at' }] }))
      .toEqual({ element: 'toggle', fields: [{ field: 'closed_at' }] });
    expect(withoutUserFilterDefaults({ element: 'toggle', fields: [{ field: 'status', defaultValues: ['open'] }] })).toBeUndefined();
  });

  it('a bar with nothing turned on is handed back as it is', () => {
    const bar = { element: 'dropdown', fields: [{ field: 'status' }] };
    expect(withoutUserFilterDefaults(bar)).toBe(bar);
    expect(withoutUserFilterDefaults(undefined)).toBeUndefined();
  });
});
