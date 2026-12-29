/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#37290 — New on a list opened from a related list's "View all"
 * (the record trail, objectstack#35601) seeds the child as the related tab's
 * New does (objectstack#37246, `relatedCreateSeedOf`): beside the parent pair,
 * each `dependsOn` field of the link takes the source record's value. The
 * trail holds the record's id alone, so the page reads the record once.
 *
 * Control: a link with no `dependsOn` writes the parent pair and reads nothing.
 * A read refused, empty or past `TRAIL_NEW_PARENT_READ_TIMEOUT_MS` opens the
 * form with the parent pair alone; New is pending while the read runs; a read
 * that settles after the address moved on opens nothing.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, fireEvent, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
// The page reaches `@objectstack/lint` through a dynamic import; its first load is paid at collection, not inside a case.
import '@objectstack/lint';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  return {
    ...actual,
    usePermissions: () => ({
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
    }),
    useFieldPermissions: () => ({ canRead: () => true, canWrite: () => true, permissions: [] }),
  };
});

vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: null }),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
  createAuthenticatedFetch: () => vi.fn(),
}));

// Heavy children, all orthogonal to the New path under test and each dragging in
// a plugin bundle — the same posture as the sibling create-affordance test on
// this page.
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));
vi.mock('./RecordDetailView', () => ({ RecordDetailView: () => null }));
vi.mock('./CreateViewDialog', () => ({ CreateViewDialog: () => null }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => ({}) }));

import { ObjectDataPage, TRAIL_NEW_PARENT_READ_TIMEOUT_MS } from './ObjectDataPage';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { RECORD_TRAIL_PARAM } from '../urlParams';
// The page's dynamic imports, paid at collection, never inside a case's clock
// (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const h = React.createElement;

const OBJECTS = [
  {
    name: 'contract',
    label: 'Contract',
    pluralLabel: 'Contracts',
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      account: { type: 'lookup', reference: 'account', label: 'Account' },
      opportunity: { type: 'lookup', reference: 'opportunity', label: 'Opportunity', dependsOn: ['account'] },
    },
  },
  {
    name: 'task',
    label: 'Task',
    pluralLabel: 'Tasks',
    managedBy: 'platform',
    fields: {
      id: { type: 'text', label: 'Id' },
      opportunity: { type: 'lookup', reference: 'opportunity', label: 'Opportunity' },
    },
  },
  ...(['visibleWhen', 'disabledWhen'] as const).map((key) => ({
    name: `line_${key.toLowerCase()}`,
    label: 'Line',
    pluralLabel: 'Lines',
    managedBy: 'platform',
    userActions: {
      create: { [key]: key === 'visibleWhen' ? "!(has(record.stage) && record.stage == 'closed')" : "has(record.stage) && record.stage == 'closed'" },
    },
    fields: { id: { type: 'text', label: 'Id' }, opportunity: { type: 'master_detail', reference: 'opportunity', label: 'Opportunity' } },
  })),
  { name: 'opportunity', label: 'Opportunity', pluralLabel: 'Opportunities', managedBy: 'platform', fields: { name: { type: 'text', label: 'Name' }, account: { type: 'lookup', reference: 'account', label: 'Account' } } },
  { name: 'account', label: 'Account', pluralLabel: 'Accounts', managedBy: 'platform', fields: { name: { type: 'text', label: 'Name' } } },
];

const TRAIL = encodeURIComponent(JSON.stringify([{ o: 'opportunity', i: 'O-1', t: 'Big deal' }]));

const readParent = async (object: string, id: string) =>
  (object === 'opportunity' && id === 'O-1' ? { id: 'O-1', name: 'Big deal', account: 'A-1' } : null);

function makeDataSource(findOne: (object: string, id: string) => Promise<unknown> = readParent) {
  return {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(findOne),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

function Probe() {
  const location = useLocation();
  return h('output', { 'data-testid': 'probe' }, `${location.pathname}${location.search}`);
}

/** Moves the address on (a filter change made while New's read is pending). */
function Mover() {
  const navigate = useNavigate();
  const location = useLocation();
  return h('button', { 'data-testid': 'move', onClick: () => navigate(`${location.pathname}${location.search}&moved=1`) }, 'move');
}

function renderAt(objectName: string, dataSource: any, trail = `&${RECORD_TRAIL_PARAM}=${TRAIL}`) {
  return render(
    h(ExpressionProvider, {
      user: { id: 'u1', name: 'Ada', profile: 'admin' },
      children: h(
        MemoryRouter,
        { initialEntries: [`/apps/demo/${objectName}/data?filter[opportunity]=O-1${trail}`] },
        h(Routes, null, h(Route, {
          path: '/apps/:appName/:objectName/data',
          element: h(React.Fragment, null, h(ObjectDataPage, { dataSource, objects: OBJECTS }), h(Probe), h(Mover)),
        })),
      ),
    }),
  );
}

const params = () => new URLSearchParams((screen.getByTestId('probe').textContent ?? '').split('?')[1] ?? '');
const newButton = () => document.querySelector('[data-testid="object-data-new-button"]') as HTMLButtonElement;
const clickNew = () => fireEvent.click(newButton());

beforeEach(() => {
  cleanup();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('New from a record trail seeds the dependsOn fields (objectstack#37290)', () => {
  it('opens the child form with the parent pair, then the dependsOn value read from the source record', async () => {
    const ds = makeDataSource();
    renderAt('contract', ds);
    clickNew();
    await waitFor(() => expect(params().get('form')).toBe('new'));
    expect(params().get('formObject')).toBe('contract');
    expect(params().getAll('formLink')).toEqual(['opportunity:O-1', 'account:A-1']);
    expect(ds.findOne).toHaveBeenCalledTimes(1);
    expect(ds.findOne).toHaveBeenCalledWith('opportunity', 'O-1');
  });

  it('CONTROL — a link with no dependsOn writes the parent pair alone and reads nothing', async () => {
    const ds = makeDataSource();
    renderAt('task', ds);
    clickNew();
    await waitFor(() => expect(params().get('form')).toBe('new'));
    expect(params().getAll('formLink')).toEqual(['opportunity:O-1']);
    expect(ds.findOne).not.toHaveBeenCalledWith('opportunity', 'O-1');
  });

  it('a refused parent read opens the form with the parent pair alone', async () => {
    const ds = makeDataSource(async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); });
    renderAt('contract', ds);
    clickNew();
    await waitFor(() => expect(params().get('form')).toBe('new'));
    expect(params().getAll('formLink')).toEqual(['opportunity:O-1']);
    expect(ds.findOne).toHaveBeenCalledWith('opportunity', 'O-1');
    expect(newButton().disabled).toBe(false);
  });

  it('a parent read that finds nothing opens the form with the parent pair alone', async () => {
    const ds = makeDataSource(async () => null);
    renderAt('contract', ds);
    clickNew();
    await waitFor(() => expect(params().get('form')).toBe('new'));
    expect(params().getAll('formLink')).toEqual(['opportunity:O-1']);
    expect(ds.findOne).toHaveBeenCalledWith('opportunity', 'O-1');
  });

  it('New is pending while the read runs, and a read that never settles opens the parent pair alone after the bound', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ds = makeDataSource(() => new Promise(() => {}));
    renderAt('contract', ds);
    clickNew();
    await waitFor(() => expect(newButton().disabled).toBe(true));
    expect(newButton().getAttribute('aria-busy')).toBe('true');
    expect(params().get('form')).toBeNull();
    await vi.advanceTimersByTimeAsync(TRAIL_NEW_PARENT_READ_TIMEOUT_MS);
    await waitFor(() => expect(params().get('form')).toBe('new'));
    expect(params().getAll('formLink')).toEqual(['opportunity:O-1']);
    expect(newButton().disabled).toBe(false);
  });

  it('a read that settles after the address moved on opens nothing and keeps the new address', async () => {
    let settle: (rec: unknown) => void = () => {};
    const ds = makeDataSource(() => new Promise((resolve) => { settle = resolve; }));
    renderAt('contract', ds);
    clickNew();
    await waitFor(() => expect(newButton().disabled).toBe(true));
    fireEvent.click(screen.getByTestId('move'));
    await waitFor(() => expect(params().get('moved')).toBe('1'));
    expect(newButton().disabled, 'still pending after the move (same mount)').toBe(true);
    settle({ id: 'O-1', account: 'A-1' });
    await waitFor(() => expect(newButton().disabled).toBe(false));
    // A stale open would write the address after the pending flag clears: let it land before reading.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    expect(params().get('form')).toBeNull();
    expect(params().getAll('formLink')).toEqual([]);
    expect(params().get('moved')).toBe('1');
  });
});

/**
 * objectstack#45599 — New here creates a child of the record the list was
 * opened from, so the child's `userActions.create` conditions read that record,
 * as the related list's own New does.
 */
describe("New from a record trail reads the child's create conditions against the source record (objectstack#45599)", () => {
  const under = (stage: string) => makeDataSource(async () => ({ id: 'O-1', stage }));
  const settled = async (ds: any) => {
    await waitFor(() => expect(ds.findOne).toHaveBeenCalledWith('opportunity', 'O-1'));
    // The answer itself, then the render it causes.
    await act(async () => { await ds.findOne.mock.results[0].value.catch(() => undefined); });
  };

  it('visibleWhen false for the source record: no New', async () => {
    renderAt('line_visiblewhen', under('closed'));
    await waitFor(() => expect(screen.getByTestId('probe')).toBeTruthy());
    await waitFor(() => expect(newButton()).toBeNull());
  });

  it('visibleWhen true for the source record: New', async () => {
    const ds = under('open');
    renderAt('line_visiblewhen', ds);
    await settled(ds);
    expect(newButton()).not.toBeNull();
  });

  it('disabledWhen true for the source record: New is greyed', async () => {
    renderAt('line_disabledwhen', under('closed'));
    await waitFor(() => expect(newButton().disabled).toBe(true));
  });

  it('a refused read of the source record leaves New as a list with no record in scope has it', async () => {
    const ds = makeDataSource(async () => { throw Object.assign(new Error('forbidden'), { status: 403 }); });
    renderAt('line_visiblewhen', ds);
    await settled(ds);
    expect(newButton()).not.toBeNull();
  });

  it('CONTROL — a list opened from no record reads none', async () => {
    const ds = under('closed');
    renderAt('line_visiblewhen', ds, '');
    await waitFor(() => expect(newButton()).not.toBeNull());
    expect(ds.findOne).not.toHaveBeenCalledWith('opportunity', 'O-1');
  });
});
