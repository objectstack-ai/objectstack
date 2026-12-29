/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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

const ROWS = [{ id: '1', name: 'Alpha', note: 'a' }, { id: '2', name: 'Beta', note: 'b' }];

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
            columns: [{ header: 'Name', accessorKey: 'name' }, { header: 'Note', accessorKey: 'note' }],
            data, editable: true, searchable: false, pagination: false, rowActions: true, onRowSave,
          }}
        />
      </GridCellSelectionProvider>
    </RecordChangesProvider>
  );
  const utils = render(tree(ROWS));
  const type = (row: number, value: string, column = 0) => {
    const cell = utils.container.querySelectorAll('tbody tr')[row].querySelectorAll('td[data-grid-cell]')[column] as HTMLElement;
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
    // The same rows in a new array, as a grouped grid hands them: not a new read.
    await t.read([ROWS[0]]);
    expect(isRecordGone).toHaveBeenCalledTimes(1);
    // Back on it: the typed value and its refusal are still there.
    await t.read([...ROWS]);
    expect(t.container.textContent).toContain('Beta 2');
    // The question fails: the edit stays. Asked again at the next read, it goes.
    isRecordGone.mockRejectedValueOnce(new Error('offline'));
    await t.read([{ ...ROWS[0] }]);
    expect(page.hold).toBe('unsaved');
    isRecordGone.mockImplementationOnce(() => { throw new Error('host'); });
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

  describe('an edit that waits for its own row\'s running save', () => {
    /** One cell of a row being saved, `then` typed meanwhile. */
    async function typeDuringSave(column: number, value: string) {
      const lands: Array<{ ok: () => void; no: () => void }> = [];
      const onRowSave = vi.fn(() => new Promise<void>((resolve, reject) => {
        lands.push({ ok: resolve, no: () => reject(new Error('No stock')) });
      }));
      const t = renderTable({}, onRowSave);
      t.type(0, 'Alpha 2');
      await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
      expect(page.hold).toBe('saving');
      t.type(0, value, column);
      await waitFor(() => expect(page.hold).toBe('unsaved'));
      return { ...t, lands, onRowSave };
    }

    it.each([['another cell', 1, 'note', 'late memo'], ['the same cell again', 0, 'name', 'Alpha 3']] as const)(
      '%s holds the page as unsaved until it is sent',
      async (_which, column, field, value) => {
        const t = await typeDuringSave(column, value);
        await act(async () => { t.lands[0].ok(); });
        await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(2));
        expect((t.onRowSave.mock.calls as unknown[][])[1][1]).toEqual({ [field]: value });
        expect(page.hold).toBe('saving');
        await act(async () => { t.lands[1].ok(); });
        await waitFor(() => expect(page.hold).toBeNull());
      },
    );

    it('is dropped on its own: the running save keeps what it sent, and nothing follows it', async () => {
      const t = await typeDuringSave(1, 'late memo');
      act(() => page.discard());
      expect(page.hold).toBe('saving');
      expect(t.container.textContent).not.toContain('late memo');
      // Refused, what was sent is kept, as without the other edit.
      await act(async () => { t.lands[0].no(); });
      await waitFor(() => expect(page.hold).toBe('unsaved'));
      expect(t.container.textContent).toContain('Alpha 2');
      expect(t.onRowSave).toHaveBeenCalledTimes(1);
    });
  });

  it('asks at every read that comes back empty', async () => {
    const isRecordGone = vi.fn(async () => false);
    const t = renderTable({ isRecordGone }, refuse());
    t.type(1, 'Beta 2');
    await waitFor(() => expect(page.hold).toBe('unsaved'));
    await t.read([]);
    expect(isRecordGone).toHaveBeenCalledTimes(1);
    isRecordGone.mockResolvedValueOnce(true);
    await t.read([]);
    await waitFor(() => expect(page.hold).toBeNull());
  });

  describe('a commit that waits for the host\'s answer', () => {
    async function commitAsked(onRowSave: (...args: any[]) => Promise<void>) {
      let answer: (yes: boolean) => void = () => {};
      const confirmCommit = vi.fn((): Promise<boolean> | null => null)
        .mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
      const t = renderTable({ confirmCommit }, onRowSave);
      t.type(0, 'late memo', 1);
      await waitFor(() => expect(confirmCommit).toHaveBeenCalledTimes(1));
      return { ...t, confirmCommit, answer: (yes: boolean) => act(async () => { answer(yes); }) };
    }

    it('is under way: alone it is not offered to be dropped, and it is written once answered', async () => {
      const onRowSave = vi.fn(async (_index: number, _changes: unknown) => {});
      const t = await commitAsked(onRowSave);
      expect(page.hold).toBe('saving');
      await t.answer(true);
      await waitFor(() => expect(page.hold).toBeNull());
      expect(onRowSave.mock.calls.map((call) => call[1])).toEqual([{ note: 'late memo' }]);
    });

    it('is dropped with a refused one: a yes that comes later writes nothing', async () => {
      const onRowSave = vi.fn(async () => { throw new Error('No stock'); });
      const t = await commitAsked(onRowSave);
      t.type(0, 'Alpha 2');
      await waitFor(() => expect(page.hold).toBe('unsaved'));
      expect(onRowSave).toHaveBeenCalledTimes(1);
      act(() => page.discard());
      expect(page.hold).toBeNull();
      // The host is told: the cell is back to its stored value.
      expect(t.confirmCommit).toHaveBeenLastCalledWith(ROWS[0], 'note', 'a', ROWS[0]);
      await t.answer(true);
      expect(page.hold).toBeNull();
      expect(onRowSave).toHaveBeenCalledTimes(1);
      expect(t.container.textContent).toContain('Alphaa');
    });
  });
});
