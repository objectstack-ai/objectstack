/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42833 — a filter chip's `showCount` counts are the whole filtered
 * set's, asked through the grouped door, or are not drawn. Never the page's.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import { ListView } from '../ListView';
import { UserFilters, countedFilterFields } from '../UserFilters';
import { compileOptionCountQuery, readOptionCounts } from '../userFilterCounts';

const PAGE = 5;
/** 8 open and 4 shut; three of the open ones are urgent. The first page holds 3 open and 2 shut. */
const ROWS = ['open', 'shut', 'open', 'shut', 'open', 'open', 'open', 'open', 'open', 'open', 'shut', 'shut'].map(
  (status, i) => ({ id: `t${i}`, name: `Ticket ${i}`, status, urgent: i < 3 }),
);
const FIELDS = {
  name: { type: 'text', label: 'Name' },
  status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Shut', value: 'shut' }] },
  urgent: { type: 'boolean', label: 'Urgent' },
};

function makeSource(answer?: (query: any) => unknown) {
  return {
    find: vi.fn(async () => ({ data: ROWS.slice(0, PAGE), total: ROWS.length })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: async (name: string) => ({ name, fields: FIELDS }),
    ...(answer ? { queryGroupHeaders: vi.fn(async (_object: string, query: any) => answer(query)) } : {}),
  } as any;
}

const group = (query: any) => {
  const field = query.groupBy[0];
  const out = new Map<unknown, number>();
  for (const row of ROWS as any[]) out.set(row[field], (out.get(row[field]) ?? 0) + 1);
  return [...out].map(([value, count]) => ({ [field]: value, count }));
};

const schemaOf = (fields: any[], extra: object = {}) => ({
  type: 'list-view',
  objectName: 'ticket',
  columns: ['name'],
  pagination: { pageSize: PAGE },
  userFilters: { element: 'dropdown', fields },
  ...extra,
}) as any;

const STATUS = { field: 'status', showCount: true };
const URGENT = { field: 'urgent', showCount: true };

const mount = (source: any, schema: any) => {
  const ui = (s: any) => (
    <SchemaRendererProvider dataSource={source}>
      <ListView schema={s} dataSource={source} />
    </SchemaRendererProvider>
  );
  const view = render(ui(schema));
  return { again: (s: any) => view.rerender(ui(s)) };
};
const settled = async (source: any) => {
  await waitFor(() => expect(source.find).toHaveBeenCalled());
  await screen.findByTestId('filter-badge-status');
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const open = (field: string) => {
  if (!screen.queryByTestId(`filter-options-${field}`)) fireEvent.click(screen.getByTestId(`filter-badge-${field}`));
  return screen.getByTestId(`filter-options-${field}`);
};
const lines = (field: string) => [...open(field).querySelectorAll('label')].map((l) => l.textContent);

let prevGrid: any;
beforeEach(() => {
  prevGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', () => <div data-testid="grid-stub" />);
});
afterEach(() => {
  cleanup();
  if (prevGrid) ComponentRegistry.register('object-grid', prevGrid);
});

describe('a counted filter chip on a paged list (objectstack#42833)', () => {
  it('counts the whole set, not the page: 8 open and 4 shut under a page of 5', async () => {
    const source = makeSource(group);
    mount(source, schemaOf([STATUS]));
    await settled(source);
    expect(source.find.mock.calls[0][1].$top).toBe(PAGE);
    expect(lines('status')).toEqual(['Open8', 'Shut4']);
    expect(source.queryGroupHeaders.mock.calls).toEqual([
      ['ticket', { groupBy: ['status'], aggregations: [{ function: 'count', alias: 'count' }] }],
    ]);
  });

  it('counts the same when the bar names no control style (objectstack#43571)', async () => {
    const source = makeSource(group);
    mount(source, schemaOf([], { userFilters: { fields: [STATUS] } }));
    await settled(source);
    expect(lines('status')).toEqual(['Open8', 'Shut4']);
  });

  it('draws no count over a source without the grouped door', async () => {
    const source = makeSource();
    mount(source, schemaOf([STATUS]));
    await settled(source);
    expect(lines('status')).toEqual(['Open', 'Shut']);
  });

  it.each([
    ['is refused', () => { throw new Error('403'); }],
    ['never lands', () => new Promise(() => {})],
    ['is cut', (q: any) => Object.assign(group(q).slice(0, 1), { hasMore: true })],
    ['is not a list of counts', () => [{ status: 'open' }]],
  ])('draws no count when the read %s', async (_name, answer) => {
    const source = makeSource(answer);
    mount(source, schemaOf([STATUS]));
    await settled(source);
    expect(source.queryGroupHeaders).toHaveBeenCalledTimes(1);
    expect(lines('status')).toEqual(['Open', 'Shut']);
  });

  it('asks nothing when no field has showCount', async () => {
    const source = makeSource(group);
    mount(source, schemaOf([{ field: 'status' }, { field: 'urgent' }]));
    await settled(source);
    expect(source.queryGroupHeaders).not.toHaveBeenCalled();
  });

  it('asks under the list\'s own filter less the field\'s own choice, once per real change', async () => {
    const source = makeSource(group);
    const filter = [['name', '!=', 'x']];
    const schema = () => schemaOf([{ ...STATUS }, { ...URGENT }], { filter: structuredClone(filter) });
    const { again } = mount(source, schema());
    await settled(source);
    expect(source.queryGroupHeaders).toHaveBeenCalledTimes(2);
    expect(lines('urgent')).toEqual(['True3', 'False9']);
    fireEvent.keyDown(open('urgent'), { key: 'Escape' });

    // A host that rebuilds an equal view asks nothing.
    again(schema());
    await settled(source);
    expect(source.queryGroupHeaders).toHaveBeenCalledTimes(2);

    fireEvent.click(within(open('status')).getAllByRole('checkbox')[0]);
    await settled(source);
    // The picked field's own counts stand, unasked; the other field's is re-asked under the pick.
    expect(source.queryGroupHeaders).toHaveBeenCalledTimes(3);
    expect(lines('status')).toEqual(['Open8', 'Shut4']);
    const [, query] = source.queryGroupHeaders.mock.calls[2];
    expect(query.groupBy).toEqual(['urgent']);
    const sent = source.find.mock.calls.at(-1)[1].$filter;
    expect(query.where).toEqual(compileOptionCountQuery('urgent', sent)!.where);
    expect(JSON.stringify(query.where)).toContain('"status"');
    expect(JSON.stringify(query.where)).toContain('"name"');
  });

  it('drops a late answer for an old filter', async () => {
    const answers: Array<(rows: unknown) => void> = [];
    const source = makeSource(() => new Promise((resolve) => answers.push(resolve)));
    const { again } = mount(source, schemaOf([STATUS], { filter: [['name', '=', 'a']] }));
    await settled(source);
    again(schemaOf([STATUS], { filter: [['name', '=', 'b']] }));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => { answers[1]([{ status: 'open', count: 2 }]); });
    await act(async () => { answers[0]([{ status: 'open', count: 7 }]); });
    expect(lines('status')).toEqual(['Open2', 'Shut0']);
  });

  it('asks again when the object\'s records change', async () => {
    let count = 8;
    const source = makeSource(() => [{ status: 'open', count }]);
    mount(source, schemaOf([STATUS]));
    await settled(source);
    expect(lines('status')).toEqual(['Open8', 'Shut0']);
    count = 9;
    act(() => notifyDataChanged({ objectName: 'ticket', recordId: 't1' }));
    await waitFor(() => expect(lines('status')).toEqual(['Open9', 'Shut0']));
    expect(source.queryGroupHeaders).toHaveBeenCalledTimes(2);
  });

  it('counts rows the host handed in whole itself, with no read', async () => {
    const source = makeSource(group);
    mount(source, schemaOf([STATUS], { data: ROWS }));
    await screen.findByTestId('filter-badge-status');
    await waitFor(() => expect(lines('status')).toEqual(['Open8', 'Shut4']));
    expect(source.queryGroupHeaders).not.toHaveBeenCalled();
  });
});

describe('which chips are counted, and by what', () => {
  const def = { fields: {
    ...FIELDS,
    tags: { type: 'multiselect', options: ['a', 'b'] },
    owner: { type: 'lookup', reference: 'sys_user' },
    team: { type: 'lookup', reference: 'team' },
  } };
  const all = (...fields: any[]) => countedFilterFields({ element: 'dropdown', fields } as any, def);

  it('leaves out a chip that lists no options and a multi-value field', () => {
    expect(all(STATUS, URGENT, { field: 'tags', showCount: true }, { field: 'owner', showCount: true },
      { field: 'name', type: 'text', showCount: true }, { field: 'name', type: 'date-range', showCount: true })).toEqual(['status', 'urgent']);
    expect(all({ field: 'team', showCount: true, options: [{ label: 'Red', value: 'T1' }] })).toEqual(['team']);
    expect(countedFilterFields({ element: 'toggle', fields: [STATUS] } as any, def)).toEqual([]);
  });

  it('matches number, boolean and lookup options by the stored value', () => {
    const answer = [{ f: 1, count: '2' }, { f: true, count: 3 }, { f: 'T1', count: 4 }, { f: null, count: 5 }];
    expect([...readOptionCounts(answer, 'f')!]).toEqual([['1', 2], ['true', 3], ['T1', 4]]);
  });

  it('sends the search the list sends, and asks nothing for a filter that lowers to no condition', () => {
    expect(compileOptionCountQuery('f', undefined, ' x ', ['name'])).toMatchObject({ search: 'x', searchFields: ['name'], groupBy: ['f'] });
    expect(compileOptionCountQuery('f', ['nonsense'])).toBeNull();
  });

  it('counts `data` a host passes, a multi-value row under each member', () => {
    render(<UserFilters config={{ element: 'dropdown', fields: [{ field: 'tags', showCount: true }] } as any}
      objectDef={def} data={[{ tags: ['a', 'b'] }, { tags: ['a'] }]} onFilterChange={() => {}} />);
    expect(lines('tags')).toEqual(['a2', 'b1']);
  });
});
