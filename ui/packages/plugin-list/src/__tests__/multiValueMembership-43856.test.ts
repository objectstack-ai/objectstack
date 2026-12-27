// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { lowerMultiValueMembership, multiValueFieldNames } from '../multiValueMembership';
import { buildEffectiveFilter } from '../ListView';

const FIELDS = {
  people: { type: 'user', multiple: true },
  accounts: { type: 'lookup', multiple: true },
  labels: { type: 'tags' },
  sizes: { type: 'select', multiple: true },
  owner: { type: 'user' },
  status: { type: 'select' },
};
const MULTI = multiValueFieldNames(FIELDS);
const NO_PANEL = { id: 'root', logic: 'and' as const, conditions: [] };

describe('objectstack#43856 — "is any of" on a field that holds several values', () => {
  it('reads which fields hold several values, by name or as a list', () => {
    expect([...MULTI]).toEqual(['people', 'accounts', 'labels', 'sizes']);
    expect([...multiValueFieldNames([{ name: 'people', type: 'user', multiple: true }, { name: 'owner', type: 'user' }])]).toEqual(['people']);
    expect(multiValueFieldNames(undefined).size).toBe(0);
  });

  it('asks one value as contains, several as any of them', () => {
    expect(lowerMultiValueMembership(['people', 'in', ['u1']], MULTI)).toEqual(['people', 'contains', 'u1']);
    expect(lowerMultiValueMembership(['people', 'in', ['u1', 'u2']], MULTI))
      .toEqual(['or', ['people', 'contains', 'u1'], ['people', 'contains', 'u2']]);
  });

  it('lowers inside a group and a list of nodes', () => {
    expect(lowerMultiValueMembership(['and', ['status', '=', 'open'], ['or', ['labels', 'in', ['a']], ['owner', 'in', ['u1']]]], MULTI))
      .toEqual(['and', ['status', '=', 'open'], ['or', ['labels', 'contains', 'a'], ['owner', 'in', ['u1']]]]);
    expect(lowerMultiValueMembership([['sizes', 'in', ['s']], ['status', '=', 'open']], MULTI))
      .toEqual([['sizes', 'contains', 's'], ['status', '=', 'open']]);
  });

  it.each([
    ['a single-value field', ['owner', 'in', ['u1', 'u2']]],
    ['another operator', ['people', '=', 'u1']],
    ['membership already', ['people', 'contains', 'u1']],
    ['an empty list', ['people', 'in', []]],
    ['a value that looks like a field', ['status', 'in', ['people', 'in']]],
    ['an object filter', { people: { $in: ['u1'] } }],
  ])('leaves %s as it is', (_what, node) => {
    expect(lowerMultiValueMembership<unknown>(node, MULTI)).toBe(node);
  });

  it('reaches the query from every source: the view, the Filter panel and the chips', () => {
    const rule = (field: string, value: string[]) => ({ field, operator: 'in', value });
    expect(buildEffectiveFilter([rule('people', ['u1'])], NO_PANEL, [], [], undefined, MULTI)).toEqual([['people', 'contains', 'u1']]);
    expect(buildEffectiveFilter(undefined, { ...NO_PANEL, conditions: [{ id: 'c', ...rule('people', ['u1', 'u2']) }] } as never, [], [], undefined, MULTI))
      .toEqual(['or', ['people', 'contains', 'u1'], ['people', 'contains', 'u2']]);
    expect(buildEffectiveFilter(undefined, NO_PANEL, [['people', 'in', ['u1']], ['status', 'in', ['open']]], [], undefined, MULTI))
      .toEqual(['and', ['people', 'contains', 'u1'], ['status', '=', 'open']]);
  });
});
