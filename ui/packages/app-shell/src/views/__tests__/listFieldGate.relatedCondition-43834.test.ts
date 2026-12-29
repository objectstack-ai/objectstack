/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43834: a condition on a field of a related record comes back
 * from the address, from a personal view and from the list's draft as the row
 * it was, so it stays editable from an opened link and after a record was open.
 */

import { describe, expect, it } from 'vitest';
// Paid while the file is collected, not inside a case's timeout: a module this test reaches loads it on demand.
import '@objectstack/spec/kernel';
import { GroupingConfigSchema, ListViewSchema, ViewFilterRuleSchema } from '@objectstack/spec/ui';
import { listFieldGate, parseListStateParams } from '../userFilterUrlState';
import { personalViewPanelFilters } from '../personalViews';
import { acceptStoredFilters, acceptStoredSort } from '../objectViewListUrlState';

const OBJECT = {
  name: 'contact',
  fields: {
    email: { type: 'text' },
    account: { type: 'lookup', reference: 'account' },
    address: { type: 'address' },
  },
};
const gate = (denied: string[] = []) =>
  listFieldGate(OBJECT, { isLoaded: true, checkField: (_object: string, field: string) => !denied.includes(field) } as never);
const RULE = { field: 'account.industry', operator: 'equals', value: 'technology' };

// objectstack#45477 — the server refuses the list for either field of a comparison.
describe('a condition that compares two fields of the record', () => {
  const PAIR = { field: 'email', operator: 'not_equals', value: { $field: 'account' } };
  const read = (denied: string[], rule: object = PAIR) => parseListStateParams(
    new URLSearchParams({ uf__filter: JSON.stringify({ logic: 'and', conditions: [rule] }) }),
    gate(denied),
    { GroupingConfigSchema, ListViewSchema, ViewFilterRuleSchema },
  ).filters?.conditions;

  it('is read back when the reader may read both', () => {
    expect(read([])).toMatchObject([PAIR]);
    expect(personalViewPanelFilters({ filter: [PAIR] }, gate())?.conditions).toMatchObject([PAIR]);
    const held = { logic: 'and' as const, conditions: [{ id: 'r', ...PAIR }] };
    expect(acceptStoredFilters(held as never, gate())).toBe(held);
  });

  it.each([['email'], ['account']])('is dropped when the reader may not read %s', (field) => {
    expect(read([field])).toBeUndefined();
    expect(personalViewPanelFilters({ filter: [PAIR] }, gate([field]))).toBeUndefined();
    const held = { logic: 'and' as const, conditions: [{ id: 'r', ...PAIR }] };
    expect(acceptStoredFilters(held as never, gate([field]))).toBeUndefined();
  });

  it('is dropped when the object does not declare the second field', () => {
    expect(read([], { ...PAIR, value: { $field: 'gone' } })).toBeUndefined();
  });
});

describe('listFieldGate', () => {
  it('lets a filter, and nothing else, name a field of the related record', () => {
    expect(gate()('account.industry', 'filter')).toBe(true);
    expect(gate()('account.industry')).toBe(false);
    expect(gate()('email')).toBe(true);
    expect(gate()('gone', 'filter')).toBe(false);
    expect(gate()('address.city', 'filter')).toBe(false);
    expect(gate(['account'])('account.industry', 'filter')).toBe(false);
  });

  it('reads the condition back from the address, and from a personal view as a panel row', () => {
    const filter = JSON.stringify({ logic: 'and', conditions: [RULE] });
    const read = parseListStateParams(new URLSearchParams({ uf__filter: filter }), gate(), { GroupingConfigSchema, ListViewSchema, ViewFilterRuleSchema });
    expect(read.filters?.conditions).toMatchObject([RULE]);
    expect(personalViewPanelFilters({ filter: [RULE] }, gate())?.conditions).toMatchObject([RULE]);
  });

  it('keeps the condition the draft holds, and drops the same path from its sort', () => {
    const held = { logic: 'and' as const, conditions: [{ id: 'r', ...RULE }] };
    expect(acceptStoredFilters(held as never, gate())).toBe(held);
    expect(acceptStoredFilters(held as never, gate(['account']))).toBeUndefined();
    expect(acceptStoredSort([{ field: 'account.industry', order: 'asc' }], gate())).toBeUndefined();
  });
});
