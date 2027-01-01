/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#47154 — going from one object's list to another's asks the new
 * object for its OWN columns, from the first request.
 *
 * One mounted page walks from object to object, and the new object's view
 * answers (`listViews`, `listViewOverrides`) land after its first list read.
 * Until they did, the previous object's rows still joined the new object's
 * tabs: an object that declares no list view opened on the previous object's
 * default view, and the server refused the read with a 400 for a column it
 * does not have. The answers here are HELD until the first read has gone out.
 *
 * Everything renders for real (`ObjectView`, `plugin-view`, `ListView`), with
 * the `ObjectView.lateViewAnswerOneRead-35536` harness's mocks.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useNavigate } from 'react-router-dom';
// The page loads these on demand; paying the load at collection keeps it out
// of every case's clocked window (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // ⚠️ STABLE identities, on purpose. `ListView` names `perms` in the same
  // fetch dependency list, so a mock returning a FRESH object per call loops
  // the fetch on its own (measured: thousands of queries in one test) and
  // measures the mock instead of the host.
  const perms = {
    check: () => ({ allowed: true }),
    checkField: () => true,
    getFieldPermissions: () => [],
    getRowFilter: () => undefined,
    getObjectApiOperations: () => undefined,
    roles: [],
    isLoaded: false,
    hasCapabilities: () => true,
    can: () => true,
    cannot: () => false,
  };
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
import { ExpressionProvider } from '../providers/ExpressionProvider';

/** Declares its view, and the server lists one more, shared one. */
const PROJECT = {
  name: 'duly_project',
  label: 'Project',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    budget: { type: 'number', label: 'Budget' },
  },
  listViews: { all: { label: 'All projects', type: 'grid', columns: ['name', 'budget'] } },
};
/** Declares no list view: its list is the generated one, over its own fields. */
const ACCOUNT = {
  name: 'duly_account',
  label: 'Account',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    industry: { type: 'text', label: 'Industry' },
  },
};
/** Declares a view under the SAME id as the project's. */
const CONTACT = {
  name: 'duly_contact',
  label: 'Contact',
  fields: {
    id: { type: 'text', label: 'Id' },
    name: { type: 'text', label: 'Name' },
    email: { type: 'text', label: 'Email' },
  },
  listViews: {
    all: { label: 'All contacts', type: 'grid', columns: ['name', 'email'], sort: [{ field: 'email', order: 'asc' }] },
  },
};
const OBJECTS = [PROJECT, ACCOUNT, CONTACT];

const PROJECT_ROWS = [
  { ...PROJECT.listViews.all, name: 'all', object: PROJECT.name, isDefault: true },
  { name: `${PROJECT.name}.big`, object: PROJECT.name, label: 'Big ones', type: 'grid', columns: ['name', 'budget'] },
];

/** The list queries issued, by object; the record-count probe (`$top: 0`) is excluded. */
let queries: Array<{ object: string; params: any }> = [];
const readsOf = (object: string) => queries.filter((q) => q.object === object).map((q) => q.params);

/** The view answers not given yet, by object. */
let held: Record<string, Array<() => void>> = {};
const hold = <T,>(object: string, answer: T) =>
  new Promise<T>((resolve) => { (held[object] ??= []).push(() => resolve(answer)); });

function makeDataSource(views: Record<string, any[]>, overrides: Record<string, Record<string, any>> = {}) {
  return {
    find: vi.fn(async (object: string, params: any) => {
      if (params?.$top !== 0 && OBJECTS.some((o) => o.name === object)) queries.push({ object, params });
      return { data: [], total: 0 };
    }),
    listViews: vi.fn((object: string) => hold(object, views[object] ?? [])),
    listViewOverrides: vi.fn((object: string) => hold(object, overrides[object] ?? {})),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/** Long enough for a read a step schedules to have gone out: the cases pin that no further one does. */
// eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that nothing more is read
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));

async function openProjects(dataSource: any) {
  let navigate: (to: string) => void = () => {};
  function NavGrab() {
    navigate = useNavigate();
    return null;
  }
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={[`/apps/demo/${PROJECT.name}`]}>
        <NavGrab />
        <Routes>
          <Route
            path="/apps/:appName/:objectName"
            element={<ObjectView dataSource={dataSource} objects={OBJECTS} onEdit={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  await waitFor(() => expect(held[PROJECT.name]).toHaveLength(2));
  const host = {
    /** Give every view answer held for `object`. */
    answer: async (object: string) => {
      const waiting = held[object] ?? [];
      expect(waiting.length).toBeGreaterThan(0);
      held[object] = [];
      await act(async () => waiting.forEach((give) => give()));
      await waitFor(() => expect(readsOf(object).length).toBeGreaterThan(0));
      await settle();
    },
    go: async (object: string) => {
      const before = readsOf(object).length;
      await act(async () => navigate(`/apps/demo/${object}`));
      await waitFor(() => expect(readsOf(object).length).toBeGreaterThan(before));
      await settle();
    },
  };
  await host.answer(PROJECT.name);
  return host;
}

beforeEach(() => {
  cleanup();
  localStorage.clear();
  queries = [];
  held = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('objectstack#47154 — the first list read after a switch is the new object\'s own', () => {
  it('asks an object with no declared view for its own columns only, once', async () => {
    const host = await openProjects(makeDataSource({ [PROJECT.name]: PROJECT_ROWS }));
    // The previous object's list did ask for its own column.
    expect(JSON.stringify(readsOf(PROJECT.name).at(-1).$select)).toContain('budget');

    await host.go(ACCOUNT.name);
    // The read went out before the account's answer: the posture under test.
    expect(readsOf(ACCOUNT.name)).toHaveLength(1);
    expect(readsOf(ACCOUNT.name)[0].$select).toContain('industry');
    expect(readsOf(ACCOUNT.name)[0].$select).not.toContain('budget');

    await host.answer(ACCOUNT.name);
    expect(readsOf(ACCOUNT.name)).toHaveLength(1);
  });

  it('never lays a stored override of one object over the other\'s view of the same id', async () => {
    const host = await openProjects(makeDataSource(
      {},
      { [PROJECT.name]: { all: { name: 'all', object: PROJECT.name, sort: [{ field: 'budget', order: 'desc' }] } } },
    ));
    // The project's override applies to the project.
    expect(readsOf(PROJECT.name).at(-1).$orderby).toEqual([{ field: 'budget', order: 'desc' }]);

    await host.go(CONTACT.name);
    await host.answer(CONTACT.name);
    expect(readsOf(CONTACT.name).map((p) => p.$orderby)).toEqual([[{ field: 'email', order: 'asc' }]]);
  });

  it('keeps the saved views when the reader comes back, and reads the list once', async () => {
    const host = await openProjects(makeDataSource({ [PROJECT.name]: PROJECT_ROWS }));
    await host.go(ACCOUNT.name);
    await host.answer(ACCOUNT.name);
    const before = readsOf(PROJECT.name).length;

    await host.go(PROJECT.name);
    await host.answer(PROJECT.name);
    expect(readsOf(PROJECT.name)).toHaveLength(before + 1);
    expect(readsOf(PROJECT.name).at(-1).$select).toContain('budget');

    fireEvent.click(screen.getByTestId('list-view-switcher'));
    expect(await screen.findByTestId(`view-switcher-row-${PROJECT.name}.big`)).toBeTruthy();
  });
});
