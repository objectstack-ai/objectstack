/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44583: a bulk action chosen over a phone's cards opens its
 * dialog, asks its input, runs and shows its result, as over the table. The
 * dialog is one element for every layout of the grid, so it keeps its step,
 * its values and its result when the layout under it changes.
 *
 * Pinned at 390 px, the card layout (see `phoneCardRow-28484.test.tsx`).
 */
import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from 'vitest';
import { render, cleanup, fireEvent, waitFor, screen, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';

import { ObjectGrid } from '../ObjectGrid';
import { ActionProvider, notifyDataChanged } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';

beforeAll(() => {
  registerAllFields();
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn() as unknown as Element['scrollIntoView'];
  }
});

const ORIGINAL_INNER_WIDTH = window.innerWidth;
const setWidth = (px: number) =>
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: px });

const OBJECT = 'plan_44583';
const ROWS = [
  { id: 'r1', name: 'Plan A', stage: 'Open' },
  { id: 'r2', name: 'Plan B', stage: 'Open' },
];
const PUSH = {
  name: 'push_down',
  label: 'Push plan',
  type: 'api',
  target: '/api/v1/plans/push',
  recordIdParam: 'planId',
};
const REASON = { params: [{ name: 'reason', label: 'Reason', type: 'text', required: true }] };
const AGGREGATE = {
  bulkActionDefs: [{ name: 'push_down', label: 'Push plan', operation: 'custom', execution: 'aggregate' }],
};

let fetchMock: ReturnType<typeof vi.fn>;
const bodies = () => fetchMock.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body));

beforeEach(() => {
  setWidth(390);
  fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json' },
    json: async () => ({ success: true }),
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setWidth(ORIGINAL_INNER_WIDTH);
});

const cards = () => screen.getAllByTestId('grid-mobile-card');
const ticked = () => cards().map((card) => card.getAttribute('aria-pressed'));

/** Draws the cards, ticks both by touch, and returns the bar's action button. */
async function selectBothCards(opts: { action?: object; schema?: object } = {}) {
  const server = { rows: ROWS as Array<Record<string, unknown>> };
  const find = vi.fn(async () => ({ data: server.rows.map((r) => ({ ...r })), total: server.rows.length, hasMore: false, pageSize: 50 }));
  const dataSource = {
    find,
    getObjectSchema: async (name: string) => ({
      name,
      nameField: 'name',
      fields: { id: { type: 'text' }, name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
      actions: [{ ...PUSH, ...opts.action }],
    }),
  } as never;
  render(
    <ActionProvider>
      <ObjectGrid
        schema={{
          type: 'object-grid',
          objectName: OBJECT,
          columns: [{ field: 'name' }, { field: 'stage' }],
          selection: { type: 'multiple' },
          pagination: { pageSize: 50 },
          ...(opts.schema ?? { bulkActions: ['push_down'] }),
        } as never}
        dataSource={dataSource}
      />
    </ActionProvider>,
  );
  await waitFor(() => expect(cards()).toHaveLength(2));
  fireEvent.pointerDown(cards()[0], { clientX: 10, clientY: 10 });
  // Held still until the press starts the selection.
  await waitFor(() => expect(cards()[0]).toHaveAttribute('aria-pressed', 'true'));
  fireEvent.pointerUp(cards()[0]);
  fireEvent.click(cards()[0]);
  fireEvent.click(cards()[1]);
  expect(ticked()).toEqual(['true', 'true']);
  return { button: await screen.findByTestId('bulk-action-push_down'), server, find };
}

const press = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

describe('a bulk action over a phone\'s cards (objectstack#44583)', () => {
  it('opens its dialog, takes its input, runs once per record, shows the result, then clears the selection', async () => {
    const { button, find } = await selectBothCards({ action: REASON });
    fireEvent.click(button);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Ready' } });
    await press('Next');
    await press('Run');

    expect(await screen.findByText('Succeeded 2 / 2')).toBeInTheDocument();
    expect(bodies().map((b) => [b._rowRecord.id, b.reason])).toEqual([['r1', 'Ready'], ['r2', 'Ready']]);

    const reads = find.mock.calls.length;
    await press('Done');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByTestId('floating-selection-bar')).not.toBeInTheDocument();
    expect(cards()[0]).not.toHaveAttribute('aria-pressed', 'true');
    await waitFor(() => expect(find.mock.calls.length).toBeGreaterThan(reads));
  });

  it('`execution: aggregate`: one call carries both records', async () => {
    const { button } = await selectBothCards({ schema: AGGREGATE });
    fireEvent.click(button);
    await press('Run');
    expect(await screen.findByText('Succeeded 2 / 2')).toBeInTheDocument();
    expect(bodies().map((b) => b._selectedIds)).toEqual([['r1', 'r2']]);
  });

  it('Cancel sends nothing and keeps the selection', async () => {
    const { button } = await selectBothCards();
    fireEvent.click(button);
    await press('Cancel');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(ticked()).toEqual(['true', 'true']);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the result stays when the run empties the list, and through the reads after it', async () => {
    const { button, server, find } = await selectBothCards();
    fireEvent.click(button);
    await press('Run');
    const result = await screen.findByText('Succeeded 2 / 2');
    const dialog = screen.getByRole('dialog');

    server.rows = [];
    act(() => notifyDataChanged({ objectName: OBJECT }));
    await waitFor(() => expect(screen.queryByTestId('grid-mobile-card')).not.toBeInTheDocument());
    expect(result).toBeInTheDocument();

    // A second read, still on its way over a list that holds no row.
    let answer!: (value: unknown) => void;
    find.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }) as never);
    const reads = find.mock.calls.length;
    act(() => notifyDataChanged({ objectName: OBJECT }));
    await waitFor(() => expect(find.mock.calls.length).toBeGreaterThan(reads));
    expect(result).toBeInTheDocument();
    await act(async () => answer({ data: [], total: 0, hasMore: false, pageSize: 50 }));

    expect(screen.getByRole('dialog')).toBe(dialog);
    await press('Done');
    expect(await screen.findByTestId('object-grid-empty-state')).toBeInTheDocument();
  });

  it('the result stays when the read after the run fails, and the error is there once it is closed (objectstack#44673)', async () => {
    const { button, find } = await selectBothCards();
    fireEvent.click(button);
    await press('Run');
    const result = await screen.findByText('Succeeded 2 / 2');

    find.mockRejectedValue(new Error('The server stopped.'));
    const reads = find.mock.calls.length;
    await act(async () => { notifyDataChanged({ objectName: OBJECT }); });
    expect(find.mock.calls.length).toBeGreaterThan(reads);
    expect(result).toBeInTheDocument();

    await press('Done');
    expect(await screen.findByText('The server stopped.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('a typed input stays when the phone is turned and the cards become the table', async () => {
    const { button } = await selectBothCards({ action: REASON });
    fireEvent.click(button);
    fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Ready' } });
    setWidth(844);
    act(() => { window.dispatchEvent(new Event('resize')); });
    await waitFor(() => expect(screen.queryByTestId('grid-mobile-card')).not.toBeInTheDocument());
    expect(screen.getByRole('textbox')).toHaveValue('Ready');
  });

  it('a grouped list\'s cards open it too', async () => {
    const { button } = await selectBothCards({
      schema: {
        bulkActions: ['push_down'],
        data: { provider: 'value', items: ROWS },
        grouping: { fields: [{ field: 'stage' }] },
      },
    });
    expect(screen.getByTestId('grouped-grid-card-scroller')).toBeInTheDocument();
    fireEvent.click(button);
    await press('Run');
    expect(await screen.findByText('Succeeded 2 / 2')).toBeInTheDocument();
  });
});
