// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#46419 — no record is written from a list while the app is in
 * Design mode.
 *
 * A cell edited there was saved at once, outside the bar's 「Save」 and
 * 「Cancel」. Both lists the running app draws are pinned: an object's own
 * (`ObjectView`) and an interface list page (`InterfaceListPage`). The lists,
 * their grid and the mode's controller are real; the data source is a double.
 * Each case has its control: the same list outside the mode, and after it is
 * left, still saves.
 */

import '@testing-library/jest-dom/vitest';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { Toaster } from 'sonner';
// The source loads these lazily; pay that load at collection, not inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: true,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => ({ save: vi.fn(async () => ({})), get: vi.fn(async () => null) }),
}));

/** What each list was last handed to read and write through; the list itself is the real one. */
const handed = vi.hoisted(() => ({ dataSource: null as any, inContext: null as any }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/plugin-list')>();
  const { useSchemaContext } = await import('@object-ui/react');
  return {
    ...actual,
    ListView: (props: React.ComponentProps<typeof actual.ListView>) => {
      handed.dataSource = props.dataSource;
      handed.inContext = useSchemaContext().dataSource;
      return <actual.ListView {...props} />;
    },
  };
});

import { I18nProvider } from '@object-ui/i18n';
import { ActionProvider, AdapterCtx, MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import type { DataSource } from '@object-ui/types';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { InterfaceListPage } from './InterfaceListPage';
import { ObjectView } from './ObjectView';
import { designModeRecordSource } from './designModeRecords';

const WAIT = { timeout: 5000 };
const SENTENCE = 'Records can’t be changed in Design mode.';
const VISIT = {
  name: 'visit',
  label: 'Visit',
  managedBy: 'platform',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
  listViews: { all: { name: 'all', label: 'All', type: 'grid', columns: ['name', 'status'] } },
};
const ROW = { id: 'v1', name: 'Spring visit', status: 'open' };
const LIST_PAGE = { name: 'visits', label: 'Visits', type: 'list', interfaceConfig: { source: 'visit', columns: ['name', 'status'] } };

const WRITES = ['create', 'update', 'delete', 'bulkUpdate', 'bulkDelete', 'updateRecords', 'batchTransaction'] as const;
let adapter: Record<string, Mock<(...args: any[]) => any>>;

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
  adapter = {
    find: vi.fn(async (object: string) => (object === 'visit' ? { data: [ROW], total: 1 } : { data: [], total: 0 })),
    findOne: vi.fn(async () => ROW),
    getObjectSchema: vi.fn(async () => VISIT),
    onMutation: vi.fn(() => () => {}),
  };
  for (const name of WRITES) adapter[name] = vi.fn(async () => ({ ...ROW }));
  vi.stubGlobal('fetch', vi.fn(async () =>
    new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** The app's shell, reduced to its Design mode: a button enters it, another leaves it. */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      <button type="button" onClick={() => { mode.enter(); }}>Enter the mode</button>
      <button type="button" onClick={mode.cancel}>Leave the mode</button>
      {children}
    </DesignModeProvider>
  );
}

function inApp(path: string, route: string, element: React.ReactNode) {
  const metadata = {
    apps: [], objects: [VISIT], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  render(
    <I18nProvider config={{ defaultLanguage: 'en', detectBrowserLanguage: false }} persistLanguage={false}>
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', positions: ['org_admin'] }} features={{}}>
        <MetadataCtx.Provider value={metadata as never}>
          <AdapterCtx.Provider value={adapter as never}>
            <SchemaRendererProvider dataSource={adapter as never}>
              <ActionProvider>
                <MemoryRouter initialEntries={[path]}>
                  <Shell><Routes><Route path={route} element={element} /></Routes></Shell>
                </MemoryRouter>
              </ActionProvider>
            </SchemaRendererProvider>
          </AdapterCtx.Provider>
        </MetadataCtx.Provider>
      </ExpressionProvider>
      <Toaster />
    </I18nProvider>,
  );
}

const objectList = (view: Record<string, unknown> = {}) => inApp(
  '/apps/crm/visit/view/all',
  '/apps/:appName/:objectName/view/:viewId',
  <ObjectView
    dataSource={adapter as never}
    objects={[{ ...VISIT, listViews: { all: { ...VISIT.listViews.all, ...view } } }]}
    onEdit={() => {}}
  />,
);
const listPage = (config: Record<string, unknown> = {}) => inApp(
  '/apps/crm/page/visits',
  '/apps/:appName/page/:pageName',
  <InterfaceListPage page={{ ...LIST_PAGE, interfaceConfig: { ...LIST_PAGE.interfaceConfig, ...config } }} />,
);

const press = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};
const cell = async () => {
  const text = await screen.findByText('open', undefined, WAIT);
  return text.closest('td') ?? text;
};
async function expectTheCellSaves() {
  fireEvent.doubleClick(await cell());
  const box = await screen.findByDisplayValue('open', undefined, WAIT);
  fireEvent.change(box, { target: { value: 'closed' } });
  fireEvent.keyDown(box, { key: 'Enter' });
  await waitFor(() => expect(adapter.update.mock.calls[0]?.slice(0, 3)).toEqual(['visit', 'v1', { status: 'closed' }]), WAIT);
}
const expectNothingWritten = () => {
  for (const name of WRITES) expect(adapter[name], name).not.toHaveBeenCalled();
};

describe.each([['an object\'s list', objectList], ['an interface list page', listPage]] as const)('%s', (_name, draw) => {
  it('opens no cell in Design mode, and says why', async () => {
    draw();
    await cell();
    await press('Enter the mode');
    fireEvent.doubleClick(await cell());
    expect(await screen.findByText(SENTENCE, undefined, WAIT)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('open')).toBeNull();
    expectNothingWritten();
  });

  it('saves a cell outside Design mode', async () => {
    draw();
    await expectTheCellSaves();
  });

  it('saves a cell again once Design mode is left', async () => {
    draw();
    await cell();
    await press('Enter the mode');
    await press('Leave the mode');
    await expectTheCellSaves();
  });

  // A dragged card is written through the source the list is handed, a moved
  // Gantt bar and a timesheet's cell through the renderer context's.
  it.each(['dataSource', 'inContext'] as const)('its views\' data source (%s) refuses a write in Design mode, and is its own outside it', async (door) => {
    draw();
    await cell();
    expect(handed[door]).toBe(adapter);
    await press('Enter the mode');
    await cell();
    await expect(handed[door].update('visit', 'v1', {})).rejects.toMatchObject({ userMessage: SENTENCE });
    expectNothingWritten();
    await press('Leave the mode');
    expect(handed[door]).toBe(adapter);
  });

  it('names the view, not the mode, where the view turned editing off', async () => {
    draw({ userActions: { editInline: false } });
    await cell();
    await press('Enter the mode');
    fireEvent.doubleClick(await cell());
    expect(await screen.findByText(/turned off for this view/, undefined, WAIT)).toBeInTheDocument();
  });
});

describe('deleting a row of an object\'s list', () => {
  /** Delete in the row's menu, confirmed. */
  async function deleteTheRow() {
    fireEvent.contextMenu(await cell());
    fireEvent.click(await screen.findByRole('menuitem', { name: /delete/i }, WAIT));
    const dialog = await screen.findByRole('alertdialog', undefined, WAIT);
    await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: /delete/i })); });
  }

  it('deletes nothing in Design mode, and says why', async () => {
    objectList();
    await cell();
    await press('Enter the mode');
    await deleteTheRow();
    expect(await screen.findByText(SENTENCE, undefined, WAIT)).toBeInTheDocument();
    expectNothingWritten();
  });

  it('deletes the record outside it', async () => {
    objectList();
    await deleteTheRow();
    await waitFor(() => expect(adapter.delete.mock.calls[0]?.slice(0, 2)).toEqual(['visit', 'v1']), WAIT);
  });
});

describe('the data source a list is handed', () => {
  it('is the page\'s own outside Design mode', () => {
    expect(designModeRecordSource(adapter as unknown as DataSource, null)).toBe(adapter);
  });

  it('reads the same records in Design mode and refuses a write with the sentence', async () => {
    const held = designModeRecordSource(adapter as unknown as DataSource, SENTENCE);
    await expect(held.find('visit', {})).resolves.toEqual({ data: [ROW], total: 1 });
    await expect(held.update('visit', 'v1', {})).rejects.toMatchObject({ userMessage: SENTENCE });
    await expect(held.delete('visit', 'v1')).rejects.toMatchObject({ userMessage: SENTENCE });
    expect(held.bulkUpdate).toBeUndefined();
    expectNothingWritten();
    // One identity, or every render would read the list again.
    expect(designModeRecordSource(adapter as unknown as DataSource, SENTENCE)).toBe(held);
  });
});
