/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#39270 (ruling C) — a list that loads as it scrolls and whose
 * view hides its record count (`showRecordCount: false`) declines the total.
 *
 * The exact total costs a `count(*)` over the whole filtered table beside
 * every window; on a grown audit ledger that was seconds per open, with the
 * whole process stalled on SQLite. Such a view reads nothing of the total: it
 * pages on "the last window came back full". So it sends `$count: false`
 * (the server then skips the count and omits `total`), it still reaches every
 * row past the first window, and no surface prints a window size as a record
 * count: a host hears `onTotalDeclined`, never the rows loaded so far as a total.
 *
 * The data source here answers like the server door: with `$count: false` it
 * runs no count and leaves `total` out.
 *
 * Controls: a view that keeps a numbered pager keeps asking (its pager needs
 * the total); a view that shows its count keeps asking; the compact posture,
 * whose header prints the total, keeps asking.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry, ValueDataSource } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';

type Row = Record<string, unknown>;

/** The list's window, the spec's display default for an unauthored page size. */
const WINDOW = 50;
const ROWS: Row[] = Array.from({ length: 120 }, (_, i) => ({ id: `r${i + 1}`, name: `Row ${i + 1}` }));

let lastGridProps: any = null;
let previous: unknown;
beforeAll(() => {
  previous = ComponentRegistry.get('object-grid');
  ComponentRegistry.register('object-grid', (props: any) => {
    lastGridProps = props;
    return <div data-testid="object-grid-stub" />;
  });
});
afterAll(() => {
  if (previous) ComponentRegistry.register('object-grid', previous as any);
  else ComponentRegistry.unregister('object-grid');
});
beforeEach(() => {
  lastGridProps = null;
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});

/** A data source that answers `$count: false` as the server door does: no count, no `total`. */
function ledgerDataSource() {
  const store = new ValueDataSource<Row>({ items: ROWS });
  const calls: Array<Record<string, any>> = [];
  let counts = 0;
  return {
    calls,
    counts: () => counts,
    find: vi.fn(async (object: string, params: any) => {
      calls.push(params);
      const result: any = await store.find(object, params);
      if (params?.$count === false) {
        const { total: _declined, ...rest } = result;
        return { ...rest, hasMore: typeof params.$top === 'number' && result.data.length === params.$top };
      }
      counts += 1;
      return result;
    }),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: async (name: string) => ({
      name,
      fields: { id: { type: 'text' }, name: { type: 'text' } },
    }),
  } as any;
}

/** The rows the grid was last handed. */
const handedRows = (): Row[] => (lastGridProps?.data ?? lastGridProps?.schema?.data?.items ?? []) as Row[];

function renderList(ds: any, schema: Record<string, unknown>, props: Record<string, unknown> = {}) {
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView
        schema={{ type: 'list-view', objectName: 'ledger', viewType: 'grid', columns: ['name'], ...schema } as any}
        dataSource={ds}
        {...props}
      />
    </SchemaRendererProvider>,
  );
}

describe('objectstack#39270 — a scroll-loading view that hides its count declines the total', () => {
  it('asks with `$count: false` on every window, and no count runs', async () => {
    const ds = ledgerDataSource();
    renderList(ds, { showRecordCount: false });
    await waitFor(() => expect(handedRows()).toHaveLength(WINDOW));
    expect(ds.calls.length).toBeGreaterThan(0);
    for (const call of ds.calls) expect(call.$count).toBe(false);
    expect(ds.counts()).toBe(0);
  });

  it('reaches every row past the first window, paging on a full window, then stops', async () => {
    const ds = ledgerDataSource();
    renderList(ds, { showRecordCount: false });
    await waitFor(() => expect(handedRows()).toHaveLength(WINDOW));
    // A full window with no total: there may be more, so the grid is told to load on.
    expect(lastGridProps.hasMoreRows).toBe(true);
    await act(async () => { lastGridProps.onLoadMore(); });
    await waitFor(() => expect(handedRows()).toHaveLength(100));
    expect(lastGridProps.hasMoreRows).toBe(true);
    await act(async () => { lastGridProps.onLoadMore(); });
    await waitFor(() => expect(handedRows()).toHaveLength(120));
    // The short last window ends it.
    expect(lastGridProps.hasMoreRows).toBe(false);
    expect(handedRows().map((r) => r.id)).toEqual(ROWS.map((r) => r.id));
    for (const call of ds.calls) expect(call.$count).toBe(false);
    expect(ds.counts()).toBe(0);
  });

  it('prints no window size as a record count: no count bar, no figure beside the view name, the host told the total is declined', async () => {
    const ds = ledgerDataSource();
    const onTotalChange = vi.fn();
    const onTotalDeclined = vi.fn();
    const leading = vi.fn(() => null);
    renderList(ds, { showRecordCount: false }, { onTotalChange, onTotalDeclined, toolbarLeading: leading });
    await waitFor(() => expect(handedRows()).toHaveLength(WINDOW));
    await act(async () => { lastGridProps.onLoadMore(); });
    await waitFor(() => expect(handedRows()).toHaveLength(100));
    expect(screen.queryByTestId('record-count-bar')).not.toBeInTheDocument();
    expect(screen.queryByText(/50 records|100 records/)).not.toBeInTheDocument();
    for (const [state] of leading.mock.calls as any[]) expect(state.recordCount).toBeNull();
    // The host hears "no total" (so it drops a count an earlier view gave it),
    // never a window size.
    expect(onTotalDeclined).toHaveBeenCalled();
    expect(onTotalChange).not.toHaveBeenCalled();
  });
});

describe('objectstack#39270 — controls: where the total is read, it is still asked for', () => {
  it('a view that hides its count but keeps a numbered pager still asks for the total', async () => {
    const ds = ledgerDataSource();
    renderList(ds, { showRecordCount: false, pagination: { pageSize: WINDOW } });
    await waitFor(() => expect(handedRows()).toHaveLength(WINDOW));
    for (const call of ds.calls) expect(call.$count).toBeUndefined();
    expect(ds.counts()).toBeGreaterThan(0);
    expect(lastGridProps.rowCount).toBe(120);
  });

  it('a scroll-loading view that shows its count still asks for the total', async () => {
    const ds = ledgerDataSource();
    const onTotalChange = vi.fn();
    const onTotalDeclined = vi.fn();
    renderList(ds, {}, { onTotalChange, onTotalDeclined });
    await waitFor(() => expect(handedRows()).toHaveLength(WINDOW));
    for (const call of ds.calls) expect(call.$count).toBeUndefined();
    await waitFor(() => expect(onTotalChange).toHaveBeenCalledWith(120));
    expect(onTotalDeclined).not.toHaveBeenCalled();
  });

  it('the compact posture, whose header prints the total, still asks for it', async () => {
    const ds = ledgerDataSource();
    renderList(ds, { showRecordCount: false }, { compact: true });
    await waitFor(() => expect(ds.calls.length).toBeGreaterThan(0));
    await waitFor(() => expect(ds.counts()).toBeGreaterThan(0));
    for (const call of ds.calls) expect(call.$count).toBeUndefined();
  });
});
