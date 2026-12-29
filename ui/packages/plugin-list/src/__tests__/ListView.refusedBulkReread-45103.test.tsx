/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45103 — a bulk action that runs once for all ticked rows can
 * change some of them and then be refused. Its result window says the list
 * shows the current values when it is closed. On an object list page the LIST
 * loads the rows and hands them to the grid, so the re-read has to reach the
 * list. The list, the grid, the window and the console's script dispatch are
 * real here; the server is a store that filters by status, as the page does.
 *
 * objectstack#44673 — the same window over a list the run empties: the list
 * draws its empty state, its loading face or its error panel in the grid's
 * place, and the window, which the grid draws, stays until it is closed.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { act, render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { createServerActionHandler } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider, notifyDataChanged } from '@object-ui/react';
import '@object-ui/plugin-grid';
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

const OBJECT = 'bill';
const ACTION = { name: 'activate_bills', label: 'Activate', type: 'script' };

/** Three drafts; `answer` runs as the action's one call and may write first. */
async function openList(answer: (store: Record<string, any>) => unknown, view: Record<string, unknown> = {}) {
  const store: Record<string, any> = {
    b1: { id: 'b1', name: 'GLUE', status: 'draft' },
    b2: { id: 'b2', name: 'OIL', status: 'draft' },
    b3: { id: 'b3', name: 'RESIN', status: 'draft' },
  };
  const drafts = () => Object.values(store).filter((r) => r.status === 'draft').map((r) => ({ ...r }));
  // A read by id answers any record there is; the list's own read, its filter's.
  const find = vi.fn(async (_object?: string, query?: { $filter?: { id?: { $in: string[] } } }): Promise<unknown> => {
    const ids = query?.$filter?.id?.$in;
    const data = ids ? ids.filter((id) => store[id]).map((id) => ({ id })) : drafts();
    return { data, total: data.length };
  });
  /** The group headers of the rows the list matches; asked only by a grouped list. */
  const queryGroupHeaders = vi.fn(async (): Promise<unknown> => (drafts().length ? [{ status: 'draft', count: drafts().length }] : []));
  const ds = {
    find,
    queryGroupHeaders,
    findOne: async () => null,
    getObjectSchema: async () => ({
      name: OBJECT,
      fields: { name: { name: 'name', type: 'text', label: 'Bill' }, status: { name: 'status', type: 'text', label: 'Status' } },
      actions: [ACTION],
    }),
  };
  const actionsFetch = vi.fn(async () => {
    const body = answer(store) as { success: boolean };
    return { ok: body.success, status: body.success ? 200 : 400, json: async () => body };
  });
  const script = createServerActionHandler({ fetch: actionsFetch as never, baseUrl: '' });
  render(
    <SchemaRendererProvider dataSource={ds as never}>
      <ActionProvider handlers={{ script }}>
        <ListView
          schema={{
            type: 'list-view', objectName: OBJECT, viewType: 'grid', columns: ['name', 'status'],
            bulkActionDefs: [{ name: ACTION.name, operation: 'custom', execution: 'aggregate' }],
            ...view,
          } as never}
          dataSource={ds as never}
        />
      </ActionProvider>
    </SchemaRendererProvider>,
  );
  await screen.findByText('GLUE', undefined, { timeout: 8000 });
  return { store, find, queryGroupHeaders, actionsFetch };
}

const rowOf = (name: string) => screen.getByText(name).closest('tr')!;
const tick = (name: string) => fireEvent.click(within(rowOf(name)).getByRole('checkbox'));
const ticked = () => [...document.querySelectorAll('tbody tr')]
  .filter((tr) => tr.querySelector('[role="checkbox"]')?.getAttribute('data-state') === 'checked')
  .map((tr) => ['GLUE', 'OIL', 'RESIN'].find((n) => tr.textContent?.includes(n)));

async function run() {
  tick('GLUE');
  tick('OIL');
  await waitFor(() => expect(screen.getByTestId('bulk-selection-count')).toHaveTextContent('2'));
  fireEvent.click(await screen.findByTestId(`bulk-action-${ACTION.name}`));
  fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
  return screen.findByRole('button', { name: 'Done' });
}

const refused = { success: false, error: { code: 'HOOK_ABORTED', httpStatus: 400, message: 'OIL has no lines.' } };

describe('a refused bulk action on an object list page (objectstack#45103)', () => {
  it.each([
    ['Done', (done: HTMLElement) => fireEvent.click(done)],
    ['Escape', (done: HTMLElement) => fireEvent.keyDown(done, { key: 'Escape' })],
  ])('refused after it changed one of two rows: closed with %s, the list shows the rows as they are', async (_how, close) => {
    const { find } = await openList((store) => {
      store.b1.status = 'active';
      return refused;
    });
    const done = await run();
    expect(screen.getByTestId('bulk-aggregate-rejection')).toHaveTextContent('the list shows their current values when you close this.');
    const before = find.mock.calls.length;
    close(done);

    await waitFor(() => expect(screen.queryByText('GLUE')).toBeNull());
    expect(find.mock.calls.length).toBe(before + 1);
    // OIL is still in the list and still ticked; GLUE left the bar's count too.
    await waitFor(() => expect(screen.getByTestId('bulk-selection-count')).toHaveTextContent('1'));
    expect(ticked()).toEqual(['OIL']);
    expect(screen.getByText('RESIN')).toBeInTheDocument();
  });

  it('refused after it changed every ticked row: no row is ticked and the bar is gone', async () => {
    await openList((store) => {
      store.b1.status = 'active';
      store.b2.status = 'active';
      return refused;
    });
    fireEvent.click(await run());
    await waitFor(() => expect(screen.queryByText('OIL')).toBeNull());
    await waitFor(() => expect(screen.queryByTestId('bulk-actions-bar')).toBeNull());
    expect(ticked()).toEqual([]);
  });

  it.each([
    ['an answer that cannot be read', { success: true, data: { succeeded: 'one', failed: 3 } }, 'bulk-aggregate-unreadable'],
    ['an answer that names no row', { success: true, data: { succeeded: [], failed: [] } }, undefined],
  ])('%s reads the list again as well', async (_case, body, testId) => {
    const { find } = await openList((store) => {
      store.b1.status = 'active';
      return body;
    });
    const done = await run();
    if (testId) expect(screen.getByTestId(testId)).toBeInTheDocument();
    const before = find.mock.calls.length;
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByText('GLUE')).toBeNull());
    expect(find.mock.calls.length).toBe(before + 1);
    expect(ticked()).toEqual(['OIL']);
  });
});

describe('a bulk action refused because ticked records are gone (objectstack#45728)', () => {
  const MESSAGE = 'This record does not exist, or you do not have access to it.';
  const notFound = {
    success: false,
    error: { code: 'RECORD_NOT_FOUND', httpStatus: 404, message: `Record b1 not found in ${OBJECT}`, userMessage: MESSAGE },
  };
  const said = () => screen.getByTestId('bulk-aggregate-rejection-message').textContent;

  it('the window says how many, the others stay ticked, and only a second press runs the action again', async () => {
    const { store, actionsFetch } = await openList((s) => {
      delete s.b1;
      return notFound;
    });
    const done = await run();
    expect(said()).toMatch(/^1 of the 2 selected records /);
    expect(said()).not.toContain(MESSAGE);

    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByText('GLUE')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('bulk-selection-count')).toHaveTextContent('1'));
    expect(ticked()).toEqual(['OIL']);
    expect(actionsFetch).toHaveBeenCalledTimes(1);
    expect(store.b2.status).toBe('draft');

    fireEvent.click(await screen.findByTestId(`bulk-action-${ACTION.name}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
    await waitFor(() => expect(actionsFetch).toHaveBeenCalledTimes(2));
    const body = JSON.parse((actionsFetch.mock.calls as unknown as Array<[string, { body: string }]>)[1][1].body);
    expect(body.params._selectedIds).toEqual(['b2']);
  });

  it('a ticked record that only left the list\'s filter is not counted as gone', async () => {
    await openList((store) => {
      store.b1.status = 'active';
      return notFound;
    });
    await run();
    expect(said()).toBe(MESSAGE);
  });

  it('one ticked record, and it is gone: the refusal\'s own words say it', async () => {
    await openList((store) => {
      delete store.b1;
      return notFound;
    });
    tick('GLUE');
    fireEvent.click(await screen.findByTestId(`bulk-action-${ACTION.name}`));
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }));
    await screen.findByRole('button', { name: 'Done' });
    expect(said()).toBe(MESSAGE);
  });
});

describe('a bulk action that empties an object list page (objectstack#44673)', () => {
  /** The run changes every row, and is answered row by row. */
  const activateAll = (store: Record<string, any>) => {
    Object.values(store).forEach((r) => { r.status = 'active'; });
    return { success: true, data: { succeeded: ['b1'], failed: [{ id: 'b2', message: 'OIL has no lines.' }] } };
  };
  /** What the console does after a run, and when anyone else writes. */
  const changed = () => act(async () => { notifyDataChanged({ objectName: OBJECT }); });
  const resultStays = (dialog: HTMLElement) => {
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(dialog).toHaveTextContent('OIL has no lines.');
  };
  const refusal = Object.assign(new Error('The server stopped.'), { status: 500 });
  const GROUPED = { grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] } };
  const emptyState = () => screen.queryByTestId('empty-state');

  it.each([
    ['a flat list', {}],
    ['a grouped list', GROUPED],
  ])('%s: the result stays over the empty state, and through another read, until it is closed', async (_case, view) => {
    const { find, queryGroupHeaders } = await openList(activateAll, view);
    const done = await run();
    const dialog = screen.getByRole('dialog');
    await changed();
    await waitFor(() => expect(emptyState()).toBeInTheDocument());
    resultStays(dialog);
    // Nothing of the grid but its window is in the page, hidden or not.
    expect(screen.queryByRole('table', { hidden: true })).toBeNull();
    expect(screen.queryByTestId('object-grid-empty-state')).toBeNull();

    // Another read, still on its way.
    let answer!: (value: unknown) => void;
    const read = 'grouping' in view ? queryGroupHeaders : find;
    read.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    const before = read.mock.calls.length;
    await changed();
    expect(read.mock.calls.length).toBe(before + 1);
    resultStays(dialog);
    await act(async () => answer('grouping' in view ? [] : { data: [], total: 0 }));
    resultStays(dialog);

    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(emptyState()).toBeInTheDocument());
    expect(screen.queryByTestId('bulk-actions-bar')).toBeNull();
  });

  it.each([
    ['a flat list', {}],
    ['a grouped list', GROUPED],
  ])('%s: the result stays over the error panel when the read after the run fails, and over the rows when the next one answers', async (_case, view) => {
    const { store, find, queryGroupHeaders } = await openList(activateAll, view);
    const done = await run();
    const dialog = screen.getByRole('dialog');
    const read = 'grouping' in view ? queryGroupHeaders : find;
    read.mockRejectedValueOnce(refusal);
    await changed();
    await waitFor(() => expect(screen.getByTestId('list-error-state')).toHaveTextContent('The server stopped.'));
    resultStays(dialog);

    store.b3.status = 'draft';
    await changed();
    expect(await screen.findByText('RESIN')).toBeInTheDocument();
    expect(screen.queryByTestId('list-error-state')).toBeNull();
    resultStays(dialog);

    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('RESIN')).toBeInTheDocument();
  });

  it('closed over the error panel, the error panel is there', async () => {
    const { find } = await openList(activateAll);
    const done = await run();
    find.mockRejectedValue(refusal);
    await changed();
    await screen.findByTestId('list-error-state');
    fireEvent.click(done);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByTestId('list-error-state')).toBeInTheDocument();
  });

  it('a list with no window open draws its empty state in the grid\'s place, as before', async () => {
    const { store } = await openList(activateAll);
    Object.values(store).forEach((r) => { r.status = 'active'; });
    await changed();
    await waitFor(() => expect(emptyState()).toBeInTheDocument());
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByTestId('object-grid-empty-state')).toBeNull();
  });
});
