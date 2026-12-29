/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44701 — a reload of a list drops its unsaved filter every time.
 *
 * The seed used to ask "was this a reload?" once per document, while it
 * rendered. React may throw that render away (a lazy part of the page
 * suspends, StrictMode renders twice), and the identity may move before the
 * router commits the stripped address: the next seed then read the reloaded
 * address as an opened link and kept the filter. Pinned here:
 *
 *   - a first render thrown away, and the identity moving before the address
 *     is committed, both still drop it;
 *   - the same list under its canonical address is the reloaded one, another
 *     object or view is not;
 *   - an in-app link applies: after a reload of another page or list, before
 *     the reloaded list was ever drawn, and to the same list once it was;
 *   - Back after the reload lands on the list without the filter.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, cleanup, act, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation } from 'react-router-dom';

const { perms } = vi.hoisted(() => ({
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
// The grid registers `object-grid` on import.
import '@object-ui/plugin-grid';
import { loadSpecUiRenderSchemas } from '@object-ui/react';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { LIST_FILTER_PARAM } from './userFilterUrlState';
import { isReloadedList, useObjectViewListUrlState, useObjectViewUrlFilters } from './objectViewListUrlState';
import { resetListDraftStoreForTests } from './listDraftStore';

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
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
    },
    listViews: {
      all: { label: 'All', type: 'grid', columns: ['name', 'priority', 'status'] },
      sorted: { label: 'By name', type: 'grid', columns: ['name', 'priority'], sort: [{ field: 'name', order: 'asc' }] },
    },
  },
];

/** The list queries `ListView` issued, newest last. The record-count probe (`$top: 0`) is excluded. */
let listQueries: any[] = [];

function makeDataSource() {
  return {
    find: vi.fn(async (object: string, params: any) => {
      if (object === OBJ && params?.$top !== 0) listQueries.push(params);
      return { data: [], total: 0 };
    }),
    findOne: vi.fn(async () => null),
    queryGroupHeaders: vi.fn(async () => []),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

const lastQuery = () => listQueries[listQueries.length - 1];
const filterOf = (query: any) => JSON.stringify(query?.$filter ?? null);
const WAIT = { timeout: 10_000 };


function link(path: string, conditions: Record<string, string>) {
  const params = new URLSearchParams();
  params.set(LIST_FILTER_PARAM, JSON.stringify({
    logic: 'and',
    conditions: Object.entries(conditions).map(([field, value]) => ({ field, operator: 'equals', value })),
  }));
  return `${path}?${params.toString()}`;
}
const URGENT = { priority: 'urgent' };
const URGENT_TRIPLE = '"priority","=","urgent"';
const absolute = (address: string) => new URL(address, window.location.origin).href;

/** This document is a reload of `address`, as `performance` reports it. */
function reloaded(address: string) {
  vi.spyOn(performance, 'getEntriesByType').mockImplementation(((kind: string) =>
    kind === 'navigation' ? [{ type: 'reload', name: absolute(address) } as unknown as PerformanceEntry] : []) as typeof performance.getEntriesByType);
  window.history.replaceState(null, '', address);
}

function mountHost(entries: string[], wrap: (page: React.ReactElement) => React.ReactElement = (page) => page) {
  // The browser's address bar follows the router.
  window.history.replaceState(null, '', entries[entries.length - 1]);
  const dataSource = makeDataSource();
  let navigate: ReturnType<typeof useNavigate> = () => {};
  let location = { pathname: '', search: '' };
  function Probe() {
    navigate = useNavigate();
    location = useLocation();
    return null;
  }
  const page = wrap(<ObjectView dataSource={dataSource} objects={OBJECTS as any} onEdit={() => {}} />);
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
        <Probe />
        <Routes>
          <Route path="/elsewhere" element={<div>elsewhere</div>} />
          <Route path="/apps/:appName/:objectName/view/:viewId" element={page} />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  return {
    pathname: () => location.pathname,
    filterParam: () => new URLSearchParams(location.search).get(LIST_FILTER_PARAM),
    go: async (to: string | number) => {
      await act(async () => {
        if (typeof to === 'number') navigate(to);
        else {
          window.history.replaceState(null, '', to);
          navigate(to);
        }
      });
    },
  };
}
type Host = ReturnType<typeof mountHost>;

/** The list is drawn, and its query, toolbar and address say the same: no filter. */
async function expectNoFilter(host: Host) {
  await screen.findByTestId('condition-add-filter', undefined, WAIT);
  await waitFor(() => {
    expect(listQueries.length).toBeGreaterThan(0);
    expect(host.filterParam()).toBeNull();
    expect(screen.queryByTestId('filter-chip-priority')).toBeNull();
  }, WAIT);
  expect(listQueries.map(filterOf).join()).not.toContain('priority');
}
/** All three show the link's filter. */
async function expectUrgent(host: Host) {
  await screen.findByTestId('filter-chip-priority', undefined, WAIT);
  await waitFor(() => expect(filterOf(lastQuery())).toContain(URGENT_TRIPLE), WAIT);
  expect(host.filterParam()).toContain('urgent');
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListDraftStoreForTests();
  listQueries = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('a reload of a list drops its unsaved filter every time (objectstack#44701)', () => {
  const ALL = link(`${VIEW}/all`, URGENT);

  it('a first render React throws away (a part of the page suspends) does not spend the answer', async () => {
    let release: () => void = () => {};
    let ready = false;
    const load = new Promise<void>((resolve) => {
      release = () => { ready = true; resolve(); };
    });
    let thrownAway = 0;
    function LazyPart() {
      if (!ready) {
        thrownAway += 1;
        throw load;
      }
      return null;
    }
    reloaded(ALL);
    const host = mountHost([ALL], (page) => (
      <React.Suspense fallback={<div>loading</div>}>{page}<LazyPart /></React.Suspense>
    ));
    await screen.findByText('loading', undefined, WAIT);
    expect(thrownAway).toBeGreaterThan(0);
    await act(async () => { release(); });
    await expectNoFilter(host);
  });

  it('StrictMode, which renders and mounts twice, drops it too', async () => {
    reloaded(ALL);
    await expectNoFilter(mountHost([ALL], (page) => <React.StrictMode>{page}</React.StrictMode>));
  });

  interface Shown { view: string; params?: URLSearchParams; viewResolving?: boolean }
  /** The page's two URL-state hooks at `address`, with the router's writes asked for and not on screen yet. */
  async function mountState(address: string, initial: Shown) {
    const listUrlSchemas = await loadSpecUiRenderSchemas();
    const setSearchParams = vi.fn();
    const searchParams = new URLSearchParams(address.slice(address.indexOf('?')));
    const hook = renderHook(
      ({ view, params = searchParams, viewResolving = false }: Shown) => {
        const state = useObjectViewListUrlState({
          objectName: OBJ,
          objectDef: OBJECTS[0] as any,
          activeView: { id: view } as any,
          viewResolving,
          listDraft: {},
          perms: perms as any,
          user: { id: 'u1' } as any,
          searchParams: params,
          setSearchParams,
          listUrlSchemas,
        });
        return { ...state, ...useObjectViewUrlFilters({ ...state, searchParams: params, setSearchParams }) };
      },
      {
        initialProps: initial,
        wrapper: ({ children }) => <MemoryRouter initialEntries={[address]}>{children}</MemoryRouter>,
      },
    );
    return { ...hook, seed: () => hook.result.current.listSeedRef.current, written: () => setSearchParams.mock.lastCall![0] as URLSearchParams };
  }

  it('the identity moving before the stripped address is committed: the second seed is the view\'s own too', async () => {
    const address = link(`${VIEW}/mine`, URGENT);
    reloaded(address);
    const { rerender, seed, written } = await mountState(address, { view: 'all' });
    expect(seed()).toMatchObject({ key: `${OBJ}-all`, source: 'storage', reset: true });

    // The saved views arrive, and the view the address names becomes the open one.
    rerender({ view: 'mine' });
    expect(seed()).toMatchObject({ key: `${OBJ}-mine`, source: 'storage', reset: true });
    expect(seed()?.state.filters).toBeUndefined();
    const stripped = written();
    expect(stripped.has(LIST_FILTER_PARAM)).toBe(false);

    // The stripped address is on screen: the reload is over, and the same state is a link's.
    rerender({ view: 'mine', params: stripped });
    rerender({ view: 'mine' });
    expect(seed()?.source).toBe('url');
  });

  it('a quick filter goes too when the view the address names is resolved late, and is gone', async () => {
    const address = `${VIEW}/gone?uf_status=open`;
    reloaded(address);
    const { rerender, seed, written, result } = await mountState(address, { view: 'all', viewResolving: true });
    expect(seed()).toBeUndefined();
    rerender({ view: 'all' });
    expect(seed()).toMatchObject({ source: 'storage', reset: true });
    expect(result.current.initialUfSelections).toBeUndefined();
    expect(written().toString()).toBe('');
  });

  it('the page moved the reloaded list onto its canonical address first: still that list', async () => {
    reloaded(link(`/apps/demo_alias/${OBJ}`, URGENT));
    await expectNoFilter(mountHost([ALL]));
  });

  it('an in-app link to the same list, once the reloaded list is on screen, applies', async () => {
    reloaded(ALL);
    const host = mountHost([ALL]);
    await expectNoFilter(host);
    await host.go(ALL);
    await expectUrgent(host);
    // Back undoes the link: the list as the reload left it.
    listQueries = [];
    await host.go(-1);
    await expectNoFilter(host);
  });

  it('an in-app link to the reloaded address, when the reader left before the list was drawn, applies', async () => {
    reloaded(ALL);
    const host = mountHost(['/elsewhere']);
    await host.go(ALL);
    await expectUrgent(host);
  });

  it('CONTROL: after a reload of another list, or of a page that is no list, an in-app link applies', async () => {
    for (const other of [link(`${VIEW}/sorted`, URGENT), `/apps/demo/${OBJ}/record/1`, '/apps/demo/ai-chat']) {
      cleanup();
      resetListDraftStoreForTests();
      vi.restoreAllMocks();
      reloaded(other);
      const host = mountHost(['/elsewhere']);
      await host.go(ALL);
      await expectUrgent(host);
    }
  });

  it('CONTROL: Back to the reloaded list, from another view and from another page, opens it without the filter', async () => {
    reloaded(ALL);
    const host = mountHost([ALL]);
    await expectNoFilter(host);

    await host.go(`${VIEW}/sorted`);
    await waitFor(() => expect(lastQuery().$orderby).toEqual([{ field: 'name', order: 'asc' }]), WAIT);
    await host.go(-1);
    await waitFor(() => expect(lastQuery().$orderby).toBeUndefined(), WAIT);
    expect(host.pathname()).toBe(`${VIEW}/all`);
    await expectNoFilter(host);

    await host.go('/elsewhere');
    await screen.findByText('elsewhere', undefined, WAIT);
    listQueries = [];
    await host.go(-1);
    expect(host.pathname()).toBe(`${VIEW}/all`);
    await expectNoFilter(host);
  });
});

describe('isReloadedList — the list is compared, not the address (objectstack#44701)', () => {
  const at = (address: string, reloadedAddress: string) => {
    const now = new URL(absolute(address));
    return isReloadedList(new URL(absolute(reloadedAddress)), now.pathname, now.searchParams);
  };
  const LIST = '/apps/demo/task';

  it.each([
    ['the address itself, under the console\'s mount', link(`${LIST}/view/all`, URGENT), `/_console${link(`${LIST}/view/all`, URGENT)}`],
    ['the app\'s name alias moved to its address', link('/apps/com.demo/task', URGENT), link(LIST, URGENT)],
    ['a short view name made whole', link(`${LIST}/view/task.all`, URGENT), link(`${LIST}/view/all`, URGENT)],
    ['the view filled in where the address named none', link(`${LIST}/view/all`, URGENT), link(LIST, URGENT)],
    ['`?view=` moved into the path', link(`${LIST}/view/all`, URGENT), `${link(LIST, URGENT)}&view=all`],
    ['a page alone', `${LIST}?uf__page=3`, `${LIST}?uf__page=3`],
  ])('the same list: %s', (_name, now, was) => {
    expect(at(now, was)).toBe(true);
  });

  it.each([
    ['another object', link('/apps/demo/project', URGENT), link(LIST, URGENT)],
    ['another view', link(`${LIST}/view/mine`, URGENT), link(`${LIST}/view/all`, URGENT)],
    ['another state', link(LIST, { priority: 'low' }), link(LIST, URGENT)],
    ['another page of the list', `${LIST}?uf__page=2`, `${LIST}?uf__page=3`],
    ['the stripped address', LIST, link(LIST, URGENT)],
    ['a record of the object', link(LIST, URGENT), `${link(`${LIST}/record/1`, URGENT)}`],
  ])('not the reloaded one: %s', (_name, now, was) => {
    expect(at(now, was)).toBe(false);
  });

  it('no reload: never', () => {
    expect(isReloadedList(undefined, LIST, new URL(absolute(link(LIST, URGENT))).searchParams)).toBe(false);
  });
});
