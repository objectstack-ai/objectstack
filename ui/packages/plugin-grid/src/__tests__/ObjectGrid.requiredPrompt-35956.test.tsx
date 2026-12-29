/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#35956 — a list cell's change that makes other fields required
 * asks for them in place (the shared `RequiredFieldsDialog`) before anything
 * is written:
 *
 *   1. Changing 「Stage」 to 「Won」 when 「Win Reason」 is required on Won opens
 *      the dialog, names the record and the change, and writes nothing yet —
 *      whether or not the view draws a Win Reason column.
 *   2. Save sends the cell's value and the typed value in ONE guarded update,
 *      and the row shows the new stage.
 *   3. Cancel writes nothing, and the cell keeps the stage it showed.
 *   4. A refusal of that write stays in the dialog, under the field it names.
 *   5. A field that already has a value asks nothing: the change saves at once.
 *   6. A field with no in-place editor (rich text) asks nothing: the change is
 *      written and refused as before.
 *   7. The row is the view's PROJECTION (this file's server honours `$select`,
 *      as a real one does): a key the judgment reads that the row lacks is read
 *      from the record first, so a stored value not drawn as a column is not
 *      asked for again (L1 7057894230 M1), a predicate operand outside the
 *      columns is judged on its stored value, and a read that fails asks
 *      nothing.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

// The grid's toast, to read the save toast's Undo button (the components
// entry is the module the grid imports `toast` from).
const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('@object-ui/components', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, toast: Object.assign(vi.fn(), toasts) };
});

import { ObjectGrid } from '../ObjectGrid';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, RecordChangesProvider, notifyDataChanged, useDroppableRecordChanges } from '@object-ui/react';
import { __clearRecordCrudVerdictCache } from '../hooks/useRecordCrudVerdicts';
import { __resetApprovalsServiceLatch } from '../hooks/useRowApprovalLocks';
import { installExplainDouble } from './explainDouble';

beforeEach(() => {
  __clearRecordCrudVerdictCache();
  __resetApprovalsServiceLatch();
  installExplainDouble();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  for (const fn of Object.values(toasts)) fn.mockClear();
});

registerAllFields();

beforeAll(() => {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as any;
  }
});

const OBJECT = 'deal';

/**
 * A fake server whose update hook rewrites the name it is sent to upper case,
 * and whose writes are announced on the data-invalidation bus.
 */
function makeDataSource() {
  const store: Record<string, any> = {
    d1: { id: 'd1', name: 'alpha', amount: 10, updated_at: '2026-11-20T10:00:00.000Z' },
    d2: { id: 'd2', name: 'beta', amount: 20, updated_at: '2026-11-20T10:00:00.000Z' },
  };
  let clock = 0;
  const find = vi.fn(async () => {
    const data = Object.values(store).map((r) => ({ ...r }));
    return { data, total: data.length, hasMore: false, pageSize: 50 };
  });
  const update = vi.fn(async (_object: string, id: string, changes: Record<string, any>) => {
    const next = { ...store[id], ...changes };
    if (typeof changes.name === 'string') next.name = changes.name.toUpperCase();
    next.updated_at = `2026-11-20T11:00:0${++clock}.000Z`;
    store[id] = next;
    // Announced on the bus inside the write, as the console's mutation bridge
    // does, so a grid that re-read on its own write would read again here.
    notifyDataChanged({ objectName: OBJECT, recordId: id });
    return { ...next };
  });
  return {
    store,
    find,
    update,
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Name' },
        amount: { type: 'number', label: 'Amount' },
        updated_at: { type: 'datetime' },
      },
    }),
  } as any;
}


const WON_RULE = 'record.stage == "won"';

/** Only the keys a `$select` names, as a real server answers a projection. */
const project = (record: Record<string, any>, select: unknown) =>
  Array.isArray(select)
    ? Object.fromEntries(select.filter((k) => k in record).map((k) => [k, record[k]]))
    : { ...record };

function makePromptDataSource(
  winReason: Record<string, unknown> = { type: 'text' },
  stored: unknown = null,
  extraFields: Record<string, unknown> = {},
) {
  const ds = makeDataSource();
  ds.store.d1.stage = 'new';
  ds.store.d1.win_reason = stored;
  ds.find = vi.fn(async (_object: string, params: any = {}) => {
    const data = Object.values(ds.store).map((r: any) => project(r, params.$select));
    return { data, total: data.length, hasMore: false, pageSize: 50 };
  });
  ds.findOne = vi.fn(async (_object: string, id: string, params: any = {}) =>
    (ds.store[id] ? project(ds.store[id], params.$select) : null));
  ds.getObjectSchema = async (name: string) => ({
    name,
    fields: {
      id: { type: 'text' },
      name: { type: 'text', label: 'Name' },
      stage: {
        type: 'select',
        label: 'Stage',
        options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }],
      },
      win_reason: { label: 'Win Reason', requiredWhen: WON_RULE, ...winReason },
      ...extraFields,
      updated_at: { type: 'datetime' },
    },
  });
  return ds;
}

function renderPromptGrid(ds: any, withWinReasonColumn = false) {
  const schema: any = {
    type: 'object-grid',
    objectName: OBJECT,
    editable: true,
    columns: [
      { field: 'name', label: 'Name' },
      { field: 'stage', label: 'Stage' },
      ...(withWinReasonColumn ? [{ field: 'win_reason', label: 'Win Reason' }] : []),
    ],
    pagination: { pageSize: 50 },
  };
  return render(
    <ActionProvider>
      <ObjectGrid schema={schema} dataSource={ds} cellSelection />
    </ActionProvider>,
  );
}

const dataCell = (container: HTMLElement, row: number, text: string) =>
  Array.from(container.querySelectorAll('tbody tr')[row].querySelectorAll<HTMLElement>('td'))
    .find((td) => td.textContent === text)!;

/** Select a cell and paste `text` into it (a commit made without an editor). */
function pasteInto(container: HTMLElement, cell: HTMLElement, text: string) {
  fireEvent.click(cell);
  const catcher = container.querySelector<HTMLInputElement>('[data-slot="cell-type-catcher"]')!;
  fireEvent.paste(catcher, { clipboardData: { getData: () => text } });
}

const winReasonInput = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLInputElement>('[data-required-fields-field="win_reason"] input')!;

describe('ObjectGrid — a cell change that makes fields required asks for them in place (objectstack#35956)', () => {
  it('opens the dialog naming the record and the change, with no column for the field, and writes nothing yet', async () => {
    const ds = makePromptDataSource();
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    const dialog = await screen.findByTestId('required-fields-dialog');
    expect(dialog).toHaveTextContent('Complete required fields');
    expect(dialog).toHaveTextContent('alpha');
    expect(dialog.querySelector('[data-required-fields-change-row="stage"]')).toHaveTextContent('Stage:Won');
    expect(winReasonInput(dialog)).toBeTruthy();
    // The fill-in is the confirmation: no second (state) dialog, nothing sent.
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('Save sends the change and the typed value in one guarded update', async () => {
    const ds = makePromptDataSource();
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    const dialog = await screen.findByTestId('required-fields-dialog');
    fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update).toHaveBeenCalledWith(
      OBJECT,
      'd1',
      { stage: 'won', win_reason: 'Better price' },
      { ifMatch: '2026-11-20T10:00:00.000Z' },
    );
    await waitFor(() => expect(screen.queryByTestId('required-fields-dialog')).toBeNull());
    await waitFor(() => expect(dataCell(container, 0, 'Won')).toBeTruthy());
    await act(async () => {});
    expect(ds.update).toHaveBeenCalledTimes(1);
  });

  it('Cancel writes nothing and the cell keeps its stage', async () => {
    const ds = makePromptDataSource();
    const { container } = renderPromptGrid(ds, true);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    await screen.findByTestId('required-fields-dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByTestId('required-fields-dialog')).toBeNull());
    await act(async () => {});
    expect(ds.update).not.toHaveBeenCalled();
    expect(dataCell(container, 0, 'New')).toBeTruthy();
  });

  it('a refusal of the combined write stays in the dialog, under the field it names', async () => {
    const ds = makePromptDataSource();
    ds.update.mockRejectedValueOnce(Object.assign(new Error('Validation failed'), {
      code: 'VALIDATION_FAILED',
      details: { fields: [{ field: 'win_reason', message: 'Win Reason is too short' }] },
    }));
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    const dialog = await screen.findByTestId('required-fields-dialog');
    fireEvent.change(winReasonInput(dialog), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(dialog.querySelector('[data-required-fields-error="win_reason"]')).toHaveTextContent('Win Reason is too short'));
    expect(screen.getByTestId('required-fields-dialog')).toBeInTheDocument();
  });

  it('control: a field that already has a value asks nothing, and the change saves at once', async () => {
    const ds = makePromptDataSource({ type: 'text' }, 'Known reason');
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ stage: 'won' });
    expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
  });

  it('control: a field with no in-place editor asks nothing, and the change is written as before', async () => {
    const ds = makePromptDataSource({ type: 'richtext' });
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ stage: 'won' });
    expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
  });

  describe('the row is a projection: what it lacks is read from the record first', () => {
    it('a stored value that is not a column is read, not asked for again, and not overwritten', async () => {
      const ds = makePromptDataSource({ type: 'text' }, 'Known reason');
      const { container } = renderPromptGrid(ds);
      await screen.findByText('beta');
      // The row really lacks the field: the grid fetched its columns only.
      expect(ds.find.mock.calls[0][1].$select).not.toContain('win_reason');
      pasteInto(container, dataCell(container, 0, 'New'), 'Won');
      await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
      expect(ds.findOne).toHaveBeenCalledWith(OBJECT, 'd1', { $select: ['win_reason'] });
      expect(ds.update.mock.calls[0][2]).toEqual({ stage: 'won' });
      expect(ds.store.d1.win_reason).toBe('Known reason');
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
    });

    it('an empty stored value read the same way still opens the dialog', async () => {
      const ds = makePromptDataSource();
      const { container } = renderPromptGrid(ds);
      await screen.findByText('beta');
      pasteInto(container, dataCell(container, 0, 'New'), 'Won');
      await screen.findByTestId('required-fields-dialog');
      expect(ds.findOne).toHaveBeenCalledTimes(1);
      expect(ds.update).not.toHaveBeenCalled();
    });

    it('a predicate operand outside the columns is judged on its stored value', async () => {
      const rule = { type: 'text', requiredWhen: 'record.segment == "enterprise" && record.stage == "won"' };
      const segment = { segment: { type: 'text', label: 'Segment' } };
      const enterprise = makePromptDataSource(rule, null, segment);
      enterprise.store.d1.segment = 'enterprise';
      const first = renderPromptGrid(enterprise);
      await screen.findByText('beta');
      pasteInto(first.container, dataCell(first.container, 0, 'New'), 'Won');
      await screen.findByTestId('required-fields-dialog');
      expect(enterprise.findOne.mock.calls[0][2].$select).toEqual(['win_reason', 'segment']);
      first.unmount();

      const smb = makePromptDataSource(rule, null, segment);
      smb.store.d1.segment = 'smb';
      const second = renderPromptGrid(smb);
      await screen.findByText('beta');
      pasteInto(second.container, dataCell(second.container, 0, 'New'), 'Won');
      await waitFor(() => expect(smb.update).toHaveBeenCalledTimes(1));
      expect(smb.update.mock.calls[0][2]).toEqual({ stage: 'won' });
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
    });

    it('a read that fails asks nothing: the change is written and the server judges it', async () => {
      const ds = makePromptDataSource({ type: 'text' }, 'Known reason');
      ds.findOne.mockRejectedValueOnce(new Error('offline'));
      const { container } = renderPromptGrid(ds);
      await screen.findByText('beta');
      pasteInto(container, dataCell(container, 0, 'New'), 'Won');
      await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
      expect(ds.update.mock.calls[0][2]).toEqual({ stage: 'won' });
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
    });

    it('a row that carries every key it needs reads nothing more', async () => {
      const ds = makePromptDataSource({ type: 'text' }, 'Known reason');
      const { container } = renderPromptGrid(ds, true);
      await screen.findByText('beta');
      pasteInto(container, dataCell(container, 0, 'New'), 'Won');
      await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
      expect(ds.findOne).not.toHaveBeenCalled();
    });
  });
});

/**
 * objectstack#36025 — the pre-read is made only when the edited column can
 * open the dialog. A commit to a column no askable `requiredWhen` reads leaves
 * every verdict where it was, so it sends no `findOne`; a predicate operand,
 * or a predicate that reads the clock or the acting user, still reads.
 */
describe('ObjectGrid — the fill-in pre-read is made only for a column that can open the dialog (objectstack#36025)', () => {
  it('committing a column no predicate reads sends no findOne, and the change saves at once', async () => {
    const ds = makePromptDataSource();
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    // The row lacks a key the judgment reads, so the read WOULD be due.
    expect(ds.find.mock.calls[0][1].$select).not.toContain('win_reason');
    pasteInto(container, dataCell(container, 0, 'alpha'), 'gamma');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'gamma' });
    expect(ds.findOne).not.toHaveBeenCalled();
    expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
  });

  it('committing a predicate operand still reads once, and the dialog opens as before', async () => {
    const ds = makePromptDataSource();
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    await screen.findByTestId('required-fields-dialog');
    expect(ds.findOne).toHaveBeenCalledTimes(1);
    expect(ds.findOne).toHaveBeenCalledWith(OBJECT, 'd1', { $select: ['win_reason'] });
    expect(ds.update).not.toHaveBeenCalled();
  });

  it('a predicate that reads the clock keeps the read for every column', async () => {
    const ds = makePromptDataSource({ type: 'text', requiredWhen: 'record.stage == "won" && today() > daysAgo(1)' });
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'alpha'), 'gamma');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.findOne).toHaveBeenCalledTimes(1);
    expect(ds.update.mock.calls[0][2]).toEqual({ name: 'gamma' });
    expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
  });

  it('a predicate that reads the acting user keeps the read for every column', async () => {
    const ds = makePromptDataSource({ type: 'text', requiredWhen: 'record.stage == "won" && current_user.id != ""' });
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'alpha'), 'gamma');
    await waitFor(() => expect(ds.update).toHaveBeenCalledTimes(1));
    expect(ds.findOne).toHaveBeenCalledTimes(1);
  });

  it('a statically required field is asked for on any commit while it is empty, so that read stays', async () => {
    const ds = makePromptDataSource({ type: 'text', required: true });
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'alpha'), 'gamma');
    await screen.findByTestId('required-fields-dialog');
    expect(ds.findOne).toHaveBeenCalledTimes(1);
    expect(ds.update).not.toHaveBeenCalled();
  });
});

describe('ObjectGrid — a unit field the change makes required (objectstack#44586)', () => {
  it('is asked for with the unit picker when a quantity points at it', async () => {
    const ds = makePromptDataSource({ type: 'text' }, null, {
      win_amount: { type: 'number', unitConfig: { unitMode: 'record', unitField: 'win_reason' } },
    });
    const { container } = renderPromptGrid(ds);
    await screen.findByText('beta');
    pasteInto(container, dataCell(container, 0, 'New'), 'Won');
    const dialog = await screen.findByTestId('required-fields-dialog');
    expect(dialog.querySelector('[data-required-fields-field="win_reason"] button[role="combobox"]')).not.toBeNull();
    expect(winReasonInput(dialog)).toBeNull();
  });
});

/**
 * objectstack#44659 — a TYPED value asks as a picked or pasted one does. The
 * grid's text, number and multi-line editors stage every keystroke, so a commit
 * compared with what was staged last read as no change and asked nothing. It is
 * compared with what the cell held when its editor opened.
 */
describe('ObjectGrid — a typed value that makes a field required asks for it too (objectstack#44659)', () => {
  /** The record page around the grid: its Edit drops what is unsaved. */
  let page: ReturnType<typeof useDroppableRecordChanges>;
  function PageProbe() {
    const changes = useDroppableRecordChanges();
    React.useEffect(() => { page = changes; });
    return null;
  }

  const RULE = 'record.region == "emea" || record.headcount == 5 || record.brief == "big"';

  function setup() {
    const ds = makePromptDataSource({ type: 'text', requiredWhen: RULE }, null, {
      region: { type: 'text', label: 'Region' },
      headcount: { type: 'number', label: 'Headcount' },
      brief: { type: 'textarea', label: 'Brief' },
    });
    Object.assign(ds.store.d1, { region: 'apac', headcount: 3, brief: 'small' });
    const schema: any = {
      type: 'object-grid',
      objectName: OBJECT,
      editable: true,
      columns: ['name', 'region', 'headcount', 'brief'].map((field) => ({ field })),
      pagination: { pageSize: 50 },
    };
    const { container, unmount } = render(
      <RecordChangesProvider>
        <PageProbe />
        <ActionProvider>
          <ObjectGrid schema={schema} dataSource={ds} cellSelection />
        </ActionProvider>
      </RecordChangesProvider>,
    );
    const at = (col: number, row = 0) =>
      container.querySelectorAll('tbody tr')[row].querySelectorAll<HTMLElement>('td[data-grid-cell]')[col];
    const editor = () =>
      container.querySelector<HTMLInputElement | HTMLTextAreaElement>('td[data-editing-cell] input, td[data-editing-cell] textarea');
    /** Open the cell's editor and type over it, a keystroke at a time. */
    const type = async (col: number, text: string, row = 0) => {
      fireEvent.click(at(col, row));
      fireEvent.keyDown(container.querySelector('[data-slot="cell-type-catcher"]')!, { key: 'Enter' });
      await waitFor(() => expect(editor()).toBeTruthy());
      for (let n = 1; n <= text.length; n++) fireEvent.change(editor()!, { target: { value: text.slice(0, n) } });
    };
    const commit = async () => {
      fireEvent.keyDown(editor()!, { key: 'Enter', ctrlKey: editor()!.tagName === 'TEXTAREA' });
      await act(async () => {});
    };
    const cancel = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByTestId('required-fields-dialog')).toBeNull());
    };
    /** Answers one update with a refusal of the Region cell. */
    const refuseRegionOnce = () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      ds.update.mockRejectedValueOnce(Object.assign(new Error('Validation failed'), {
        code: 'VALIDATION_FAILED',
        details: { fields: [{ field: 'region', message: 'Region is closed' }] },
      }));
    };
    /** Holds every record read; the answer lets the n-th one through. */
    const holdReads = () => {
      const read = ds.findOne.getMockImplementation()!;
      const held: Array<() => void> = [];
      ds.findOne.mockImplementation((...args: any[]) =>
        new Promise((resolve) => { held.push(() => resolve((read as any)(...args))); }));
      return (n: number) => act(async () => held[n]());
    };
    const saveState = (col: number, row = 0) =>
      at(col, row).querySelector('[data-slot="cell-save-state"]')?.getAttribute('data-state');
    return { ds, at, editor, type, commit, cancel, unmount, holdReads, saveState, refuseRegionOnce };
  }

  it.each([
    ['text', 1, 'emea', { region: 'emea' }, 'apac'],
    ['number', 2, '5', { headcount: 5 }, '3'],
    ['multi-line', 3, 'big', { brief: 'big' }, 'small'],
  ])('a value typed in a %s cell opens the dialog, and Save writes both in one update', async (_kind, col, text, change, before) => {
    const g = setup();
    await screen.findByText('beta');
    await g.type(col, text);
    await g.commit();
    const dialog = await screen.findByTestId('required-fields-dialog');
    expect(g.ds.update).not.toHaveBeenCalled();
    // The typed value waits in its cell, marked as a value being saved is.
    expect(g.at(col)).toHaveTextContent(text);
    expect(g.at(col)).not.toHaveTextContent(before);
    expect(g.saveState(col)).toBe('saving');
    fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(g.at(col)).toHaveTextContent(text));
    expect(g.ds.update).toHaveBeenCalledTimes(1);
    expect(g.ds.update.mock.calls[0][2]).toEqual({ ...change, win_reason: 'Better price' });
  });

  it('a click outside the editor asks as Enter does, and Cancel writes nothing', async () => {
    const g = setup();
    await screen.findByText('beta');
    await g.type(1, 'emea');
    fireEvent.pointerDown(document.body);
    await screen.findByTestId('required-fields-dialog');
    await g.cancel();
    await waitFor(() => expect(g.at(1)).toHaveTextContent('apac'));
    expect(g.saveState(1)).toBeUndefined();
    expect(g.ds.update).not.toHaveBeenCalled();
  });

  it('typing back to the stored value, a commit with no change, and Escape ask and write nothing', async () => {
    const g = setup();
    await screen.findByText('beta');
    await g.type(1, 'emea');
    fireEvent.change(g.editor()!, { target: { value: 'apac' } });
    await g.commit();
    await g.type(1, '');
    await g.commit();
    await g.type(1, 'emea');
    fireEvent.keyDown(g.editor()!, { key: 'Escape' });
    await act(async () => {});
    expect(g.editor()).toBeNull();
    expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
    expect(g.ds.update).not.toHaveBeenCalled();
    expect(g.at(1)).toHaveTextContent('apac');
  });

  it('a second edit made while the first is still being saved asks, and Save leaves the cell on the second', async () => {
    const g = setup();
    await screen.findByText('beta');
    const write = g.ds.update.getMockImplementation()!;
    let land!: () => void;
    g.ds.update.mockImplementationOnce((...args: any[]) =>
      new Promise((resolve) => { land = () => resolve((write as any)(...args)); }));
    await g.type(1, 'latam');
    await g.commit();
    await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
    // Opened on the value on its way; that save lands under the open editor.
    await g.type(1, 'emea');
    await act(async () => land());
    await g.commit();
    const dialog = await screen.findByTestId('required-fields-dialog');
    expect(g.at(1)).toHaveTextContent('emea');
    fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(g.ds.store.d1.region).toBe('emea'));
    await waitFor(() => expect(g.at(1)).toHaveTextContent('emea'));
    expect(g.ds.update).toHaveBeenCalledTimes(2);
  });

  it('a value typed over a refused one asks, and Save leaves no trace of the refused one', async () => {
    const g = setup();
    await screen.findByText('beta');
    g.refuseRegionOnce();
    await g.type(1, 'latam');
    await g.commit();
    await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
    await g.type(1, 'emea');
    await g.commit();
    const dialog = await screen.findByTestId('required-fields-dialog');
    fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(g.ds.store.d1.region).toBe('emea'));
    await waitFor(() => expect(g.at(1)).toHaveTextContent('emea'));
    // The next commit on the row sends its own cell only.
    await g.type(2, '4');
    await g.commit();
    await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(3));
    expect(g.ds.update.mock.calls[2][2]).toEqual({ headcount: 4 });
  });

  it('Cancel over a value the server refused puts that value back with its error', async () => {
    const g = setup();
    await screen.findByText('beta');
    g.refuseRegionOnce();
    await g.type(1, 'latam');
    await g.commit();
    await waitFor(() => expect(g.at(1)).toHaveAttribute('aria-invalid', 'true'));
    await g.type(1, 'emea');
    await g.commit();
    await screen.findByTestId('required-fields-dialog');
    expect(g.at(1)).not.toHaveAttribute('aria-invalid');
    await g.cancel();
    await waitFor(() => expect(g.at(1)).toHaveTextContent('latam'));
    expect(g.at(1)).toHaveAttribute('aria-invalid', 'true');
    expect(g.at(1)).toHaveAttribute('data-cell-error', 'Region is closed');
    expect(g.saveState(1)).toBeUndefined();
    // Escape on the cell still drops the refused value.
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(g.at(1)).toHaveTextContent('apac'));
    expect(g.at(1)).not.toHaveAttribute('aria-invalid');
    expect(g.ds.update).toHaveBeenCalledTimes(1);
  });

  it('Cancel over a value whose save was refused meanwhile puts it back with that refusal', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const g = setup();
    await screen.findByText('beta');
    let refuse!: () => void;
    g.ds.update.mockImplementationOnce(() => new Promise((_resolve, reject) => { refuse = () => reject(new Error('Region is closed')); }));
    await g.type(1, 'latam');
    await g.commit();
    await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
    await g.type(1, 'emea');
    await g.commit();
    await screen.findByTestId('required-fields-dialog');
    await act(async () => refuse());
    // The refusal is about the value under the question, not the one asked about.
    expect(g.at(1)).toHaveTextContent('emea');
    expect(g.at(1)).not.toHaveAttribute('aria-invalid');
    expect(g.saveState(1)).toBe('saving');
    await g.cancel();
    await waitFor(() => expect(g.at(1)).toHaveTextContent('latam'));
    expect(g.at(1)).toHaveAttribute('data-cell-error', 'Region is closed');
  });

  /** Holds the next update; `land` lets it through (as `rewrite` has it), `refuse` answers it with an error. */
  const holdNextUpdate = (ds: any, rewrite: (changes: any) => any = (changes) => changes) => {
    const write = ds.update.getMockImplementation()!;
    const held = {} as { land: () => Promise<void>; refuse: () => Promise<void> };
    ds.update.mockImplementationOnce((object: string, id: string, changes: any) => new Promise((resolve, reject) => {
      held.land = () => act(async () => resolve(await write(object, id, rewrite(changes))));
      held.refuse = () => act(async () => reject(new Error('Name is taken')));
    }));
    return held;
  };
  const sentOf = (ds: any) => ds.update.mock.calls.map((call: any[]) => call[2]);

  describe('Cancel over an earlier value of the cell that still waits for a running save', () => {
    it.each(['typed', 'pasted'])('writes the earlier value once the save of another cell has landed (%s)', async (how) => {
      const g = setup();
      await screen.findByText('beta');
      const put = async (text: string) => {
        if (how === 'pasted') pasteInto(document.body, g.at(1), text);
        else {
          await g.type(1, text);
          await g.commit();
        }
        await act(async () => {});
      };
      const save = holdNextUpdate(g.ds);
      await g.type(0, 'gamma');
      await g.commit();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      await put('latam');
      await put('emea');
      await screen.findByTestId('required-fields-dialog');
      await save.land();
      expect(g.ds.update).toHaveBeenCalledTimes(1);
      await g.cancel();
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      expect(sentOf(g.ds)).toEqual([{ name: 'gamma' }, { region: 'latam' }]);
      await waitFor(() => expect(g.saveState(1)).toBe('saved'));
      expect(g.at(1)).toHaveTextContent('latam');
    });

    it('writes the earlier value also when the save of the other cell is refused', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const g = setup();
      await screen.findByText('beta');
      const save = holdNextUpdate(g.ds);
      await g.type(0, 'gamma');
      await g.commit();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(1, 'emea');
      await g.commit();
      await screen.findByTestId('required-fields-dialog');
      await save.refuse();
      await g.cancel();
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      await waitFor(() => expect(g.saveState(1)).toBe('saved'));
      expect(g.at(1)).toHaveTextContent('latam');
    });

    /** Name on its way, `latam` in Region behind it, `emea` asked about, then the Name save lands. */
    const behindName = async (rewrite: (changes: any) => any) => {
      const g = setup();
      await screen.findByText('beta');
      const save = holdNextUpdate(g.ds, rewrite);
      await g.type(0, 'gamma');
      await g.commit();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(1, 'emea');
      await g.commit();
      const dialog = await screen.findByTestId('required-fields-dialog');
      await save.land();
      return { g, dialog };
    };

    it('writes the earlier value also when the save of the other cell brought another stored value', async () => {
      const { g } = await behindName((changes) => ({ ...changes, region: 'mel' }));
      expect(g.ds.store.d1.region).toBe('mel');
      await g.cancel();
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      await waitFor(() => expect(g.at(1)).toHaveTextContent('latam'));
    });

    it('Save there leaves what the server made of the last value, and the earlier one is not sent after it', async () => {
      const { g, dialog } = await behindName((changes) => changes);
      const save = holdNextUpdate(g.ds, (changes) => ({ ...changes, region: 'EMEA' }));
      fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(2));
      await save.land();
      await waitFor(() => expect(screen.queryByTestId('required-fields-dialog')).toBeNull());
      await act(async () => {});
      expect(g.ds.update).toHaveBeenCalledTimes(2);
      expect(g.ds.store.d1.region).toBe('EMEA');
      expect(g.at(1)).toHaveTextContent('EMEA');
    });

    /** Region: `latam` on its way, `syd` behind it, `emea` asked about, then `latam` lands. */
    const threeValues = async (landsAs: string) => {
      const g = setup();
      await screen.findByText('beta');
      const save = holdNextUpdate(g.ds, () => ({ region: landsAs }));
      await g.type(1, 'latam');
      await g.commit();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      await g.type(1, 'syd');
      await g.commit();
      await g.type(1, 'emea');
      await g.commit();
      const dialog = await screen.findByTestId('required-fields-dialog');
      await save.land();
      return { g, dialog };
    };

    it.each([['as sent', 'latam'], ['rewritten by the server', 'LATAM']])(
      'writes the middle one of three values once the first has landed (%s)', async (_how, landsAs) => {
        const { g } = await threeValues(landsAs);
        await g.cancel();
        await waitFor(() => expect(g.ds.store.d1.region).toBe('syd'));
        expect(g.ds.update).toHaveBeenCalledTimes(2);
        await waitFor(() => expect(g.at(1)).toHaveTextContent('syd'));
      });

    it('Save there leaves the last of the three values, and the middle one is not sent after it', async () => {
      const { g, dialog } = await threeValues('latam');
      fireEvent.change(winReasonInput(dialog), { target: { value: 'Better price' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(screen.queryByTestId('required-fields-dialog')).toBeNull());
      await act(async () => {});
      expect(sentOf(g.ds)).toEqual([{ region: 'latam' }, { region: 'emea', win_reason: 'Better price' }]);
      expect(g.ds.store.d1.region).toBe('emea');
      expect(g.at(1)).toHaveTextContent('emea');
    });
  });

  describe('the list is left while a value typed again waits for the first save (objectstack#45227)', () => {
    /** Region saved as "latam", held on the wire, then typed again as "nordic". */
    async function typedAgain() {
      const g = setup();
      await screen.findByText('beta');
      const write = g.ds.update.getMockImplementation()!;
      let land!: () => void;
      g.ds.update.mockImplementationOnce((...args: any[]) =>
        new Promise((resolve) => { land = () => resolve((write as any)(...args)); }));
      await g.type(1, 'latam');
      await g.commit();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      await g.type(1, 'nordic');
      await g.commit();
      return { ...g, land: () => act(async () => land()) };
    }

    it('it is written after that save, over the version that save answered', async () => {
      const g = await typedAgain();
      g.unmount();
      await g.land();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(2));
      expect(g.ds.update.mock.calls[1][2]).toEqual({ region: 'nordic' });
      expect(g.ds.update.mock.calls[1][3]).toEqual({ ifMatch: '2026-11-20T11:00:01.000Z' });
      await act(async () => {});
      expect(g.ds.update).toHaveBeenCalledTimes(2);
      expect(g.ds.store.d1.region).toBe('nordic');
    });

    it('text still being typed when the list goes away is not sent', async () => {
      const g = await typedAgain();
      await g.type(1, 'nord');
      g.unmount();
      await g.land();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(2));
      expect(g.ds.update.mock.calls[1][2]).toEqual({ region: 'nordic' });
    });
  });

  describe('while the record is still being read for the question', () => {
    it('the typed value stays in its cell, marked as being saved, and is written when nothing is asked', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      await g.commit();
      expect(g.at(1)).toHaveTextContent('latam');
      expect(g.saveState(1)).toBe('saving');
      // Another cell of the row saves meanwhile, without the waiting value.
      await g.type(0, 'gamma');
      await g.commit();
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      expect(g.ds.update.mock.calls[0][2]).toEqual({ name: 'gamma' });
      expect(g.at(1)).toHaveTextContent('latam');
      expect(g.saveState(1)).toBe('saving');
      await letThrough(0);
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(2));
      expect(g.ds.update.mock.calls[1][2]).toEqual({ region: 'latam' });
      await waitFor(() => expect(g.saveState(1)).toBe('saved'));
    });

    it('a list left by the click that commits the value still writes it', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      fireEvent.pointerDown(document.body);
      g.unmount();
      expect(g.ds.update).not.toHaveBeenCalled();
      await letThrough(0);
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      expect(g.ds.update.mock.calls[0].slice(0, 3)).toEqual([OBJECT, 'd1', { region: 'latam' }]);
    });

    it('a list left with two values waiting on one row writes both, one after the other', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(2, '4');
      await g.commit();
      const write = g.ds.update.getMockImplementation()!;
      let land!: () => void;
      g.ds.update.mockImplementationOnce((...args: any[]) =>
        new Promise((resolve) => { land = () => resolve((write as any)(...args)); }));
      g.unmount();
      await letThrough(0);
      await letThrough(1);
      expect(g.ds.update).toHaveBeenCalledTimes(1);
      await act(async () => land());
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(2));
      expect(g.ds.store.d1).toMatchObject({ region: 'latam', headcount: 4 });
    });

    it('a list left before a value that needs another field is asked about sends it for the server to judge', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      fireEvent.pointerDown(document.body);
      g.unmount();
      await letThrough(0);
      await waitFor(() => expect(g.ds.update).toHaveBeenCalledTimes(1));
      expect(g.ds.update.mock.calls[0][2]).toEqual({ region: 'emea' });
    });

    it('two values that both ask are asked about one after the other, and neither is dropped', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      await g.commit();
      await g.type(1, 'emea', 1);
      await g.commit();
      await letThrough(0);
      await letThrough(1);
      const first = await screen.findByTestId('required-fields-dialog');
      expect(first).toHaveTextContent('alpha');
      fireEvent.change(winReasonInput(first), { target: { value: 'Better price' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(g.ds.store.d1).toMatchObject({ region: 'emea', win_reason: 'Better price' }));
      // The second is judged on the record as it stands once its turn comes.
      await waitFor(() => expect(g.ds.findOne).toHaveBeenCalledTimes(3));
      await letThrough(2);
      const second = await screen.findByTestId('required-fields-dialog');
      expect(second).toHaveTextContent('beta');
      expect(winReasonInput(second).value).toBe('');
      expect(g.at(1, 1)).toHaveTextContent('emea');
      fireEvent.change(winReasonInput(second), { target: { value: 'Local team' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(g.ds.store.d2).toMatchObject({ region: 'emea', win_reason: 'Local team' }));
      expect(g.ds.update).toHaveBeenCalledTimes(2);
    });

    it('a second value of one row whose field the first dialog filled is written without asking again', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      await g.commit();
      await g.type(2, '5');
      await g.commit();
      await letThrough(0);
      await letThrough(1);
      const first = await screen.findByTestId('required-fields-dialog');
      fireEvent.change(winReasonInput(first), { target: { value: 'Better price' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(g.ds.findOne).toHaveBeenCalledTimes(3));
      await letThrough(2);
      await waitFor(() => expect(g.ds.store.d1).toMatchObject({ region: 'emea', win_reason: 'Better price', headcount: 5 }));
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
    });

    it('a cell opened again shows the waiting value; Enter and Escape there leave it as it is', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(1, '');
      expect(g.editor()!.value).toBe('latam');
      await g.commit();
      await g.type(1, 'lat');
      fireEvent.keyDown(g.editor()!, { key: 'Escape' });
      await act(async () => {});
      expect(g.at(1)).toHaveTextContent('latam');
      expect(g.ds.findOne).toHaveBeenCalledTimes(1);
      expect(g.ds.update).not.toHaveBeenCalled();
      await letThrough(0);
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      expect(g.ds.update).toHaveBeenCalledTimes(1);
    });

    it('a value dropped on the record page before its read answers is neither written nor asked about (objectstack#45197)', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      // `emea` makes another field required, so its read would open the dialog.
      await g.type(1, 'emea');
      await g.commit();
      vi.spyOn(console, 'error').mockImplementation(() => {});
      g.ds.update.mockRejectedValueOnce(new Error('No stock'));
      await g.type(0, 'delta');
      await g.commit();
      await waitFor(() => expect(page.droppable).toBe(true));
      const sent = g.ds.update.mock.calls.length;
      act(() => page.discard());
      expect(page.droppable).toBe(false);
      await letThrough(0);
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
      expect(g.at(1)).toHaveTextContent('apac');
      expect(g.ds.store.d1.region).toBe('apac');
      expect(g.ds.update).toHaveBeenCalledTimes(sent);
    });

    it('of two values typed in one cell the last one stands, whichever read answers first', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      await g.commit();
      await g.type(1, 'latam');
      await g.commit();
      await letThrough(1);
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      await letThrough(0);
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
      expect(g.ds.update).toHaveBeenCalledTimes(1);
      expect(g.at(1)).toHaveTextContent('latam');
    });

    it('a value written while its cell is open again leaves what is being typed there to its own commit', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(1, 'syd');
      await letThrough(0);
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      expect(g.editor()!.value).toBe('syd');
      await g.commit();
      await letThrough(1);
      await waitFor(() => expect(g.ds.store.d1.region).toBe('syd'));
      expect(g.ds.update.mock.calls.map((call: any[]) => call[2])).toEqual([{ region: 'latam' }, { region: 'syd' }]);
    });

    it('typing back to the stored value takes the waiting one back: nothing is asked or written', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      await g.commit();
      await g.type(1, 'apac');
      await g.commit();
      expect(g.saveState(1)).toBeUndefined();
      await letThrough(0);
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
      expect(g.ds.update).not.toHaveBeenCalled();
      expect(g.at(1)).toHaveTextContent('apac');
    });

    it('Cancel while the cell is open again closes it on the value it held before', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'emea');
      await g.commit();
      await g.type(1, '');
      await letThrough(0);
      await screen.findByTestId('required-fields-dialog');
      await g.cancel();
      await waitFor(() => expect(g.editor()).toBeNull());
      expect(g.at(1)).toHaveTextContent('apac');
      expect(g.ds.update).not.toHaveBeenCalled();
    });

    it('Cancel over a value replaced before its own read answered judges that one again and writes it', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(1, 'latam');
      await g.commit();
      await g.type(1, 'emea');
      await g.commit();
      await letThrough(1);
      await screen.findByTestId('required-fields-dialog');
      await g.cancel();
      await waitFor(() => expect(g.at(1)).toHaveTextContent('latam'));
      expect(g.saveState(1)).toBe('saving');
      expect(g.ds.update).not.toHaveBeenCalled();
      await letThrough(0);
      await letThrough(2);
      await waitFor(() => expect(g.ds.store.d1.region).toBe('latam'));
      expect(sentOf(g.ds)).toEqual([{ region: 'latam' }]);
    });

    it('Cancel over the last of three waiting values goes back to the one before it only', async () => {
      const g = setup();
      await screen.findByText('beta');
      const letThrough = g.holdReads();
      await g.type(2, '5');
      await g.commit();
      await g.type(2, '4');
      await g.commit();
      await g.type(2, '5');
      await g.commit();
      await letThrough(2);
      await screen.findByTestId('required-fields-dialog');
      await g.cancel();
      await waitFor(() => expect(g.ds.findOne).toHaveBeenCalledTimes(4));
      await letThrough(3);
      await waitFor(() => expect(g.ds.store.d1.headcount).toBe(4));
      expect(screen.queryByTestId('required-fields-dialog')).toBeNull();
      expect(sentOf(g.ds)).toEqual([{ headcount: 4 }]);
    });
  });
});
