// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#29635 — the reader's own views (My views) in the list's view
 * switcher, on the `sys_personal_view` rows the server step landed.
 *
 * Everything here is the real chain: the real `ObjectView`, its real title
 * switcher, the real plugin `ObjectView` and `ListView`. The data source is a
 * recording double, and the owner's delete door is the page's `fetch`.
 *
 * WHAT IS PINNED.
 *  - The My views section lists the reader's own rows of this object, read
 *    through the data API filtered by object and owner, and no one else's.
 *  - Save as my view (since objectstack#35553 the dropdown's 「Add view」
 *    card, personal by default) creates a row whose `config` is a spec
 *    `ListView` for this object carrying the list on screen, and opens it:
 *    its body reaches the list's query.
 *  - Rename goes through the data API's update; Delete through the owner's
 *    door, `DELETE /api/v1/personal-views/:id`, never the data API's delete.
 *  - 📌 on a personal row is the reader's default: it writes the per-object
 *    pin, and the next open of the bare address opens that view.
 *  - A pin naming a personal view that has since been deleted opens the
 *    default view, with no error.
 *  - The read never delays a plain open: with no pin and no addressed view
 *    the list paints while the read is still out. It waits only for a pinned
 *    view it does not hold yet.
 *  - A refused read (no grant on the object) draws neither the section nor
 *    「Add view」, and the list is unaffected.
 *  - objectstack#30034 — a personal view opened by its address is not seeded
 *    from, and its address bar never carries, the default view's stored list
 *    state, whichever of the two reads (the reader's own views, the list
 *    preferences) lands first; a link's own `uf_*` params still open it.
 */

import * as React from 'react';
// The view config panel this file mounts reaches `import('@objectstack/lint')`
// inside a function body; paid here, at collection, rather than inside the
// first case's clocked window (check:test-source-alias).
import '@objectstack/lint';
// The page's other dynamic imports, paid here for the same reason.
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
// `ObjectView` reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import { render, cleanup, screen, waitFor, within, fireEvent } from '@testing-library/react';
import {
  MemoryRouter,
  Routes,
  Route,
  unstable_HistoryRouter as HistoryRouter,
  UNSAFE_createMemoryHistory as createMemoryHistory,
} from 'react-router-dom';
import { createI18n, I18nProvider } from '@object-ui/i18n';
import { ListViewSchema } from '@objectstack/spec/ui';

/**
 * The reader's grants. Unloaded (every action allowed) unless a case loads
 * them; `denied` lists the `object:action` pairs a loaded set refuses.
 */
const grants = vi.hoisted(() => ({ isLoaded: false, denied: new Set<string>() }));

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities — `ListView` names `perms` in its fetch dependencies.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    get isLoaded() { return grants.isLoaded; },
    hasCapabilities: () => true,
    can: (object: string, action: string) => !grants.denied.has(`${object}:${action}`),
    cannot: (object: string, action: string) => grants.denied.has(`${object}:${action}`),
  };
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Sales Rep' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  // A plain member: nothing here is an administrator's.
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

// objectstack#30073 — a refused save is told through the toast.
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

import { ObjectView } from './ObjectView';
import { listDraftScope, patchListDraft, readListDraft, resetListDraftStoreForTests, type ListDraftPatch } from './listDraftStore';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { applyListStateParams } from './userFilterUrlState';
import { toast } from 'sonner';

/** Every request the page sends through `fetch`: the owner's door among them. */
const fetchCalls: Array<{ url: string; method: string }> = [];
vi.stubGlobal('fetch', vi.fn(async (input: unknown, init?: { method?: string }) => {
  fetchCalls.push({ url: String(input), method: (init?.method ?? 'GET').toUpperCase() });
  if (/\/api\/v1\/personal-views\//.test(String(input))) {
    return new Response(JSON.stringify({ success: true, data: { id: 'x', deleted: true } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
}));

const LEAD = {
  name: 'crm_lead',
  label: 'Lead',
  pluralLabel: 'Leads',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    status: { type: 'text', label: 'Status' },
    city: { type: 'text', label: 'City' },
  },
  listViews: {
    v1: { name: 'v1', label: 'View 1', type: 'grid', columns: ['name', 'status', 'city'] },
    v2: { name: 'v2', label: 'View 2', type: 'grid', columns: ['name'] },
  },
};

const ROWS = [{ id: 'lead_1', name: 'Ada', status: 'open', city: 'Paris' }];

/** A stored personal view body, as the server keeps it. */
const body = (extra: Record<string, unknown> = {}) => ({
  type: 'grid',
  columns: ['name', 'city'],
  data: { provider: 'object', object: 'crm_lead' },
  ...extra,
});

const OWN = { id: 'pv_mine', user_id: 'u1', object_name: 'crm_lead', label: 'Paris leads', config: body({ filter: [{ field: 'city', operator: 'equals', value: 'Paris' }] }) };
/** Another member's row (what a platform administrator's wildcard would read). */
const FOREIGN = { id: 'pv_theirs', user_id: 'u2', object_name: 'crm_lead', label: 'Not mine', config: body() };
/** The reader's own row of another object. */
const OTHER_OBJECT = { id: 'pv_other', user_id: 'u1', object_name: 'crm_account', label: 'Accounts of mine', config: body({ data: { provider: 'object', object: 'crm_account' } }) };

type Find = (resource: string, params?: any) => Promise<any>;

function mountLeads(
  entry: string,
  { personalRows = [OWN, FOREIGN, OTHER_OBJECT], personalFind }: { personalRows?: unknown[]; personalFind?: Find } = {},
) {
  const objects = [LEAD];
  const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
  // The double stores what the page writes, so a read after a write answers it.
  const stored = personalRows.map((r) => ({ ...(r as Record<string, any>) }));
  const dataSource = {
    find: vi.fn(async (resource: string, params?: any) => {
      if (resource === 'sys_personal_view') {
        if (personalFind) return personalFind(resource, params);
        return { data: stored, total: stored.length };
      }
      return { data: ROWS, total: ROWS.length };
    }),
    findOne: vi.fn(async () => null),
    getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
    create: vi.fn(async (resource: string, data: Record<string, any>) => {
      const row = { id: 'pv_new', ...data };
      if (resource === 'sys_personal_view') stored.push(row);
      return row;
    }),
    update: vi.fn(async (resource: string, id: string, patch: Record<string, any>) => {
      const row = resource === 'sys_personal_view' ? stored.find((r) => r.id === id) : undefined;
      if (row) Object.assign(row, patch);
      return row ?? {};
    }),
    delete: vi.fn(async () => ({})),
  };
  const view = render(
    <I18nProvider instance={i18n}>
      <ExpressionProvider user={{ id: 'u1', name: 'Sales Rep' }}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={<ObjectView dataSource={dataSource as never} objects={objects} onEdit={() => {}} />}
            />
            <Route
              path="/apps/:appName/:objectName"
              element={<ObjectView dataSource={dataSource as never} objects={objects} onEdit={() => {}} />}
            />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>
    </I18nProvider>,
  );
  return { ...view, dataSource };
}

/** The list's toolbar has drawn: its Filter control is on screen. */
const listToolbar = () =>
  waitFor(() => expect(screen.getByTestId('condition-add-filter')).toBeInTheDocument(), { timeout: 5000 });

/** The reader's pinned view of `crm_lead`, as the workspace preference keeps it. */
const PIN_KEY = 'os:pref:list.view.pinned@object:crm_lead';

const switcher = () => screen.getByTestId('list-view-switcher');
const openSwitcher = () => {
  fireEvent.click(switcher());
  return screen.getByTestId('list-view-switcher-menu');
};
/**
 * Save the list on screen as one of the reader's own views: the dropdown's
 * 「Add view」 turns into the in-place create card (objectstack#35553, which
 * folded Save as my view into it), personal by default.
 */
const saveAsMyView = async (menu: HTMLElement, name: string) => {
  await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-new')).toBeInTheDocument());
  fireEvent.click(within(menu).getByTestId('list-view-switcher-new'));
  const card = await screen.findByTestId('create-view-card');
  fireEvent.change(within(card).getByTestId('create-view-card-name'), { target: { value: name } });
  return card;
};
const sectionRowIds = (testId: string) =>
  Array.from(screen.getByTestId(testId).querySelectorAll('[data-testid^="view-switcher-row-"]')).map((el) =>
    el.getAttribute('data-testid')!.replace('view-switcher-row-', ''));

/** The `crm_lead` reads the list sent, in order (the footer's `$top: 0` count read is not one). */
const leadReads = (dataSource: ReturnType<typeof mountLeads>['dataSource']) =>
  dataSource.find.mock.calls
    .filter(([resource, params]) => resource === 'crm_lead' && params?.$top !== 0)
    .map(([, params]) => params);

beforeEach(() => {
  grants.isLoaded = false;
  grants.denied.clear();
  localStorage.clear();
  resetListDraftStoreForTests();
  fetchCalls.length = 0;
  vi.mocked(toast.error).mockClear();
  Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });
});

afterEach(() => {
  cleanup();
});

describe('objectstack#29635 — My views in the list view switcher', () => {
  it('lists the reader\'s own rows of this object, read through the data API by object and owner, and no one else\'s', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();

    const reads = dataSource.find.mock.calls.filter(([resource]) => resource === 'sys_personal_view');
    expect(reads.length).toBeGreaterThan(0);
    expect(reads[0][1]).toMatchObject({ $filter: { object_name: 'crm_lead', user_id: 'u1' } });

    const menu = openSwitcher();
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    expect(sectionRowIds('list-view-switcher-mine')).toEqual(['pv_mine']);
    expect(within(menu).getByTestId('list-view-switcher-mine')).toHaveTextContent('My views');
    expect(within(menu).getByTestId('list-view-switcher-mine')).toHaveTextContent('Paris leads');
    // The object's own views stay in All views, and nobody else's row is anywhere.
    expect(sectionRowIds('list-view-switcher-all')).toEqual(['v1', 'v2']);
    expect(within(menu).queryByTestId('view-switcher-row-pv_theirs')).toBeNull();
    expect(within(menu).queryByTestId('view-switcher-row-pv_other')).toBeNull();
  });

  it('opening a personal view runs its stored filter in the list\'s query', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine');
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
    await waitFor(() => expect(JSON.stringify(leadReads(dataSource).at(-1))).toContain('Paris'));
  });

  it('Save as my view stores the list on screen as a ListView for this object, and opens it', async () => {
    const sort = encodeURIComponent(JSON.stringify([{ field: 'status', order: 'desc' }]));
    const { dataSource } = mountLeads(`/apps/crm/crm_lead/view/v1?uf__sort=${sort}`);
    await listToolbar();

    const card = await saveAsMyView(openSwitcher(), '  Hot leads  ');
    // The list holds a sort its view does not: the card offers to keep it, on.
    expect(within(card).getByTestId('create-view-card-include-current')).toBeChecked();
    const readsBefore = leadReads(dataSource).length;
    fireEvent.click(within(card).getByTestId('create-view-card-submit'));

    await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
    const [resource, row] = dataSource.create.mock.calls[0];
    expect(resource).toBe('sys_personal_view');
    expect(row).toMatchObject({ user_id: 'u1', object_name: 'crm_lead', label: 'Hot leads' });
    // The body the server validates: a ListView bound to this object, carrying the list's sort.
    expect(ListViewSchema.safeParse(row.config).success).toBe(true);
    expect(row.config.data).toEqual({ provider: 'object', object: 'crm_lead' });
    expect(row.config.sort).toEqual([{ field: 'status', order: 'desc' }]);
    expect(row.config.columns).toEqual(['name', 'status', 'city']);

    // It opens at once, on an address that carries no list state of its own,
    // so the sort the list then reads by is the stored body's.
    await waitFor(() => expect(switcher()).toHaveTextContent('Hot leads'));
    await waitFor(() => expect(screen.queryByTestId('create-view-card')).toBeNull());
    await waitFor(() => expect(leadReads(dataSource).length).toBeGreaterThan(readsBefore));
    expect(leadReads(dataSource).at(-1).$orderby).toEqual([{ field: 'status', order: 'desc' }]);
  });

  it('Rename goes through the data API\'s update, Delete through the owner\'s door — never the data API\'s delete', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();

    let menu = openSwitcher();
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    const mineRow = () => within(screen.getByTestId('list-view-switcher-mine')).getByTestId('view-switcher-row-pv_mine');
    fireEvent.click(within(mineRow()).getByTestId('view-switcher-rename'));
    const dialog = await screen.findByTestId('personal-view-name-dialog');
    expect(within(dialog).getByTestId('personal-view-name-input')).toHaveValue('Paris leads');
    fireEvent.change(within(dialog).getByTestId('personal-view-name-input'), { target: { value: 'Paris only' } });
    fireEvent.click(within(dialog).getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledWith('sys_personal_view', 'pv_mine', { label: 'Paris only' }));

    menu = openSwitcher();
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toHaveTextContent('Paris only'));
    fireEvent.click(within(mineRow()).getByTestId('view-switcher-delete'));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }));

    await waitFor(() => expect(fetchCalls.filter((c) => c.method === 'DELETE')).toEqual([
      { url: '/api/v1/personal-views/pv_mine', method: 'DELETE' },
    ]));
    expect(dataSource.delete).not.toHaveBeenCalled();
  });

  it('Options names the open personal view and renames it in place through the data API\'s update (objectstack#35551)', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine');
    await listToolbar();
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    const name = await screen.findByTestId('options-view-name-input');
    expect(name).toHaveValue('Paris leads');
    fireEvent.change(name, { target: { value: 'Paris only' } });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 3)).toEqual(['sys_personal_view', 'pv_mine', { label: 'Paris only' }]);
  });

  it('CONTROL: on a package view a reader who is no admin sees its name, not a rename', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    await screen.findByTestId('view-settings-content');
    expect(screen.queryByTestId('options-view-name-input')).toBeNull();
  });

  it('📌 on a personal row is the reader\'s default: it writes the pin, and the next open of the bare address opens it', async () => {
    const first = mountLeads('/apps/crm/crm_lead');
    await listToolbar();
    expect(switcher()).toHaveTextContent('View 1');

    const menu = openSwitcher();
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    const row = within(screen.getByTestId('list-view-switcher-mine')).getByTestId('view-switcher-row-pv_mine');
    fireEvent.click(within(row).getByTestId('view-switcher-pin'));
    expect(JSON.parse(localStorage.getItem(PIN_KEY)!)).toEqual({ view: 'pv_mine', v: 1 });
    first.unmount();

    mountLeads('/apps/crm/crm_lead');
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
  });

  it('a pinned personal view that has since been deleted opens the default view, with no error', async () => {
    localStorage.setItem(PIN_KEY, JSON.stringify({ view: 'pv_gone', v: 1 }));
    mountLeads('/apps/crm/crm_lead', { personalRows: [OWN] });
    await listToolbar();
    expect(switcher()).toHaveTextContent('View 1');
    expect(screen.queryByTestId('view-refused')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('the read never holds a plain open: with nothing pinned, a read still out leaves the default view painted', async () => {
    mountLeads('/apps/crm/crm_lead', { personalFind: () => new Promise(() => {}) });
    await listToolbar();
    expect(switcher()).toHaveTextContent('View 1');
  });

  it('a pinned view the list does not hold yet waits for the read, then opens', async () => {
    localStorage.setItem(PIN_KEY, JSON.stringify({ view: 'pv_mine', v: 1 }));
    let land: (value: unknown) => void = () => {};
    const { dataSource } = mountLeads('/apps/crm/crm_lead', {
      personalFind: () => new Promise((resolve) => { land = resolve; }),
    });
    await waitFor(() => expect(dataSource.find.mock.calls.some(([r]) => r === 'sys_personal_view')).toBe(true));
    // No list of the default view is drawn or read while the pin may name a personal view.
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByTestId('condition-add-filter')).toBeNull();
    expect(leadReads(dataSource)).toHaveLength(0);

    land({ data: [OWN] });
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
  });

  it('a refused read draws neither My views nor Save as my view, and the list is unaffected', async () => {
    mountLeads('/apps/crm/crm_lead/view/v1', {
      personalFind: async () => { throw Object.assign(new Error('Permission denied'), { status: 403 }); },
    });
    await listToolbar();
    const menu = openSwitcher();
    await new Promise((r) => setTimeout(r, 0));
    expect(within(menu).queryByTestId('list-view-switcher-mine')).toBeNull();
    expect(within(menu).queryByTestId('list-view-switcher-new')).toBeNull();
    expect(sectionRowIds('list-view-switcher-all')).toEqual(['v1', 'v2']);
  });

  it('a reader who may save a view but cannot read the list\'s object is not offered Save as my view', async () => {
    grants.isLoaded = true;
    grants.denied.add('crm_lead:read');
    mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    const menu = openSwitcher();
    // The reader's own views were read: the section is drawn, 「Add view」 is
    // not (a reader who is no admin creates only views of their own).
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    expect(within(menu).queryByTestId('list-view-switcher-new')).toBeNull();
  });

  it('CONTROL: with the same loaded grants and the list\'s object readable, Save as my view is offered', async () => {
    grants.isLoaded = true;
    mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    const menu = openSwitcher();
    await waitFor(() => expect(within(menu).getByTestId('list-view-switcher-mine')).toBeInTheDocument());
    expect(within(menu).getByTestId('list-view-switcher-new')).toBeInTheDocument();
  });
});

/**
 * objectstack#30034 — a personal view opened by its address waits on the
 * reader's own views (`sys_personal_view`), while the default view holds a
 * draft of the reader's (objectstack#35955: what they changed there and left;
 * before it, the stored list preferences, a second read). The read lands when
 * the case says, and the address bar is the page's history, read where the
 * router wrote it.
 *
 * The race the card measured: the location the router hands the page moves in
 * a transition, so a read landing between the page's URL write and its commit
 * renders against the address as it was before that write. `landPersonalOn`
 * `'firstReplace'` lands the personal views read exactly there; `'atOnce'`
 * lands it before the page writes the address at all.
 */
describe('objectstack#30034 — a personal view opened by its address never carries the default view\'s list state', () => {
  /** The reader's draft on the DEFAULT view, `v1`: a filter and a sort. */
  const DEFAULT_VIEW_DRAFT = {
    sort: [{ field: 'status', order: 'desc' as const }],
    filters: { id: 'root', logic: 'and' as const, conditions: [{ id: 'c1', field: 'city', operator: 'equals', value: 'Rome' }] },
  };

  function deferred<T>() {
    let resolve: (value: T) => void = () => {};
    const promise = new Promise<T>((r) => { resolve = r; });
    return { promise, resolve };
  }

  function mountPersonal(
    entry: string,
    { landPersonalOn }: { landPersonalOn: 'firstReplace' | 'atOnce' },
  ) {
    patchListDraft(listDraftScope('u1', 'crm_lead', 'v1'), DEFAULT_VIEW_DRAFT as ListDraftPatch);
    const objects = [LEAD];
    const i18n = createI18n({ defaultLanguage: 'en', detectBrowserLanguage: false });
    const personalRead = deferred<{ data: unknown[]; total: number }>();
    const landPersonal = () => personalRead.resolve({ data: [OWN], total: 1 });
    const history = createMemoryHistory({ initialEntries: [entry], v5Compat: true });
    const replace = history.replace.bind(history);
    let replaced = 0;
    history.replace = (...args: Parameters<typeof history.replace>) => {
      replace(...args);
      replaced += 1;
      if (replaced === 1 && landPersonalOn === 'firstReplace') landPersonal();
    };
    const dataSource = {
      find: vi.fn(async (resource: string, _params?: unknown) => (resource === 'sys_personal_view' ? personalRead.promise : { data: ROWS, total: ROWS.length })),
      findOne: vi.fn(async () => null),
      getObjectSchema: vi.fn(async (name: string) => objects.find((o) => o.name === name) ?? null),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    };
    render(
      <I18nProvider instance={i18n}>
        <ExpressionProvider user={{ id: 'u1', name: 'Sales Rep' }}>
          <HistoryRouter history={history as never}>
            <Routes>
              <Route
                path="/apps/:appName/:objectName/view/:viewId"
                element={<ObjectView dataSource={dataSource as never} objects={objects} onEdit={() => {}} />}
              />
            </Routes>
          </HistoryRouter>
        </ExpressionProvider>
      </I18nProvider>,
    );
    return {
      dataSource,
      landPersonal,
      /** The `uf_*` params of the address bar, by name. */
      ufParams: () => Object.fromEntries([...new URLSearchParams(history.location.search)].filter(([key]) => key.startsWith('uf_'))),
    };
  }

  const settle = () => new Promise((r) => setTimeout(r, 300));

  /** The `crm_lead` reads the list sent, in order (the footer's `$top: 0` count read is not one). */
  const listReads = (dataSource: { find: { mock: { calls: unknown[][] } } }) =>
    dataSource.find.mock.calls
      .filter(([resource, params]) => resource === 'crm_lead' && (params as { $top?: number } | undefined)?.$top !== 0)
      .map(([, params]) => params as Record<string, unknown>);

  it('the personal views read still out while the default view\'s draft is held: the address bar ends clean, holding only the personal view\'s own state', async () => {
    const page = mountPersonal('/apps/crm/crm_lead/view/pv_mine', { landPersonalOn: 'firstReplace' });
    await waitFor(() => expect(page.dataSource.find.mock.calls.some(([r]) => r === 'sys_personal_view')).toBe(true));
    await settle();
    // Nothing wrote the address while the requested view was unresolved, so
    // the personal views read is still out: land it now.
    page.landPersonal();
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
    await settle();
    expect(page.ufParams()).toEqual({});
    // The list's query carries the personal view's own filter, and none of the default view's.
    const last = JSON.stringify(listReads(page.dataSource).at(-1));
    expect(last).toContain('Paris');
    expect(last).not.toContain('Rome');
  });

  it('the personal views read landing at once: the address bar ends clean too', async () => {
    const page = mountPersonal('/apps/crm/crm_lead/view/pv_mine', { landPersonalOn: 'atOnce' });
    await waitFor(() => expect(page.dataSource.find.mock.calls.some(([r]) => r === 'sys_personal_view')).toBe(true));
    page.landPersonal();
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
    await settle();
    expect(page.ufParams()).toEqual({});
    const last = JSON.stringify(listReads(page.dataSource).at(-1));
    expect(last).toContain('Paris');
    expect(last).not.toContain('Rome');
  });

  it('CONTROL: a link carrying `uf_*` params the reader sent opens the personal view with those params applied', async () => {
    const sort = [{ field: 'name', order: 'asc' as const }];
    const query = applyListStateParams(new URLSearchParams(), { sort }).toString();
    const page = mountPersonal(`/apps/crm/crm_lead/view/pv_mine?${query}`, { landPersonalOn: 'firstReplace' });
    await waitFor(() => expect(page.dataSource.find.mock.calls.some(([r]) => r === 'sys_personal_view')).toBe(true));
    await settle();
    page.landPersonal();
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
    await settle();
    expect(page.ufParams()).toEqual(Object.fromEntries(new URLSearchParams(query)));
    await waitFor(() => expect(listReads(page.dataSource).at(-1)?.$orderby).toEqual(sort));
    expect(JSON.stringify(listReads(page.dataSource).at(-1))).not.toContain('Rome');
  });
});

/**
 * objectstack#30073 (ruling A) — a personal view's own conditions are Filter
 * panel rows: opening the view seeds them, editing them offers 保存 to that
 * view (the same stored shape Save as my view writes), and saving the list as
 * a view of the reader's own leaves the view it came from as that view
 * declares it. A panel the fold cannot write keeps today's refusal.
 */
describe('objectstack#30073 — a personal view\'s conditions are Filter panel rows, saved back by 保存', () => {
  const ROME = { id: 'root', logic: 'and' as const, conditions: [{ id: 'r1', field: 'city', operator: 'equals', value: 'Rome' }] };
  const romeLink = (path: string) => `${path}?${applyListStateParams(new URLSearchParams(), { filters: ROME as never }).toString()}`;
  // objectstack#35955 — the list's draft (what the reader changed and left
  // when they opened a record), the state a bare address opens on.
  const storeListState = (state: { perView: Record<string, ListDraftPatch> }) => {
    for (const [viewId, draft] of Object.entries(state.perView)) patchListDraft(listDraftScope('u1', 'crm_lead', viewId), draft);
  };
  const draftOf = (viewId: string) => readListDraft(listDraftScope('u1', 'crm_lead', viewId));
  /** Open Save's menu and pick 「Save to this view」. */
  const saveToThisView = async () => {
    fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByTestId('list-draft-save-to-view'));
  };
  const filterTrigger = () => screen.getByTestId('condition-add-filter');
  const lastLeadRead = (dataSource: ReturnType<typeof mountLeads>['dataSource']) => JSON.stringify(leadReads(dataSource).at(-1));

  it('opening a personal view seeds its conditions as panel rows, applied once, and the list is not personalized', async () => {
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine');
    await listToolbar();
    expect(switcher()).toHaveTextContent('Paris leads');
    // objectstack#35878: with a filter set, the condition row's add control is 「+」.
    await waitFor(() => expect(filterTrigger()).not.toHaveAttribute('data-empty'));
    fireEvent.click(filterTrigger());
    // The trigger opens the shared field list (objectstack#35549); the panel
    // rows are its advanced step.
    fireEvent.click(await screen.findByTestId('filter-panel-open-advanced'));
    expect(await screen.findByDisplayValue('Paris')).toBeInTheDocument();
    // The panel row is the condition: it is not laid under the list as well.
    await waitFor(() => expect(lastLeadRead(dataSource)).toContain('Paris'));
    expect(lastLeadRead(dataSource).match(/Paris/g)).toHaveLength(1);
    expect(screen.queryByTestId('list-draft')).toBeNull();
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('an edited panel is a draft and Save offers 「Save to this view」, which writes the panel into that view in the stored shape', async () => {
    const { dataSource } = mountLeads(romeLink('/apps/crm/crm_lead/view/pv_mine'));
    await listToolbar();
    await screen.findByTestId('list-draft-discard');
    // Nothing is written back while the edit is only on screen.
    expect(dataSource.update).not.toHaveBeenCalled();
    await saveToThisView();

    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const [resource, id, patch] = dataSource.update.mock.calls[0];
    expect([resource, id, Object.keys(patch)]).toEqual(['sys_personal_view', 'pv_mine', ['config']]);
    expect(ListViewSchema.safeParse(patch.config).success).toBe(true);
    expect(patch.config.data).toEqual({ provider: 'object', object: 'crm_lead' });
    expect(patch.config.filter).toEqual([{ field: 'city', operator: 'equals', value: 'Rome' }]);
    // The list opens again on the saved view: its rows are the view's own,
    // Discard and Save go, and one notice says it was saved.
    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    await waitFor(() => expect(lastLeadRead(dataSource)).toContain('Rome'));
    expect(lastLeadRead(dataSource)).not.toContain('Paris');
    expect(toast.success).toHaveBeenCalledWith('Saved');
  });

  it('Options offers the same 保存 beside 恢复默认 (objectstack#35551): it writes the panel into that view', async () => {
    const { dataSource } = mountLeads(romeLink('/apps/crm/crm_lead/view/pv_mine'));
    await listToolbar();
    await screen.findByTestId('list-draft-discard');
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    const reset = await screen.findByTestId('display-reset-button');
    expect(reset).toBeEnabled();
    fireEvent.click(screen.getByTestId('display-save-button'));

    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const [resource, id, patch] = dataSource.update.mock.calls[0];
    expect([resource, id, Object.keys(patch)]).toEqual(['sys_personal_view', 'pv_mine', ['config']]);
    expect(patch.config.filter).toEqual([{ field: 'city', operator: 'equals', value: 'Rome' }]);
    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    // Nothing differs from the view now: no 保存, and 恢复默认 is dimmed.
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    await waitFor(() => expect(screen.getByTestId('display-reset-button')).toBeDisabled());
    expect(screen.queryByTestId('display-save-button')).toBeNull();
  });

  it('Options\' 恢复默认 is the marker\'s reset: the view opens as its own again', async () => {
    const { dataSource } = mountLeads(romeLink('/apps/crm/crm_lead/view/pv_mine'));
    await listToolbar();
    await screen.findByTestId('list-draft-discard');
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    fireEvent.click(await screen.findByTestId('display-reset-button'));
    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    await waitFor(() => expect(lastLeadRead(dataSource)).toContain('Paris'));
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('a reader without update on their views is offered no 保存 in Options either', async () => {
    grants.isLoaded = true;
    grants.denied.add('sys_personal_view:update');
    mountLeads(romeLink('/apps/crm/crm_lead/view/pv_mine'));
    await listToolbar();
    await screen.findByTestId('list-draft-discard');
    fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
    expect(await screen.findByTestId('display-reset-button')).toBeEnabled();
    expect(screen.queryByTestId('display-save-button')).toBeNull();
  });

  it('a reader without update on their views is not offered 「Save to this view」, only 「Save as my view」', async () => {
    grants.isLoaded = true;
    grants.denied.add('sys_personal_view:update');
    mountLeads(romeLink('/apps/crm/crm_lead/view/pv_mine'));
    await listToolbar();
    fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    expect(await screen.findByTestId('list-draft-save-as')).toBeInTheDocument();
    expect(screen.queryByTestId('list-draft-save-to-view')).toBeNull();
  });

  it('a panel the fold cannot write keeps the refusal: nothing is written to the view', async () => {
    storeListState({
      perView: {
        pv_mine: {
          filters: { id: 'root', logic: 'and', conditions: [{ id: 'g1', logic: 'or', conditions: [{ id: 'c1', field: 'city', operator: 'equals', value: 'Rome' }] }] },
        },
      },
    });
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine');
    await listToolbar();
    await saveToThisView();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ description: expect.stringContaining('nested condition groups') }),
    ));
    expect(dataSource.update).not.toHaveBeenCalled();
  });

  it('a stored list the panel cannot hold stays under the list, as for any other view', async () => {
    const orBeside = {
      ...OWN,
      config: body({ filter: [{ field: 'status', operator: 'equals', value: 'open' }, { or: [{ field: 'city', operator: 'equals', value: 'Paris' }] }] }),
    };
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine', { personalRows: [orBeside] });
    await listToolbar();
    await waitFor(() => expect(lastLeadRead(dataSource)).toContain('Paris'));
    expect(lastLeadRead(dataSource)).toContain('open');
    expect(filterTrigger()).toHaveAttribute('data-empty', 'true');
  });

  it('Save as my view leaves the view it came from without the temporary conditions and not personalized', async () => {
    storeListState({ perView: { v1: { filters: ROME } } });
    const first = mountLeads(romeLink('/apps/crm/crm_lead/view/v1'));
    await listToolbar();
    await screen.findByTestId('list-draft-discard');

    const card = await saveAsMyView(openSwitcher(), 'Rome leads');
    fireEvent.click(within(card).getByTestId('create-view-card-submit'));

    await waitFor(() => expect(first.dataSource.create).toHaveBeenCalledTimes(1));
    expect(first.dataSource.create.mock.calls[0][1].config.filter).toEqual([{ field: 'city', operator: 'equals', value: 'Rome' }]);
    await waitFor(() => expect(switcher()).toHaveTextContent('Rome leads'));
    // The new view holds the conditions as its own rows: nothing reads personalized.
    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    // The source's draft is gone.
    expect(draftOf('v1')).toEqual({});
    first.unmount();

    const again = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    expect(switcher()).toHaveTextContent('View 1');
    await waitFor(() => expect(leadReads(again.dataSource).length).toBeGreaterThan(0));
    expect(lastLeadRead(again.dataSource)).not.toContain('Rome');
    expect(filterTrigger()).toHaveAttribute('data-empty', 'true');
    expect(screen.queryByTestId('list-draft')).toBeNull();
  });

  it('objectstack#35955 — 「Save as my view」 in Save\'s menu asks a name first («<view> copy»), saves the draft, opens the new view and says so', async () => {
    const first = mountLeads(romeLink('/apps/crm/crm_lead/view/v1'));
    await listToolbar();
    fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByTestId('list-draft-save-as'));
    const input = await screen.findByDisplayValue('View 1 copy');
    // Nothing is written before the name is given.
    expect(first.dataSource.create).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'Rome leads' } });
    fireEvent.click(screen.getByTestId('personal-view-name-submit'));

    await waitFor(() => expect(first.dataSource.create).toHaveBeenCalledTimes(1));
    const [resource, row] = first.dataSource.create.mock.calls[0];
    expect(resource).toBe('sys_personal_view');
    expect(row.label).toBe('Rome leads');
    expect(row.config.filter).toEqual([{ field: 'city', operator: 'equals', value: 'Rome' }]);
    await waitFor(() => expect(switcher()).toHaveTextContent('Rome leads'));
    expect(toast.success).toHaveBeenCalledWith('Saved');
    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    expect(draftOf('v1')).toEqual({});
  });

  it.each([
    ['no label', undefined, 'Leads copy'],
    ['a label given as a locale map', { en: 'Hot list', 'zh-CN': '热门' }, 'Hot list copy'],
  ])('objectstack#35955 L1-b S1 — 「Save as my view」 names the copy by the view\'s tab label when it has %s', async (_case, label, expected) => {
    const v1 = LEAD.listViews.v1 as Record<string, unknown>;
    const authored = v1.label;
    if (label === undefined) delete v1.label;
    else v1.label = label;
    try {
      mountLeads(romeLink('/apps/crm/crm_lead/view/v1'));
      await listToolbar();
      fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
      fireEvent.click(await screen.findByTestId('list-draft-save-as'));
      // Never 「 copy」 or 「[object Object] copy」: the name the tab draws.
      expect(await screen.findByDisplayValue(expected)).toBeInTheDocument();
    } finally {
      v1.label = authored;
    }
  });

  it('objectstack#35955 — the draft\'s row colour is saved too: into the reader\'s own view, and into a view of their own', async () => {
    const RED = { field: 'status', colors: { open: 'red' } };
    storeListState({ perView: { pv_mine: { sort: [{ field: 'name', order: 'desc' }], rowColor: RED } } });
    const { dataSource } = mountLeads('/apps/crm/crm_lead/view/pv_mine');
    await listToolbar();
    await saveToThisView();
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    const patch = dataSource.update.mock.calls[0][2];
    expect(patch.config.rowColor).toEqual(RED);
    expect(patch.config.sort).toEqual([{ field: 'name', order: 'desc' }]);
    expect(ListViewSchema.safeParse(patch.config).success).toBe(true);
    cleanup();

    storeListState({ perView: { v1: { sort: [{ field: 'name', order: 'desc' }], rowColor: RED } } });
    const second = mountLeads('/apps/crm/crm_lead/view/v1');
    await listToolbar();
    fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByTestId('list-draft-save-as'));
    await screen.findByDisplayValue('View 1 copy');
    fireEvent.click(screen.getByTestId('personal-view-name-submit'));
    await waitFor(() => expect(second.dataSource.create).toHaveBeenCalledTimes(1));
    expect(second.dataSource.create.mock.calls[0][1].config.rowColor).toEqual(RED);
  });
});

describe('objectstack#42846 — a view added over a view with conditions of its own says it takes them', () => {
  const RULE = { field: 'city', operator: 'equals', value: 'Paris' };
  const ANY_OF = { or: [RULE, { field: 'city', operator: 'equals', value: 'Rome' }] };
  const own = (extra: Record<string, unknown>) => [{ ...OWN, config: body(extra) }];

  /** Open one of the reader's views with nothing changed, and turn 「Add view」 into the card. */
  async function addOver(personalRows: unknown[], view = 'pv_mine') {
    const { dataSource } = mountLeads(`/apps/crm/crm_lead/view/${view}`, { personalRows });
    await listToolbar();
    const card = await saveAsMyView(openSwitcher(), 'Copy');
    const create = async () => {
      fireEvent.click(within(card).getByTestId('create-view-card-submit'));
      await waitFor(() => expect(dataSource.create).toHaveBeenCalledTimes(1));
      return dataSource.create.mock.calls[0][1].config as Record<string, unknown>;
    };
    return { card, create };
  }

  for (const [kind, key, value] of [
    ['a filter rule', 'filter', [RULE]],
    ['an any-of group', 'filter', [ANY_OF]],
    ['a sort alone', 'sort', [{ field: 'city', order: 'asc' }]],
  ] as const) {
    it(`${kind}: the box is offered, on, and the new view has it`, async () => {
      const { card, create } = await addOver(own({ [key]: value }));
      expect(within(card).getByTestId('create-view-card-include-current')).toBeChecked();
      expect((await create())[key]).toEqual(value);
    });

    it(`${kind}: with the box off the new view has none`, async () => {
      const { card, create } = await addOver(own({ [key]: value }));
      fireEvent.click(within(card).getByTestId('create-view-card-include-current'));
      expect(await create()).not.toHaveProperty(key);
    });
  }

  it('CONTROL: over a view with neither, no box is offered', async () => {
    const { card } = await addOver([], 'v1');
    expect(within(card).queryByTestId('create-view-card-include-current')).toBeNull();
  });
});
