/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45103 — a bulk action that runs once for all ticked rows can
 * change some of them and then be refused. Its result window says the list
 * shows the current values when it is closed. On an object list page the LIST
 * loads the rows and hands them to the grid, so the re-read has to reach the
 * list. The list, the grid, the window and the console's script dispatch are
 * real here; the server is a store that filters by status, as the page does.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { render, screen, waitFor, cleanup, fireEvent, within } from '@testing-library/react';
import { createServerActionHandler } from '@object-ui/core';
import { registerAllFields } from '@object-ui/fields';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/plugin-grid';
import { ListView } from '../ListView';

registerAllFields();
afterEach(cleanup);

const OBJECT = 'bill';
const ACTION = { name: 'activate_bills', label: 'Activate', type: 'script' };

/** Three drafts; `answer` runs as the action's one call and may write first. */
async function openList(answer: (store: Record<string, any>) => unknown) {
  const store: Record<string, any> = {
    b1: { id: 'b1', name: 'GLUE', status: 'draft' },
    b2: { id: 'b2', name: 'OIL', status: 'draft' },
    b3: { id: 'b3', name: 'RESIN', status: 'draft' },
  };
  const find = vi.fn(async () => {
    const data = Object.values(store).filter((r) => r.status === 'draft').map((r) => ({ ...r }));
    return { data, total: data.length };
  });
  const ds = {
    find,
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
          } as never}
          dataSource={ds as never}
        />
      </ActionProvider>
    </SchemaRendererProvider>,
  );
  await screen.findByText('GLUE', undefined, { timeout: 8000 });
  return { find, actionsFetch };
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
