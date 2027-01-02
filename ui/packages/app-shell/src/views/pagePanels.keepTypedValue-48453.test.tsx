// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#48453 — the record side panel of the object data page and of an
 * interface list page asks before it drops a typed value, as the object view's
 * panel does: on ✕, on Esc, and where the panel gives way to the full page. A
 * save under way is waited for, and one that landed closes without a question.
 *
 * The real pages and the real panel. The record body is a double that reports
 * its edits through the real `RecordChangesScope`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

// The record body: a field whose edit the buttons move, for the user and the server.
vi.mock('./RecordDetailView', async () => {
  const { useReportRecordChanges } = await import('@object-ui/react');
  const { RecordChangesScope } = await import('./RecordChangesScope');
  function Field() {
    const [state, setState] = React.useState<'stored' | 'unsaved' | 'saving'>('stored');
    useReportRecordChanges({ unsaved: state !== 'stored', saving: state === 'saving' });
    return (
      <div data-testid="record">
        <button type="button" onClick={() => setState('unsaved')}>type</button>
        <button type="button" onClick={() => setState('saving')}>send</button>
        <button type="button" onClick={() => setState('unsaved')}>refuse</button>
        <button type="button" onClick={() => setState('stored')}>accept</button>
      </div>
    );
  }
  return {
    RecordDetailView: () => (
      <RecordChangesScope unsavedMessage="Leave the record?"><Field /></RecordChangesScope>
    ),
  };
});

import { ActionProvider, AdapterCtx, MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
// The pages reach these through an `import()` inside a function body: the first
// load is paid here, never inside a case (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { InterfaceListPage } from './InterfaceListPage';
import { ObjectDataPage } from './ObjectDataPage';
import { ChatDockControlProvider, type ChatDockControl } from '../layout/chatDockControl';

const ROW = { id: 'v1', name: 'Spring visit' };
const OBJECT = {
  name: 'crm_visit', label: 'Visit', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } },
};
const LIST = '/apps/crm/page/visits';
const DATA = '/apps/crm/crm_visit/data';
const WAIT = { timeout: 5000 };
const ask = vi.fn(() => false);
const openEntry = vi.fn();
const dock = { expanded: false, fullWindow: false, toggle: vi.fn(), open: vi.fn(), openEntry } as ChatDockControl;

function Address() {
  const { pathname, search } = useLocation();
  return <output data-testid="address">{pathname + search}</output>;
}

async function openPanel(path: string) {
  const dataSource = {
    find: vi.fn(async () => ({ data: [ROW], total: 1 })),
    findOne: vi.fn(async () => ROW),
    getObjectSchema: vi.fn(async () => OBJECT),
    onMutation: () => () => {},
  };
  const metadata = {
    apps: [], objects: [OBJECT], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  const page = { name: 'visits', label: 'Visits', interfaceConfig: { source: OBJECT.name, columns: ['name'] } };
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={dataSource as never}>
        <SchemaRendererProvider dataSource={dataSource as never}>
          <ActionProvider>
            <MemoryRouter initialEntries={[`${path}?recordId=${ROW.id}`]}>
              <Address />
              <ChatDockControlProvider value={dock}>
                <Routes>
                  <Route path="/apps/:appName/page/:pageName" element={<InterfaceListPage page={page} />} />
                  <Route
                    path="/apps/:appName/:objectName/data"
                    element={<ObjectDataPage dataSource={dataSource} objects={[OBJECT]} />}
                  />
                  <Route path="*" element={null} />
                </Routes>
              </ChatDockControlProvider>
            </MemoryRouter>
          </ActionProvider>
        </SchemaRendererProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  await screen.findByTestId('record', undefined, WAIT);
}

const press = (name: string) => fireEvent.click(screen.getByText(name));
/** The panel's bar comes first; the sheet draws a hidden "Close" of its own after it. */
const pressBar = (name: string) => fireEvent.click(screen.getAllByRole('button', { name })[0]);
const address = () => screen.getByTestId('address').textContent;
const record = () => screen.queryByTestId('record');
/** The question waits for the press to end. */
const asked = (times: number) => waitFor(() => expect(ask).toHaveBeenCalledTimes(times));

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  ask.mockReset();
  ask.mockReturnValue(false);
  openEntry.mockReset();
  vi.stubGlobal('confirm', ask);
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe.each([
  ['the object data page', DATA],
  ['an interface list page', LIST],
])('objectstack#48453 — the side panel of %s', (_name, path) => {
  it('✕ asks once about a typed value: Cancel keeps it, OK closes', async () => {
    await openPanel(path);
    press('type');
    pressBar('Close');
    await asked(1);
    expect(ask.mock.calls).toEqual([['Leave the record?']]);
    expect(record()).not.toBeNull();
    expect(address()).toBe(`${path}?recordId=v1`);

    ask.mockReturnValue(true);
    pressBar('Close');
    await waitFor(() => expect(record()).toBeNull());
    expect(ask).toHaveBeenCalledTimes(2);
    expect(address()).toBe(path);
  });

  it('Esc asks too', async () => {
    await openPanel(path);
    press('type');
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await asked(1);
    expect(record()).not.toBeNull();
  });

  it('✕ over a save under way waits, and asks when the server refuses', async () => {
    await openPanel(path);
    press('send');
    pressBar('Close');
    expect(ask).not.toHaveBeenCalled();
    expect(record()).not.toBeNull();
    press('refuse');
    await asked(1);
    expect(record()).not.toBeNull();
  });

  it('✕ after a save that landed closes without a question', async () => {
    await openPanel(path);
    press('send');
    press('accept');
    pressBar('Close');
    await waitFor(() => expect(record()).toBeNull());
    expect(ask).not.toHaveBeenCalled();
    expect(address()).toBe(path);
  });
});

describe('objectstack#48453 — the data page’s panel gives way to the full page', () => {
  it.each(['Open as full page', 'Ask AI'])('%s asks first, and Cancel keeps the panel', async (button) => {
    await openPanel(DATA);
    press('type');
    pressBar(button);
    await asked(1);
    expect(record()).not.toBeNull();
    expect(openEntry).not.toHaveBeenCalled();
    expect(address()).toBe(`${DATA}?recordId=v1`);

    ask.mockReturnValue(true);
    pressBar(button);
    await waitFor(() => expect(address()).toBe('/apps/crm/crm_visit/record/v1'));
    expect(openEntry).toHaveBeenCalledTimes(button === 'Ask AI' ? 1 : 0);
  });
});
