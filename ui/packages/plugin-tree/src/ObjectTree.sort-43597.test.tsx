/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43597 — a tree draws its rows in the view's sort order.
 *
 * `ObjectTree` read `schema.sort` on neither of its queries, so a tree view that
 * declared a sort drew its records in stored order while the grid of the same
 * view drew them sorted. Both queries lower it to `$orderby` now, and the
 * forest keeps the order the rows arrive in: siblings, and the roots, are each
 * drawn sorted, and a child stays under its parent.
 *
 * The adapter is a `ValueDataSource` over the rows, so the drawn order is what
 * the lowered `$orderby` really does to them.
 */
import React from 'react';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ValueDataSource } from '@object-ui/core';
import { ObjectTree } from './ObjectTree';

afterEach(cleanup);

const OBJECT = 'org_unit';
const WITHHELD = 'headcount';

/** Stored order is by id. Two roots; the first has two children. */
const ROWS = [
  { id: '1', name: 'Acme', rank: 1, headcount: 9, parent_id: null },
  { id: '2', name: 'Borealis', rank: 3, headcount: 1, parent_id: null },
  { id: '3', name: 'Design', rank: 2, headcount: 5, parent_id: '1' },
  { id: '4', name: 'Engineering', rank: 9, headcount: 2, parent_id: '1' },
];
const STORED = ['Acme@0', 'Design@1', 'Engineering@1', 'Borealis@0'];
const BY_RANK_DESC = ['Borealis@0', 'Acme@0', 'Engineering@1', 'Design@1'];
const RANK_DESC = [{ field: 'rank', order: 'desc' as const }];

const base = { type: 'object-tree' as const, tree: { parentField: 'parent_id', labelField: 'name' } };

function adapter(withheld = false) {
  const ds = new ValueDataSource({ items: ROWS }) as any;
  const field = (name: string, type: string) => ({ [name]: { name, type } });
  ds.getObjectSchema = vi.fn(async () => ({
    name: OBJECT,
    fields: {
      ...field('name', 'text'), ...field('rank', 'number'), ...field('parent_id', 'text'),
      ...(withheld ? {} : field(WITHHELD, 'number')),
    },
    ...(withheld ? { _withheldFields: { [WITHHELD]: { packageId: 'com.example.people' } } } : {}),
  }));
  const find = vi.spyOn(ds, 'find');
  return { ds, find, query: () => find.mock.calls[find.mock.calls.length - 1][1] as Record<string, unknown> };
}

const drawn = () =>
  screen.queryAllByTestId('object-tree-row')
    .map((row) => `${row.querySelector('.truncate')?.textContent ?? ''}@${row.getAttribute('data-depth')}`);

describe('object-tree draws its rows in its `sort` order (objectstack#43597)', () => {
  it('fetched rows: the sort is sent as `$orderby`, and roots and siblings are drawn in it', async () => {
    const { ds, query } = adapter();
    render(<ObjectTree schema={{ ...base, objectName: OBJECT, sort: RANK_DESC }} dataSource={ds} />);
    await waitFor(() => expect(drawn()).toEqual(BY_RANK_DESC));
    expect(query().$orderby).toEqual({ rank: 'desc' });
  });

  it.each([
    ['staticData', { staticData: ROWS }],
    ['data (value provider)', { data: { provider: 'value' as const, items: ROWS } }],
  ])('inline rows under `%s` are drawn in the same order', async (_name, source) => {
    render(<ObjectTree schema={{ ...base, ...source, sort: RANK_DESC }} />);
    await waitFor(() => expect(drawn()).toEqual(BY_RANK_DESC));
  });

  it.each([['no sort', undefined], ['an empty sort', []]])('CONTROL: %s sends no `$orderby` and keeps the stored order', async (_name, sort) => {
    const { ds, query } = adapter();
    render(<ObjectTree schema={{ ...base, objectName: OBJECT, sort }} dataSource={ds} />);
    await waitFor(() => expect(drawn()).toEqual(STORED));
    expect(query()).not.toHaveProperty('$orderby');
  });

  it('an equal sort the host rebuilds does not query again; a changed one does', async () => {
    const { ds, find } = adapter();
    const node = (order: 'asc' | 'desc') => ({ ...base, objectName: OBJECT, sort: [{ field: 'rank', order }] });
    const { rerender } = render(<ObjectTree schema={node('desc')} dataSource={ds} />);
    await waitFor(() => expect(drawn()).toEqual(BY_RANK_DESC));
    const settled = find.mock.calls.length;

    rerender(<ObjectTree schema={node('desc')} dataSource={ds} />);
    await waitFor(() => expect(drawn()).toEqual(BY_RANK_DESC));
    expect(find.mock.calls.length).toBe(settled);

    rerender(<ObjectTree schema={node('asc')} dataSource={ds} />);
    await waitFor(() => expect(drawn()).toEqual(['Acme@0', 'Design@1', 'Engineering@1', 'Borealis@0']));
    expect(find.mock.calls.length).toBe(settled + 1);
  });

  it('a sort on a field a disabled package withholds is left out of the query, and the notice names it', async () => {
    const { ds, query } = adapter(true);
    render(
      <ObjectTree
        schema={{ ...base, objectName: OBJECT, sort: [{ field: WITHHELD, order: 'asc' }, ...RANK_DESC] }}
        dataSource={ds}
      />,
    );
    await waitFor(() => expect(drawn()).toEqual(BY_RANK_DESC));
    expect(query().$orderby).toEqual({ rank: 'desc' });
    expect(screen.getByTestId('view-withheld-fields-notice').textContent).toContain(WITHHELD);
  });
});
