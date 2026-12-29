/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#7189 — ListView hands a GROUPED grid its own fetch.
 *
 * Maintainer ruling A: grouping on a list view is server-side — the group set
 * and every header number are properties of the query, and the rows inside a
 * group are paged. `plugin-grid` does that when it owns its fetch
 * (`serverGrouping-7189.test.tsx` pins the grid's side). This file pins the
 * host's side, because the console's list views mount the grid THROUGH this
 * component, and for a flat grid this component fetches one window
 * (`$top: pageSize`) and hands it down as `data` — rows the grid can only group
 * as a page, which is exactly the answer the ruling retired.
 *
 * So when the data source can answer the group header query
 * (`queryGroupHeaders`), a grouped grid is handed NO rows and the SAME
 * effective filter this component would have queried with, and the record
 * count bar — which describes this component's window — is not drawn over a
 * grid that drew something else.
 *
 * This component then sends no window at all (objectstack#42687; it used to
 * send one, wait for it and draw none of it). What it read that window for is
 * pinned here from the grid's side of `hostedFetch`: the empty state, the error
 * panel and Retry, Refresh, and the client export. Every pin pairs with a control on a data
 * source that cannot answer the header query, where no grid is handed its own
 * fetch: since objectui#10881 (ruling F) that source is refused before a grid
 * is mounted — pinned in `ListView.groupingNeedsHeaderQuery-10881.test.tsx` —
 * where it used to be handed the window.
 *
 * A stub grid stands in for the renderer: what is under test is what the host
 * hands down, and the real grid's reading of it is pinned one package over.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { ComponentRegistry } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';
import type { ListViewSchema } from '@object-ui/types';

const OBJECT = 'duly_task';

let lastGridProps: any = null;

const makeDataSource = (withHeaderQuery: boolean) => ({
  find: vi.fn(async (_object: string, params: any) => {
    const top = params?.$top ?? 100;
    const data = Array.from({ length: Math.min(top, 186) }, (_, i) => ({ id: `t-${i}`, subject: `Task ${i}`, business_unit: `bu_${i % 5}` }));
    return { data, total: 186 };
  }),
  ...(withHeaderQuery ? { queryGroupHeaders: vi.fn(async () => []) } : {}),
  findOne: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  delete: vi.fn(),
  getObjectSchema: async (name: string) => ({
    name,
    fields: {
      id: { type: 'text' },
      subject: { type: 'text' },
      status: { type: 'text' },
      business_unit: { type: 'text' },
    },
  }),
}) as any;

const listSchema = (over: Record<string, unknown> = {}): ListViewSchema => ({
  type: 'list-view',
  objectName: OBJECT,
  columns: ['subject'],
  pagination: { pageSize: 100 },
  grouping: { fields: [{ field: 'business_unit', order: 'asc', collapsed: false }] },
  filter: [{ field: 'status', operator: 'equals', value: 'open' }],
  ...over,
} as unknown as ListViewSchema);

let prevObjectGrid: any;
beforeAll(() => {
  prevObjectGrid = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', (props: any) => {
    lastGridProps = props;
    return <div data-testid="grid-stub" />;
  });
});
afterAll(() => {
  if (prevObjectGrid) ComponentRegistry.register('object-grid', prevObjectGrid);
  else ComponentRegistry.unregister('object-grid');
});
beforeEach(() => { lastGridProps = null; });
afterEach(() => { cleanup(); lastGridProps = null; });

const renderList = (ds: any, schema: ListViewSchema, props: Record<string, unknown> = {}) =>
  render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView schema={schema} dataSource={ds} {...props} />
    </SchemaRendererProvider>,
  );

/** What the real grid tells its host after a render (`hostedFetch.onLoadChange`). */
const tell = (load: { status: string; error: Error | null }) =>
  act(() => lastGridProps.hostedFetch.onLoadChange(load));

const region = () => screen.getByRole('region');

describe('ListView → grouped grid: the grid owns its fetch when the server can group (objectui#7189)', () => {
  it('hands the grouped grid NO rows, and the effective filter to query with', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema());
    await waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());

    expect(lastGridProps.data, 'a window of rows would turn the grid back into page-scoped grouping').toBeUndefined();
    expect(lastGridProps.schema.grouping.fields.map((f: any) => f.field)).toEqual(['business_unit']);
    expect(ds.find, 'the grid asks for its own rows: this component sends no window (objectstack#42687)').not.toHaveBeenCalled();
    const handedFilter = lastGridProps.schema.filter;

    // The filter the grid queries with is the one THIS component sends for the
    // same view ungrouped — lowered, so the grid's own fetch sends the same
    // predicate.
    cleanup();
    const flat = makeDataSource(true);
    renderList(flat, listSchema({ grouping: undefined }));
    await waitFor(() => expect(flat.find).toHaveBeenCalled());
    expect(flat.find.mock.calls.at(-1)[1].$filter).toBeTruthy();
    expect(handedFilter).toEqual(flat.find.mock.calls.at(-1)[1].$filter);
  });

  // objectui#11021 — a toolbar search no longer takes the grid's fetch back:
  // the header query takes the term, so the grid is handed the term (and the
  // view's searchable fields) to put on both of its queries, and still no rows.
  it('under a toolbar search, hands the grouped grid NO rows, and the term with the searchable fields', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema({ searchableFields: ['subject'] }), { initialSearchTerm: 'Task 1' });
    await waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());

    expect(ds.find).not.toHaveBeenCalled();
    expect(lastGridProps.data, 'a searched window would turn the grid back into page-scoped grouping').toBeUndefined();
    const handed = lastGridProps;

    // The term the grid queries with is the one THIS component sends for the
    // same view ungrouped, and so are the fields it may match.
    cleanup();
    const flat = makeDataSource(true);
    renderList(flat, listSchema({ grouping: undefined, searchableFields: ['subject'] }), { initialSearchTerm: 'Task 1' });
    await waitFor(() => expect(flat.find).toHaveBeenCalled());
    const listParams = flat.find.mock.calls.at(-1)[1];
    expect(listParams.$search).toBe('Task 1');
    expect(handed.search).toBe(listParams.$search);
    expect(handed.schema.searchableFields).toEqual(listParams.$searchFields);
    expect(handed.schema.filter).toEqual(listParams.$filter);
  });

  it('draws no record-count bar over a grid that drew something else', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema());
    await waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());
    tell({ status: 'ready', error: null });
    expect(screen.queryByTestId('record-count-bar')).toBeNull();
  });

  // ── CONTROLS: no grid owns a grouped fetch where the server cannot group ─
  it('CONTROL — a data source with no header query mounts no grid at all (objectui#10881)', async () => {
    const ds = makeDataSource(false);
    renderList(ds, listSchema());
    // It used to hand the grid its window with the AUTHORED filter; ruling F
    // refuses there instead, before a grid is mounted.
    await waitFor(() => expect(screen.getByTestId('list-grouping-needs-header-query')).toBeInTheDocument());
    expect(lastGridProps).toBeNull();
    expect(screen.queryByTestId('record-count-bar')).toBeNull();
  });

  it('CONTROL — an UNGROUPED grid is still handed its window, header query or not', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema({ grouping: undefined }));
    await waitFor(() => expect(Array.isArray(lastGridProps?.data) && lastGridProps.data.length > 0).toBe(true));
    expect(ds.queryGroupHeaders).not.toHaveBeenCalled();
  });

  it('CONTROL — an UNGROUPED grid under a toolbar search is handed its searched window, and no term to query with', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema({ grouping: undefined, searchableFields: ['subject'] }), { initialSearchTerm: 'Task 1' });
    await waitFor(() => expect(Array.isArray(lastGridProps?.data) && lastGridProps.data.length > 0).toBe(true));
    expect(ds.find.mock.calls[ds.find.mock.calls.length - 1][1].$search).toBe('Task 1');
    expect(lastGridProps.search).toBeUndefined();
    expect(lastGridProps.schema.searchableFields).toBeUndefined();
  });
});

describe('ListView reads how a grouped grid\'s own load stands (objectstack#42687)', () => {
  const mounted = () => waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());

  it('is busy while the grid asks, and idle once it holds an answer', async () => {
    renderList(makeDataSource(true), listSchema());
    await mounted();
    expect(region()).toHaveAttribute('aria-busy', 'true');
    tell({ status: 'ready', error: null });
    expect(region()).not.toHaveAttribute('aria-busy');
    tell({ status: 'refreshing', error: null });
    expect(region()).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('grid-stub')).toBeInTheDocument();
  });

  it('draws its refresh bar over the grid while the grid asks again, and only then', async () => {
    renderList(makeDataSource(true), listSchema());
    await mounted();
    const bar = () => screen.queryByTestId('refresh-indicator');
    expect(bar(), 'a first load is the grid\'s own spinner, not a refresh').toBeNull();
    tell({ status: 'ready', error: null });
    expect(bar()).toBeNull();
    tell({ status: 'refreshing', error: null });
    expect(bar()).toBeInTheDocument();
    expect(screen.getByTestId('grid-stub')).toBeInTheDocument();
    tell({ status: 'ready', error: null });
    expect(bar()).toBeNull();
  });

  it('draws its empty state when the grid\'s query matched nothing, and the grid again when asked again', async () => {
    const ds = makeDataSource(true);
    const { rerender } = renderList(ds, listSchema());
    await mounted();
    expect(screen.queryByTestId('empty-state'), 'nothing says the list is empty before the grid does').toBeNull();
    tell({ status: 'empty', error: null });
    expect(screen.getByTestId('empty-state')).toBeInTheDocument();
    expect(screen.queryByTestId('grid-stub')).toBeNull();

    rerender(
      <SchemaRendererProvider dataSource={ds}>
        <ListView schema={listSchema({ refreshTrigger: 1 })} dataSource={ds} />
      </SchemaRendererProvider>,
    );
    await mounted();
    expect(screen.queryByTestId('empty-state')).toBeNull();
    expect(ds.find).not.toHaveBeenCalled();
  });

  it('draws its error panel for the grid\'s refusal, by the kind of the error', async () => {
    renderList(makeDataSource(true), listSchema());
    await mounted();
    tell({ status: 'failed', error: Object.assign(new Error('denied'), { httpStatus: 403, code: 'PERMISSION_DENIED' }) });
    expect(screen.getByTestId('list-error-state')).toHaveAttribute('data-error-kind', 'forbidden');
    expect(screen.queryByTestId('grid-stub')).toBeNull();
  });

  it('draws the grid again on Retry', async () => {
    renderList(makeDataSource(true), listSchema());
    await mounted();
    tell({ status: 'failed', error: new TypeError('Failed to fetch') });
    expect(screen.queryByTestId('grid-stub')).toBeNull();

    fireEvent.click(screen.getByTestId('list-error-retry'));
    await mounted();
    expect(screen.queryByTestId('list-error-state')).toBeNull();
  });

  it('hands the grid the toolbar\'s Refresh and the host\'s refreshTrigger', async () => {
    const ds = makeDataSource(true);
    const over = { compactToolbar: false, userActions: { refresh: true } };
    const { rerender } = renderList(ds, listSchema(over));
    await mounted();
    tell({ status: 'ready', error: null });
    const first = lastGridProps.hostedFetch.reloadKey;

    fireEvent.click(screen.getByTestId('refresh-button'));
    await waitFor(() => expect(lastGridProps.hostedFetch.reloadKey).not.toBe(first));
    const second = lastGridProps.hostedFetch.reloadKey;

    rerender(
      <SchemaRendererProvider dataSource={ds}>
        <ListView schema={listSchema({ ...over, refreshTrigger: 1 })} dataSource={ds} />
      </SchemaRendererProvider>,
    );
    await waitFor(() => expect(lastGridProps.hostedFetch.reloadKey).not.toBe(second));
  });

  it('fetches its window again once the grouping is taken off', async () => {
    const ds = makeDataSource(true);
    const { rerender } = renderList(ds, listSchema());
    await mounted();
    tell({ status: 'ready', error: null });
    expect(ds.find).not.toHaveBeenCalled();

    rerender(
      <SchemaRendererProvider dataSource={ds}>
        <ListView schema={listSchema({ grouping: undefined })} dataSource={ds} />
      </SchemaRendererProvider>,
    );
    expect(screen.queryByTestId('empty-state'), 'no empty list between the two').toBeNull();
    await waitFor(() => expect(lastGridProps?.data?.length).toBeGreaterThan(0));
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(lastGridProps.hostedFetch).toBeUndefined();
  });
});

describe('ListView exports a grouped list on the client (objectstack#42687)', () => {
  const written: Blob[] = [];
  beforeEach(() => {
    written.length = 0;
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => { written.push(blob as Blob); return 'blob:x'; });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const over = { compactToolbar: false, exportOptions: { formats: ['json'], maxRecords: 0 } };
  const exportJson = async () => {
    fireEvent.click(screen.getByRole('button', { name: /export/i }));
    fireEvent.click(await screen.findByRole('button', { name: /export as json/i }));
  };

  it('reads the window when the reader exports, with the view\'s filter, and writes it', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema(over));
    await waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());
    tell({ status: 'ready', error: null });
    expect(ds.find).not.toHaveBeenCalled();

    await exportJson();
    await waitFor(() => expect(written).toHaveLength(1));
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(ds.find.mock.calls[0][1]).toMatchObject({ $top: 100, $filter: lastGridProps.schema.filter });
    expect(JSON.parse(await written[0].text())).toHaveLength(100);
  });

  it('says so in the export menu when that read fails, and writes no file', async () => {
    const ds = makeDataSource(true);
    ds.find.mockRejectedValue(new Error('The database is restarting'));
    renderList(ds, listSchema(over));
    await waitFor(() => expect(screen.getByTestId('grid-stub')).toBeInTheDocument());
    tell({ status: 'ready', error: null });

    await exportJson();
    await waitFor(() => expect(screen.getByText('The database is restarting')).toBeInTheDocument());
    expect(written).toHaveLength(0);
  });

  it('CONTROL — an ungrouped list exports the window it holds, with no second read', async () => {
    const ds = makeDataSource(true);
    renderList(ds, listSchema({ ...over, grouping: undefined }));
    await waitFor(() => expect(lastGridProps?.data?.length).toBeGreaterThan(0));

    await exportJson();
    await waitFor(() => expect(written).toHaveLength(1));
    expect(ds.find).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await written[0].text())).toHaveLength(100);
  });
});
