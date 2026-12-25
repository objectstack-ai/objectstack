// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44385 — the table tells the list around it which records have an
 * edit under way: from the editor's opening until the save has settled, and
 * for no longer than the table holds the record, or is there itself.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
import { OpenRowEditsContext, createOpenRowEdits } from '@object-ui/react';
// Registers `data-table` at module scope, not in a hook (objectui#3010).
import '../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider, type GridCellSelection } from '../context/gridCellSelection';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ROWS = [{ id: '1', name: 'Alpha' }, { id: '2', name: 'Beta' }];

function draw(selection: GridCellSelection = {}) {
  const DataTable = ComponentRegistry.get('data-table')!;
  const edits = createOpenRowEdits();
  const onRowSave = vi.fn(async () => {});
  const tree = (rows: typeof ROWS | null) => (
    <OpenRowEditsContext.Provider value={edits}>
      <GridCellSelectionProvider value={selection}>
        {rows && (
          <DataTable
            schema={{
              type: 'data-table', columns: [{ header: 'Name', accessorKey: 'name' }], data: rows,
              editable: true, searchable: false, pagination: false, onRowSave,
            }}
          />
        )}
      </GridCellSelectionProvider>
    </OpenRowEditsContext.Provider>
  );
  const { container, rerender } = render(tree(ROWS));
  const editor = () => container.querySelector<HTMLInputElement>('td[data-editing-cell] input');
  /** Type "Gamma" over the name of the first record, and leave its editor open. */
  const type = () => {
    fireEvent.click(container.querySelector('td[data-grid-cell]')!);
    fireEvent.change(container.querySelector('[data-slot="cell-type-catcher"]')!, { target: { value: 'G' } });
    fireEvent.change(editor()!, { target: { value: 'Gamma' } });
  };
  return { edits, onRowSave, editor, type, hold: (rows: typeof ROWS | null) => rerender(tree(rows)) };
}

describe('the edits a table tells its list of', () => {
  it('counts the record from the opening of its editor until its save has settled', async () => {
    const t = draw();
    let land!: () => void;
    t.onRowSave.mockImplementation(() => new Promise<void>((resolve) => { land = resolve; }));
    expect(t.edits.has()).toBe(false);
    t.type();
    expect(t.edits.has('1')).toBe(true);
    expect(t.edits.has('2')).toBe(false);
    fireEvent.keyDown(t.editor()!, { key: 'Enter' });
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
    expect(t.editor()).toBeNull();
    expect(t.edits.has('1')).toBe(true);
    await act(async () => land());
    expect(t.edits.has()).toBe(false);
  });

  it('counts it no longer when the save was refused', async () => {
    const t = draw();
    t.onRowSave.mockRejectedValue(new Error('refused'));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    t.type();
    fireEvent.keyDown(t.editor()!, { key: 'Enter' });
    await waitFor(() => expect(t.onRowSave).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(t.edits.has()).toBe(false));
  });

  it('counts it no longer once the table does not hold the record', () => {
    const t = draw();
    t.type();
    t.hold([ROWS[1]]);
    expect(t.editor()).toBeNull();
    expect(t.edits.has()).toBe(false);
  });

  it('counts nothing for a yes that comes after the table is gone', async () => {
    let answer!: (yes: boolean) => void;
    const t = draw({ confirmCommit: () => new Promise<boolean>((resolve) => { answer = resolve; }) });
    t.type();
    fireEvent.keyDown(t.editor()!, { key: 'Enter' });
    expect(t.edits.has('1')).toBe(true);
    t.hold(null);
    expect(t.edits.has()).toBe(false);
    await act(async () => answer(true));
    expect(t.edits.has()).toBe(false);
  });
});
