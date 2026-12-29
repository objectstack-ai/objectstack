/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37029 — browser Back to a scroll-loaded list restores what the
 * record page's ✕ restores.
 *
 * The list keeps its scroll position and the rows it held in session storage
 * under a key naming the list's address (objectstack#35554). The record
 * drawer opens over the list with `?recordId=` (and `?recordObject=`) and
 * does not remount it. A record opened while the drawer is open leaves a
 * history entry that carries the drawer; Back returns to it, while ✕ returns
 * to the list's address without it (app-shell `listOriginOf`). The key must
 * therefore not carry the drawer's parameters: then both exits — and a list
 * that mounted under an open drawer — read the one key.
 *
 * The grid is a stub that records what the list hands it, as in
 * `ListView.infiniteRereadPageCap-35554.test.tsx`.
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry, ValueDataSource } from '@object-ui/core';
import { SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';

type Row = Record<string, unknown>;

const OBJECT = 'back_object';
const LIST_PATH = '/apps/demo/back_object';
/** The list's window, the spec's display default for an unauthored page size. */
const WINDOW = 50;
const ROWS: Row[] = Array.from({ length: 120 }, (_, i) => ({ id: `r${i + 1}`, name: `Row ${i + 1}` }));

let lastGridProps: any = null;
let previous: unknown;
let startUrl = '';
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
  startUrl = window.location.pathname + window.location.search;
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', startUrl);
});

function dataSource() {
  const store = new ValueDataSource<Row>({ items: ROWS });
  return {
    find: vi.fn(async (object: string, params: any) => store.find(object, params)),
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
/** The key the grid keeps the list's position under. */
const handedKey = (): string | undefined => lastGridProps?.schema?.scrollRestoreKey ?? lastGridProps?.scrollRestoreKey;

/** Mount the list at `address`, as a navigation to that history entry does. */
async function mountAt(address: string) {
  window.history.replaceState(null, '', address);
  lastGridProps = null; // read only what THIS mount hands the grid
  const ds = dataSource();
  return render(
    <SchemaRendererProvider dataSource={ds}>
      <ListView
        schema={{ type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: ['name'] } as any}
        dataSource={ds}
      />
    </SchemaRendererProvider>,
  );
}

/** Mount and wait for the first rows the grid is handed. */
async function mountAndLoad(address: string) {
  const view = await mountAt(address);
  await waitFor(() => expect(handedRows().length).toBeGreaterThan(0));
  return view;
}

describe('objectstack#37029 — the list scroll key leaves out the record drawer', () => {
  it('Back to an entry carrying the drawer loads back the rows the list kept with the drawer closed', async () => {
    // The position the list kept while scrolled with no drawer in the address
    // (the key ✕ returns to): 110 rows, past two windows.
    await mountAndLoad(LIST_PATH);
    const plainKey = handedKey();
    expect(plainKey).toBe(`${OBJECT}|${LIST_PATH}`);
    cleanup();
    window.sessionStorage.setItem(`os:list-scroll:${plainKey}`, JSON.stringify({ top: 4000, rows: 110 }));

    // Back lands on the entry the record was opened from, drawer open.
    await mountAndLoad(`${LIST_PATH}?recordId=r2&recordObject=${OBJECT}`);
    expect(handedKey()).toBe(plainKey);
    await waitFor(() => expect(handedRows()).toHaveLength(120));
  });

  it('a list that mounted under an open drawer keeps its position under the key a plain return reads', async () => {
    await mountAndLoad(`${LIST_PATH}?recordId=r2`);
    expect(handedKey()).toBe(`${OBJECT}|${LIST_PATH}`);
  });

  it('every other parameter stays in the key: two filters are two lists', async () => {
    await mountAndLoad(`${LIST_PATH}?filter=open&recordId=r2`);
    const openKey = handedKey();
    cleanup();
    await mountAndLoad(`${LIST_PATH}?filter=closed`);
    const closedKey = handedKey();
    expect(openKey).toBe(`${OBJECT}|${LIST_PATH}?filter=open`);
    expect(closedKey).toBe(`${OBJECT}|${LIST_PATH}?filter=closed`);
  });
});

describe('objectstack#37029 — a mount that returns to a kept position says so on its root', () => {
  const marked = (container: HTMLElement) => container.querySelectorAll('[data-list-kept-position]').length;

  it('marks the root when the address it returns to kept a scrolled position, drawer open or not', async () => {
    window.sessionStorage.setItem(`os:list-scroll:${OBJECT}|${LIST_PATH}`, JSON.stringify({ top: 4000, rows: 60 }));
    const { container } = await mountAndLoad(`${LIST_PATH}?recordId=r2`);
    expect(marked(container)).toBe(1);
  });

  it('leaves it unmarked with no kept position, or one kept at the top', async () => {
    const first = await mountAndLoad(`${LIST_PATH}?recordId=r2`);
    expect(marked(first.container)).toBe(0);
    cleanup();
    window.sessionStorage.setItem(`os:list-scroll:${OBJECT}|${LIST_PATH}`, JSON.stringify({ top: 0, rows: 50 }));
    const second = await mountAndLoad(`${LIST_PATH}?recordId=r2`);
    expect(marked(second.container)).toBe(0);
  });
});
