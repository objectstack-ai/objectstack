/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#48074 — an open list takes up what was published of its views,
 * in place. The object page reads two things of its own about them, the saved
 * views (`listViews`) and the rows stored over the object's own views
 * (`listViewOverrides`): each once, when the page opened.
 *
 * Everything renders for real (`ObjectView`, `plugin-view`, `ListView`), with
 * the mocks of `ObjectView.lateViewAnswerOneRead-35536`.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, renderHook, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// The page reaches a dynamic `import('@objectstack/lint')`; paying its load at
// collection keeps it out of every case's clocked window.
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/lint';
import '@objectstack/metadata-core';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependency list.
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

vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false, toggle: () => {} }),
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { emitMetadataRefresh, subscribeMetadataRefresh } from '../assistant/assistantBus';
import { useDefinitionsRevision } from '@object-ui/react';

const OBJECT_NAME = 'duly_task';
const view = (over: Record<string, unknown>) => ({
  type: 'grid',
  columns: ['name'],
  data: { provider: 'object', object: OBJECT_NAME },
  ...over,
});
const OBJECTS = [
  {
    name: OBJECT_NAME,
    label: 'Task',
    fields: { id: { type: 'text', label: 'Id' }, name: { type: 'text', label: 'Name' }, stage: { type: 'text', label: 'Stage' } },
    listViews: { all: view({ label: 'All' }) },
  },
];

/** A query that should not come has this long to come. */
const quiet = () =>
  // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- only time proves that nothing is asked
  act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));

/** What the server holds of the views, and the list's own queries (the record-count probe left out). */
const server = { saved: [] as any[], stored: {} as Record<string, any> };
let listQueries: any[] = [];

async function open() {
  const dataSource = {
    find: vi.fn(async (object: string, params: any) => {
      if (object === OBJECT_NAME && params?.$top !== 0) listQueries.push(params);
      return { data: [], total: 0 };
    }),
    listViews: vi.fn(async () => structuredClone(server.saved)),
    listViewOverrides: vi.fn(async () => structuredClone(server.stored)),
    findOne: vi.fn(async () => null),
    create: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  } as any;
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT_NAME}/view/all`]}>
        <Routes>
          <Route
            path="/apps/:appName/:objectName/view/:viewId"
            element={<ObjectView dataSource={dataSource} objects={OBJECTS} onEdit={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  await waitFor(() => expect(listQueries).toHaveLength(1));
}

const publish = async (change: () => void) => {
  change();
  await act(async () => emitMetadataRefresh());
};

beforeEach(() => {
  cleanup();
  listQueries = [];
  server.saved = [];
  server.stored = {};
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'content-type': 'application/json' } })));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('the lists and forms are told after every subscriber, who dropped what the data adapter cached (objectstack#48074)', () => {
  const revision = () => {
    const { result, unmount } = renderHook(() => useDefinitionsRevision());
    unmount();
    return result.current;
  };
  const before = revision();
  let whenTold: number | undefined;
  const off = subscribeMetadataRefresh(() => { whenTold = revision(); });
  emitMetadataRefresh();
  off();
  expect(whenTold).toBe(before);
  expect(revision()).toBe(before + 1);
});

describe('an open list follows what is published of its views (objectstack#48074)', () => {
  it('a view published since is in the switcher, and the list on screen reads no rows again', async () => {
    await open();
    await publish(() => { server.saved = [view({ name: 'overdue', label: 'Overdue', object: OBJECT_NAME })]; });
    fireEvent.click(await screen.findByTestId('list-view-switcher'));
    await waitFor(() => expect(screen.getAllByTestId('view-switcher-row-overdue').at(-1)).toHaveTextContent('Overdue'));
    // eslint-disable-next-line object-ui/no-fixed-sleep-in-test -- proves that no rows are asked for again
    await quiet();
    expect(listQueries).toHaveLength(1);
  });

  it('a change published to the view on screen is read', async () => {
    await open();
    expect(listQueries[0].$orderby).toBeUndefined();
    await publish(() => { server.stored = { all: { sort: [{ field: 'name', order: 'desc' }] } }; });
    await waitFor(() => expect(listQueries.at(-1).$orderby).toEqual([{ field: 'name', order: 'desc' }]));
  });
});
