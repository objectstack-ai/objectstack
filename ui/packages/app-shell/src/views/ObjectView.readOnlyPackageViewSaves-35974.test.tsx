// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35974 (ruling record 7058654416) — on a list view a read-only
 * package ships, Manage views hides only Delete and offers its configuration
 * as "View config", which opens the panel read-only (no Save): the server
 * refuses that view's delete and its panel save. Rename, pin and set as
 * default stay: `updateView` writes them into the package's customization
 * pair. A shared view the console saved into the customization package and
 * the reader's own view are unchanged, and while the package's `writable`
 * verdict is unknown (unread, failed read) everything stays offered as before.
 *
 * The verdict is objectstack#35933's: the package the row was served under
 * (`listViews()` carries `_packageId`) and the session-held package list
 * (`fetchSessionPackages`), stubbed here. The panel's read-only verdict is
 * the very answer that drew the row (`usePackagesRefusingSaves`), so the two
 * cannot disagree, and that answer is kept per package as it lands.
 *
 * What runs: the real `ObjectView` on a stub data source. `ListView` is a
 * stand-in (the list itself is not under test). The real `ManageViewsDialog`
 * renders, held open, so the row affordances are read from the DOM, and its
 * "View config" entry is clicked through to the panel. The view panel is a
 * stand-in recording the props it is handed: its own read-only face is pinned
 * in `ViewConfigPanel.test.tsx`.
 *
 * objectstack#39377 — a shared view's structure is changed under the design
 * mode only: outside it the panel on every shared view is read-only and says
 * where it is changed; under it the panel is savable (it stages for the
 * bar) once the view's package is known to take saves, and waits read-only
 * while that is still being read (the selection-time check). The savable
 * cases below mount under the mode.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
// `ObjectView` reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

vi.mock('@object-ui/permissions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/permissions')>();
  // Stable identities: `ListView` names `perms` in its fetch dependencies.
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
  useAuth: () => ({ user: { id: 'u1', name: 'Ada' }, activeOrganization: { id: 'org1', name: 'Acme' } }),
  // Manage views and the view panel are an administrator's.
  useWorkspaceAdminStatus: () => ({ isAdmin: true, isResolved: true }),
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

vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: () => null,
}));

// The real dialog, held open: the host opens it from the title switcher.
vi.mock('@object-ui/plugin-view', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/plugin-view')>();
  const Dialog = actual.ManageViewsDialog;
  return {
    ...actual,
    ManageViewsDialog: (props: React.ComponentProps<typeof Dialog>) => (
      <Dialog {...props} open onOpenChange={() => {}} />
    ),
  };
});

/** The props the view panel was last handed, and every render's, in order. */
const panelProps = vi.hoisted(() => ({ current: null as Record<string, any> | null, renders: [] as Record<string, any>[] }));
vi.mock('./ViewConfigPanel', () => ({
  ViewConfigPanel: (props: any) => {
    panelProps.current = props;
    panelProps.renders.push(props);
    return null;
  },
}));

/** The `/meta` reads the design mode makes of the open view: stored, with no draft pending (objectstack#45521). */
const meta = vi.hoisted(() => ({
  client: {
    list: async () => [],
    get: async () => null,
    getDraft: async () => null,
    layered: async (_type: string, name: string) => {
      const stored = { name, viewKind: 'list', label: 'Team tasks', config: { type: 'grid', columns: ['name', 'amount'] } };
      return { code: null, overlay: stored, overlayScope: 'env', effective: stored, draft: null };
    },
  },
}));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => meta.client,
}));

/** The session-held package list, as `GET /api/v1/packages` answers it (parsed). */
const packageList = vi.hoisted(() => ({ answer: (): Promise<any[]> => Promise.resolve([]) }));
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSessionPackages: vi.fn(() => packageList.answer()),
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { usePackagesRefusingSaves } from '../hooks/useStudioDesignGate';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';

/** The shell's design mode, entered for the app on mount. */
function DesignModeOn({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'demo', appBasePath: '/apps/demo', enabled: true });
  const { enter } = mode;
  React.useEffect(() => {
    enter();
  }, [enter]);
  return <DesignModeProvider value={mode}>{children}</DesignModeProvider>;
}

const OBJECT = 'showcase_task';
const SHIPPED_PACKAGE = 'com.example.showcase';
const CUSTOM_PACKAGE = 'com.example.showcase.custom';

/** A view the read-only code package ships, as `listViews()` serves it. */
const SHIPPED = {
  name: `${OBJECT}.in_progress`, object: OBJECT, label: 'In progress', type: 'grid',
  columns: ['name', 'amount'], _packageId: SHIPPED_PACKAGE,
};
/** A shared view the console saved: dotted the same way, in the customization package. */
const CUSTOM = {
  name: `${OBJECT}.team_tasks`, object: OBJECT, label: 'Team tasks', type: 'grid',
  columns: ['name', 'amount'], _packageId: CUSTOM_PACKAGE,
};
/** The reader's own view (`sys_personal_view`). */
const PERSONAL = {
  id: 'pv_mine', user_id: 'u1', object_name: OBJECT, label: 'My tasks',
  config: { type: 'grid', columns: ['name', 'amount'], data: { provider: 'object', object: OBJECT } },
};

/** The packages row for each id: the server's `writable` verdict. */
const PACKAGES = [
  { id: SHIPPED_PACKAGE, name: 'Showcase', writable: false, namespace: 'showcase' },
  { id: CUSTOM_PACKAGE, name: 'Showcase (custom)', writable: true, namespace: 'showcase' },
];

function mount(viewId: string, { designMode = false } = {}) {
  const Shell = designMode ? DesignModeOn : React.Fragment;
  const dataSource = {
    find: vi.fn(async (resource: string) =>
      resource === 'sys_personal_view' ? { data: [PERSONAL], total: 1 } : { data: [], total: 0 }),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: {} })),
    listViews: vi.fn(async () => [SHIPPED, CUSTOM]),
    updateView: vi.fn(async () => ({})),
  };
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/view/${encodeURIComponent(viewId)}`]}>
        <Shell>
        <Routes>
          <Route
            path="/apps/:appName/:objectName/view/:viewId"
            element={
              <ObjectView
                dataSource={dataSource as never}
                objects={[{
                  name: OBJECT,
                  label: 'Task',
                  fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
                }]}
                onEdit={() => {}}
              />
            }
          />
        </Routes>
        </Shell>
      </MemoryRouter>
    </ExpressionProvider>,
  );
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));

/** The row's own affordances (pin, set default star, lock) and its `…` menu's entries, read by opening it. */
async function rowOffers(id: string) {
  const row = {
    pin: screen.queryByTestId(`manage-views-pin-${id}`) !== null,
    setDefault: screen.queryByTestId(`manage-views-default-${id}`) !== null,
    lock: screen.queryByTestId(`manage-views-readonly-${id}`) !== null,
  };
  const trigger = screen.getByTestId(`manage-views-actions-${id}`);
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
  const entries = ['rename', 'config', 'default', 'pin', 'delete']
    .filter((key) => screen.queryByTestId(`manage-views-action-${key}-${id}`) !== null);
  const configLabel = screen.queryByTestId(`manage-views-action-config-${id}`)?.textContent?.trim() ?? null;
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  return { ...row, entries, configLabel };
}

/** A row as every savable view is offered: everything, Delete included, "Edit view config". */
const OFFERED = {
  pin: true, setDefault: true, lock: false,
  entries: ['rename', 'config', 'default', 'pin', 'delete'], configLabel: 'Edit view config',
};
/** A factory row of a read-only package: everything but Delete, "View config", no lock. */
const FACTORY_OFFERS = {
  pin: true, setDefault: true, lock: false,
  entries: ['rename', 'config', 'default', 'pin'], configLabel: 'View config',
};

/** Open a row's `…` and click its configuration entry. */
async function clickConfig(id: string) {
  const trigger = await waitFor(() => screen.getByTestId(`manage-views-actions-${id}`));
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
  fireEvent.click(trigger);
  fireEvent.click(await waitFor(() => screen.getByTestId(`manage-views-action-config-${id}`)));
}

beforeEach(() => {
  panelProps.current = null;
  panelProps.renders = [];
  packageList.answer = () => Promise.resolve(PACKAGES);
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe('objectstack#35974 — a read-only package\'s view: no Delete, a read-only panel', () => {
  it('Manage views: the shipped row offers everything but Delete and "View config"; the custom row is unchanged', async () => {
    mount(CUSTOM.name);
    await settle();
    await waitFor(() => expect(screen.getByTestId(`manage-views-row-${SHIPPED.name}`)).toBeTruthy());
    await waitFor(async () => expect(await rowOffers(SHIPPED.name)).toEqual(FACTORY_OFFERS));
    expect(await rowOffers(CUSTOM.name)).toEqual(OFFERED);
  });

  it('the shipped row\'s "View config" opens the panel on that view, read-only', async () => {
    mount(CUSTOM.name);
    await settle();
    await waitFor(async () => expect((await rowOffers(SHIPPED.name)).configLabel).toBe('View config'));
    await clickConfig(SHIPPED.name);
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(SHIPPED.name));
    await waitFor(() => expect(panelProps.current?.readOnly).toBe(true));
    expect(panelProps.current?.mode).toBe('edit');
  });

  it('"View config" on a shipped row while another package\'s view is open: no render of the open panel is editable', async () => {
    mount(CUSTOM.name);
    await settle();
    await waitFor(async () => expect((await rowOffers(SHIPPED.name)).configLabel).toBe('View config'));
    const before = panelProps.renders.length;
    await clickConfig(SHIPPED.name);
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(SHIPPED.name));
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    const opened = panelProps.renders.slice(before).filter((props) => props.open);
    expect(opened.length).toBeGreaterThan(0);
    // The first render after the click already reads the row's own verdict:
    // no switch-first answer for the newly open view is waited for.
    expect(opened.map((props) => props.readOnly)).toEqual(opened.map(() => true));
  });

  it('the custom row\'s "Edit view config" opens the panel savable under the design mode (objectstack#39377)', async () => {
    mount(SHIPPED.name, { designMode: true });
    await settle();
    await clickConfig(CUSTOM.name);
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(CUSTOM.name));
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    await waitFor(() => expect(panelProps.current?.readOnly).toBe(false));
    expect(typeof panelProps.current?.staged?.stage).toBe('function');
  });

  it('outside the design mode the custom row\'s panel is read-only and says where the view is changed (objectstack#39377)', async () => {
    mount(SHIPPED.name);
    await settle();
    await clickConfig(CUSTOM.name);
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(CUSTOM.name));
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    expect(panelProps.current?.readOnly).toBe(true);
    expect(panelProps.current?.staged).toBeUndefined();
    expect(panelProps.current?.notice).toBe('console.objectView.designMode.outsideMode');
  });

  // objectstack#37444: the panel mounts the first time it is opened, so the
  // cases below that read the open view's panel open it, through that view's
  // own row (the door that opens the panel on a given view).
  it('the panel opens on the shipped view read-only', async () => {
    mount(SHIPPED.name);
    await settle();
    await clickConfig(SHIPPED.name);
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(SHIPPED.name));
    await waitFor(() => expect(panelProps.current?.readOnly).toBe(true));
  });

  it('the panel on a shared view saved into the customization package is not read-only under the design mode', async () => {
    mount(CUSTOM.name, { designMode: true });
    await settle();
    await clickConfig(CUSTOM.name);
    await waitFor(() => expect(panelProps.current?.activeView?.id).toBe(CUSTOM.name));
    await waitFor(() => expect(panelProps.current?.readOnly).toBe(false));
  });

  it('on the reader\'s own view the closed panel is not mounted and Manage views is unchanged', async () => {
    mount(PERSONAL.id);
    await settle();
    // objectstack#37444: closed, the panel is not mounted at all (it used to be,
    // and this case read the verdict a closed panel was handed). Its own view is
    // no row of Manage views, so no row opens the panel on it.
    expect(panelProps.current).toBeNull();
    // My views are no row of Manage views; the shared rows are judged as ever.
    expect(screen.queryByTestId(`manage-views-row-${PERSONAL.id}`)).toBeNull();
    await waitFor(async () => expect(await rowOffers(SHIPPED.name)).toEqual(FACTORY_OFFERS));
    expect(await rowOffers(CUSTOM.name)).toEqual(OFFERED);
  });

  it('while the package list is unread, the shipped view keeps every row offer; under the mode its panel waits read-only (objectstack#39377: checked when selected)', async () => {
    packageList.answer = () => new Promise<any[]>(() => {});
    mount(SHIPPED.name, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId(`manage-views-row-${SHIPPED.name}`)).toBeTruthy());
    expect(await rowOffers(SHIPPED.name)).toEqual(OFFERED);
    await clickConfig(SHIPPED.name);
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    await settle();
    expect(panelProps.current?.readOnly).toBe(true);
    expect(panelProps.current?.staged).toBeUndefined();
  });

  it('a failed package-list read keeps every offer', async () => {
    packageList.answer = () => Promise.reject(new Error('offline'));
    mount(SHIPPED.name, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId(`manage-views-row-${SHIPPED.name}`)).toBeTruthy());
    expect(await rowOffers(SHIPPED.name)).toEqual(OFFERED);
    await clickConfig(SHIPPED.name);
    await waitFor(() => expect(panelProps.current?.open).toBe(true));
    await waitFor(() => expect(panelProps.current?.readOnly).toBe(false));
  });
});

describe('objectstack#35974 — the verdict is kept per package as it lands', () => {
  function Probe({ ids }: { ids: string[] }) {
    const refusing = usePackagesRefusingSaves(ids);
    return <span data-testid="refusing">{[...refusing].sort().join(',')}</span>;
  }

  it('a new package id joining the list takes back none of what is known', async () => {
    const pending: Array<(rows: any[]) => void> = [];
    packageList.answer = () => Promise.resolve(PACKAGES);
    const view = render(<Probe ids={[SHIPPED_PACKAGE]} />);
    await waitFor(() => expect(screen.getByTestId('refusing').textContent).toBe(SHIPPED_PACKAGE));
    // A refetch brings a view of a package whose answer is still on the wire.
    packageList.answer = () => new Promise<any[]>((resolve) => { pending.push(resolve); });
    view.rerender(<Probe ids={[SHIPPED_PACKAGE, 'com.example.other']} />);
    expect(screen.getByTestId('refusing').textContent).toBe(SHIPPED_PACKAGE);
    await settle();
    expect(screen.getByTestId('refusing').textContent).toBe(SHIPPED_PACKAGE);
    expect(pending.length).toBeGreaterThan(0);
    const rows = [...PACKAGES, { id: 'com.example.other', name: 'Other', writable: false }];
    await act(async () => { pending.forEach((resolve) => resolve(rows)); });
    await waitFor(() => expect(screen.getByTestId('refusing').textContent).toBe(`com.example.other,${SHIPPED_PACKAGE}`));
  });
});
