/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43421 — a link to the list already on screen applies.
 *
 * The assistant docked beside a list answers with "Open all N in the list": a
 * link to the same object and view, with a `uf__filter` the page did not
 * write. Pressing it changed the address and left the list as it was. Pinned
 * here, inside ONE mounted page:
 *
 *   - two such navigations with two different filters each reach the query,
 *     the filter chip and the address, as a freshly opened link does;
 *   - a link whose filter the gate refuses is refused whole, with the notice;
 *   - Back returns to the list as it was before each link;
 *   - a link naming another view of the same object switches view and filters;
 *   - the list's own edits (search) never reload it from the address.
 *   - objectstack#45141: the SAME link applies again once the reader changed
 *     the list it opened (removed the filter, pressed Discard), and one that
 *     is refused is refused again.
 *
 * The page, `plugin-view`'s `ObjectView` and `plugin-list`'s `ListView` render
 * for real; the list's query is read at the data source.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate, useLocation, useNavigationType } from 'react-router-dom';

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
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { LIST_FILTER_PARAM, LIST_SEARCH_PARAM } from './userFilterUrlState';
import { resetListDraftStoreForTests } from './listDraftStore';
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
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));

interface Host {
  search: () => string;
  pathname: () => string;
  navigations: () => string[];
  go: (to: string | number) => Promise<void>;
}

async function mountHost(entries: string[]): Promise<Host> {
  const dataSource = makeDataSource();
  const seen: Array<{ type: string; pathname: string; search: string }> = [];
  let navigate: ReturnType<typeof useNavigate> = () => {};
  function Probe() {
    navigate = useNavigate();
    const location = useLocation();
    const type = useNavigationType();
    React.useEffect(() => {
      seen.push({ type, pathname: location.pathname, search: location.search });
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

/** The address the assistant's "Open all N in the list" carries. */
function link(path: string, filter: unknown) {
  const params = new URLSearchParams();
  params.set(LIST_FILTER_PARAM, JSON.stringify(filter));
  return `${path}?${params.toString()}`;
}

const equals = (field: string, value: string) => ({ logic: 'and', conditions: [{ field, operator: 'equals', value }] });
const URGENT = equals('priority', 'urgent');
const DONE = equals('status', 'done');
const filterParamOf = (host: Host) => new URLSearchParams(host.search()).get(LIST_FILTER_PARAM);

beforeEach(() => {
  cleanup();
  localStorage.clear();
  resetListDraftStoreForTests();
  listQueries = [];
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

describe('a link to the list already on screen applies (objectstack#43421)', () => {
  it('two links with two filters, one after the other: each reaches the query, the chip and the address; Back undoes each', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    expect(filterOf(lastQuery())).toBe('null');
    expect(screen.queryByTestId('filter-chip-priority')).toBeNull();

    await host.go(link(`${VIEW}/all`, URGENT));
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(screen.getByTestId('filter-chip-priority')).toBeTruthy();
    expect(JSON.parse(filterParamOf(host)!)).toEqual(URGENT);

    await host.go(link(`${VIEW}/all`, DONE));
    expect(filterOf(lastQuery())).toContain('"status","=","done"');
    // The second link's filter is the WHOLE filter: nothing of the first stays.
    expect(filterOf(lastQuery())).not.toContain('priority');
    expect(screen.getByTestId('filter-chip-status')).toBeTruthy();
    expect(screen.queryByTestId('filter-chip-priority')).toBeNull();
    expect(JSON.parse(filterParamOf(host)!)).toEqual(DONE);
    expect(toast.warning).not.toHaveBeenCalled();

    // Back: the list as it was before the second link, then before the first.
    await host.go(-1);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(filterOf(lastQuery())).not.toContain('status');
    expect(screen.getByTestId('filter-chip-priority')).toBeTruthy();
    await host.go(-1);
    expect(filterOf(lastQuery())).toBe('null');
    expect(screen.queryByTestId('filter-chip-priority')).toBeNull();
    expect(host.pathname()).toBe(`${VIEW}/all`);
    await host.go(-1);
    expect(host.pathname()).toBe('/elsewhere');
  });

  it('a link whose filter names a field the object does not declare is refused whole, with the notice, as on a fresh open', async () => {
    const host = await mountHost([link(`${VIEW}/all`, URGENT)]);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');

    await host.go(link(`${VIEW}/all`, {
      logic: 'and',
      conditions: [
        { field: 'ghost', operator: 'equals', value: 'x' },
        { field: 'status', operator: 'equals', value: 'done' },
      ],
    }));
    // The view's own (empty) filter: neither the link's surviving condition
    // nor the list's earlier filter.
    expect(lastQuery().$filter).toBeUndefined();
    expect(filterParamOf(host)).toBeNull();
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it('a link naming another view of the same object switches the view and applies its filter', async () => {
    const host = await mountHost([link(`${VIEW}/all`, URGENT)]);
    await host.go(link(`${VIEW}/sorted`, DONE));
    expect(host.pathname()).toBe(`${VIEW}/sorted`);
    expect(filterOf(lastQuery())).toContain('"status","=","done"');
    expect(filterOf(lastQuery())).not.toContain('priority');
    expect(lastQuery().$orderby).toEqual([{ field: 'name', order: 'asc' }]);
  });

  it('CONTROL: the list\'s own edits after a link never reload it from the address', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    await host.go(link(`${VIEW}/all`, URGENT));
    const navigationsBefore = host.navigations().length;
    // A node of the list's own toolbar: a reseed remounts the list, and this
    // node with it.
    const chip = screen.getByTestId('filter-chip-priority');

    fireEvent.click(screen.getByTestId('search-icon-button'));
    for (const value of ['a', 'ac', 'acm']) {
      fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value } });
    }
    await settle();
    expect(new URLSearchParams(host.search()).get(LIST_SEARCH_PARAM)).toBe('acm');
    expect(lastQuery().$search).toBe('acm');
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    // Every write was the list's own: replaced, and the list kept on screen.
    expect(host.navigations().slice(navigationsBefore).every((type) => type === 'REPLACE')).toBe(true);
    expect(chip.isConnected).toBe(true);
    // The search box still holds the term typed: no remount reset it.
    expect((screen.getByPlaceholderText(/search/i) as HTMLInputElement).value).toBe('acm');
    expect(toast.warning).not.toHaveBeenCalled();
  });
});

describe('the same link followed again applies again (objectstack#45141)', () => {
  const LINK = link(`${VIEW}/all`, URGENT);

  /** The query, the toolbar and the address all show the link's filter. */
  const expectUrgent = (host: Host) => waitFor(() => {
    expect(JSON.parse(filterParamOf(host) ?? 'null')).toEqual(URGENT);
    expect(filterOf(lastQuery())).toContain('"priority","=","urgent"');
    expect(screen.getByTestId('filter-chip-priority')).toBeTruthy();
  });
  /** None of the three shows a filter. */
  const expectNoFilter = (host: Host) => waitFor(() => {
    expect(filterParamOf(host)).toBeNull();
    expect(filterOf(lastQuery())).toBe('null');
    expect(screen.queryByTestId('filter-chip-priority')).toBeNull();
  });

  it('after the reader removed its filter, each time; Back and Forward still open each entry\'s own list', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    for (let round = 0; round < 2; round += 1) {
      await host.go(LINK);
      await expectUrgent(host);
      fireEvent.click(screen.getByTestId('filter-chip-remove-priority'));
      await expectNoFilter(host);
    }
    await host.go(LINK);
    await expectUrgent(host);

    await host.go(-1);
    await expectNoFilter(host);
    await host.go(1);
    await expectUrgent(host);
  });

  it('after Discard', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    await host.go(LINK);
    await expectUrgent(host);
    fireEvent.click(screen.getByTestId('list-draft-discard'));
    await expectNoFilter(host);

    await host.go(LINK);
    await expectUrgent(host);
  });

  it('a refused link is refused again: the notice comes back and the address loses the filter', async () => {
    const REFUSED = link(`${VIEW}/all`, equals('ghost', 'x'));
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    for (const notices of [1, 2]) {
      await host.go(REFUSED);
      await expectNoFilter(host);
      expect(toast.warning).toHaveBeenCalledTimes(notices);
    }
  });

  it('Back to an entry whose list was changed on a later one opens the list its address names', async () => {
    const host = await mountHost(['/elsewhere', `${VIEW}/all`]);
    await host.go(LINK);
    // An entry that keeps the list's state, as opening a record pushes one.
    await host.go(`${LINK}&side=1`);
    fireEvent.click(screen.getByTestId('filter-chip-remove-priority'));
    await expectNoFilter(host);
    await host.go(-1);
    await expectUrgent(host);
  });
});
