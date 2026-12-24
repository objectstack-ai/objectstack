/**
 * objectstack#44724 — the record address an interface list page opens names the
 * app of its route, under the basename the console is served at.
 *
 * The page took the app from the second segment of `window.location.pathname`,
 * which under `/_console` is the word `apps`; and its new-tab address was the
 * bare router path, outside the console. The grid's record link was no anchor,
 * so a Ctrl or middle click on it never reached a new tab at all. Rendered
 * through the real page, `ListView`, grid and gallery, under a real browser
 * router whose basename is on the window's own address. The oracle for the new
 * tab is react-router's `Link`.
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
import '@object-ui/plugin-list';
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

type Mode = 'page' | 'drawer' | 'none';

function mount(basename: string, recordAction: Mode, path = PAGE, face: 'grid' | 'gallery' = 'grid') {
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
    interfaceConfig: {
      source: OBJECT,
      columns: ['name', 'status'],
      recordAction,
      appearance: { allowedVisualizations: [face] },
    },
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

const WAIT = { timeout: 5000 };
const nameLink = () => screen.findByTestId('primary-field-link', undefined, WAIT);
/** A gallery card hands the page its click event, the grid's row does not. */
const card = async () => (await screen.findByText(ROW.name, undefined, WAIT)).closest('[role="listitem"]') as HTMLElement;

const NEW_TAB_CLICKS = [
  ['page', 'Ctrl', { ctrlKey: true }],
  ['page', 'Cmd', { metaKey: true }],
  ['page', 'middle', { button: 1 }],
  ['drawer', 'Ctrl', { ctrlKey: true }],
  ['drawer', 'Cmd', { metaKey: true }],
  ['drawer', 'middle', { button: 1 }],
] as const;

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
  it('page mode: a click opens the record in the same app', async () => {
    mount(basename, 'page');
    fireEvent.click(await nameLink());
    await waitFor(() => expect(location()).toBe(RECORD));
    expect(window.location.pathname).toBe(`${basename}${RECORD}`);
    expect(open).not.toHaveBeenCalled();
  });

  it('drawer mode: a click stays on the page and names the record', async () => {
    mount(basename, 'drawer');
    fireEvent.click(await nameLink());
    await waitFor(() => expect(location()).toBe(`${PAGE}?recordId=v%2F1`));
    expect(open).not.toHaveBeenCalled();
  });

  it.each(NEW_TAB_CLICKS)('%s mode, grid: a %s click is left to the browser on an anchor with the same address', async (mode, _key, init) => {
    mount(basename, mode);
    const link = await nameLink();
    expect(link.getAttribute('href')).toBe(`${basename}${RECORD}`);
    expect(link.getAttribute('href')).toBe(screen.getByTestId('oracle').getAttribute('href'));
    // Read last, where the browser would act on the click; then stop it.
    let prevented: boolean | undefined;
    const last = (e: Event) => { prevented = e.defaultPrevented; e.preventDefault(); };
    window.addEventListener('click', last);
    fireEvent.click(link, init);
    window.removeEventListener('click', last);
    expect(prevented).toBe(false);
    expect(location()).toBe(PAGE);
    expect(open).not.toHaveBeenCalled();
  });

  it.each(NEW_TAB_CLICKS)('%s mode, gallery: a %s click opens the same address in a new tab', async (mode, _key, init) => {
    mount(basename, mode, PAGE, 'gallery');
    fireEvent.click(await card(), init);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.mock.calls[0]!.slice(0, 2)).toEqual([`${basename}${RECORD}`, '_blank']);
    expect(location()).toBe(PAGE);
  });
});

it('objectstack#44724 — CONTROL: a page whose records open nothing draws no record address', async () => {
  mount('/_console', 'none');
  const name = await screen.findByText(ROW.name, undefined, WAIT);
  expect(name.closest('a')).toBeNull();
});

it('objectstack#44724 — Studio’s preview, outside an app route, opens the app of the edited package', async () => {
  mount('/_console', 'page', `/studio/${APP}/page/visits`);
  fireEvent.click(await nameLink());
  await waitFor(() => expect(location()).toBe(RECORD));
});
