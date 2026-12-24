/**
 * objectstack#44724 — the record address an interface list page opens names the
 * app of its route, under the basename the console is served at.
 *
 * The page took the app from the second segment of `window.location.pathname`,
 * which under `/_console` is the word `apps`; and its new-tab address was the
 * bare router path, outside the console. Rendered through the real page, the
 * real `ListView` and grid, under a real browser router whose basename is on
 * the window's own address. The oracle for the new tab is react-router's `Link`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react';
import { BrowserRouter, Link, Routes, Route, useLocation } from 'react-router-dom';

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

// What the record drawer draws is not under test here.
vi.mock('./RecordDetailView.js', () => ({ RecordDetailView: () => null }));

import { ActionProvider, AdapterCtx, MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import { InterfaceListPage } from './InterfaceListPage';

const APP = 'com.example.crm';
const OBJECT = 'crm_visit';
const ROW = { id: 'v/1', name: 'Spring visit', status: 'open' };
const RECORD = `/apps/${APP}/${OBJECT}/record/v%2F1`;
const PAGE = `/apps/${APP}/page/visits`;
const OBJECT_DEF = {
  name: OBJECT,
  label: 'Visit',
  managedBy: 'platform',
  nameField: 'name',
  fields: { name: { type: 'text', label: 'Name' }, status: { type: 'text', label: 'Status' } },
};

function LocationProbe() {
  const { pathname, search } = useLocation();
  return <div data-testid="location">{pathname + search}</div>;
}
const location = () => screen.getByTestId('location').textContent;

function mount(basename: string, recordAction: 'page' | 'drawer', path = PAGE) {
  window.history.replaceState(null, '', `${basename}${path}`);
  const dataSource = {
    find: vi.fn(async () => ({ data: [ROW], total: 1 })),
    findOne: vi.fn(async () => ROW),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => OBJECT_DEF),
    onMutation: () => () => {},
  };
  const metadata = {
    apps: [
      { name: 'other', _packageId: 'com.example.other', active: true },
      { name: 'crm', _packageId: APP, active: true },
    ],
    objects: [OBJECT_DEF], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  const page = {
    name: 'visits',
    label: 'Visits',
    // A grid editable in place selects a cell on a click; the row click under
    // test is the read-only grid's.
    interfaceConfig: { source: OBJECT, columns: ['name', 'status'], recordAction, userActions: { editInline: false } },
  };
  const listPage = <InterfaceListPage page={page} />;
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={dataSource as never}>
        <SchemaRendererProvider dataSource={dataSource as never}>
          <ActionProvider>
            <BrowserRouter basename={basename || undefined}>
              <LocationProbe />
              <Link to={RECORD} data-testid="oracle">oracle</Link>
              <Routes>
                <Route path="/apps/:appName/page/:pageName" element={listPage} />
                <Route path="/studio/:packageId/*" element={listPage} />
                <Route path="*" element={null} />
              </Routes>
            </BrowserRouter>
          </ActionProvider>
        </SchemaRendererProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
}

const rowCell = () => screen.findByText(ROW.status, undefined, { timeout: 5000 });

let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  open = vi.spyOn(window, 'open').mockReturnValue(null);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe.each([['/_console'], ['']])('objectstack#44724 — record address, console served at "%s"', (basename) => {
  it('page mode: a row click opens the record in the same app', async () => {
    mount(basename, 'page');
    fireEvent.click(await rowCell());
    await waitFor(() => expect(location()).toBe(RECORD));
    expect(window.location.pathname).toBe(`${basename}${RECORD}`);
    expect(open).not.toHaveBeenCalled();
  });

  it('drawer mode: a row click stays on the page and names the record', async () => {
    mount(basename, 'drawer');
    fireEvent.click(await rowCell());
    await waitFor(() => expect(location()).toBe(`${PAGE}?recordId=v%2F1`));
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    ['page', 'Ctrl', { ctrlKey: true }],
    ['page', 'Cmd', { metaKey: true }],
    ['page', 'middle', { button: 1 }],
    ['drawer', 'Ctrl', { ctrlKey: true }],
    ['drawer', 'Cmd', { metaKey: true }],
    ['drawer', 'middle', { button: 1 }],
  ] as const)('%s mode: a %s click opens the same address in a new tab, basename included', async (mode, _key, init) => {
    mount(basename, mode);
    fireEvent.click(await rowCell(), init);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]!.slice(0, 2)).toEqual([`${basename}${RECORD}`, '_blank']);
    expect(screen.getByTestId('oracle').getAttribute('href')).toBe(`${basename}${RECORD}`);
    expect(location()).toBe(PAGE);
  });
});

it('objectstack#44724 — Studio’s preview, outside an app route, opens the app of the edited package', async () => {
  mount('/_console', 'page', `/studio/${APP}/page/visits`);
  fireEvent.click(await rowCell());
  await waitFor(() => expect(location()).toBe(RECORD));
});
