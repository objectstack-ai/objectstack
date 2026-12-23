/**
 * objectstack#43732 — an interface list page's "Add record" opens the create
 * form of the page's object, and Edit in its record drawer opens the record
 * for editing. Before, the page passed the list no `onAddRecord` and the
 * drawer an empty `onEdit`: two drawn buttons whose click did nothing. The
 * object data page's drawer passed the same empty `onEdit`.
 *
 * Both open the console's one record form through the record-form URL contract
 * (`?form=` + `formObject`, or an `editMode: 'page'` object's own route), so
 * what a click does is read off the router. Rendered through the real pages,
 * the real `ListView` and the real `RecordDetailView`; the caller's grants are
 * the one thing the permission double moves.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

const { granted } = vi.hoisted(() => ({ granted: { create: true, update: true } }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const allowed = (action: string) =>
    action === 'create' ? granted.create : action === 'update' || action === 'edit' ? granted.update : true;
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: (_object: string, action: string) => ({ allowed: allowed(action) }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: true,
    hasCapabilities: () => true,
    can: (_object: string, action: string) => allowed(action),
    cannot: (_object: string, action: string) => !allowed(action),
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada', image: null }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  // The wire is the global `fetch` this file stubs.
  createAuthenticatedFetch: () => (input: RequestInfo | URL, init?: RequestInit) => fetch(input, init),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRecordPresence: () => [],
  PresenceAvatars: () => null,
}));

import { ActionProvider, AdapterCtx, MetadataCtx, SchemaRendererProvider } from '@object-ui/react';
import '@object-ui/components';
import '@object-ui/plugin-grid';
import '@object-ui/plugin-detail';
// The two pages reach these through an `import()` inside a function body: the
// first load is paid here, at collection, never inside a case
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';
import { InterfaceListPage } from './InterfaceListPage';
import { ObjectDataPage } from './ObjectDataPage';

const APP = 'crm';
const OBJECT = 'crm_visit';
const ROW = { id: 'v1', name: 'Spring visit', status: 'open' };
const FIELDS = {
  name: { type: 'text', label: 'Name' },
  status: { type: 'text', label: 'Status' },
};

function objectDef(extra: Record<string, unknown> = {}) {
  return { name: OBJECT, label: 'Visit', managedBy: 'platform', nameField: 'name', fields: FIELDS, ...extra };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function mount(
  address: string,
  opts: { object?: Record<string, unknown>; config?: Record<string, unknown>; rows?: unknown[] } = {},
) {
  const object = objectDef(opts.object);
  const rows = opts.rows ?? [ROW];
  const dataSource = {
    find: vi.fn(async () => ({ data: rows, total: rows.length })),
    findOne: vi.fn(async () => ROW),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    getObjectSchema: vi.fn(async () => object),
    onMutation: () => () => {},
  };
  const metadata = {
    apps: [], objects: [object], dashboards: [], reports: [], pages: [],
    loading: false, error: null,
    refresh: async () => {}, invalidate: () => {}, ensureType: async () => [],
    getItem: async () => null, getItemsByType: () => [], getTypeStatus: () => 'ready',
  };
  const page = {
    name: 'visits',
    label: 'Visits',
    interfaceConfig: { source: OBJECT, columns: ['name', 'status'], ...opts.config },
  };
  const listPage = <InterfaceListPage page={page} />;
  render(
    <MetadataCtx.Provider value={metadata as never}>
      <AdapterCtx.Provider value={dataSource as never}>
        <SchemaRendererProvider dataSource={dataSource as never}>
          <ActionProvider>
            <MemoryRouter initialEntries={[address]}>
              <LocationProbe />
              <Routes>
                <Route path="/apps/:appName/page/:pageName" element={listPage} />
                <Route
                  path="/apps/:appName/:objectName/data"
                  element={<ObjectDataPage dataSource={dataSource} objects={[object]} />}
                />
                {/* Studio's page preview: the same component, no app route. */}
                <Route path="/studio/*" element={listPage} />
                <Route path="*" element={null} />
              </Routes>
            </MemoryRouter>
          </ActionProvider>
        </SchemaRendererProvider>
      </AdapterCtx.Provider>
    </MetadataCtx.Provider>,
  );
  return dataSource;
}

const PAGE = `/apps/${APP}/page/visits`;
const ADD = { addRecord: { enabled: true } };
const WAIT = { timeout: 5000 };

const location = () => new URL(screen.getByTestId('location').textContent ?? '', 'http://x');
const addButton = () => screen.queryByTestId('add-record-button');
const listDrawn = () => screen.findByTestId('condition-add-filter', undefined, WAIT);
/** The open drawer, once its record's header is up (its toolbar holds Edit when offered). */
async function drawerHeader(): Promise<HTMLElement> {
  const drawer = await screen.findByRole('dialog', undefined, WAIT);
  return within(drawer).findByRole('toolbar', undefined, WAIT);
}
const editIn = (header: HTMLElement) => within(header).queryByRole('button', { name: 'Edit' });

beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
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
  granted.create = true;
  granted.update = true;
});

describe('objectstack#43732 — "Add record" on an interface list page', () => {
  it('opens the create form of the page’s object, over the page', async () => {
    mount(PAGE, { config: ADD });
    await listDrawn();
    fireEvent.click(await screen.findByTestId('add-record-button', undefined, WAIT));
    await waitFor(() => expect(location().searchParams.get('form')).toBe('new'));
    expect(location().searchParams.get('formObject')).toBe(OBJECT);
    expect(location().pathname).toBe(PAGE);
  });

  it('an `editMode: \'page\'` object opens its full-page create route', async () => {
    mount(PAGE, { config: ADD, object: { editMode: 'page' } });
    fireEvent.click(await screen.findByTestId('add-record-button', undefined, WAIT));
    await waitFor(() => expect(location().pathname).toBe(`/apps/${APP}/${OBJECT}/new`));
    expect(location().search).toBe('');
  });

  it('a reader with no create right sees no button', async () => {
    granted.create = false;
    mount(PAGE, { config: ADD });
    await listDrawn();
    expect(addButton()).toBeNull();
  });

  it.each([
    ['hides', { visibleWhen: false }],
    ['greys', { disabledWhen: 'true' }],
  ])('a create the object %s for everyone draws no button', async (_how, create) => {
    mount(PAGE, { config: ADD, object: { userActions: { create } } });
    await listDrawn();
    expect(addButton()).toBeNull();
  });

  it('a page that never switched it on offers no create, on an empty list either', async () => {
    mount(PAGE, { rows: [] });
    await screen.findByTestId('empty-state', undefined, WAIT);
    expect(addButton()).toBeNull();
    expect(screen.queryByTestId('empty-state-add-record')).toBeNull();
  });

  // Studio's page preview is this component outside an app route: no form to
  // open, and the drawn button is what shows the author the switch.
  it('Studio’s preview draws the button; a click opens nothing', async () => {
    mount('/studio/pkg/page/visits', { config: ADD });
    const button = await screen.findByTestId('add-record-button', undefined, WAIT);
    const row = await screen.findByText(ROW.name, undefined, WAIT);
    expect(row.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    fireEvent.click(button);
    expect(location().pathname + location().search).toBe('/studio/pkg/page/visits');
  });

  it('Studio’s preview draws it where the position says: under the list for `bottom`', async () => {
    mount('/studio/pkg/page/visits', { config: { addRecord: { enabled: true, position: 'bottom' } } });
    const button = await screen.findByTestId('add-record-button', undefined, WAIT);
    const row = await screen.findByText(ROW.name, undefined, WAIT);
    expect(row.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(button);
    expect(location().pathname + location().search).toBe('/studio/pkg/page/visits');
  });

  it('Studio’s preview draws none while the switch is off', async () => {
    mount('/studio/pkg/page/visits');
    await listDrawn();
    expect(addButton()).toBeNull();
  });
});

describe.each([
  ['an interface list page', PAGE],
  ['the object data page', `/apps/${APP}/${OBJECT}/data`],
])('objectstack#43732 — Edit in the record drawer of %s', (_name, path) => {
  it('opens the record’s edit form over the open drawer', async () => {
    mount(`${path}?recordId=${ROW.id}`);
    fireEvent.click(await within(await drawerHeader()).findByRole('button', { name: 'Edit' }, WAIT));
    await waitFor(() => expect(location().searchParams.get('form')).toBe(ROW.id));
    expect(location().searchParams.get('formObject')).toBe(OBJECT);
    expect(location().searchParams.get('recordId')).toBe(ROW.id);
    expect(location().pathname).toBe(path);
  });

  it('an `editMode: \'page\'` object opens its full-page edit route', async () => {
    mount(`${path}?recordId=${ROW.id}`, { object: { editMode: 'page' } });
    fireEvent.click(await within(await drawerHeader()).findByRole('button', { name: 'Edit' }, WAIT));
    await waitFor(() => expect(location().pathname).toBe(`/apps/${APP}/${OBJECT}/record/${ROW.id}/edit`));
  });

  it('a reader with no edit right sees no Edit', async () => {
    granted.update = false;
    mount(`${path}?recordId=${ROW.id}`);
    expect(editIn(await drawerHeader())).toBeNull();
  });
});

// objectstack#43890 — Studio's preview mounts no record form.
describe('the record drawer in Studio’s preview of a list page', () => {
  it('offers no Edit, and still shows the record', async () => {
    mount(`/studio/pkg/page/visits?recordId=${ROW.id}`);
    const header = await drawerHeader();
    expect(within(await screen.findByRole('dialog')).getAllByText(ROW.name).length).toBeGreaterThan(0);
    expect(editIn(header)).toBeNull();
  });
});
