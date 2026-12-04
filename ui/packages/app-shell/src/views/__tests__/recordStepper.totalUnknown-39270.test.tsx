// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39270 (ruling C) — a list that declined its total prints no
 * 「N / M」 on the record it opens.
 *
 * Such a list (it loads as it scrolls, and its view hides the count) knows
 * only the rows it has loaded so far: windows, not the set. `ListView` tells
 * its host `null` for the total, and the drawer's and the record page's
 * counter then draw ↑ ↓ alone, rather than 「3 / 50」 from the loaded length.
 *
 *   - `listOriginOf` marks the page's `from` state `totalUnknown` (an
 *     ungrouped set only; a group is counted by itself), and carries no total.
 *   - `useRecordPageReturn` reads that mark: ↑ ↓ and no counter.
 *   - the drawer's root level with `totalUnknown`: ↑ ↓ and no counter.
 *   - CONTROLS: a counted list keeps its counter on both.
 */

import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';

import { RecordStackDrawer, useRecordDrawerStack, useRecordPageReturn } from '../recordDrawerStack';
import { listOriginOf, listShownRowsOf } from '../objectViewRecordNavigation';

afterEach(() => cleanup());

const OBJECTS = [{ name: 'sys_audit_log', label: 'Audit Log' }];
const LOADED = ['A-1', 'A-2', 'A-3'];
const rows = listShownRowsOf(LOADED.map((id) => ({ id })));

describe('listOriginOf — a declined total goes along as "unknown", never as the loaded length', () => {
  it('total `null` on an ungrouped set: `totalUnknown`, no total', () => {
    const from = listOriginOf({ pathname: '/audit', search: '', label: 'Audit Log', rows, total: null, recordId: 'A-2' });
    expect(from.totalUnknown).toBe(true);
    expect(from).not.toHaveProperty('total');
    expect(from.siblings).toEqual(LOADED);
  });

  it('CONTROL: a counted list carries its total and no mark', () => {
    const from = listOriginOf({ pathname: '/audit', search: '', label: 'Audit Log', rows, total: 50, recordId: 'A-2' });
    expect(from.total).toBe(50);
    expect(from).not.toHaveProperty('totalUnknown');
  });

  it('CONTROL: a grouped set is counted by itself, so no mark', () => {
    const grouped = listShownRowsOf(LOADED.map((id) => ({ id })), [{ label: 'Writes', rows: LOADED.map((id) => ({ id })) }]);
    const from = listOriginOf({ pathname: '/audit', search: '', label: 'Audit Log', rows: grouped, total: null, recordId: 'A-2' });
    expect(from).not.toHaveProperty('totalUnknown');
  });
});

describe('useRecordPageReturn — the record page a declined list opened', () => {
  const pageReturn = (from: unknown) => renderHook(() => useRecordPageReturn('A-2'), {
    wrapper: ({ children }) => (
      <MemoryRouter initialEntries={[{ pathname: '/audit/record/A-2', state: { from } }]}>{children}</MemoryRouter>
    ),
  }).result.current;

  it('steps ↑ ↓ through the loaded rows, with no counter', () => {
    const stepper = pageReturn(listOriginOf({ pathname: '/audit', search: '', label: 'Audit Log', rows, total: null, recordId: 'A-2' })).stepper;
    expect(stepper?.onPrevious).toBeTypeOf('function');
    expect(stepper?.onNext).toBeTypeOf('function');
    expect(stepper?.position).toBeUndefined();
  });

  it('CONTROL: a counted list keeps 「2 / 50」', () => {
    const stepper = pageReturn(listOriginOf({ pathname: '/audit', search: '', label: 'Audit Log', rows, total: 50, recordId: 'A-2' })).stepper;
    expect(stepper?.position).toEqual({ index: 1, total: 50 });
  });
});

function DrawerHost({ totalUnknown }: { totalUnknown?: boolean }) {
  const [recordId, setRecordId] = React.useState('A-2');
  const root = React.useMemo(
    () => ({ objectName: 'sys_audit_log', recordId, siblings: LOADED, ...(totalUnknown ? { totalUnknown: true } : {}) }),
    [recordId, totalUnknown],
  );
  const stack = useRecordDrawerStack({ root, onRootStep: setRecordId });
  return (
    <RecordStackDrawer
      stack={stack}
      open
      objects={OBJECTS}
      onClose={() => {}}
      renderRecord={(level) => <div data-testid="record-body">{level.recordId}</div>}
    />
  );
}

describe('the drawer root over a declined list', () => {
  const mount = (totalUnknown?: boolean) => render(<MemoryRouter><DrawerHost totalUnknown={totalUnknown} /></MemoryRouter>);
  const next = () => screen.queryByRole('button', { name: 'Next record' }) as HTMLButtonElement | null;

  it('draws ↑ ↓ and no 「2 of 3」, before and after a step', () => {
    mount(true);
    expect(next()).not.toBeNull();
    expect(screen.queryByText(/\d+ of \d+/)).toBeNull();
    fireEvent.click(next()!);
    expect(screen.getByTestId('record-body').textContent).toBe('A-3');
    expect(screen.queryByText(/\d+ of \d+/)).toBeNull();
  });

  it('CONTROL: a counted root keeps its counter', () => {
    mount(false);
    expect(screen.getByText('2 of 3')).toBeInTheDocument();
  });
});
