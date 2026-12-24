/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#44064 — after Reset, keyboard focus is on the list's toolbar.
 *
 * A reset builds the list anew, the pressed button with it, and focus fell to
 * the page: the next Tab started at the top. The first block presses Reset on
 * the real page (`ObjectView`, `plugin-view`'s `ObjectView`, `ListView`), wide
 * and on a phone. The second holds the hook to the focus it may not take, on a
 * host that decides when the toolbar is drawn.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const { perms } = vi.hoisted(() => ({
  // ⚠️ ONE stable object: `ListView` names `perms` in its fetch dependency
  // list, so a fresh object per call loops the fetch (see objectui#10046's pin).
  perms: {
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
import { useToolbarFocusAfterReset } from './ListDraftActions';
import { resetListDraftStoreForTests } from './listDraftStore';
import { LIST_FILTER_PARAM } from './userFilterUrlState';

const OBJ = 'reset_task';
const OBJECTS = [
  {
    name: OBJ,
    label: 'Task',
    fields: {
      id: { type: 'text', label: 'Id' },
      name: { type: 'text', label: 'Name' },
      status: { type: 'select', label: 'Status', options: [{ label: 'Open', value: 'open' }, { label: 'Done', value: 'done' }] },
    },
    listViews: { all: { label: 'All', type: 'grid', columns: ['name', 'status'] } },
  },
];

/** The list page, opened from a link that carries a filter: the reader's draft. */
function mountFilteredList() {
  const dataSource = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    queryGroupHeaders: vi.fn(async () => []),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
  const params = new URLSearchParams();
  params.set(LIST_FILTER_PARAM, JSON.stringify({ logic: 'and', conditions: [{ field: 'status', operator: 'equals', value: 'done' }] }));
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJ}/view/all?${params.toString()}`]}>
        <Routes>
          <Route
            path="/apps/:appName/:objectName/view/:viewId"
            element={<ObjectView dataSource={dataSource} objects={OBJECTS as any} onEdit={() => {}} />}
          />
        </Routes>
      </MemoryRouter>
    </ExpressionProvider>,
  );
}

/** A window of this width, for the reads of `innerWidth` and of `matchMedia`. */
function windowOf(width: number) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: width <= Number(/max-width:\s*([\d.]+)px/.exec(query)?.[1] ?? -1) || width >= Number(/min-width:\s*([\d.]+)px/.exec(query)?.[1] ?? Infinity),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  }));
}

beforeEach(() => {
  localStorage.clear();
  resetListDraftStoreForTests();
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
  vi.clearAllMocks();
});

describe('Reset on the list page (objectstack#44064)', () => {
  it('desktop: focus goes from Reset to Filter in the new toolbar', async () => {
    windowOf(1280);
    mountFilteredList();
    const reset = await screen.findByTestId('list-draft-discard');
    const before = screen.getByTestId('condition-add-filter');
    act(() => reset.focus());
    fireEvent.click(reset);

    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('condition-add-filter')).toHaveFocus());
    // The list was built anew: the old toolbar's own button could not have kept focus.
    expect(before.isConnected).toBe(false);
  });

  it('phone: focus goes from Reset, in the Update view menu, to the Filter chip', async () => {
    windowOf(390);
    mountFilteredList();
    const trigger = await screen.findByTestId('list-draft-compact');
    expect(screen.getByTestId('phone-list-toolbar')).toContainElement(trigger);
    act(() => trigger.focus());
    fireEvent.keyDown(trigger, { key: 'Enter' });
    const reset = await screen.findByTestId('list-draft-compact-discard');
    act(() => reset.focus());
    fireEvent.click(reset);

    await waitFor(() => expect(screen.queryByTestId('list-draft')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('phone-filter-chip')).toHaveFocus());
  });
});

/** A page whose reset drops its list, and which draws the new one when told to. */
function Host({ toolbar }: { toolbar: React.ReactNode }) {
  const [list, setList] = React.useState<'old' | 'none' | 'new'>('old');
  const { handleResetView, toolbarFocus } = useToolbarFocusAfterReset(() => setList('none'));
  return (
    <>
      <input data-testid="elsewhere" />
      <button type="button" data-testid="draw" onClick={() => setList('new')}>Draw</button>
      <button type="button" data-testid="drop" onClick={() => setList('none')}>Drop</button>
      {list === 'old' && <button type="button" data-testid="reset" onClick={handleResetView}>Reset</button>}
      {list === 'new' && (
        <section>
          <button type="button" data-testid="view-name">All</button>
          <div data-slot="list-condition-row">{toolbar}{toolbarFocus}</div>
        </section>
      )}
    </>
  );
}
const FILTER = <button type="button" data-testid="filter" data-filter-add-stop="">Filter</button>;
const SORT = <button type="button" data-testid="sort">Sort</button>;
/** Resets as the keyboard does; the new list is not drawn yet. */
const reset = () => {
  const control = screen.getByTestId('reset');
  act(() => control.focus());
  fireEvent.click(control);
  expect(control.isConnected).toBe(false);
  expect(document.body).toHaveFocus();
};
/** The new list arrives on its own: no press, and the button that stands for it takes no focus. */
const draw = () => fireEvent.click(screen.getByTestId('draw'));

describe('useToolbarFocusAfterReset (objectstack#44064)', () => {
  it.each([
    ['Filter', 'filter', <>{SORT}{FILTER}</>],
    ['the first button where there is no Filter', 'sort', SORT],
    ['the row above where there is no button', 'view-name', null],
  ])('waits for a toolbar that is drawn later, then goes to %s', (_name, target, toolbar) => {
    render(<Host toolbar={toolbar} />);
    reset();
    draw();
    expect(screen.getByTestId(target)).toHaveFocus();
  });

  it('leaves focus the reader has put somewhere else', () => {
    render(<Host toolbar={FILTER} />);
    reset();
    act(() => screen.getByTestId('elsewhere').focus());
    draw();
    expect(screen.getByTestId('elsewhere')).toHaveFocus();
  });

  it('takes no focus when the reset took none', () => {
    render(<Host toolbar={FILTER} />);
    expect(document.body).toHaveFocus();
    // As after a save that ends while nothing on the page has focus.
    fireEvent.click(screen.getByTestId('reset'));
    draw();
    expect(document.body).toHaveFocus();
  });

  it.each([
    ['key', () => fireEvent.keyDown(document.body, { key: 'Tab' })],
    ['press', () => fireEvent.pointerDown(document.body)],
  ])('stops waiting at the reader\'s next %s: a toolbar drawn after it takes no focus', (_name, touch) => {
    render(<Host toolbar={FILTER} />);
    reset();
    touch();
    draw();
    expect(document.body).toHaveFocus();
  });

  it('gives focus once: a list drawn again later takes none', () => {
    render(<Host toolbar={FILTER} />);
    reset();
    draw();
    expect(screen.getByTestId('filter')).toHaveFocus();
    fireEvent.click(screen.getByTestId('drop'));
    draw();
    expect(screen.getByTestId('filter')).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });
});
