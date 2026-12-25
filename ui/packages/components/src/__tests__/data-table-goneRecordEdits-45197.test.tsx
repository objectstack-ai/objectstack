/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45197 — an edit a refusal kept holds the record page until it is
 * dropped or saved. Once its record is deleted there is no cell left to do
 * either, so it goes with the record; a row a page or a filter left out is
 * still there, so its edit goes on counting.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor, act } from '@testing-library/react';
import { ComponentRegistry } from '@object-ui/core';
import { RecordChangesProvider, useDroppableRecordChanges, useRecordChangesHold } from '@object-ui/react';
import '../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider, type GridCellSelection } from '../context/gridCellSelection';

afterEach(cleanup);

const ROWS = [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }];

let page: { hold: ReturnType<typeof useRecordChangesHold>; discard: () => void };
function PageProbe() {
  const hold = useRecordChangesHold();
  const { discard } = useDroppableRecordChanges();
  React.useEffect(() => { page = { hold, discard }; });
  return null;
}

function renderTable(selection: GridCellSelection, onRowSave: (...args: any[]) => Promise<void>) {
  const DataTable = ComponentRegistry.get('data-table')!;
  const tree = (data: unknown[]) => (
    <RecordChangesProvider>
      <PageProbe />
      <GridCellSelectionProvider value={selection}>
        <DataTable
          schema={{
            type: 'data-table',
            columns: [{ header: 'Name', accessorKey: 'name' }],
            data, editable: true, searchable: false, pagination: false, rowActions: true, onRowSave,
          }}
        />
      </GridCellSelectionProvider>
    </RecordChangesProvider>
  );
  const utils = render(tree(ROWS));
  const type = (row: number, value: string) => {
    const cell = utils.container.querySelectorAll('tbody tr')[row].querySelector('td[data-grid-cell]') as HTMLElement;
    fireEvent.click(cell);
    fireEvent.change(utils.container.querySelector('[data-slot="cell-type-catcher"]')!, { target: { value: value.slice(0, 1) } });
    const editor = utils.container.querySelector('td[data-editing-cell] input')!;
    fireEvent.change(editor, { target: { value } });
    fireEvent.keyDown(editor, { key: 'Enter' });
  };
  return { ...utils, type, read: (data: unknown[]) => act(async () => { utils.rerender(tree(data)); }) };
}

const refuse = () => vi.fn(async () => { throw new Error('No stock'); });

describe('data-table — a kept edit whose record is gone (objectstack#45197)', () => {
  it('is dropped once a read leaves the row out and the record no longer exists', async () => {
    const isRecordGone = vi.fn(async () => true);
    const t = renderTable({ isRecordGone }, refuse());
    t.type(1, 'Beta 2');
    await waitFor(() => expect(page.hold).toBe('unsaved'));
    expect(isRecordGone).not.toHaveBeenCalled();
    await t.read([ROWS[0]]);
    await waitFor(() => expect(page.hold).toBeNull());
    expect(isRecordGone).toHaveBeenCalledTimes(1);
    expect(isRecordGone).toHaveBeenCalledWith(ROWS[1]);
  });

  it('goes on counting while the record exists, or nobody can say', async () => {
    const isRecordGone = vi.fn(async (): Promise<boolean> => false);
    const t = renderTable({ isRecordGone }, refuse());
    t.type(1, 'Beta 2');
    await waitFor(() => expect(page.hold).toBe('unsaved'));
    // Another page, or a filter.
    await t.read([ROWS[0]]);
    expect(isRecordGone).toHaveBeenCalledTimes(1);
    expect(page.hold).toBe('unsaved');
    // Back on it: the typed value and its refusal are still there.
    await t.read([...ROWS]);
    expect(t.container.textContent).toContain('Beta 2');
    // The question fails: the edit stays. Asked again at the next read, it goes.
    isRecordGone.mockRejectedValueOnce(new Error('offline'));
    await t.read([{ ...ROWS[0] }]);
    expect(page.hold).toBe('unsaved');
    isRecordGone.mockResolvedValueOnce(true);
    await t.read([{ ...ROWS[0] }]);
    await waitFor(() => expect(page.hold).toBeNull());
  });

  it('without a host to ask, nothing is dropped', async () => {
    const t = renderTable({}, refuse());
    t.type(1, 'Beta 2');
    await waitFor(() => expect(page.hold).toBe('unsaved'));
    await t.read([ROWS[0]]);
    expect(page.hold).toBe('unsaved');
  });

  it('a kept edit holds the page as unsaved also while another row is being saved', async () => {
    let land = () => {};
    const onRowSave = vi.fn()
      .mockRejectedValueOnce(new Error('No stock'))
      .mockImplementationOnce(() => new Promise<void>((resolve) => { land = resolve; }));
    const t = renderTable({}, onRowSave);
    t.type(1, 'Beta 2');
    await waitFor(() => expect(page.hold).toBe('unsaved'));
    t.type(0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    expect(page.hold).toBe('unsaved');
    // Dropping the kept one leaves the running save alone.
    act(() => page.discard());
    expect(page.hold).toBe('saving');
    expect(t.container.textContent).toContain('Alpha 2');
    await act(async () => { land(); });
    await waitFor(() => expect(page.hold).toBeNull());
  });
});
