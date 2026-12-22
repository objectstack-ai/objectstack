// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import {
  LIST_FILTER_PARAM,
  LIST_GROUP_PARAM,
  LIST_PAGE_PARAM,
  LIST_SEARCH_PARAM,
  LIST_SORT_PARAM,
  acceptGroupingConfig,
  listUrlNeedsSchemas,
  parseListStateParams,
} from './userFilterUrlState';

// A list draws without the spec schemas unless its address carries a piece one
// of them judges (objectstack#42813).
const params = (entries: Record<string, string>) => new URLSearchParams(entries);
const accept = () => true;

const FILTER = JSON.stringify({ logic: 'and', conditions: [{ field: 'status', operator: 'equals', value: 'open' }] });
const SORT = JSON.stringify([{ field: 'name', order: 'asc' }]);
const GROUP = JSON.stringify({ fields: [{ field: 'status', order: 'asc', collapsed: false }] });

describe('listUrlNeedsSchemas', () => {
  it.each([
    ['a filter', { [LIST_FILTER_PARAM]: FILTER }],
    ['a sort', { [LIST_SORT_PARAM]: SORT }],
    ['a grouping', { [LIST_GROUP_PARAM]: GROUP }],
  ])('is true for an address that carries %s', (_label, entries) => {
    expect(listUrlNeedsSchemas(params(entries))).toBe(true);
  });

  it('is false for a bare address, and for the pieces no schema judges', () => {
    expect(listUrlNeedsSchemas(params({}))).toBe(false);
    expect(listUrlNeedsSchemas(params({ [LIST_SEARCH_PARAM]: 'acme', [LIST_PAGE_PARAM]: '2', uf_status: 'open' }))).toBe(false);
  });
});

describe('reading list state with no schemas handed in', () => {
  it('reads an address that needs none', () => {
    expect(parseListStateParams(params({}), accept, undefined)).toEqual({});
    expect(parseListStateParams(params({ [LIST_SEARCH_PARAM]: 'acme' }), accept, undefined)).toEqual({ search: 'acme' });
    expect(acceptGroupingConfig(undefined, accept, undefined)).toBeUndefined();
  });

  it.each([
    ['a filter', { [LIST_FILTER_PARAM]: FILTER }],
    ['a sort', { [LIST_SORT_PARAM]: SORT }],
    ['a grouping', { [LIST_GROUP_PARAM]: GROUP }],
  ])('throws for %s, rather than reading it as absent', (_label, entries) => {
    expect(() => parseListStateParams(params(entries), accept, undefined)).toThrow(/no spec schemas were handed in/);
  });

  it('throws for a grouping held outside the address', () => {
    expect(() => acceptGroupingConfig(JSON.parse(GROUP), accept, undefined)).toThrow(/no spec schemas were handed in/);
  });
});
