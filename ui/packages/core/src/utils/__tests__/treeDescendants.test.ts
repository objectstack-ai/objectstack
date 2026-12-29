/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The records below a chosen record of a tree (objectstack#46446): which object
 * is a tree, and that the list is complete or refused, never cut.
 */

import { describe, expect, it, vi } from 'vitest';
import { readTreeDescendants, treeParentFieldOf, TREE_DESCENDANT_LIMIT } from '../treeDescendants';

describe('treeParentFieldOf', () => {
  const tree = { type: 'tree', reference: 'item_group' };

  it('is the first `tree` field, with or without its own reference, in either field shape', () => {
    expect(treeParentFieldOf({ fields: { name: { type: 'text' }, parent: tree, other: tree } }, 'item_group')).toBe('parent');
    expect(treeParentFieldOf({ fields: { parent: { type: 'tree' } } }, 'item_group')).toBe('parent');
    expect(treeParentFieldOf({ fields: [{ name: 'name', type: 'text' }, { name: 'parent', ...tree }] }, 'item_group')).toBe('parent');
  });

  it('is not a lookup back to the same object, nor a `tree` naming another one', () => {
    expect(treeParentFieldOf({ fields: { replaced_by: { type: 'lookup', reference: 'item_group' } } }, 'item_group')).toBeUndefined();
    expect(treeParentFieldOf({ fields: { parent: { type: 'tree', reference: 'account' } } }, 'item_group')).toBeUndefined();
  });

  it('is undefined for a definition that is not one', () => {
    for (const doc of [null, undefined, {}, { fields: null }, { fields: [null] }]) {
      expect(treeParentFieldOf(doc, 'item_group')).toBeUndefined();
    }
  });
});

type Row = { id: string; parent?: string | null };

/** A source that answers the one filter this module sends, sorted by id, a page at a time. */
function sourceOf(rows: Row[], { withHasMore = true, maxPage = Infinity } = {}) {
  const find = vi.fn(async (_object: string, query: any) => {
    const [[field, { $in }]] = Object.entries(query.$filter) as [[string, { $in: string[] }]];
    const matched = rows
      .filter((row) => $in.includes(String((row as Record<string, unknown>)[field])))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const data = matched.slice(query.$skip, query.$skip + Math.min(query.$top, maxPage));
    return { data, ...(withHasMore ? { hasMore: query.$skip + data.length < matched.length } : {}) };
  });
  return { find: find as any, calls: find.mock.calls };
}

describe('readTreeDescendants', () => {
  const GROUPS: Row[] = [
    { id: 'all' },
    { id: 'raw', parent: 'all' },
    { id: 'steel', parent: 'raw' },
    { id: 'sheet', parent: 'steel' },
    { id: 'goods', parent: 'all' },
    { id: 'apart' },
  ];

  it('is the chosen records and every record below them, one read per level, ids only', async () => {
    const source = sourceOf(GROUPS);
    expect(await readTreeDescendants(source, 'item_group', 'parent', ['raw', 'apart'])).toEqual({
      status: 'ok',
      ids: ['raw', 'apart', 'steel', 'sheet'],
    });
    expect(source.calls.map(([, query]) => query.$filter)).toEqual([
      { parent: { $in: ['raw', 'apart'] } },
      { parent: { $in: ['steel'] } },
      { parent: { $in: ['sheet'] } },
    ]);
    expect(source.calls[0][1].$select).toEqual(['id']);
  });

  it('names a record once when a chosen one is below another, and ends on a stored loop', async () => {
    expect(await readTreeDescendants(sourceOf(GROUPS), 'item_group', 'parent', ['raw', 'steel'])).toEqual({
      status: 'ok',
      ids: ['raw', 'steel', 'sheet'],
    });
    const loop = sourceOf([{ id: 'a', parent: 'b' }, { id: 'b', parent: 'a' }]);
    expect(await readTreeDescendants(loop, 'item_group', 'parent', ['a'])).toEqual({ status: 'ok', ids: ['a', 'b'] });
  });

  it.each([
    ['a source that says whether there is more', { withHasMore: true }],
    ['one that does not', { withHasMore: false }],
    ['one that answers shorter pages than asked and says there is more', { maxPage: 90 }],
  ])('reads a wide level to its end from %s', async (_label, options) => {
    const wide = Array.from({ length: 999 }, (_, i) => ({ id: `g${String(i).padStart(4, '0')}`, parent: 'all' }));
    const answer = await readTreeDescendants(sourceOf(wide, options), 'item_group', 'parent', ['all']);
    expect(answer.status === 'ok' && answer.ids.length).toBe(TREE_DESCENDANT_LIMIT);
  });

  it('refuses one record past the limit, and hands no cut list back', async () => {
    const wide = Array.from({ length: 1000 }, (_, i) => ({ id: `g${i}`, parent: 'all' }));
    expect(await readTreeDescendants(sourceOf(wide), 'item_group', 'parent', ['all'])).toEqual({ status: 'too-many' });
    // It stops at the page that passes the limit, not at the end of the level.
    const source = sourceOf(Array.from({ length: 3000 }, (_, i) => ({ id: `g${i}`, parent: 'all' })));
    expect(await readTreeDescendants(source, 'item_group', 'parent', ['all'])).toEqual({ status: 'too-many' });
    expect(source.calls).toHaveLength(2);
  });

  it('rejects when a read does', async () => {
    const find = vi.fn(async () => { throw new Error('403'); });
    await expect(readTreeDescendants({ find: find as any }, 'item_group', 'parent', ['all'])).rejects.toThrow('403');
  });
});
