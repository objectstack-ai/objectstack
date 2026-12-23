/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectui#11860 — a filtered, sorted, searched list is a link.
 *
 * The maintainer's contract for the list surface: views, filters, sort and
 * grouping go into the URL; transient panels and dialogs do not. This pins the
 * console object page's half of it for the Filter panel's conditions, the
 * search term, the sort and the toolbar grouping (`ListView` reports a user's
 * grouping change through `onGroupingChange`):
 *
 *   - a URL that carries list state opens that list, and wins over the
 *     per-user cache WHOLE — a shared link opens the same list for everyone;
 *   - a bare URL restores the cache, and the address bar then shows it;
 *   - a change replaces the history entry — Back leaves the list in one step;
 *   - opening and closing a panel leaves the URL alone (the triage control);
 *   - a malformed or stale param is dropped: the list opens, nothing throws,
 *     and the address bar loses it;
 *   - objectstack#28949 — the same holds for the user's stored sort and
 *     filter: a field deleted since, or one they can no longer read, is
 *     dropped, and the rest of what they stored still applies;
 *   - another view starts clean, and params this page wrote for one view never
 *     read as a link to the next when the active view resolves late;
 *   - a user the server refuses gets the same refusal with or without params.
 *
 * Everything that decides it renders for real — this page, `plugin-view`'s
 * `ObjectView` and `plugin-list`'s `ListView` — and the list's query is read at
 * the data source, where a wrong seed would show.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation, useNavigationType } from 'react-router-dom';

const { perms, schemasAsked } = vi.hoisted(() => ({
  /** What each render told `useSpecUiRenderSchemasWhen`, oldest first (objectstack#42813). */
  schemasAsked: [] as boolean[],
  // ⚠️ ONE stable object: `ListView` names `perms` in its fetch dependency
  // list, so a fresh object per call loops the fetch (see objectui#10046's pin).
  perms: {
    check: () => ({ allowed: true }),
    checkField: (_object: string, _field: string, _action: string) => true as boolean,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  },
}));

vi.mock('@object-ui/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/react')>();
  return {
    ...actual,
    useSpecUiRenderSchemasWhen: (needed: boolean) => {
      schemasAsked.push(needed);
      return actual.useSpecUiRenderSchemasWhen(needed);
    },
  };
});
vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  const fieldPerms = { canRead: () => true, canWrite: () => true, permissions: [] };
  return { ...actual, usePermissions: () => perms, useFieldPermissions: () => fieldPerms };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

vi.mock('@object-ui/collaboration', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useRealtimeSubscription: () => ({ lastMessage: null }),
  useConflictResolution: () => ({ hasConflicts: false, resolveAllConflicts: () => {} }),
}));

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
// The page reaches dynamic imports of these; their first load is paid here,
// at collection, never inside a case's clock (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/metadata-core';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
// The grid registers `object-grid` on import. A grouped grid asks the server
// for its groups itself, and that header query is where the grouping the list
// opened with is read (objectui#11860's grouping pins below).
import '@object-ui/plugin-grid';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { LIST_FILTER_PARAM, LIST_GROUP_PARAM, LIST_SEARCH_PARAM, LIST_SORT_PARAM, withoutListStateParams } from './userFilterUrlState';
import { listDraftScope, patchListDraft, resetListDraftStoreForTests, type ListDraftPatch } from './listDraftStore';
import { acceptStoredFilters, acceptStoredSort } from './objectViewListUrlState';
import { toast } from 'sonner';

const OBJ = 'url_task';
const VIEW = `/apps/demo/${OBJ}/view`;

const OBJECTS = [
  {
    name: OBJ,
    label: 'Task',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      priority: { type: 'select', label: 'Priority', options: [{ label: 'Urgent', value: 'urgent' }, { label: 'Low', value: 'low' }] },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }] },
      due_date: { type: 'date', label: 'Due' },
    },
    listViews: {
      all: { label: 'All', type: 'grid', columns: ['name', 'priority', 'status', 'due_date'] },
      board: { label: 'Board', type: 'kanban', columns: ['name', 'priority'], kanban: { groupByField: 'status' } },
      grouped: {
        label: 'By status',
        type: 'grid',
        columns: ['name', 'priority', 'status'],
        grouping: { fields: [{ field: 'status', order: 'asc', collapsed: false }] },
      },
      sorted: { label: 'By name', type: 'grid', columns: ['name', 'priority', 'due_date'], sort: [{ field: 'name', order: 'asc' }] },
    },
  },
];

/** The list queries `ListView` issued, newest last. The record-count probe (`$top: 0`) is excluded. */
let listQueries: any[] = [];
/** The group header queries a grouped grid issued, newest last (objectui#11860's grouping). */
let groupQueries: Array<{ groupBy?: string[] }> = [];
let failWith: unknown = undefined;
let savedViews: Promise<any[]> | undefined;
/** The rows `find` answers with. A list with none shows its empty state and mounts no grid. */
let rows: Array<Record<string, unknown>> = [];

function makeDataSource() {
  const ds: any = {
    find: vi.fn(async (object: string, params: any) => {
      if (object === OBJ && params?.$top !== 0) listQueries.push(params);
      if (failWith) throw failWith;
      return { data: rows, total: rows.length };
    }),
    findOne: vi.fn(async () => null),
    // A grouped grid asks the server for its groups (objectui#10881); recorded
    // so a test can read which fields the list is grouped by. Only the list
    // object's: the row comment dot's count read (objectstack#39082) groups
    // `sys_comment` through the same door.
    queryGroupHeaders: vi.fn(async (object: string, query: { groupBy?: string[] }) => {
      if (object === OBJ) groupQueries.push(query);
      return [];
    }),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  };
  if (savedViews) ds.listViews = vi.fn(() => savedViews);
  return ds;
}

const lastQuery = () => listQueries[listQueries.length - 1];
const filterOf = (query: any) => JSON.stringify(query?.$filter ?? null);

/** A window long enough for every effect a step schedules to have fired. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));

interface Host {
  /** The address bar's query string, as the router holds it. */
  search: () => string;
  pathname: () => string;
  /** How every navigation after mount was made (`PUSH` / `REPLACE` / `POP`). */
  navigations: () => string[];
  go: (to: string | number) => Promise<void>;
}

async function mountHost(entries: string[]): Promise<Host> {
  const dataSource = makeDataSource();
  const seen: Array<{ key: string; type: string; pathname: string; search: string }> = [];
  let navigate: ReturnType<typeof useNavigate> = () => {};
  function Probe() {
    navigate = useNavigate();
    const location = useLocation();
    const type = useNavigationType();
    React.useEffect(() => {
      seen.push({ key: location.key, type, pathname: location.pathname, search: location.search });
    }, [location.key, type, location.pathname, location.search]);
    return null;
  }
  const page = <ObjectView dataSource={dataSource} objects={OBJECTS as any} onEdit={() => {}} />;
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Probe />
        <Routes>
          <Route path="/elsewhere" element={<div>elsewhere</div>} />
          <Route path="/apps/:appName/:objectName" element={page} />
          <Route path="/apps/:appName/:objectName/view/:viewId" element={page} />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  await settle();
  const mountedAt = seen.length;
  const current = () => seen[seen.length - 1];
  return {
    search: () => current().search,
    pathname: () => current().pathname,
    navigations: () => seen.slice(mountedAt).map((s) => s.type),
    go: async (to) => {
      await act(async () => {
        if (typeof to === 'number') navigate(to);
        else navigate(to);
      });
      await settle();
    },
  };
}

/** Build a query string the way a copied link carries one. */
function link(path: string, state: { filter?: unknown; search?: string; sort?: unknown; group?: unknown; extra?: Record<string, string> }) {
  const params = new URLSearchParams(state.extra);
  if (state.filter !== undefined) params.set(LIST_FILTER_PARAM, typeof state.filter === 'string' ? state.filter : JSON.stringify(state.filter));
  if (state.search !== undefined) params.set(LIST_SEARCH_PARAM, state.search);
  if (state.sort !== undefined) params.set(LIST_SORT_PARAM, typeof state.sort === 'string' ? state.sort : JSON.stringify(state.sort));
  if (state.group !== undefined) params.set(LIST_GROUP_PARAM, typeof state.group === 'string' ? state.group : JSON.stringify(state.group));
  return `${path}?${params.toString()}`;
}

const URGENT = { logic: 'and', conditions: [{ field: 'priority', operator: 'equals', value: 'urgent' }] };

/**
 * The list's draft for one view (objectstack#35955, `./listDraftStore.ts`):
 * what the reader changed and left there when they opened a record — the
 * state a bare URL opens on. (It used to be the per-browser cache.)
 */
function storeListState(viewId: string, state: { filters?: unknown; search?: string }) {
  patchListDraft(listDraftScope('u1', OBJ, viewId), state as ListDraftPatch);
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListDraftStoreForTests();
  listQueries = [];
  groupQueries = [];
  schemasAsked.length = 0;
  rows = [];
  failWith = undefined;
  savedViews = undefined;
  perms.isLoaded = false;
  perms.checkField = () => true;
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a list waits for the spec schemas only when its address has a piece they judge (objectstack#42813)', () => {
  // The suite's setup file has the schemas loaded before any case runs, so what
  // is read here is whether the page ASKED for them: a page that asks waits for
  // the download in the console, and that wait is on the first paint.
  it('a bare address and a search ask for none', async () => {
    await mountHost([`${VIEW}/all`]);
    expect(listQueries.length).toBeGreaterThan(0);
    cleanup();
    await mountHost([link(`${VIEW}/all`, { search: 'acme' })]);
    expect(lastQuery().$search).toBe('acme');

    expect(schemasAsked.length).toBeGreaterThan(0);
    expect(schemasAsked).not.toContain(true);
  });

  it('a link with a filter asks for them', async () => {
    await mountHost([link(`${VIEW}/all`, { filter: URGENT })]);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(schemasAsked).toContain(true);
  });
});

describe('a list is a link (objectui#11860)', () => {
  it('a link opens the list it describes — filter, search and sort reach the query', async () => {
    await mountHost([
      link(`${VIEW}/all`, { filter: URGENT, search: 'acme', sort: [{ field: 'due_date', order: 'desc' }] }),
    ]);
    const q = lastQuery();
    expect(filterOf(q)).toContain('"priority","=","urgent"');
    expect(q.$search).toBe('acme');
    expect(q.$orderby).toEqual([{ field: 'due_date', order: 'desc' }]);
    // The restored term is on the toolbar, not only in the query.
    expect(screen.getByTestId('search-active-keyword').textContent).toBe('acme');
  });

  it('a link wins over the list\'s draft WHOLE — nothing of the draft is merged in', async () => {
    storeListState('all', {
      filters: { id: 'root', logic: 'and', conditions: [{ id: 'r', field: 'status', operator: 'equals', value: 'open' }] },
      search: 'mine',
    });
    // The link carries a filter and no search term.
    await mountHost([link(`${VIEW}/all`, { filter: URGENT })]);
    const q = lastQuery();
    expect(filterOf(q)).toContain('"priority","=","urgent"');
    expect(filterOf(q)).not.toContain('status');
    expect(q.$search).toBeUndefined();
  });

  it('a bare URL restores the list\'s draft (a record opened and closed), and the address bar then shows it — replaced, not pushed', async () => {
    storeListState('all', {
      filters: { id: 'root', logic: 'and', conditions: [{ id: 'r', field: 'status', operator: 'equals', value: 'open' }] },
      search: 'mine',
    });
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    expect(filterOf(lastQuery())).toContain('"status","=","open"');
    const params = new URLSearchParams(host.search());
    expect(JSON.parse(params.get(LIST_FILTER_PARAM)!)).toEqual({
      logic: 'and',
      conditions: [{ field: 'status', operator: 'equals', value: 'open' }],
    });
    expect(params.get(LIST_SEARCH_PARAM)).toBe('mine');
    // The mirror landed on the entry the list already had.
    await host.go(-1);
    expect(host.pathname()).toBe('/elsewhere');
  });

  it('a change replaces the history entry: typing a term is one entry, and Back leaves the list', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    fireEvent.click(screen.getByTestId('search-icon-button'));
    for (const value of ['a', 'ac', 'acm']) {
      fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value } });
    }
    await settle();
    expect(new URLSearchParams(host.search()).get(LIST_SEARCH_PARAM)).toBe('acm');
    expect(lastQuery().$search).toBe('acm');
    expect(host.navigations().length).toBeGreaterThan(0);
    expect(host.navigations().every((type) => type === 'REPLACE')).toBe(true);
    await host.go(-1);
    expect(host.pathname()).toBe('/elsewhere');
  });

  it('a cleared search term leaves the URL', async () => {
    const host = await mountHost([link(`${VIEW}/all`, { search: 'acme' })]);
    fireEvent.click(screen.getByTestId('search-icon-button'));
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: '' } });
    await settle();
    expect(new URLSearchParams(host.search()).has(LIST_SEARCH_PARAM)).toBe(false);
  });

  it('CONTROL: opening and closing a panel leaves the URL unchanged', async () => {
    const host = await mountHost([link(`${VIEW}/all`, { filter: URGENT, search: 'acme' })]);
    const before = host.search();
    const navigationsBefore = host.navigations().length;
    // The search popover, then the Filter panel — each opened and closed.
    fireEvent.click(screen.getByTestId('search-icon-button'));
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    // The condition row's add-filter control (objectstack#35878): 「+」 once a
    // filter is applied.
    const filterButton = screen.getByTestId('condition-add-filter');
    expect(filterButton).not.toHaveAttribute('data-empty');
    fireEvent.click(filterButton);
    await settle();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(host.search()).toBe(before);
    expect(host.navigations().length).toBe(navigationsBefore);
  });
});

describe('objectstack#35955 — a reload drops a list\'s address state only when the reload was of that list', () => {
  /** The document's navigation entry, as `performance` reports it. */
  function stubNavigation(type: string, name: string) {
    vi.spyOn(performance, 'getEntriesByType').mockImplementation(((kind: string) =>
      kind === 'navigation' ? [{ type, name } as unknown as PerformanceEntry] : []) as typeof performance.getEntriesByType);
  }
  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  it('a reload of the list itself opens the view\'s own state and strips the `uf_*` params', async () => {
    const address = link(`${VIEW}/all`, { filter: URGENT, search: 'acme' });
    window.history.replaceState(null, '', address);
    stubNavigation('reload', new URL(address, window.location.origin).href);
    const host = await mountHost([address]);
    const q = lastQuery();
    expect(filterOf(q)).not.toContain('urgent');
    expect(q.$search).toBeUndefined();
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(false);
  });

  it('a reload of ANOTHER page, then an in-app link to a list with a filter: the link\'s filter applies', async () => {
    // The reader reloaded the AI chat page; the answer's list link then navigates in-app.
    window.history.replaceState(null, '', '/apps/crm/ai-chat');
    stubNavigation('reload', new URL('/apps/crm/ai-chat', window.location.origin).href);
    const address = link(`${VIEW}/all`, { filter: URGENT });
    const host = await mountHost(['/elsewhere']);
    window.history.replaceState(null, '', address);
    await host.go(address);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(true);
  });

  it('CONTROL: a first load (not a reload) of a list link applies its filter', async () => {
    const address = link(`${VIEW}/all`, { filter: URGENT });
    window.history.replaceState(null, '', address);
    stubNavigation('navigate', new URL(address, window.location.origin).href);
    await mountHost([address]);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
  });

  // The two edges of the address match (objectstack#35955, PR 2's known
  // edges): each is pinned as it behaves, not changed.
  it('edge: a reload whose address is rewritten before the list seeds counts as no reload of the list, so the address state applies', async () => {
    // The reload asked for one address; the list opens on another (a landing
    // redirect, a view segment filled in) that carries the same `uf_*` state.
    const reloaded = link(VIEW, { filter: URGENT });
    const address = link(`${VIEW}/all`, { filter: URGENT });
    stubNavigation('reload', new URL(reloaded, window.location.origin).href);
    window.history.replaceState(null, '', address);
    const host = await mountHost([address]);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(true);
  });

  it('edge: a reload of a record page, then Back to the list: the list\'s history entry applies its `uf_*` state', async () => {
    const record = `${VIEW}/all/record/1`;
    const address = link(`${VIEW}/all`, { filter: URGENT });
    window.history.replaceState(null, '', record);
    stubNavigation('reload', new URL(record, window.location.origin).href);
    const host = await mountHost([record]);
    window.history.replaceState(null, '', address);
    await host.go(address);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(true);
  });
});

describe('a malformed or stale param is dropped — the list opens and nothing throws (objectui#11860)', () => {
  it('a filter that is not JSON and a sort that is not the spec shape', async () => {
    const host = await mountHost([
      link(`${VIEW}/all`, { filter: '{not json', sort: 'due_date desc', extra: { keep: '1' } }),
    ]);
    expect(listQueries.length).toBeGreaterThan(0);
    expect(lastQuery().$filter).toBeUndefined();
    expect(lastQuery().$orderby).toBeUndefined();
    const params = new URLSearchParams(host.search());
    expect(params.has(LIST_FILTER_PARAM)).toBe(false);
    expect(params.has(LIST_SORT_PARAM)).toBe(false);
    expect(params.get('keep')).toBe('1');
  });

  // objectstack#31869 — a link's filter is judged WHOLE: one condition the
  // checks drop refuses all of it, with a notice (the old pin here kept the
  // surviving `priority` condition, a different question than the link asked).
  it('a field the object no longer declares and an operator the spec does not know refuse the link\'s whole filter, with a notice', async () => {
    const host = await mountHost([
      link(`${VIEW}/all`, {
        filter: {
          logic: 'and',
          conditions: [
            { field: 'ghost', operator: 'equals', value: 'x' },
            { field: 'status', operator: 'resembles', value: 'open' },
            { field: 'priority', operator: 'equals', value: 'urgent' },
          ],
        },
        sort: [{ field: 'ghost', order: 'asc' }],
      }),
    ]);
    expect(listQueries.length).toBeGreaterThan(0);
    // Not one request carried any of the link's conditions: the view's own
    // (empty) filter is what the server was asked.
    for (const q of listQueries) {
      expect(q.$filter).toBeUndefined();
      expect(filterOf(q)).not.toContain('ghost');
      expect(filterOf(q)).not.toContain('status');
      expect(filterOf(q)).not.toContain('priority');
    }
    expect(lastQuery().$orderby).toBeUndefined();
    const params = new URLSearchParams(host.search());
    expect(params.has(LIST_FILTER_PARAM)).toBe(false);
    expect(params.has(LIST_SORT_PARAM)).toBe(false);
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it('a field this user cannot read, with permissions loaded at seed time, refuses the link\'s whole filter, with a notice', async () => {
    perms.isLoaded = true;
    perms.checkField = (_object, field) => field !== 'priority';
    const host = await mountHost([
      link(`${VIEW}/all`, {
        filter: {
          logic: 'and',
          conditions: [
            { field: 'priority', operator: 'equals', value: 'urgent' },
            { field: 'status', operator: 'equals', value: 'open' },
          ],
        },
        search: 'acme',
      }),
    ]);
    expect(listQueries.length).toBeGreaterThan(0);
    // The hidden field never reaches the server, and neither does the readable
    // condition beside it: the list is the view's, not a wider AND.
    for (const q of listQueries) {
      expect(filterOf(q)).not.toContain('priority');
      expect(filterOf(q)).not.toContain('"status","=","open"');
    }
    // The rest of the link still applies.
    expect(lastQuery().$search).toBe('acme');
    const params = new URLSearchParams(host.search());
    expect(params.has(LIST_FILTER_PARAM)).toBe(false);
    expect(params.get(LIST_SEARCH_PARAM)).toBe('acme');
    expect(toast.warning).toHaveBeenCalledTimes(1);
    // No i18n provider here, so the notice is its catalogue key.
    expect(toast.warning).toHaveBeenCalledWith('console.objectView.linkFilterRefused');
  });
});

/** The list's draft for one view (objectstack#35955; it was objectui#12418's stored state, the same shape). */
function storeViewPreference(viewId: string, pref: { sort?: unknown; filters?: unknown }) {
  patchListDraft(listDraftScope('u1', OBJ, viewId), pref as ListDraftPatch);
}

describe('objectstack#35955 — state an earlier console stored for the reader no longer opens the list', () => {
  it('a stored sort and filter, in the server row\'s cache or the older per-browser key, are not applied', async () => {
    localStorage.setItem(`list-state:u1:${OBJ}`, JSON.stringify({
      perView: { all: { sort: [{ field: 'due_date', order: 'desc' }], filters: { id: 'root', logic: 'and', conditions: [{ id: 'p', field: 'priority', operator: 'equals', value: 'urgent' }] } } },
    }));
    localStorage.setItem(`list-filters:u1:${OBJ}:all`, JSON.stringify({ search: 'mine' }));
    const host = await mountHost([`${VIEW}/all`]);
    const q = lastQuery();
    expect(filterOf(q)).not.toContain('urgent');
    expect(q.$search).toBeUndefined();
    expect(q.$orderby).not.toEqual([{ field: 'due_date', order: 'desc' }]);
    const params = new URLSearchParams(host.search());
    expect(params.has(LIST_FILTER_PARAM)).toBe(false);
    expect(params.has(LIST_SEARCH_PARAM)).toBe(false);
  });
});

describe('a link\'s filter is judged whole (objectstack#31869)', () => {
  it('CONTROL: a link whose every condition passes applies them all, with no notice', async () => {
    perms.isLoaded = true;
    perms.checkField = () => true;
    const host = await mountHost([
      link(`${VIEW}/all`, {
        filter: {
          logic: 'and',
          conditions: [
            { field: 'priority', operator: 'equals', value: 'urgent' },
            { field: 'status', operator: 'equals', value: 'open' },
          ],
        },
      }),
    ]);
    const q = lastQuery();
    expect(filterOf(q)).toContain('"priority","=","urgent"');
    expect(filterOf(q)).toContain('"status","=","open"');
    expect(JSON.parse(new URLSearchParams(host.search()).get(LIST_FILTER_PARAM)!).conditions).toHaveLength(2);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it('an OR filter is refused whole too: dropping one branch would narrow the list instead', async () => {
    perms.isLoaded = true;
    perms.checkField = (_object, field) => field !== 'priority';
    await mountHost([
      link(`${VIEW}/all`, {
        filter: {
          logic: 'or',
          conditions: [
            { field: 'priority', operator: 'equals', value: 'urgent' },
            { field: 'status', operator: 'equals', value: 'open' },
          ],
        },
      }),
    ]);
    expect(listQueries.length).toBeGreaterThan(0);
    for (const q of listQueries) expect(q.$filter).toBeUndefined();
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it('CONTROL: the reader\'s own stored filter keeps its per-entry drop, with no notice', async () => {
    perms.isLoaded = true;
    perms.checkField = (_object, field) => field !== 'priority';
    storeViewPreference('all', {
      filters: {
        id: 'root',
        logic: 'and',
        conditions: [
          { id: 'p', field: 'priority', operator: 'equals', value: 'urgent' },
          { id: 's', field: 'status', operator: 'equals', value: 'open' },
        ],
      },
    });
    await mountHost([`${VIEW}/all`]);
    const q = lastQuery();
    expect(filterOf(q)).not.toContain('priority');
    expect(filterOf(q)).toContain('"status","=","open"');
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

describe('a stored sort or filter naming a stale field is dropped too (objectstack#28949)', () => {
  const group = (...conditions: unknown[]) => ({ id: 'root', logic: 'and', conditions });

  it('a field the object no longer declares: the list opens on the rest of the stored state', async () => {
    storeViewPreference('all', {
      sort: [{ field: 'ghost', order: 'asc' }, { field: 'due_date', order: 'desc' }],
      filters: group(
        { id: 'g', field: 'ghost', operator: 'equals', value: 'x' },
        { id: 'p', field: 'priority', operator: 'equals', value: 'urgent' },
      ),
    });
    const host = await mountHost([`${VIEW}/all`]);
    const q = lastQuery();
    expect(filterOf(q)).toContain('"priority","=","urgent"');
    expect(filterOf(q)).not.toContain('ghost');
    expect(q.$orderby).toEqual([{ field: 'due_date', order: 'desc' }]);
    const params = new URLSearchParams(host.search());
    expect(JSON.parse(params.get(LIST_FILTER_PARAM)!).conditions).toEqual([
      { field: 'priority', operator: 'equals', value: 'urgent' },
    ]);
    expect(JSON.parse(params.get(LIST_SORT_PARAM)!)).toEqual([{ field: 'due_date', order: 'desc' }]);
  });

  it('a field this user cannot read is dropped once permissions are loaded; a readable one is untouched', async () => {
    perms.isLoaded = true;
    perms.checkField = (_object, field) => field !== 'priority';
    storeViewPreference('all', {
      sort: [{ field: 'priority', order: 'asc' }, { field: 'name', order: 'asc' }],
      filters: group(
        { id: 'p', field: 'priority', operator: 'equals', value: 'urgent' },
        { id: 's', field: 'status', operator: 'equals', value: 'open' },
      ),
    });
    await mountHost([`${VIEW}/all`]);
    const q = lastQuery();
    expect(filterOf(q)).not.toContain('priority');
    expect(filterOf(q)).toContain('"status","=","open"');
    expect(q.$orderby).toEqual([{ field: 'name', order: 'asc' }]);
  });

  it('a stored state whose every entry is stale: no filter, and the view\'s own sort', async () => {
    storeViewPreference('sorted', {
      sort: [{ field: 'ghost', order: 'desc' }],
      filters: group({ id: 'g', field: 'ghost', operator: 'equals', value: 'x' }),
    });
    const host = await mountHost([`${VIEW}/sorted`]);
    expect(listQueries.length).toBeGreaterThan(0);
    expect(lastQuery().$filter).toBeUndefined();
    expect(lastQuery().$orderby).toEqual([{ field: 'name', order: 'asc' }]);
    const params = new URLSearchParams(host.search());
    expect(params.has(LIST_FILTER_PARAM)).toBe(false);
    expect(params.has(LIST_SORT_PARAM)).toBe(false);
  });

  it('CONTROL: while permissions are still loading, only the declaration gates, as it does for a link', async () => {
    perms.isLoaded = false;
    perms.checkField = (_object, field) => field !== 'priority';
    storeViewPreference('all', { filters: group({ id: 'p', field: 'priority', operator: 'equals', value: 'urgent' }) });
    await mountHost([`${VIEW}/all`]);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
  });

  it('nested groups are read at any depth; untouched entries keep their ids and a clean state its identity', () => {
    const accept = (field: string) => field !== 'ghost';
    const stored = group(
      { id: 'p', field: 'priority', operator: 'equals', value: 'urgent' },
      { id: 'n1', logic: 'or', conditions: [
        { id: 'g', field: 'ghost', operator: 'equals', value: 'x' },
        { id: 's', field: 'status', operator: 'equals', value: 'open' },
      ] },
      { id: 'n2', logic: 'and', conditions: [{ id: 'g2', field: 'ghost', operator: 'equals', value: 'y' }] },
    );
    expect(acceptStoredFilters(stored, accept)).toEqual(group(
      { id: 'p', field: 'priority', operator: 'equals', value: 'urgent' },
      { id: 'n1', logic: 'or', conditions: [{ id: 's', field: 'status', operator: 'equals', value: 'open' }] },
    ));
    const clean = group({ id: 'p', field: 'priority', operator: 'equals', value: 'urgent' });
    expect(acceptStoredFilters(clean, accept)).toBe(clean);
    expect(acceptStoredFilters(group({ id: 'n', logic: 'or', conditions: [{ id: 'g', field: 'ghost', operator: 'equals', value: 'x' }] }), accept)).toBeUndefined();
    // A sort the user cleared stays cleared; one emptied by the gate is no sort.
    expect(acceptStoredSort([], accept)).toEqual([]);
    expect(acceptStoredSort([{ field: 'ghost', order: 'asc' }], accept)).toBeUndefined();
  });
});

describe('the params belong to one view (objectui#11860)', () => {
  it('another view starts clean — the ad-hoc params do not follow the user into it', async () => {
    const host = await mountHost([link(`${VIEW}/all`, { filter: URGENT, search: 'acme' })]);
    // What the view switcher does: a path to the other view, no query string.
    await host.go(`${VIEW}/board`);
    const q = lastQuery();
    expect(filterOf(q)).not.toContain('priority');
    expect(q.$search).toBeUndefined();
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(false);
    // Back returns to the first view as it was.
    await host.go(-1);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(lastQuery().$search).toBe('acme');
  });

  it('params this page mirrored for one view are not a link to the view that resolves after it', async () => {
    let resolveViews: (rows: any[]) => void = () => {};
    savedViews = new Promise((resolve) => { resolveViews = resolve; });
    storeListState('all', {
      filters: { id: 'root', logic: 'and', conditions: [{ id: 'r', field: 'status', operator: 'equals', value: 'open' }] },
    });
    const host = await mountHost([`/apps/demo/${OBJ}`]);
    // First the object's own first view, restored from the cache and mirrored.
    expect(filterOf(lastQuery())).toContain('"status","=","open"');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(true);
    // Then the saved views arrive and the user's default becomes the active view.
    await act(async () => {
      resolveViews([{ name: 'mine', label: 'Mine', type: 'grid', isDefault: true, object: OBJ, columns: ['name', 'status'] }]);
    });
    await settle();
    expect(filterOf(lastQuery())).not.toContain('status');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(false);
  });

  it('a link stays the link when the view it names resolves after the first render', async () => {
    let resolveViews: (rows: any[]) => void = () => {};
    savedViews = new Promise((resolve) => { resolveViews = resolve; });
    const host = await mountHost([link(`/apps/demo/${OBJ}`, { filter: URGENT })]);
    await act(async () => {
      resolveViews([{ name: 'mine', label: 'Mine', type: 'grid', isDefault: true, object: OBJ, columns: ['name', 'priority'] }]);
    });
    await settle();
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(new URLSearchParams(host.search()).has(LIST_FILTER_PARAM)).toBe(true);
  });
});

describe('a user the server refuses (objectui#11860)', () => {
  it('gets the same refusal with or without list state in the URL', async () => {
    failWith = Object.assign(new Error('HTTP 403 Forbidden'), { status: 403, code: 'PERMISSION_DENIED' });
    await mountHost([`${VIEW}/all`]);
    const bare = screen.getByTestId('list-error-state');
    const bareRefusal = { kind: bare.getAttribute('data-error-kind'), text: bare.textContent };
    expect(bareRefusal.kind).toBe('forbidden');
    cleanup();
    listQueries = [];
    await mountHost([link(`${VIEW}/all`, { filter: URGENT, search: 'acme', sort: [{ field: 'due_date', order: 'desc' }] })]);
    // The query did carry the link's state, and the answer is the same refusal.
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    const linked = screen.getByTestId('list-error-state');
    expect({ kind: linked.getAttribute('data-error-kind'), text: linked.textContent }).toEqual(bareRefusal);
  });
});

/**
 * The fields the list is grouped by, outermost first: the deepest group header
 * query of the newest batch (one query per depth, each naming the levels down
 * to it). `undefined` when the list asked for no groups.
 */
const groupedBy = (): string[] | undefined => {
  const query = groupQueries[groupQueries.length - 1];
  return query ? [...(query.groupBy ?? [])] : undefined;
};
const groupParamOf = (host: Host) => {
  const raw = new URLSearchParams(host.search()).get(LIST_GROUP_PARAM);
  return raw === null ? null : JSON.parse(raw);
};
const BY_PRIORITY = { fields: [{ field: 'priority', order: 'desc', collapsed: false }] };

/** The Group editor is the Group level of the toolbar's Display menu. */
async function openGroupPanel() {
  fireEvent.click(screen.getByTestId('toolbar-display-trigger'));
  await settle();
  fireEvent.click(within(screen.getByTestId('view-settings-content')).getByTestId('options-row-group'));
  await settle();
}

/**
 * "Add group field", then the field. This harness's data source answers no
 * `getObjectSchema`, so the list knows no field's type and the button opens
 * the field dropdown instead of adding a level (objectstack#36204): the level
 * is written once a field is picked there.
 */
async function addGroupLevel(name: string) {
  fireEvent.click(screen.getByTestId('grouping-add'));
  const listbox = await screen.findByRole('listbox');
  // No definition either for the labels: the options are the field names.
  fireEvent.click(within(listbox).getByRole('option', { name }));
}

/** The Group level's own Clear, inside the Display menu. */
function clearGrouping() {
  const panel = screen.getByTestId('view-settings-content');
  fireEvent.click(within(panel).getByTestId('options-group-clear'));
}

describe('the toolbar grouping is in the URL too (objectui#11860)', () => {
  // One row, so the list draws its grid; a grouped grid then asks for its groups.
  beforeEach(() => {
    rows = [{ id: 'r1', name: 'One', priority: 'urgent', status: 'open', due_date: '2026-11-01' }];
  });

  it('a link groups the list it opens, over the grouping its view declares', async () => {
    const host = await mountHost([link(`${VIEW}/grouped`, { group: BY_PRIORITY })]);
    expect(groupedBy()).toEqual(['priority']);
    // The link's param stays as it came.
    expect(groupParamOf(host)).toEqual(BY_PRIORITY);
  });

  it('without one, the view\'s declared grouping stands and the address bar carries none', async () => {
    const host = await mountHost([`${VIEW}/grouped`]);
    expect(groupedBy()).toEqual(['status']);
    expect(groupParamOf(host)).toBeNull();
  });

  it('a grouping change is written with replace, a cleared one leaves the URL, and Back leaves the list', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    expect(groupedBy()).toBeUndefined();
    await openGroupPanel();
    await addGroupLevel('priority');
    await settle();
    const written = groupParamOf(host);
    expect(written?.fields).toHaveLength(1);
    expect(written.fields[0]).toMatchObject({ order: 'asc', collapsed: false });
    // The list is grouped by what the URL now says.
    expect(groupedBy()).toEqual([written.fields[0].field]);

    clearGrouping();
    await settle();
    expect(groupParamOf(host)).toBeNull();

    expect(host.navigations().length).toBeGreaterThan(0);
    expect(host.navigations().every((type) => type === 'REPLACE')).toBe(true);
    await host.go(-1);
    expect(host.pathname()).toBe('/elsewhere');
  });

  it('the grouping a user set on a link survives a reload of that link', async () => {
    const host = await mountHost([`${VIEW}/all`]);
    await openGroupPanel();
    await addGroupLevel('priority');
    await settle();
    const url = `${host.pathname()}${host.search()}`;
    const field = groupParamOf(host).fields[0].field;
    cleanup();
    groupQueries = [];
    await mountHost([url]);
    expect(groupedBy()).toEqual([field]);
  });

  it('CONTROL: opening and closing the Group panel leaves the URL unchanged', async () => {
    const host = await mountHost([link(`${VIEW}/grouped`, { group: BY_PRIORITY })]);
    const before = host.search();
    const navigationsBefore = host.navigations().length;
    await openGroupPanel();
    expect(within(screen.getByTestId('view-settings-content')).getByTestId('grouping-add')).toBeDefined();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();
    expect(host.search()).toBe(before);
    expect(host.navigations().length).toBe(navigationsBefore);
  });

  it('a malformed or stale grouping is dropped: the view\'s own grouping stands and the address bar loses it', async () => {
    for (const group of ['{not json', { fields: [{ field: 'ghost' }] }, { fields: [{ field: 'priority', order: 'up' }] }]) {
      cleanup();
      groupQueries = [];
      const host = await mountHost([link(`${VIEW}/grouped`, { group, extra: { keep: '1' } })]);
      expect(groupedBy()).toEqual(['status']);
      expect(groupParamOf(host)).toBeNull();
      expect(new URLSearchParams(host.search()).get('keep')).toBe('1');
    }
  });

  it('a level naming a field this user cannot read is dropped once permissions are loaded', async () => {
    perms.isLoaded = true;
    perms.checkField = (_object, field) => field !== 'priority';
    const host = await mountHost([
      link(`${VIEW}/all`, {
        group: { fields: [{ field: 'priority', order: 'asc', collapsed: false }, { field: 'status', order: 'asc', collapsed: false }] },
      }),
    ]);
    expect(groupedBy()).toEqual(['status']);
    expect(groupParamOf(host)).toEqual({ fields: [{ field: 'status', order: 'asc', collapsed: false }] });
  });

  it('another view starts clean, on its own declared grouping; Back returns to the link\'s', async () => {
    const host = await mountHost([link(`${VIEW}/all`, { group: BY_PRIORITY })]);
    expect(groupedBy()).toEqual(['priority']);
    await host.go(`${VIEW}/grouped`);
    expect(groupedBy()).toEqual(['status']);
    expect(groupParamOf(host)).toBeNull();
    await host.go(-1);
    expect(groupedBy()).toEqual(['priority']);
    expect(groupParamOf(host)).toEqual(BY_PRIORITY);
  });
});

describe('a link\'s sort wins over the sort its view declares (objectui#11860)', () => {
  it('the link\'s sort reaches the query, not only the address bar', async () => {
    const host = await mountHost([link(`${VIEW}/sorted`, { sort: [{ field: 'due_date', order: 'desc' }] })]);
    expect(lastQuery().$orderby).toEqual([{ field: 'due_date', order: 'desc' }]);
    expect(JSON.parse(new URLSearchParams(host.search()).get(LIST_SORT_PARAM)!)).toEqual([
      { field: 'due_date', order: 'desc' },
    ]);
  });

  it('without one, the view\'s declared sort stands', async () => {
    const host = await mountHost([`${VIEW}/sorted`]);
    expect(lastQuery().$orderby).toEqual([{ field: 'name', order: 'asc' }]);
    expect(new URLSearchParams(host.search()).has(LIST_SORT_PARAM)).toBe(false);
  });
});

describe('the link a sign-in hands over opens the next user\'s list on their own state (objectstack#29174)', () => {
  /** A's list, as A left it when the session ended: a filter, a search and a sort on a view that declares its own sort. */
  const A_LEFT = link(`${VIEW}/sorted`, { filter: URGENT, search: 'pipeline', sort: [{ field: 'due_date', order: 'desc' }] });
  /** The return link the Console's signed-out guard composes from it (`LoginRedirect` in `apps/console`). */
  const handedOver = () => {
    const [path, query] = A_LEFT.split('?');
    const kept = withoutListStateParams(new URLSearchParams(query)).toString();
    return kept ? `${path}?${kept}` : path!;
  };
  const firstQuery = () => listQueries[0];

  it('CONTROL: A\'s URL as A left it puts A\'s state into the first data request', async () => {
    await mountHost([A_LEFT]);
    const first = firstQuery();
    expect(filterOf(first)).toContain('"priority","=","urgent"');
    expect(first.$search).toBe('pipeline');
    expect(first.$orderby).toEqual([{ field: 'due_date', order: 'desc' }]);
  });

  it('at the handed-over URL, the next user\'s first data request carries none of it: the view\'s default', async () => {
    const host = await mountHost([handedOver()]);
    const first = firstQuery();
    expect(filterOf(first)).not.toContain('urgent');
    expect(first.$search).toBeUndefined();
    expect(first.$orderby).toEqual([{ field: 'name', order: 'asc' }]);
    // Nor is any of it written back into the address bar.
    expect(host.search()).not.toContain('pipeline');
    expect(host.search()).not.toContain('urgent');
  });

  it('the next user\'s own draft applies there, and nothing of A\'s is merged in', async () => {
    storeListState('sorted', {
      filters: { id: 'root', logic: 'and', conditions: [{ id: 'r', field: 'status', operator: 'equals', value: 'open' }] },
      search: 'mine',
    });
    await mountHost([handedOver()]);
    const first = firstQuery();
    expect(filterOf(first)).toContain('"status","=","open"');
    expect(filterOf(first)).not.toContain('urgent');
    expect(first.$search).toBe('mine');
  });
});
