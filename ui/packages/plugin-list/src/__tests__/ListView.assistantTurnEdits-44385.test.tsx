// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#44385 — an edit open on a row the assistant changes meanwhile is
 * never saved over that change without a question, and never taken away.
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

/** Two leads. With `onlyNew`, the list shows those whose stage is New. */
function source(onlyNew = false) {
  let clock = 0;
  const stamp = () => `2026-12-01T00:00:${String(++clock).padStart(2, '0')}.000Z`;
  const store: Record<string, Lead> = {
    a: { id: 'a', name: 'Marie', company: 'Radium Labs', stage: 'new', updated_at: stamp() },
    b: { id: 'b', name: 'Nikola', company: 'Wardenclyffe', stage: 'new', updated_at: stamp() },
  };
  const saves: { changes: Lead; status: number }[] = [];
  const dataSource = {
    find: vi.fn(async () => {
      const data = Object.values(store).filter((r) => !onlyNew || r.stage === 'new').map((r) => ({ ...r }));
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
      return { ...store[id] };
    }),
    // One group for each stage, as the server answers a grouped list.
    queryGroupHeaders: vi.fn(async (_object: string, query: { groupBy?: string[]; aggregations?: { alias: string }[] }) => {
      const by = query.groupBy?.[0];
      const groups = new Map<string, number>();
      for (const row of Object.values(store)) groups.set(by ? row[by] : '', (groups.get(by ? row[by] : '') ?? 0) + 1);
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
        updated_at: { type: 'datetime' },
      },
      validations: [{ name: 'stages', type: 'state_machine', field: 'stage', transitions: { new: ['won', 'lost'] } }],
    }),
  };
  return {
    dataSource, store, saves,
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

  it('keeps the row and what was typed when the change takes the row out of the list, until the editor closes', async () => {
    const s = source(true);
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
