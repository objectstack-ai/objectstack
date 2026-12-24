// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44385 — an edit open on a row the assistant changes meanwhile is
 * never saved over that change without a question, and never taken away; and
 * the cell shows what was saved, not what a read found before the save.
 *
 * The real grid and the real table, over a source that checks `If-Match`.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import '@object-ui/plugin-grid';
import { registerAllFields } from '@object-ui/fields';
import { announceActionWrite } from '@object-ui/core';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { ListView } from '../ListView';
import { installExplainDouble } from '../../../plugin-grid/src/__tests__/explainDouble';

registerAllFields();
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();

beforeEach(() => {
  installExplainDouble();
  window.sessionStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Lead = Record<string, string>;

/**
 * Two leads. With `onlyNew`, the list shows those whose stage is New. With `needsReason`,
 * a won lead needs a reason. `log` tells reads and saves in their order.
 */
function source({ onlyNew = false, needsReason = false } = {}) {
  let clock = 0;
  const stamp = () => `2026-12-01T00:00:${String(++clock).padStart(2, '0')}.000Z`;
  const store: Record<string, Lead> = {
    a: { id: 'a', name: 'Marie', company: 'Radium Labs', stage: 'new', ...(needsReason && { reason: '' }), updated_at: stamp() },
    b: { id: 'b', name: 'Nikola', company: 'Wardenclyffe', stage: 'new', updated_at: stamp() },
  };
  const listed = () => Object.values(store).filter((r) => !onlyNew || r.stage === 'new');
  const saves: { changes: Lead; status: number }[] = [];
  const log: ('read' | 'saved')[] = [];
  const dataSource = {
    find: vi.fn(async () => {
      log.push('read');
      const data = listed().map((r) => ({ ...r }));
      return { data, total: data.length, hasMore: false };
    }),
    findOne: vi.fn(async (_object: string, id: string) => ({ ...store[id] })),
    update: vi.fn(async (_object: string, id: string, changes: Lead, options?: { ifMatch?: string }) => {
      const current = store[id];
      if (options?.ifMatch !== undefined && options.ifMatch !== current.updated_at) {
        saves.push({ changes, status: 409 });
        throw Object.assign(new Error('Record was modified by another user'), {
          name: 'ConcurrentUpdateError', code: 'CONCURRENT_UPDATE', httpStatus: 409,
          currentVersion: current.updated_at, currentRecord: { ...current },
        });
      }
      store[id] = { ...current, ...changes, updated_at: stamp() };
      saves.push({ changes, status: 200 });
      log.push('saved');
      return { ...store[id] };
    }),
    // One group for each stage, as the server answers a grouped list.
    queryGroupHeaders: vi.fn(async (_object: string, query: { groupBy?: string[]; aggregations?: { alias: string }[] }) => {
      const by = query.groupBy?.[0];
      const groups = new Map<string, number>();
      for (const row of listed()) groups.set(by ? row[by] : '', (groups.get(by ? row[by] : '') ?? 0) + 1);
      return [...groups].map(([key, count]) => ({
        ...(by ? { [by]: key } : {}),
        ...Object.fromEntries((query.aggregations ?? []).map((a) => [a.alias, count])),
        count,
      }));
    }),
    getObjectSchema: async (name: string) => ({
      name,
      fields: {
        id: { type: 'text' },
        name: { type: 'text', label: 'Name' },
        company: { type: 'text', label: 'Company' },
        stage: { type: 'select', label: 'Stage', options: [{ value: 'new', label: 'New' }, { value: 'won', label: 'Won' }, { value: 'lost', label: 'Lost' }] },
        ...(needsReason && { reason: { type: 'text', label: 'Reason', requiredWhen: 'record.stage == "won"' } }),
        updated_at: { type: 'datetime' },
      },
      validations: [{ name: 'stages', type: 'state_machine', field: 'stage', transitions: { new: ['won', 'lost'] } }],
    }),
  };
  return {
    dataSource, store, saves, log,
    /** What the assistant writes during its turn. */
    assistant: (id: string, changes: Lead) => { store[id] = { ...store[id], ...changes, updated_at: stamp() }; },
  };
}
type Source = ReturnType<typeof source>;

const open = (s: Source, over: Record<string, unknown> = {}) => render(
  <ActionProvider>
    <SchemaRendererProvider dataSource={s.dataSource as never}>
      <ListView
        schema={{ type: 'list-view', objectName: 'crm_lead', viewType: 'grid', columns: ['name', 'company', 'stage'], ...over } as never}
        dataSource={s.dataSource as never}
      />
    </SchemaRendererProvider>
  </ActionProvider>,
);
const GROUPED = { grouping: { fields: [{ field: 'stage', order: 'asc', collapsed: false }] } };

const editor = () => document.querySelector<HTMLInputElement>('[data-slot="cell-editor-overlay"] input');
/** Type "My draft" into the cell that shows `text`, and leave its editor open. */
async function type(text: string) {
  const cell = (await screen.findByText(text)).closest('td')!;
  fireEvent.click(cell);
  fireEvent.doubleClick(cell);
  await waitFor(() => expect(editor()).toBeInTheDocument());
  await act(async () => {});
  fireEvent.change(editor()!, { target: { value: 'My draft' } });
}
const cellsOfMarie = () => [...screen.getByText('Marie').closest('tr')!.querySelectorAll('td')];
const readsOf = (s: Source) => s.dataSource.find.mock.calls.length;
/** The turn is over, and the `reads` the list sends for it have been answered. */
async function turnOver(s: Source, reads = 1) {
  const before = readsOf(s);
  await act(async () => announceActionWrite({ reread: true }));
  await waitFor(() => expect(readsOf(s)).toBe(before + reads));
  await act(async () => {});
}

async function expectAsked(s: Source, changes: Lead) {
  await waitFor(() => expect(screen.getByRole('alertdialog')).toHaveTextContent('This record was modified by someone else'));
  expect(s.saves).toEqual([{ changes, status: 409 }]);
}

/** Hold every answer of `call` back until the function this answers is called. */
function holdBack(call: { getMockImplementation(): unknown; mockImplementation(next: never): unknown }) {
  const answer = call.getMockImplementation() as (...args: unknown[]) => unknown;
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  call.mockImplementation((async (...args: unknown[]) => { await released; return answer(...args); }) as never);
  return release;
}
/** The list has read again since the last save. */
const expectReadAfterSave = (s: Source) =>
  waitFor(() => {
    expect(s.log).toContain('saved');
    expect(s.log.lastIndexOf('read')).toBeGreaterThan(s.log.indexOf('saved'));
  });
/** Marie's row shows the saved draft, and keeps showing it once all is answered. */
async function expectDraftShown() {
  await act(async () => {});
  await waitFor(() => expect(cellsOfMarie().map((cell) => cell.textContent)).toContain('My draft'));
}

describe('an edit open while the assistant changes its record', () => {
  it.each([['a flat list', {}, 1], ['a grouped list', GROUPED, 0]])('in %s, asks before it is saved over the change', async (_, over, reads) => {
    const s = source();
    open(s, over);
    await type('Radium Labs');
    s.assistant('a', { company: 'Radium Institute' });
    await turnOver(s, reads);
    expect(editor()).toHaveValue('My draft');
    fireEvent.keyDown(editor()!, { key: 'Enter' });
    await expectAsked(s, { company: 'My draft' });
    expect(s.store.a.company).toBe('Radium Institute');
  });

  it.each([['a flat list', {}, 1], ['a grouped list', GROUPED, 0]])('in %s, shows what "Overwrite anyway" saved', async (_, over, reads) => {
    const s = source();
    open(s, over);
    await type('Radium Labs');
    s.assistant('a', { company: 'Radium Institute' });
    await turnOver(s, reads);
    const before = readsOf(s);
    fireEvent.keyDown(editor()!, { key: 'Enter' });
    await expectAsked(s, { company: 'My draft' });
    expect(readsOf(s)).toBe(before);
    fireEvent.click(screen.getByRole('button', { name: 'Overwrite anyway' }));
    await waitFor(() => expect(s.log).toContain('saved'));
    expect(s.store.a.company).toBe('My draft');
    await expectReadAfterSave(s);
    await expectDraftShown();
  });

  it('in a grouped list, reads only once a slow save has landed', async () => {
    const s = source();
    open(s, GROUPED);
    await type('Radium Labs');
    await turnOver(s, 0);
    const land = holdBack(s.dataSource.update);
    const before = readsOf(s);
    fireEvent.keyDown(editor()!, { key: 'Enter' });
    await waitFor(() => expect(s.dataSource.update).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(readsOf(s)).toBe(before);
    await act(async () => land());
    await expectReadAfterSave(s);
    await expectDraftShown();
  });

  it('asks before a save made through the required fields, when the row was replaced under the editor', async () => {
    const s = source({ needsReason: true });
    open(s, GROUPED);
    await screen.findByText('Radium Labs');
    const answer = holdBack(s.dataSource.find);
    s.assistant('a', { name: 'Marie Curie' });
    await turnOver(s);
    const stage = cellsOfMarie().find((cell) => cell.textContent === 'New')!;
    fireEvent.click(stage);
    fireEvent.doubleClick(stage);
    const won = await screen.findByRole('option', { name: 'Won' });
    await act(async () => answer());
    expect(await screen.findByText('Marie Curie')).toBeInTheDocument();
    fireEvent.click(won);
    const dialog = await screen.findByTestId('required-fields-dialog');
    fireEvent.change(dialog.querySelector('[data-required-fields-field="reason"] input')!, { target: { value: 'Best offer' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.saves).toEqual([{ changes: { stage: 'won', reason: 'Best offer' }, status: 409 }]));
    expect(s.store.a.stage).toBe('new');
  });

  it('in a grouped list, reads again after later turns when a read took the row being edited away', async () => {
    const s = source({ onlyNew: true });
    open(s, GROUPED);
    await screen.findByText('Radium Labs');
    const answer = holdBack(s.dataSource.find);
    s.assistant('a', { stage: 'lost' });
    await turnOver(s);
    await type('Radium Labs');
    await act(async () => answer());
    await waitFor(() => expect(screen.queryByText('Marie')).not.toBeInTheDocument());
    expect(editor()).not.toBeInTheDocument();
    s.assistant('b', { company: 'Tesla Electric' });
    await turnOver(s);
    expect(await screen.findByText('Tesla Electric')).toBeInTheDocument();
    expect(s.saves).toEqual([]);
  });

  it('in a grouped list, holds the read back until the editor closes', async () => {
    const s = source();
    open(s, GROUPED);
    await type('Radium Labs');
    s.assistant('b', { company: 'Tesla Electric' });
    await turnOver(s, 0);
    expect(screen.queryByText('Tesla Electric')).not.toBeInTheDocument();
    fireEvent.keyDown(editor()!, { key: 'Escape' });
    expect(await screen.findByText('Tesla Electric')).toBeInTheDocument();
  });

  it('asks too when the question about a state change was open meanwhile', async () => {
    const s = source();
    const { container } = open(s);
    await screen.findByText('Radium Labs');
    fireEvent.click(screen.getAllByText('New')[0].closest('td')!);
    fireEvent.paste(container.querySelector('[data-slot="cell-type-catcher"]')!, { clipboardData: { getData: () => 'Won' } });
    await screen.findByRole('alertdialog');
    s.assistant('a', { stage: 'lost' });
    await turnOver(s);
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await waitFor(() => expect(s.saves).toEqual([{ changes: { stage: 'won' }, status: 409 }]));
    expect(s.store.a.stage).toBe('lost');
  });

  it('in a grouped list, waits with its read while the question about a state change is open', async () => {
    const s = source();
    const { container } = open(s, GROUPED);
    await screen.findByText('Radium Labs');
    const stage = cellsOfMarie().find((cell) => cell.textContent === 'New')!;
    fireEvent.click(stage);
    fireEvent.paste(container.querySelector('[data-slot="cell-type-catcher"]')!, { clipboardData: { getData: () => 'Won' } });
    await screen.findByRole('alertdialog');
    await turnOver(s, 0);
    const before = s.log.length;
    fireEvent.click(screen.getByRole('button', { name: 'Change' }));
    await expectReadAfterSave(s);
    expect(s.log[before]).toBe('saved');
  });

  it('keeps the row and what was typed when the change takes the row out of the list, until the editor closes', async () => {
    const s = source({ onlyNew: true });
    open(s);
    await type('Radium Labs');
    s.assistant('a', { stage: 'lost' });
    await turnOver(s);
    expect(editor()).toHaveValue('My draft');
    fireEvent.keyDown(editor()!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByText('Marie')).not.toBeInTheDocument());
    expect(screen.getByText('Nikola')).toBeInTheDocument();
    expect(s.saves).toEqual([]);
  });
});
