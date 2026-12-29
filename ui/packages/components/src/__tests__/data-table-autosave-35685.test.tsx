/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * `data-table`'s per-cell save in the select-first model (objectstack#35685),
 * behind the `GridCellSelectionProvider` a host mounts.
 *
 *   1. A committed cell sends its record's update at once: one call, that
 *      cell only; no save bar, no row Save/Cancel column, no amber row; the
 *      cell says saving, then saved. A boolean flipped on Space saves too.
 *   2. A refused update keeps the typed value and says the server's reason on
 *      the cell; Esc, selected or editing, goes back to the stored value.
 *   3. A row holding a refused cell sends its next commit together with it,
 *      as one update (a rule that needs two fields changed together).
 *   4. A commit made while the record's save runs is sent after it, alone, also
 *      when the list is left meanwhile (objectstack#45227).
 *   5. A refusal naming a field the list cannot edit offers to open the record.
 *   6. A client-sorted row a save updated stays where it is until the rows load.
 *   7. No staged fallback (objectstack#35827): without the provider, or
 *      without `onRowSave`, an editable table renders read-only and warns once.
 *   8. A commit the host asks to confirm (`confirmCommit`, slice S3) is held:
 *      its cell shows it as being saved (objectstack#44659) and nothing goes
 *      out; No puts back what the cell held, Yes writes it; a paste is asked
 *      too, an unchanged value is not.
 *   9. objectstack#35689: a save is said in the table's one live region,
 *      there from the first render; a refusal is said once, by the cell's
 *      alert. With rows checked, a cell edit writes that one cell, and the
 *      checks stay.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, fireEvent, cleanup, screen, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { ComponentRegistry } from '@object-ui/core';
// Registers `data-table` at module scope, not in a hook (objectui#3010).
import '../renderers';
// `react-page` reaches a dynamic `import('@object-ui/react-runtime')`: pay its load
// at collection, never inside a case's clocked window (`check:test-source-alias`).
import '@object-ui/react-runtime';
import { GridCellSelectionProvider } from '../context/gridCellSelection';
import { I18nProvider } from '@object-ui/i18n';

afterEach(cleanup);

const ROWS = [
  { id: '1', name: 'Alpha', stage: 'open', lost_reason: '', done: false },
  { id: '2', name: 'Beta', stage: 'open', lost_reason: '', done: true },
];

/** The refusal `PATCH /data/:object/:id` answers, as `@objectstack/client` decorates it. */
function fieldRefusal(fields: Array<{ field: string; message: string }>) {
  const message = fields.map((f) => f.message).join('; ');
  return Object.assign(new Error(message), {
    code: 'VALIDATION_FAILED',
    httpStatus: 400,
    details: { error: message, code: 'VALIDATION_FAILED', fields: fields.map((f) => ({ ...f, code: 'invalid' })) },
  });
}

type Save = (rowIndex: number, changes: Record<string, unknown>, row: any) => Promise<void>;

function schemaOf(onRowSave: Save, extra: Record<string, unknown> = {}) {
  return {
    type: 'data-table',
    columns: [
      { header: 'Name', accessorKey: 'name' },
      { header: 'Stage', accessorKey: 'stage' },
      { header: 'Lost reason', accessorKey: 'lost_reason' },
      { header: 'Done', accessorKey: 'done', type: 'boolean' },
    ],
    data: ROWS,
    editable: true,
    searchable: false,
    pagination: false,
    rowActions: true,
    onRowSave,
    ...extra,
  };
}

function renderTable(onRowSave: Save, extra: Record<string, unknown> = {}, withProvider = true, language?: string) {
  const DataTable = ComponentRegistry.get('data-table')!;
  const table = (schema: Record<string, unknown>) => (withProvider
    ? <GridCellSelectionProvider value={{}}><DataTable schema={schema} /></GridCellSelectionProvider>
    : <DataTable schema={schema} />);
  const tree = (schema: any) => (language
    ? <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>{table(schema)}</I18nProvider>
    : table(schema));
  const utils = render(tree(schemaOf(onRowSave, extra)));
  const cell = (row: number, col: number) =>
    utils.container.querySelectorAll('tbody tr')[row].querySelectorAll('td[data-grid-cell]')[col] as HTMLElement;
  const editor = () => utils.container.querySelector<HTMLInputElement>('td[data-editing-cell] input');
  const catcher = () => utils.container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]');
  /** Select a cell, type `value` over it, and commit with Enter. */
  const typeAndEnter = (row: number, col: number, value: string) => {
    fireEvent.click(cell(row, col));
    fireEvent.change(catcher()!, { target: { value: value.slice(0, 1) } });
    fireEvent.change(editor()!, { target: { value } });
    fireEvent.keyDown(editor()!, { key: 'Enter' });
  };
  const rerenderWith = (extraNext: Record<string, unknown>) => utils.rerender(tree(schemaOf(onRowSave, { ...extra, ...extraNext })));
  return { ...utils, cell, editor, catcher, typeAndEnter, rerenderWith };
}

/** A save the test settles by hand. */
function deferredSave() {
  const calls: Array<{ changes: Record<string, unknown>; resolve: () => void; reject: (e: unknown) => void }> = [];
  const onRowSave = vi.fn((_i: number, changes: Record<string, unknown>, _row?: unknown) => new Promise<void>((resolve, reject) => {
    calls.push({ changes, resolve, reject });
  }));
  return { onRowSave, calls };
}

describe('data-table autosave — a committed cell saves at once (objectstack#35685)', () => {
  it('sends one update with that cell only, draws no save bar, no row Save button and no amber row', async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    expect(onRowSave.mock.calls[0][1]).toEqual({ name: 'Alpha 2' });
    expect(onRowSave.mock.calls[0][2]).toBe(ROWS[0]);
    // The cell says it is saving, over its own edge.
    expect(t.cell(0, 0).querySelector('[data-slot="cell-save-state"]')).toHaveAttribute('data-state', 'saving');
    expect(screen.queryByText(/Save All/)).toBeNull();
    expect(screen.queryByText(/row modified/)).toBeNull();
    expect(t.container.querySelector('button[title="Save row"]')).toBeNull();
    const firstRow = t.container.querySelectorAll('tbody tr')[0] as HTMLElement;
    expect(firstRow.className).not.toContain('bg-amber-50');
    expect(t.cell(0, 0).className).not.toContain('text-amber-700');
    await act(async () => { calls[0].resolve(); });
    expect(t.cell(0, 0).querySelector('[data-slot="cell-save-state"]')).toHaveAttribute('data-state', 'saved');
    expect(onRowSave).toHaveBeenCalledTimes(1);
  });

  it('an unchanged commit sends nothing', async () => {
    const onRowSave = vi.fn(async () => {});
    const t = renderTable(onRowSave);
    fireEvent.click(t.cell(0, 0));
    fireEvent.keyDown(t.catcher()!, { key: 'Enter' });
    fireEvent.keyDown(t.editor()!, { key: 'Enter' });
    await act(async () => {});
    expect(onRowSave).not.toHaveBeenCalled();
  });

  it('a boolean flipped on Space saves at once', async () => {
    const onRowSave = vi.fn(async (_i: number, _changes: Record<string, unknown>) => {});
    const t = renderTable(onRowSave);
    fireEvent.click(t.cell(0, 3));
    fireEvent.keyDown(t.catcher()!, { key: ' ' });
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    expect(onRowSave.mock.calls[0][1]).toEqual({ done: true });
  });
});

describe('data-table autosave — a refusal keeps the edit and says why', () => {
  it('keeps the typed value, marks the cell with the server reason, and Esc goes back to the stored value', async () => {
    const onRowSave = vi.fn(async () => { throw fieldRefusal([{ field: 'name', message: 'Name is required' }]); });
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alp');
    await waitFor(() => expect(t.cell(0, 0)).toHaveAttribute('aria-invalid', 'true'));
    expect(t.cell(0, 0)).toHaveTextContent('Alp');
    expect(screen.getByTestId('cell-save-failure')).toHaveTextContent('Name is required');
    // Back on the cell: editing again starts from what was typed.
    fireEvent.click(t.cell(0, 0));
    fireEvent.keyDown(t.catcher()!, { key: 'Enter' });
    expect(t.editor()).toHaveValue('Alp');
    // Esc in the editor drops the kept edit.
    fireEvent.keyDown(t.editor()!, { key: 'Escape' });
    expect(t.editor()).toBeNull();
    expect(t.cell(0, 0)).toHaveTextContent('Alpha');
    expect(t.cell(0, 0)).not.toHaveAttribute('aria-invalid');
    expect(screen.queryByTestId('cell-save-failure')).toBeNull();
  });

  it('Esc on the selected refused cell drops the edit too', async () => {
    const onRowSave = vi.fn(async () => { throw new Error('Server unavailable'); });
    const t = renderTable(onRowSave);
    t.typeAndEnter(1, 0, 'Bet');
    await waitFor(() => expect(t.cell(1, 0)).toHaveAttribute('aria-invalid', 'true'));
    // A reason the refusal names on no field is said on the edited cell.
    expect(screen.getByTestId('cell-save-failure')).toHaveTextContent('Server unavailable');
    fireEvent.click(t.cell(1, 0));
    fireEvent.keyDown(t.catcher()!, { key: 'Escape' });
    expect(t.cell(1, 0)).toHaveTextContent('Beta');
    expect(t.cell(1, 0)).not.toHaveAttribute('aria-invalid');
  });
});

describe('data-table autosave — a refused row sends its next commit together with the kept cell', () => {
  it('stage refused for a missing lost reason; filling the reason sends both in one update', async () => {
    const onRowSave = vi.fn(async (_i: number, changes: Record<string, unknown>) => {
      if (changes.stage === 'lost' && !changes.lost_reason) {
        throw fieldRefusal([{ field: 'lost_reason', message: 'A lost deal needs a reason' }]);
      }
    });
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 1, 'lost');
    await waitFor(() => expect(t.cell(0, 2)).toHaveAttribute('aria-invalid', 'true'));
    // The named cell carries its reason; the edited one keeps its value.
    expect(t.cell(0, 2)).toHaveAttribute('data-cell-error', 'A lost deal needs a reason');
    expect(t.cell(0, 1)).toHaveTextContent('lost');
    t.typeAndEnter(0, 2, 'Budget');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    expect(onRowSave.mock.calls[1][1]).toEqual({ stage: 'lost', lost_reason: 'Budget' });
    await waitFor(() => expect(t.cell(0, 2)).not.toHaveAttribute('aria-invalid'));
    expect(t.cell(0, 1)).not.toHaveAttribute('aria-invalid');
  });
});

describe('data-table autosave — a commit during a running save waits for it', () => {
  it('sends the second cell alone once the first save lands', async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    t.typeAndEnter(0, 1, 'won');
    await act(async () => {});
    expect(onRowSave).toHaveBeenCalledTimes(1);
    await act(async () => { calls[0].resolve(); });
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    expect(onRowSave.mock.calls[1][1]).toEqual({ stage: 'won' });
  });
});

describe('data-table autosave — the list is left while a commit waits for a running save (objectstack#45227)', () => {
  /** A first save of Name on the wire, held by the test. */
  async function firstSaveRunning() {
    const save = deferredSave();
    const t = renderTable(save.onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(save.onRowSave).toHaveBeenCalledTimes(1));
    return { ...save, ...t, sent: () => save.calls.map((call) => call.changes) };
  }
  const land = (t: Awaited<ReturnType<typeof firstSaveRunning>>, n: number) => act(async () => { t.calls[n].resolve(); });
  const refuse = (t: Awaited<ReturnType<typeof firstSaveRunning>>, n: number) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    return act(async () => { t.calls[n].reject(new Error('Server unavailable')); });
  };
  afterEach(() => vi.restoreAllMocks());

  it('a value typed again in the cell being saved is sent once, after that save', async () => {
    const t = await firstSaveRunning();
    t.typeAndEnter(0, 0, 'Alpha 3');
    t.unmount();
    expect(t.sent()).toEqual([{ name: 'Alpha 2' }]);
    await land(t, 0);
    expect(t.sent()).toEqual([{ name: 'Alpha 2' }, { name: 'Alpha 3' }]);
    await land(t, 1);
    expect(t.onRowSave).toHaveBeenCalledTimes(2);
  });

  it('it is sent once also when that save is refused', async () => {
    const t = await firstSaveRunning();
    t.typeAndEnter(0, 0, 'Alpha 3');
    t.unmount();
    await refuse(t, 0);
    expect(t.sent()).toEqual([{ name: 'Alpha 2' }, { name: 'Alpha 3' }]);
    // Its own refusal starts nothing more.
    await refuse(t, 1);
    expect(t.onRowSave).toHaveBeenCalledTimes(2);
  });

  it('a value in another cell of the row goes alone after a save that landed', async () => {
    const t = await firstSaveRunning();
    t.typeAndEnter(0, 1, 'won');
    t.unmount();
    await land(t, 0);
    expect(t.sent()).toEqual([{ name: 'Alpha 2' }, { stage: 'won' }]);
  });

  it('it goes together with the refused cell, as it does while the list is open', async () => {
    const t = await firstSaveRunning();
    t.typeAndEnter(0, 1, 'won');
    t.unmount();
    await refuse(t, 0);
    expect(t.sent()).toEqual([{ name: 'Alpha 2' }, { name: 'Alpha 2', stage: 'won' }]);
  });

  it('with nothing typed since, a single save is not sent again, landed or refused', async () => {
    const landed = await firstSaveRunning();
    landed.unmount();
    await land(landed, 0);
    expect(landed.onRowSave).toHaveBeenCalledTimes(1);
    const refused = await firstSaveRunning();
    refused.unmount();
    await refuse(refused, 0);
    expect(refused.onRowSave).toHaveBeenCalledTimes(1);
  });
});

describe('data-table autosave — a rule the list cannot complete', () => {
  it('offers to open the record when the refusal names a field the list does not draw', async () => {
    const onRowClick = vi.fn();
    const onRowSave = vi.fn(async () => { throw fieldRefusal([{ field: 'close_date', message: 'A closed deal needs a close date' }]); });
    const t = renderTable(onRowSave, { onRowClick });
    t.typeAndEnter(0, 1, 'won');
    const open = await screen.findByTestId('cell-save-open-record');
    expect(screen.getByTestId('cell-save-failure')).toHaveTextContent('A closed deal needs a close date');
    fireEvent.click(open);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick.mock.calls[0][0]).toBe(ROWS[0]);
  });

  it('offers nothing when every named field is a cell the list edits', async () => {
    const onRowSave = vi.fn(async () => { throw fieldRefusal([{ field: 'lost_reason', message: 'Needs a reason' }]); });
    const t = renderTable(onRowSave, { onRowClick: vi.fn() });
    t.typeAndEnter(0, 1, 'lost');
    await screen.findByTestId('cell-save-failure');
    expect(screen.queryByTestId('cell-save-open-record')).toBeNull();
  });
});

describe('data-table autosave — a saved row keeps its place until the rows load', () => {
  const names = (c: HTMLElement) => [...c.querySelectorAll('tbody tr')].map((tr) => tr.querySelectorAll('td[data-grid-cell]')[0].textContent);

  it('a client-sorted row updated in place stays put; a new load sorts it', async () => {
    const onRowSave = vi.fn(async () => {});
    const t = renderTable(onRowSave);
    // Sort by Name ascending: Alpha, Beta.
    fireEvent.click(screen.getByText('Name'));
    expect(names(t.container)).toEqual(['Alpha', 'Beta']);
    t.typeAndEnter(0, 0, 'Zulu');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    // The host draws the saved row in place of the one it read, as `ObjectGrid` does.
    t.rerenderWith({ data: [{ ...ROWS[0], name: 'Zulu' }, ROWS[1]] });
    await act(async () => {});
    expect(names(t.container)).toEqual(['Zulu', 'Beta']);
    // A load: every row is a new object.
    t.rerenderWith({ data: [{ ...ROWS[0], name: 'Zulu' }, { ...ROWS[1] }] });
    await waitFor(() => expect(names(t.container)).toEqual(['Beta', 'Zulu']));
  });
});

describe('data-table autosave — no staged fallback: a table that cannot save renders read-only (objectstack#35827)', () => {
  // The staged model (pending changes behind a "Save All" bar) is retired, so
  // an editable table missing either half of the per-cell save edits nothing
  // and says why once in the console, instead of staging edits it cannot send.
  afterEach(() => vi.restoreAllMocks());
  const opensNoEditor = (t: ReturnType<typeof renderTable>) => {
    const cell = t.container.querySelectorAll('tbody tr')[0].querySelectorAll('td')[0] as HTMLElement;
    fireEvent.click(cell);
    fireEvent.doubleClick(cell);
    expect(t.container.querySelector('td[data-editing-cell]')).toBeNull();
    expect(t.container.querySelector('td input:not([type="checkbox"]):not([data-slot="cell-type-catcher"])')).toBeNull();
    expect(screen.queryByText(/Save All/)).toBeNull();
  };

  it('without the provider: no editor opens, no save bar, one console warning naming the select-first host', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onRowSave = vi.fn(async () => {});
    const t = renderTable(onRowSave, {}, false);
    opensNoEditor(t);
    expect(onRowSave).not.toHaveBeenCalled();
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('[ObjectUI] DataTable editable:'));
    expect(lines).toHaveLength(1);
    // The component a host mounts is the provider; `GridCellSelection` is the
    // context's value type, which cannot be mounted.
    expect(lines[0].match(/`GridCellSelectionProvider`/g)).toHaveLength(2);
    expect(lines[0]).not.toContain('`GridCellSelection`');
  });

  it('under the provider with no onRowSave: no editor opens, no save bar, one console warning naming onRowSave', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = renderTable(undefined as unknown as Save);
    opensNoEditor(t);
    const lines = warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('[ObjectUI] DataTable editable:'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/onRowSave/);
  });

  it('a read-only table warns nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    renderTable(undefined as unknown as Save, { editable: false }, false);
    expect(warn.mock.calls.map((c) => String(c[0])).filter((m) => m.startsWith('[ObjectUI] DataTable editable:'))).toEqual([]);
  });
});

describe('data-table autosave — Esc in the editor while the row is saving', () => {
  it('takes back only that edit and leaves the sent value alone', async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    // Reopen the cell whose value is on the wire, type, then Esc.
    fireEvent.click(t.cell(0, 0));
    fireEvent.change(t.catcher()!, { target: { value: 'X' } });
    fireEvent.change(t.editor()!, { target: { value: 'Xyz' } });
    fireEvent.keyDown(t.editor()!, { key: 'Escape' });
    await act(async () => {});
    expect(t.cell(0, 0).textContent).toContain('Alpha 2');
    expect(t.editor()).toBeNull();
    // The typed-over text was never sent: the one save is the first commit.
    await act(async () => { calls[0].resolve(); });
    expect(onRowSave).toHaveBeenCalledTimes(1);
    expect(onRowSave.mock.calls[0][1]).toEqual({ name: 'Alpha 2' });
  });
});

describe('data-table autosave — a commit the host asks to confirm first (objectstack#35685)', () => {
  /** A table whose host asks about every commit into `Stage`, each answer settled by hand. */
  function renderConfirming(onRowSave: Save) {
    const asks: Array<{ row: any; columnKey: string; value: unknown; answer: (yes: boolean) => void }> = [];
    const confirmCommit = vi.fn((row: any, columnKey: string, value: unknown) => {
      if (columnKey !== 'stage') return null;
      return new Promise<boolean>((resolve) => { asks.push({ row, columnKey, value, answer: resolve }); });
    });
    const DataTable = ComponentRegistry.get('data-table')!;
    const utils = render(
      <GridCellSelectionProvider value={{ confirmCommit }}>
        <DataTable schema={schemaOf(onRowSave)} />
      </GridCellSelectionProvider>,
    );
    const cell = (row: number, col: number) =>
      utils.container.querySelectorAll('tbody tr')[row].querySelectorAll('td[data-grid-cell]')[col] as HTMLElement;
    const editor = () => utils.container.querySelector<HTMLInputElement>('td[data-editing-cell] input');
    const catcher = () => utils.container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]');
    const typeAndEnter = (row: number, col: number, value: string) => {
      fireEvent.click(cell(row, col));
      fireEvent.change(catcher()!, { target: { value: value.slice(0, 1) } });
      fireEvent.change(editor()!, { target: { value } });
      fireEvent.keyDown(editor()!, { key: 'Enter' });
    };
    return { ...utils, cell, editor, catcher, typeAndEnter, asks, confirmCommit };
  }

  it('No writes nothing: the value waits in its cell until the answer, then the cell shows what it had', async () => {
    const { onRowSave } = deferredSave();
    const t = renderConfirming(onRowSave);
    t.typeAndEnter(0, 1, 'won');
    await act(async () => {});
    expect(t.confirmCommit).toHaveBeenCalledTimes(1);
    expect(t.asks[0].row).toBe(ROWS[0]);
    expect(t.asks[0].value).toBe('won');
    // While the host asks: the editor is closed, the cell shows the value as
    // one being saved, and nothing went out.
    expect(t.editor()).toBeNull();
    expect(t.cell(0, 1).textContent).toContain('won');
    expect(t.cell(0, 1).querySelector('[data-slot="cell-save-state"]')).toHaveAttribute('data-state', 'saving');
    expect(onRowSave).not.toHaveBeenCalled();
    await act(async () => { t.asks[0].answer(false); });
    expect(onRowSave).not.toHaveBeenCalled();
    expect(t.cell(0, 1).textContent).toContain('open');
    expect(t.cell(0, 1).textContent).not.toContain('won');
    expect(t.cell(0, 1).querySelector('[data-slot="cell-save-state"]')).toBeNull();
    // Focus is back on the selected cell, so the keys carry on.
    expect(document.activeElement).toBe(t.catcher());
  });

  it('Yes writes the value as any commit is written: one update of that cell', async () => {
    const { onRowSave } = deferredSave();
    const t = renderConfirming(onRowSave);
    t.typeAndEnter(0, 1, 'won');
    await act(async () => {});
    expect(onRowSave).not.toHaveBeenCalled();
    await act(async () => { t.asks[0].answer(true); });
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    expect(onRowSave.mock.calls[0][1]).toEqual({ stage: 'won' });
    expect(t.cell(0, 1).querySelector('[data-slot="cell-save-state"]')).toHaveAttribute('data-state', 'saving');
  });

  it('a paste is asked about as an editor commit is', async () => {
    const { onRowSave } = deferredSave();
    const t = renderConfirming(onRowSave);
    fireEvent.click(t.cell(0, 1));
    fireEvent.paste(t.catcher()!, { clipboardData: { getData: () => 'won' } });
    await act(async () => {});
    expect(t.confirmCommit).toHaveBeenCalledTimes(1);
    expect(onRowSave).not.toHaveBeenCalled();
    await act(async () => { t.asks[0].answer(false); });
    expect(onRowSave).not.toHaveBeenCalled();
    expect(t.cell(0, 1).textContent).toContain('open');
  });

  it('a commit that changes nothing, and a cell the host does not ask about, are not held', async () => {
    const { onRowSave } = deferredSave();
    const t = renderConfirming(onRowSave);
    // The stored value again: nothing to ask, nothing to send.
    t.typeAndEnter(0, 1, 'open');
    await act(async () => {});
    expect(t.confirmCommit).not.toHaveBeenCalled();
    expect(onRowSave).not.toHaveBeenCalled();
    // Another column: the host answers no question, and it saves at once.
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    expect(t.confirmCommit).toHaveBeenCalledTimes(1);
    expect(onRowSave.mock.calls[0][1]).toEqual({ name: 'Alpha 2' });
  });
});

describe('data-table autosave — the result is said to assistive tech (objectstack#35689)', () => {
  const region = (c: HTMLElement) => c.querySelector<HTMLElement>('[data-slot="cell-save-announcer"]');

  it('a saved cell is said in the one live region; the same words again are a new saying', async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave);
    // There, and silent, before anything is saved.
    expect(region(t.container)).toHaveAttribute('aria-live', 'polite');
    expect(region(t.container)).toHaveClass('sr-only');
    expect(region(t.container)!.textContent).toBe('');
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    // Saving is not said, and the cell's mark is no live region of its own.
    expect(region(t.container)!.textContent).toBe('');
    expect(t.cell(0, 0).querySelector('[data-slot="cell-save-state"]')).not.toHaveAttribute('role', 'status');
    expect(t.container.querySelectorAll('[aria-live], [role="status"], [role="alert"]')).toHaveLength(1);
    await act(async () => { calls[0].resolve(); });
    expect(region(t.container)).toHaveTextContent('Saved: Name');
    const first = region(t.container)!.firstElementChild;
    t.typeAndEnter(0, 0, 'Alpha 3');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    await act(async () => { calls[1].resolve(); });
    expect(region(t.container)).toHaveTextContent('Saved: Name');
    expect(region(t.container)!.firstElementChild).not.toBe(first);
  });

  it("a refused save is said by the cell's alert alone; the region drops the words it held", async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    await act(async () => { calls[0].resolve(); });
    expect(region(t.container)).toHaveTextContent('Saved: Name');
    t.typeAndEnter(0, 1, 'won');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    await act(async () => { calls[1].reject(fieldRefusal([{ field: 'stage', message: 'Stage cannot move to won' }])); });
    expect(screen.getByTestId('cell-save-failure')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('cell-save-failure')).toHaveTextContent('Stage cannot move to won');
    expect(region(t.container)!.textContent).toBe('');
  });

  it("cells saved together are named in the locale's list punctuation", async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave, {}, true, 'zh');
    // A refused cell stays pending and travels with the next commit on its row.
    t.typeAndEnter(0, 1, 'won');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    await act(async () => { calls[0].reject(fieldRefusal([{ field: 'stage', message: 'Stage cannot move to won' }])); });
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(2));
    expect(Object.keys(calls[1].changes)).toEqual(['stage', 'name']);
    await act(async () => { calls[1].resolve(); });
    expect(region(t.container)!.textContent).toBe('已保存：Stage、Name');
  });

  it('a column with no header is not named by its key', async () => {
    const { onRowSave, calls } = deferredSave();
    const t = renderTable(onRowSave, { columns: [{ header: '', accessorKey: 'name' }] });
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    await act(async () => { calls[0].resolve(); });
    expect(region(t.container)!.textContent).toBe('Saved');
  });

  it('CONTROL: a table that does not save per cell draws no region', () => {
    const t = renderTable(vi.fn(async () => {}), {}, false);
    expect(region(t.container)).toBeNull();
  });
});

describe('data-table autosave — checked rows and a cell edit (objectstack#35689)', () => {
  it('with two rows checked, a cell edit writes that one cell of that one row, and both checks stay', async () => {
    const onRowSave = vi.fn(async (_i: number, _changes: Record<string, unknown>, _row?: unknown) => {});
    const onSelectionChange = vi.fn();
    const t = renderTable(onRowSave, { selectable: 'multiple', onSelectionChange });
    const rowChecks = () => [...t.container.querySelectorAll('tbody tr')].map((tr) => tr.querySelector<HTMLElement>('[role="checkbox"]')!);
    fireEvent.click(rowChecks()[0]);
    fireEvent.click(rowChecks()[1]);
    expect(onSelectionChange).toHaveBeenLastCalledWith([ROWS[0], ROWS[1]]);
    const selectionCalls = onSelectionChange.mock.calls.length;
    t.typeAndEnter(1, 0, 'Beta 2');
    await waitFor(() => expect(onRowSave).toHaveBeenCalledTimes(1));
    expect(onRowSave.mock.calls[0][0]).toBe(1);
    expect(onRowSave.mock.calls[0][1]).toEqual({ name: 'Beta 2' });
    expect(t.cell(0, 0)).toHaveTextContent('Alpha');
    await act(async () => {});
    for (const check of rowChecks()) expect(check).toHaveAttribute('aria-checked', 'true');
    expect(onSelectionChange).toHaveBeenCalledTimes(selectionCalls);
  });
});

describe('data-table autosave: a save the starting environment did not execute (objectstack#43218)', () => {
  it('says so on the cell, keeps the typed value, and sends nothing again', async () => {
    const onRowSave = vi.fn().mockRejectedValue(
      Object.assign(new Error('The environment is starting.'), { httpStatus: 503, retryable: true, retryAfterSeconds: 15 }),
    );
    const t = renderTable(onRowSave);
    t.typeAndEnter(0, 0, 'Alpha 2');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('this save was not submitted');
    expect(alert).toHaveTextContent('Try again in a moment.');
    // The cell saves by itself: there is no Save button to point at.
    expect(alert).not.toHaveTextContent('Click "Save"');
    expect(alert).not.toHaveTextContent('Save failed');
    expect(alert.className).toContain('bg-warning-subtle');
    expect(t.cell(0, 0)).toHaveTextContent('Alpha 2');
    expect(onRowSave).toHaveBeenCalledTimes(1);
  });

  it('a plain 503 keeps the server text', async () => {
    const t = renderTable(vi.fn().mockRejectedValue(Object.assign(new Error('Service Unavailable'), { httpStatus: 503 })));
    t.typeAndEnter(0, 0, 'Alpha 2');
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Service Unavailable'));
  });
});
