// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39927 — the list's wait for rows: its first load in the grid
 * draws the route skeleton's table rows (app-shell's geometry test holds the
 * two tables equal); a later reload, and a first load in another view, keep
 * the stack of rows. Through the real `ListView`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import React from 'react';
import { SchemaRendererProvider } from '@object-ui/react';
import type { DataSource, ListViewSchema } from '@object-ui/types';
import { ListView } from '../ListView';
import { useListFirstLoad } from '../ListLoadingState';

afterEach(cleanup);

/** Each read waits until the test releases it with rows. */
function heldSource() {
  const releases: Array<(rows: any[]) => void> = [];
  const ds = {
    find: vi.fn(() => new Promise((resolve) => {
      releases.push((rows) => resolve({ data: rows, total: rows.length, hasMore: false }));
    })),
    findOne: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn(),
    getObjectSchema: async (name: string) => ({ name, fields: { name: { type: 'text' } } }),
  };
  return { ds: ds as unknown as DataSource, releases };
}

function renderList(viewType: string, ds: DataSource, ref?: React.Ref<any>) {
  const schema = { type: 'list-view', objectName: 'contacts', viewType, fields: ['name'] } as ListViewSchema;
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView ref={ref} schema={schema} dataSource={ds} />
    </SchemaRendererProvider>,
  );
}

describe('the list waits for rows (objectstack#39927)', () => {
  it('a first load in the grid draws the grid skeleton rows', async () => {
    const { ds } = heldSource();
    const { findByTestId } = renderList('grid', ds);
    const loading = await findByTestId('list-loading');
    expect(loading.getAttribute('data-first-load')).toBe('grid');
    const table = loading.querySelector('[data-slot="grid-skeleton-table"]')!;
    expect(table.children.length).toBe(9);
  });

  it('a first load in another view keeps the stack of rows', async () => {
    const { ds } = heldSource();
    const { findByTestId } = renderList('kanban', ds);
    const loading = await findByTestId('list-loading');
    expect(loading.hasAttribute('data-first-load')).toBe(false);
    expect(loading.querySelector('[data-slot="grid-skeleton-table"]')).toBeNull();
  });

  it('a later reload that has no rows keeps the stack of rows', async () => {
    const { ds, releases } = heldSource();
    const ref = React.createRef<any>();
    const { findByTestId, queryByTestId } = renderList('grid', ds, ref);
    await findByTestId('list-loading');
    await waitFor(() => expect(releases.length).toBeGreaterThan(0));
    await act(async () => { for (const release of releases.splice(0)) release([]); });
    expect(queryByTestId('list-loading')).toBeNull();
    act(() => { ref.current.refresh(); });
    const loading = await findByTestId('list-loading');
    expect(loading.hasAttribute('data-first-load')).toBe(false);
    expect(loading.querySelector('[data-slot="grid-skeleton-table"]')).toBeNull();
  });
});

describe('useListFirstLoad', () => {
  it('is true until loading has been false once, and stays false after', () => {
    const { result, rerender } = renderHook(({ loading }) => useListFirstLoad(loading), { initialProps: { loading: true } });
    expect(result.current).toBe(true);
    rerender({ loading: false });
    expect(result.current).toBe(false);
    rerender({ loading: true });
    expect(result.current).toBe(false);
  });
});
