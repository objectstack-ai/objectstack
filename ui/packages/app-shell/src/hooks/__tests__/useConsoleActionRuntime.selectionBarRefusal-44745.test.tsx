/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44745 — a refused `type: 'api'` action started on ONE ticked
 * record says so, once, whether it was started from the selection bar or from
 * the record's row menu.
 *
 * Setup's Teams list is the case: Delete Team on the last team is confirmed,
 * then refused by the server. The confirm dialog closes on the click, so the
 * toast is the only thing that tells the user nothing was deleted.
 *
 * The whole path is real: the grid, its selection bar and row menu, the
 * console runtime with its confirm dialog, the action runner. Only the network
 * is faked, with the answers the action door gives, and `sonner` is replaced so
 * that every toast on the path is counted, whoever raises it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import React from 'react';

const { doorMock } = vi.hoisted(() => ({ doorMock: vi.fn() }));

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: { id: 'org_1' } }),
  createAuthenticatedFetch: () => doorMock,
}));
vi.mock('sonner', () => {
  const fn: any = vi.fn();
  for (const kind of ['error', 'success', 'info', 'warning', 'dismiss']) fn[kind] = vi.fn();
  return { toast: fn };
});

import { toast } from 'sonner';
// Reached through `import()` inside a function body: the first load is paid at
// collection, never inside a case (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import { ActionProvider, SchemaRendererProvider } from '@object-ui/react';
import { registerAllFields } from '@object-ui/fields';
import { ObjectGrid, useListPageScope } from '@object-ui/plugin-grid';
import { useConsoleActionRuntime } from '../useConsoleActionRuntime';

registerAllFields();

/** `remove_team` as `sys_team` declares it, in the keys the click reads. */
const REMOVE_TEAM = {
  name: 'remove_team',
  label: 'Delete Team',
  variant: 'danger',
  mode: 'delete',
  locations: ['record_row'],
  type: 'api',
  target: '/api/v1/auth/organization/remove-team',
  recordIdParam: 'teamId',
  confirmText: 'Delete this team?',
  successMessage: 'Team deleted',
  refreshAfter: true,
};
const OBJECTS = [{ name: 'sys_team', fields: { name: { type: 'text' } }, actions: [REMOVE_TEAM] }];

const SCHEMA: any = {
  type: 'object-grid',
  objectName: 'sys_team',
  columns: [{ field: 'name', label: 'Name' }],
  data: { provider: 'value', items: [{ id: 't1', name: 'East delivery' }] },
  operations: { update: false, delete: false },
  selection: { type: 'multiple' },
  rowActionDefs: [REMOVE_TEAM],
};

const REFUSED = { code: 'UNABLE_TO_REMOVE_LAST_TEAM', message: 'Unable to remove last team', httpStatus: 400 };

/** The grid's own reads (record verdicts), which are not the click under test. */
const apiFetch = async () => new Response(JSON.stringify({ allowed: true, layers: [] }), { status: 200 });

/** Marks its parent as a list page's column, as the Console's page bars do: a selected row's actions are then in the bar. */
function PageBar() {
  const [column, setColumn] = React.useState<HTMLElement | null>(null);
  useListPageScope(column);
  return <div ref={(el) => setColumn(el?.parentElement ?? null)} />;
}

function TeamsList() {
  const runtime = useConsoleActionRuntime({ dataSource: {}, objects: OBJECTS as any[], objectName: 'sys_team' });
  return (
    <SchemaRendererProvider dataSource={undefined} apiFetch={apiFetch as any}>
      <ActionProvider {...runtime.actionProviderProps}>
        <div>
          <PageBar />
          <ObjectGrid schema={SCHEMA} />
        </div>
      </ActionProvider>
      {runtime.dialogs}
    </SchemaRendererProvider>
  );
}

function doorAnswers(status: number, body: unknown) {
  doorMock.mockImplementation(async () =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
}

const teamRow = async () => (await screen.findByText('East delivery')).closest('tr') as HTMLElement;

const STARTS: Array<[string, () => Promise<void>]> = [
  ['the selection bar', async () => {
    fireEvent.click(within(await teamRow()).getByRole('checkbox'));
    const bar = await screen.findByTestId('bulk-actions-bar');
    fireEvent.click(within(bar).getByTestId('row-action-inline-remove_team'));
  }],
  ['the row menu', async () => {
    fireEvent.contextMenu(within(await teamRow()).getByText('East delivery'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete Team' }));
  }],
];

/** Answer the confirm dialog, and wait until the door has the click. */
async function confirmDelete() {
  const dialog = await screen.findByRole('alertdialog');
  expect(doorMock).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete Team' }));
  await waitFor(() => expect(doorMock).toHaveBeenCalledTimes(1));
  const [url, init] = doorMock.mock.calls[0] as [string, RequestInit];
  expect(url).toMatch(/\/api\/v1\/actions\/sys_team\/remove_team$/);
  expect(JSON.parse(String(init.body)).recordId).toBe('t1');
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
}

const said = (kind: 'error' | 'success') => vi.mocked(toast[kind]).mock.calls.map((call) => call[0]);

beforeEach(() => {
  doorMock.mockReset();
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
});

describe.each(STARTS)('objectstack#44745 — an api action started from %s', (_from, start) => {
  it('refused: the refusal is shown once, and no success', async () => {
    doorAnswers(400, { success: false, error: REFUSED });
    render(<TeamsList />);
    await start();
    await confirmDelete();
    await waitFor(() => expect(said('error')).toEqual([REFUSED.message]));
    expect(said('success')).toEqual([]);
  });

  it("refused with a sentence in the reader's language: that sentence is the one shown", async () => {
    doorAnswers(400, { success: false, error: { ...REFUSED, userMessage: '不能删除最后一个团队。' } });
    render(<TeamsList />);
    await start();
    await confirmDelete();
    await waitFor(() => expect(said('error')).toEqual(['不能删除最后一个团队。']));
    expect(said('success')).toEqual([]);
  });

  it('CONTROL — accepted: the success is said once, and no refusal', async () => {
    doorAnswers(200, { success: true, data: { message: 'Team removed successfully.' } });
    render(<TeamsList />);
    await start();
    await confirmDelete();
    await waitFor(() => expect(said('success')).toEqual(['Team deleted']));
    expect(said('error')).toEqual([]);
  });
});
