// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42428 — a page the list opens carries the row the list showed
 * for the record (`recordListRowState.ts`), so the page draws its title and
 * the row's fields before its read answers. Only the opened record's row, as a
 * plain copy, and never a row the list does not hold.
 */

import * as React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, type Location } from 'react-router-dom';

import { useObjectViewRecordNavigation } from './objectViewRecordNavigation';
import { RECORD_LIST_ROW_STATE, listRowsById, recordListRowOf, recordListRowStateOf } from './recordListRowState';
// The loader's `import()` target, paid at collection (check:test-source-alias).
import '@objectstack/formula/eval-permissions';

const ROWS = [
  { id: 'r-1', name: 'Acme', status: 'open', owner: { id: 'u1', name: 'Ada' } },
  { id: 'r-2', name: 'Globex', status: 'won' },
];
const LIST = { pathname: '/apps/crm/crm_lead', search: '?view=all', state: null, hash: '', key: 'k' } as Location;

function mount() {
  const navigate = vi.fn();
  const { result } = renderHook(() =>
    useObjectViewRecordNavigation({
      activeView: { id: 'all', name: 'all', label: 'All leads' } as never,
      objectDef: { name: 'crm_lead', label: 'Lead', fields: {} } as never,
      objects: [{ name: 'crm_lead', label: 'Lead' }] as never,
      appName: 'crm',
      viewId: undefined,
      searchParams: new URLSearchParams('view=all'),
      setSearchParams: vi.fn(),
      location: LIST,
      navigate,
      routerRootHref: '/',
      servedViews: { views: [], objects: [] } as never,
      viewLabel: (_object: string, _view: string, fallback: string) => fallback,
      unlabelledViewText: 'Untitled view',
      language: 'en',
      phone: false,
    }),
    { wrapper: ({ children }: { children: React.ReactNode }) => <MemoryRouter initialEntries={['/apps/crm/crm_lead?view=all']}>{children}</MemoryRouter> },
  );
  act(() => result.current.handleListRowsChange(ROWS));
  return { result, navigate };
}

const lastState = (navigate: ReturnType<typeof vi.fn>) => navigate.mock.calls.at(-1)![1].state;

describe('a page the list opens carries the opened row (#42428)', () => {
  it('the opened record\'s row, as a copy, under the object and the id', () => {
    const { result, navigate } = mount();
    act(() => result.current.handleRowClick({ id: 'r-1' }));
    const entry = lastState(navigate)[RECORD_LIST_ROW_STATE];
    expect(entry).toEqual({ object: 'crm_lead', id: 'r-1', row: ROWS[0] });
    expect(entry.row).not.toBe(ROWS[0]);
    // The page reads it back for that record only.
    expect(recordListRowOf(lastState(navigate), 'crm_lead', 'r-1')).toEqual(ROWS[0]);
    expect(recordListRowOf(lastState(navigate), 'crm_lead', 'r-2')).toBeUndefined();
    expect(recordListRowOf(lastState(navigate), 'crm_account', 'r-1')).toBeUndefined();
  });

  it('the rows the list reports last are the ones read', () => {
    const { result, navigate } = mount();
    act(() => result.current.handleListRowsChange([{ id: 'r-1', name: 'Acme (renamed)' }]));
    act(() => result.current.handleRowClick({ id: 'r-1' }));
    expect(lastState(navigate)[RECORD_LIST_ROW_STATE].row).toEqual({ id: 'r-1', name: 'Acme (renamed)' });
  });

  it('control: a record the list does not show carries no row', () => {
    const { result, navigate } = mount();
    act(() => result.current.handleRowClick({ id: 'r-9' }));
    expect(lastState(navigate)[RECORD_LIST_ROW_STATE]).toBeUndefined();
  });
});

describe('recordListRowState', () => {
  it('a row that cannot be copied, or carries only its id, hands nothing over', () => {
    const cyclic: Record<string, unknown> = { id: 'c', name: 'loop' };
    cyclic.self = cyclic;
    const byId = listRowsById([cyclic, { id: 'bare' }, { _id: 'mongo', name: 'M' }]);
    expect(recordListRowStateOf(byId, 'o', 'c')).toBeUndefined();
    expect(recordListRowStateOf(byId, 'o', 'bare')).toBeUndefined();
    expect(recordListRowStateOf(byId, 'o', 'mongo')).toEqual({ object: 'o', id: 'mongo', row: { _id: 'mongo', name: 'M' } });
  });

  it('reads nothing from a state that is not an entry', () => {
    for (const state of [null, undefined, 'x', {}, { [RECORD_LIST_ROW_STATE]: { object: 'o', id: 'i', row: [] } }]) {
      expect(recordListRowOf(state, 'o', 'i')).toBeUndefined();
    }
    expect(recordListRowOf({ [RECORD_LIST_ROW_STATE]: { object: 'o', id: 'i', row: { a: 1 } } }, undefined, 'i')).toBeUndefined();
  });
});
