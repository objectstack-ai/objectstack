// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { askMembershipOnMultiValueFields } from './multiValueAddressFilter';
import { groupFilterChips, type FilterTriple } from './drillUrlFilters';
import { buildSaveAsViewSpec } from './ObjectDataPage';

const FIELDS = {
  colors: { type: 'multiselect' },
  channels: { type: 'checkboxes' },
  labels: { type: 'tags' },
  sizes: { type: 'select', multiple: true },
  accounts: { type: 'lookup', multiple: true },
  people: { type: 'user', multiple: true },
  status: { type: 'select' },
  account: { type: 'lookup' },
  owner: { type: 'user' },
  title: { type: 'text' },
};
const ask = (triple: FilterTriple, fields: unknown = FIELDS) => askMembershipOnMultiValueFields([triple], fields)[0];

describe('objectstack#43869 — an address condition on a field that holds several values', () => {
  it.each(['colors', 'channels', 'labels', 'sizes', 'accounts', 'people'])('%s: equality is asked as membership', (field) => {
    expect(ask([field, '=', 'x'])).toEqual([field, 'contains', 'x']);
  });

  it('reads a list of field definitions too', () => {
    const list = Object.entries(FIELDS).map(([name, def]) => ({ name, ...def }));
    expect(ask(['people', '=', 'u1'], list)).toEqual(['people', 'contains', 'u1']);
    expect(ask(['owner', '=', 'u1'], list)).toEqual(['owner', '=', 'u1']);
  });

  it.each<FilterTriple>([
    ['status', '=', 'open'],
    ['account', '=', 'a1'],
    ['owner', '=', 'u1'],
    ['title', '=', 'x'],
    ['not_a_field', '=', 'x'],
    ['constructor', '=', 'x'],
    ['colors', 'contains', 'red'],
    ['colors', '!=', 'red'],
    ['colors', 'in', ['red']],
    ['colors', '=', true],
    ['colors', 'is_empty', true],
  ])('leaves [%s %s %s] as it is', (field, op, value) => {
    const triples: FilterTriple[] = [[field, op, value]];
    expect(askMembershipOnMultiValueFields(triples, FIELDS)).toBe(triples);
  });

  it('changes nothing without a definition', () => {
    const triples: FilterTriple[] = [['colors', '=', 'red']];
    expect(askMembershipOnMultiValueFields(triples, undefined)).toBe(triples);
  });

  it('"Save as view" keeps the condition in the form the server reads', () => {
    const asked = askMembershipOnMultiValueFields([['colors', '=', 'red'], ['status', '=', 'open']], FIELDS);
    const spec = buildSaveAsViewSpec({ type: 'grid', label: 'V', name: 'v' }, ['title'], asked);
    expect(spec.filter).toEqual([
      { field: 'colors', operator: 'contains', value: 'red' },
      { field: 'status', operator: 'equals', value: 'open' },
    ]);
  });

  it('the chip names a member as the caller does, and keeps a typed fragment', () => {
    const chips = groupFilterChips(
      [['colors', 'contains', 'red'], ['title', 'contains', 'red']],
      (_field, value) => `<${String(value)}>`,
      (field) => field === 'colors',
    );
    expect(chips.map((c) => c.text)).toEqual(['<red>', 'red']);
  });
});
