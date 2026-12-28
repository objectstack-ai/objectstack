// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A record page whose action opens a LIST keeps the action's result dialog
 * (objectstack#46181). The page runs its own action runtime, and a list takes
 * its place, so the dialog has to be held by the console shell's
 * `ActionResultDialogHost`; from one record to the next the page itself stays.
 *
 * The REAL record page, router, runner, server-action handler, host and
 * dialog; the session, the network and the page's other chrome are stood in.
 */
import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// Reached through dynamic imports: loaded here, their first load is paid at
// collection and never inside a case's own time limit.
import '@objectstack/formula/eval-permissions';

const { authFetch } = vi.hoisted(() => ({ authFetch: vi.fn() }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  createAuthenticatedFetch: () => authFetch,
}));
vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));
vi.mock('./FlowRunner', () => ({ FlowRunner: () => null }));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));

// The record page's own runner, tapped from inside its real `ActionProvider`.
const runners: Array<{ recordId: unknown; execute: (action: unknown) => Promise<unknown> }> = [];
vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  function RunnerTap({ recordId }: { recordId: unknown }) {
    const { execute } = actual.useAction();
    runners.push({ recordId, execute: execute as never });
    return null;
  }
  return {
    ...actual,
    ActionProvider: (props: React.ComponentProps<typeof actual.ActionProvider>) => (
      <actual.ActionProvider {...props}>
        {props.children}
        <RunnerTap recordId={(props.context as { record?: { id?: unknown } } | undefined)?.record?.id} />
      </actual.ActionProvider>
    ),
    SchemaRenderer: () => null,
  };
});

import { MetadataCtx } from '@object-ui/react';
import { ActionResultDialogHost } from './ActionResultDialogHost';
import { RecordDetailView } from './RecordDetailView';

const OBJECTS = [
  { name: 'receipt', label: 'Receipt', fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' } } },
];
const METADATA = {
  apps: [{ name: 'buying' }], objects: OBJECTS, pages: [], loading: false, error: null,
  refresh: async () => {}, invalidate: () => {}, ensureType: async () => [], getItem: async () => null, getItemsByType: () => [],
} as never;
const DATA_SOURCE = {
  find: async () => ({ data: [] }),
  findOne: async () => ({ id: 'r1', name: 'GR-1' }),
  create: async () => ({}), update: async () => ({}), delete: async () => ({}),
} as never;
const ACTION = {
  type: 'script', name: 'make_bill', target: 'make_bill',
  resultDialog: { title: 'Bill made', acknowledge: 'Done', fields: [{ path: 'number', label: 'Bill', format: 'text' }] },
};

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  runners.length = 0;
  authFetch.mockReset();
  authFetch.mockImplementation(async (url: unknown) =>
    json(String(url).includes('make_bill')
      ? { success: true, data: { number: 'PB-1', redirectUrl: '/apps/buying/bill', openIn: 'self' } }
      : { data: [] }));
  vi.stubGlobal('fetch', vi.fn(async () => json({ data: [] })));
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('a record page whose action opens a list (objectstack#46181)', () => {
  it('leaves for the list and still shows the result', async () => {
    render(
      <MemoryRouter initialEntries={['/apps/buying/receipt/record/r1']}>
        <MetadataCtx.Provider value={METADATA}>
          <ActionResultDialogHost>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/record/:recordId"
                element={<RecordDetailView dataSource={DATA_SOURCE} objects={OBJECTS} onEdit={() => {}} />}
              />
              <Route path="/apps/buying/bill" element={<h1>Bills list</h1>} />
            </Routes>
          </ActionResultDialogHost>
        </MetadataCtx.Provider>
      </MemoryRouter>,
    );
    const page = await waitFor(() => {
      const found = [...runners].reverse().find((r) => r.recordId === 'r1');
      expect(found).toBeTruthy();
      return found!;
    });

    let run!: Promise<unknown>;
    act(() => { run = page.execute(ACTION); });
    await screen.findByRole('heading', { name: 'Bills list', hidden: true });
    const dialog = await screen.findByRole('dialog', { name: 'Bill made' });
    expect(within(dialog).getByText('PB-1')).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await expect(run).resolves.toMatchObject({ success: true });
  });
});
