/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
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
 *
 * objectstack#44351 — the same after "Save as my view" and a rename, whose
 * dialog has no control to give focus back to, and after Reset on the data
 * page, which disables its own button.
 *
 * objectstack#44461 — the same when that dialog is left without a save: Escape
 * and Cancel go back to the control the dialog was opened from.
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
import { ObjectDataPage } from './ObjectDataPage';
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
      project: { type: 'lookup', label: 'Project', reference: 'project' },
    },
    listViews: { all: { label: 'All', type: 'grid', columns: ['name', 'status'] } },
  },
  { name: 'project', label: 'Project', nameField: 'name', fields: { name: { type: 'text', label: 'Name' } } },
];

/** A server that keeps the reader's own views. */
function makeDataSource(mine: Array<Record<string, unknown>> = []) {
  return {
    find: vi.fn(async (resource: string) => (resource === 'sys_personal_view' ? { data: [...mine], total: mine.length } : { data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    queryGroupHeaders: vi.fn(async () => []),
    create: vi.fn(async (_resource: string, data: Record<string, unknown>) => {
      const row = { id: `pv_${mine.length + 1}`, ...data };
      mine.push(row);
      return row;
    }),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
  } as any;
}

/** The list page, opened from a link that carries a filter: the reader's draft. */
function mountFilteredList(mine?: Array<Record<string, unknown>>) {
  const dataSource = makeDataSource(mine);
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
  return dataSource;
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

/** Opens "Save as my view" from the menu `trigger` opens, and types a name. */
async function nameTheView(trigger: string) {
  const button = await screen.findByTestId(trigger);
  act(() => button.focus());
  fireEvent.keyDown(button, { key: 'Enter' });
  fireEvent.click(await screen.findByTestId('list-draft-save-as'));
  const input = await screen.findByTestId('personal-view-name-input');
  await waitFor(() => expect(input).toHaveFocus());
  fireEvent.change(input, { target: { value: 'Mine' } });
  return input;
}

describe('Save as my view on the list page (objectstack#44351)', () => {
  it.each([
    ['desktop', 1280, 'list-draft-save', 'condition-add-filter'],
    ['phone', 390, 'list-draft-compact', 'phone-filter-chip'],
  ])('%s: focus goes from the name to Filter in the toolbar of the new view', async (_name, width, trigger, filter) => {
    windowOf(width);
    mountFilteredList();
    const input = await nameTheView(trigger);
    const before = screen.getByTestId(filter);
    fireEvent.submit(input);

    await waitFor(() => expect(screen.getByTestId('list-view-switcher-label')).toHaveTextContent('Mine'));
    await waitFor(() => expect(screen.getByTestId(filter)).toHaveFocus());
    expect(screen.queryByTestId('personal-view-name-dialog')).toBeNull();
    expect(before.isConnected).toBe(false);
  });

  it('a save that fails leaves focus on the name', async () => {
    windowOf(1280);
    const dataSource = mountFilteredList();
    dataSource.create.mockRejectedValue(new Error('refused'));
    const input = await nameTheView('list-draft-save');
    fireEvent.submit(input);

    await waitFor(() => expect(screen.getByTestId('personal-view-name-submit')).toBeEnabled());
    expect(dataSource.create).toHaveBeenCalledTimes(1);
    expect(input).toHaveFocus();
  });
});

describe('leaving the name dialog without a save (objectstack#44461)', () => {
  const leave: Array<[string, () => void]> = [
    ['Escape', () => fireEvent.keyDown(screen.getByTestId('personal-view-name-input'), { key: 'Escape' })],
    ['Cancel', () => {
      act(() => screen.getByTestId('personal-view-name-cancel').focus());
      fireEvent.click(screen.getByTestId('personal-view-name-cancel'));
    }],
  ];
  const desktopAndPhone = [['desktop', 1280, 'list-draft-save'], ['phone', 390, 'list-draft-compact']] as const;

  it.each(desktopAndPhone.flatMap(([face, width, trigger]) => leave.map(([key, act_]) => [face, key, width, trigger, act_] as const)))(
    '%s, "Save as my view", %s: focus is back on the button whose menu opened it',
    async (_face, _key, width, trigger, leaveDialog) => {
      windowOf(width);
      const dataSource = mountFilteredList();
      await nameTheView(trigger);
      leaveDialog();

      await waitFor(() => expect(screen.queryByTestId('personal-view-name-dialog')).toBeNull());
      await waitFor(() => expect(screen.getByTestId(trigger)).toHaveFocus());
      expect(dataSource.create).not.toHaveBeenCalled();
    },
  );

  it.each(desktopAndPhone.flatMap(([face, width]) => leave.map(([key, act_]) => [face, key, width, act_] as const)))(
    '%s, Rename, %s: focus is in the name while the dialog is open, then on the view switcher (the pencil went with its menu)',
    async (_face, _key, width, leaveDialog) => {
      windowOf(width);
      const dataSource = mountFilteredList([{
        id: 'pv_mine', user_id: 'u1', object_name: OBJ, label: 'Mine',
        config: { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJ } },
      }]);
      const switcher = await screen.findByTestId('list-view-switcher');
      act(() => switcher.focus());
      fireEvent.keyDown(switcher, { key: 'Enter' });
      fireEvent.click(switcher);
      const pencil = await screen.findByTestId('view-switcher-rename');
      act(() => pencil.focus());
      fireEvent.keyDown(pencil, { key: 'Enter' });
      fireEvent.click(pencil);
      const input = await screen.findByTestId('personal-view-name-input');
      await waitFor(() => expect(input).toHaveFocus());
      leaveDialog();

      await waitFor(() => expect(screen.queryByTestId('personal-view-name-dialog')).toBeNull());
      await waitFor(() => expect(screen.getByTestId('list-view-switcher')).toHaveFocus());
      expect(dataSource.update).not.toHaveBeenCalled();
    },
  );
});

describe('Reset on the data page (objectstack#44351)', () => {
  it('focus goes from Reset, which the reset disables, to Filter in the new toolbar', async () => {
    windowOf(1280);
    const from = encodeURIComponent(JSON.stringify([{ o: 'project', i: 'P-1', t: 'Launch' }]));
    render(
      <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
        <MemoryRouter initialEntries={[`/apps/demo/${OBJ}/data?filter[project]=P-1&filter[status]=open&from=${from}`]}>
          <Routes>
            <Route path="/apps/:appName/:objectName/data" element={<ObjectDataPage dataSource={makeDataSource()} objects={OBJECTS as any} />} />
          </Routes>
        </MemoryRouter>
      </ExpressionProvider>,
    );
    const reset = await screen.findByTestId('object-data-reset-source');
    const before = await screen.findByTestId('condition-add-filter');
    act(() => reset.focus());
    fireEvent.click(reset);

    await waitFor(() => expect(screen.getByTestId('condition-add-filter')).toHaveFocus());
    expect(before.isConnected).toBe(false);
    expect(reset).toBeDisabled();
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

/** A page that asks a name in a dialog; the view that opens, and the dialog's end, come when told to. */
function SavingHost({ save, opensView = true }: { save: () => Promise<boolean>; opensView?: boolean }) {
  const [view, setView] = React.useState('old');
  const [dialog, setDialog] = React.useState(true);
  const { keepToolbarFocus, toolbarFocus } = useToolbarFocusAfterReset(() => {}, view);
  return (
    <>
      <input data-testid="elsewhere" />
      <button type="button" data-testid="open-view" onClick={() => setView('new')}>Open</button>
      <button type="button" data-testid="close-dialog" onClick={() => setDialog(false)}>Close</button>
      <div key={view} data-slot="list-condition-row">
        <button type="button" data-testid={`filter-${view}`} data-filter-add-stop="">Filter</button>
        {toolbarFocus}
      </div>
      {dialog && (
        <div role="dialog">
          <button type="button" data-testid="save" onClick={() => { void keepToolbarFocus(save, { opensView }); }}>Save</button>
        </div>
      )}
    </>
  );
}
const press = (id: string) => fireEvent.click(screen.getByTestId(id));
/** Presses Save, and lets the answer in. */
const saveWith = async (answer: boolean, opensView = true) => {
  render(<SavingHost save={async () => answer} opensView={opensView} />);
  act(() => screen.getByTestId('save').focus());
  await act(async () => press('save'));
};

describe('keepToolbarFocus (objectstack#44351)', () => {
  it.each([
    ['the dialog, then the new toolbar', ['close-dialog', 'open-view']],
    ['the new toolbar, then the dialog', ['open-view', 'close-dialog']],
  ])('gives focus to the new toolbar whichever comes last: %s', async (_name, [first, last]) => {
    await saveWith(true);
    press(first);
    expect(screen.queryByTestId('filter-new')).not.toBe(document.activeElement);
    press(last);
    await waitFor(() => expect(screen.getByTestId('filter-new')).toHaveFocus());
  });

  it('gives focus to the toolbar that stays, where no other view opens', async () => {
    await saveWith(true, false);
    expect(screen.getByTestId('save')).toHaveFocus();
    press('close-dialog');
    await waitFor(() => expect(screen.getByTestId('filter-old')).toHaveFocus());
  });

  it('a key inside the dialog does not end the wait', async () => {
    await saveWith(true);
    fireEvent.keyDown(screen.getByTestId('save'), { key: 'Tab' });
    press('close-dialog');
    press('open-view');
    expect(screen.getByTestId('filter-new')).toHaveFocus();
  });

  it('leaves focus the reader has put somewhere else', async () => {
    await saveWith(true);
    press('close-dialog');
    act(() => screen.getByTestId('elsewhere').focus());
    press('open-view');
    expect(screen.getByTestId('elsewhere')).toHaveFocus();
  });

  it('moves nothing when the save fails', async () => {
    await saveWith(false);
    expect(screen.getByTestId('save')).toHaveFocus();
    press('close-dialog');
    press('open-view');
    expect(screen.getByTestId('filter-new')).toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });
});
