// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39377 — a shared list view's structure is changed through the
 * design mode; outside it, a shared view offers only 「Reset」 and 「Save as
 * my view」.
 *
 * The card's acceptance, one block each:
 *
 * 1. Outside the mode there is no way to update a shared view's structure:
 *    the list's draft offers no save into it (its menu holds 「Save as my
 *    view」 alone, and the options menu's Save is not wired), and the view
 *    settings open read-only, saying where the view is changed; nothing is
 *    written, whatever is pressed.
 * 2. Inside the mode, an ad-hoc filter does not light the bar's 「Save」;
 *    changing the columns does, in the view settings (each edit staged) or on
 *    the list through 「Update view」 (which stages the list); the bar's
 *    「Save」 publishes the view.
 * 3. The reader's own views behave as before, under the mode or not: their
 *    「Save to this view」 writes at once and stages nothing.
 *
 * What runs: the real `ObjectView`, `ListDraftActions`, `ViewConfigPanel` and
 * design mode with its bar, on a stub data source and a stub `/meta` client.
 * `ListView` is a stand-in that records the props it is handed and draws the
 * condition row's end; the panel's spec inspector is reduced to one edit of
 * the columns; Manage views is reduced to the button that opens the panel on
 * the shared view. No i18n provider is mounted, so copy reads as its key.
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, within, screen, fireEvent } from '@testing-library/react';
import { Link, MemoryRouter, Routes, Route } from 'react-router-dom';
import { toast } from 'sonner';
// `ObjectView` reaches a dynamic `import('@objectstack/lint')`: pay its load at
// collection, never inside a case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';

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
  // The shared view's structure is an administrator's to change.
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

/** The props the list was last handed. */
const listProps = vi.hoisted(() => ({ current: null as Record<string, any> | null }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: (props: any) => {
    listProps.current = props;
    const [creating, setCreating] = React.useState(false);
    // The condition row's end: Reset and Update view while the list holds a draft.
    return (
      <div data-testid="list-stand-in">
        {props.conditionRowEnd}
        {/* 「New field」, as the end of 「Add column」 opens it (objectstack#45521). */}
        {props.fieldCreation && (
          <button type="button" data-testid="stub-new-field" onClick={() => setCreating(props.fieldCreation.onStart())}>new</button>
        )}
        {creating && props.fieldCreation?.renderForm({ close: () => setCreating(false) })}
      </div>
    );
  },
}));

const OBJECT = 'showcase_task';
const OTHER = 'showcase_note';
const CUSTOM_PACKAGE = 'com.example.showcase.custom';
const SHARED_NAME = `${OBJECT}.team_tasks`;

// Manage views, reduced to the doors that open the view settings on the shared view and restore its factory version.
vi.mock('@object-ui/plugin-view', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-view')>()),
  ManageViewsDialog: (props: any) => (
    <>
      <button type="button" data-testid="stub-config" onClick={() => props.onConfigView?.(SHARED_NAME)}>config</button>
      <button type="button" data-testid="stub-restore" onClick={() => props.onRestoreFactory?.(SHARED_NAME)}>restore</button>
    </>
  ),
}));

// The view settings' spec inspector, reduced to one edit: the columns, turned round.
vi.mock('./metadata-admin/inspectors/ViewVariantInspector', () => ({
  ViewVariantInspector: ({ onPatch, draft }: any) => (
    <button
      type="button"
      data-testid="stub-inspector-columns"
      onClick={() => onPatch({ config: { ...(draft?.config ?? {}), columns: [...draft.config.columns].reverse() } })}
    >
      columns
    </button>
  ),
}));

/** The shared view as stored and served. */
const SHARED = {
  name: SHARED_NAME, object: OBJECT, label: 'Team tasks', type: 'grid',
  columns: ['name', 'amount'], _packageId: CUSTOM_PACKAGE,
};
/** The reader's own view (`sys_personal_view`). */
const PERSONAL = {
  id: 'pv_mine', user_id: 'u1', object_name: OBJECT, label: 'My tasks',
  config: { type: 'grid', columns: ['name', 'amount'], data: { provider: 'object', object: OBJECT } },
};
const BASE_PACKAGE = 'com.example.showcase';
const PACKAGES = [
  { id: CUSTOM_PACKAGE, name: 'Showcase (custom)', writable: true, namespace: 'showcase' },
  { id: BASE_PACKAGE, name: 'Showcase', writable: false, namespace: 'showcase' },
];

/** The package list an in-place save reads, and the door that makes a package's customization. */
const doors = vi.hoisted(() => ({
  listed: new Map<string, { writable: boolean; manifest: Record<string, unknown> }>(),
  ensure: vi.fn(async (base: string) => ({ packageId: `${base}.custom`, writable: true })),
  walled: false,
}));
vi.mock('./studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: vi.fn(async () => doors.listed),
}));
vi.mock('./studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => doors.walled,
}));

/** The `/meta` client the view's reads and saves go through. */
const meta = vi.hoisted(() => ({
  client: {
    save: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
    get: vi.fn(async () => null),
    list: vi.fn(async () => []),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => null),
  } as Record<string, any>,
}));
vi.mock('./metadata-admin/useMetadata', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useMetadataClient: () => meta.client,
}));

/** The session-held package list, as `GET /api/v1/packages` answers it (parsed). */
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchSessionPackages: vi.fn(async () => PACKAGES),
  ensureCustomizationPackage: doors.ensure,
}));

import { ObjectView } from './ObjectView';
import { ExpressionProvider } from '../providers/ExpressionProvider';
import { resetListDraftStoreForTests } from './listDraftStore';
import { resetListLayoutStoreForTests } from './listLayoutStore';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';

/** The shell's design mode, entered for the app on mount, with its bar drawn above the page. */
function DesignModeOn({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'demo', appBasePath: '/apps/demo', enabled: true });
  const { enter } = mode;
  React.useEffect(() => {
    enter();
  }, [enter]);
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

function mount(viewId: string, { designMode, served = SHARED, packageId }: {
  designMode: boolean; served?: Record<string, unknown> | 'fails' | null; packageId?: string;
}) {
  /** The reader's own view as stored: a write is read back. */
  const stored: { own: Record<string, unknown> } = { own: PERSONAL };
  const dataSource = {
    find: vi.fn(async (resource: string) =>
      resource === 'sys_personal_view' ? { data: [stored.own], total: 1 } : { data: [], total: 0 }),
    findOne: vi.fn(async (resource: string): Promise<unknown> => (resource === 'sys_personal_view' ? stored.own : null)),
    create: vi.fn(async () => ({})),
    update: vi.fn(async (_resource: string, _id: string, patch: Record<string, unknown>) => {
      stored.own = { ...stored.own, ...patch };
      return {};
    }),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: {} })),
    listViews: vi.fn(async () => {
      if (served === 'fails') throw new Error('no views');
      return served ? [served] : [];
    }),
    updateView: vi.fn(async () => ({})),
    restoreFactoryView: vi.fn(async () => ({})),
  };
  const Shell = designMode ? DesignModeOn : React.Fragment;
  render(
    <ExpressionProvider user={{ id: 'u1', name: 'Ada', profile: 'admin' }}>
      <MemoryRouter initialEntries={[`/apps/demo/${OBJECT}/view/${encodeURIComponent(viewId)}`]}>
        <Shell>
          <Link to={`/apps/demo/${OTHER}/view/all`}>elsewhere</Link>
          <Link to="/apps/demo/record">record</Link>
          <Link to={`/apps/demo/${OBJECT}/view/${encodeURIComponent(viewId)}`}>back</Link>
          <Routes>
            <Route path="/apps/demo/record" element={null} />
            <Route
              path="/apps/:appName/:objectName/view/:viewId"
              element={
                <ObjectView
                  dataSource={dataSource as never}
                  objects={[{
                    name: OBJECT,
                    label: 'Task',
                    fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } },
                    ...(packageId ? { _packageId: packageId } : {}),
                  }, { name: OTHER, label: 'Note', fields: { name: { type: 'text', label: 'Name' } } }]}
                  onEdit={() => {}}
                />
              }
            />
          </Routes>
        </Shell>
      </MemoryRouter>
    </ExpressionProvider>,
  );
  return { dataSource };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));

/** An ad-hoc filter on the list: the draft holds it and the list reports the part. */
async function filterByName() {
  await act(async () => {
    listProps.current?.onFilterChange?.({ id: 'root', logic: 'and', conditions: [{ field: 'name', operator: 'contains', value: 'a' }] });
    listProps.current?.onPersonalizationChange?.(['filters']);
  });
  await settle();
}

/** A column hidden on the list: the draft holds it and the list reports the part. */
async function hideAmount() {
  await act(async () => {
    listProps.current?.onHiddenFieldsChange?.(['amount']);
    listProps.current?.onPersonalizationChange?.(['hiddenFields']);
  });
  await settle();
}

/** Open the draft's save menu (the wide face's 「Update view ▾」). */
async function openSaveMenu() {
  fireEvent.pointerDown(await screen.findByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
  return screen.findByTestId('list-draft-save-menu');
}

const barSave = () => screen.getByTestId('design-mode-save') as HTMLButtonElement;

/** Open the view settings on the shared view. */
async function openViewSettings() {
  fireEvent.click(await screen.findByTestId('stub-config'));
  await screen.findByTestId('stub-inspector-columns');
}

beforeEach(() => {
  listProps.current = null;
  localStorage.clear();
  resetListDraftStoreForTests();
  resetListLayoutStoreForTests();
  meta.client.save.mockReset().mockResolvedValue({});
  meta.client.publish.mockReset().mockResolvedValue({});
  meta.client.reset.mockReset().mockResolvedValue({});
  meta.client.getDraft.mockReset().mockResolvedValue(null);
  meta.client.layered.mockReset().mockResolvedValue({ code: null, overlay: SHARED, overlayScope: 'env', effective: SHARED, draft: null });
});

afterEach(() => {
  cleanup();
});

describe('objectstack#39377 — outside the design mode there is no way to update a shared view\'s structure', () => {
  it('the list\'s draft offers 「Reset」 and 「Save as my view」 alone, and the options menu\'s Save is not wired', async () => {
    mount(SHARED_NAME, { designMode: false });
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    await hideAmount();
    await filterByName();

    expect(screen.getByTestId('list-draft-discard')).toBeInTheDocument();
    expect(screen.getByTestId('list-draft-save')).toHaveTextContent('draft.saveAsMyView');
    const menu = await openSaveMenu();
    expect(menu.querySelector('[data-testid="list-draft-save-to-view"]')).toBeNull();
    expect(menu.querySelector('[data-testid="list-draft-save-as"]')).not.toBeNull();
    expect(listProps.current?.onSaveView).toBeUndefined();
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it('the view settings open read-only, say where the view is changed, and an edit writes nothing', async () => {
    const { dataSource } = mount(SHARED_NAME, { designMode: false });
    await settle();
    await openViewSettings();
    expect(screen.getByTestId('view-config-notice')).toHaveTextContent('designMode.outsideMode');
    expect(screen.queryByTestId('view-config-save')).toBeNull();
    expect(screen.queryByTestId('view-config-discard')).toBeNull();

    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await settle();
    expect(listProps.current?.schema.columns).toEqual(['name', 'amount']);
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(meta.client.publish).not.toHaveBeenCalled();
    expect(dataSource.updateView).not.toHaveBeenCalled();
  });
});

describe('objectstack#39377 — inside the design mode, an ad-hoc filter does not light the bar\'s Save; changing the columns does', () => {
  it('a filter is the reader\'s own: the bar\'s Save stays off, and nothing is staged', async () => {
    mount(SHARED_NAME, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument());
    await filterByName();
    expect(screen.getByTestId('list-draft')).toBeInTheDocument();
    await settle();
    expect(barSave()).toBeDisabled();
    expect(screen.queryByTestId('design-mode-not-kept')).toBeNull();
  });

  it('a column change in the view settings is staged: the bar\'s Save lights, the panel draws no Save of its own, and Save publishes the view', async () => {
    mount(SHARED_NAME, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument());
    await openViewSettings();
    await waitFor(() => expect(screen.queryByTestId('view-config-notice')).toBeNull());
    expect(screen.queryByTestId('view-config-save')).toBeNull();
    expect(screen.queryByTestId('view-config-discard')).toBeNull();
    expect(barSave()).toBeDisabled();

    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    // Staged, not written; the list draws what is staged.
    expect(meta.client.save).not.toHaveBeenCalled();
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['amount', 'name']));

    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME));
    const [type, name, body, options] = meta.client.save.mock.calls[0] as any[];
    expect([type, name]).toEqual(['view', SHARED_NAME]);
    expect(options).toEqual({ mode: 'draft', ifNoneMatch: '*' });
    expect(body.config.columns).toEqual(['amount', 'name']);
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
  });

  it('a column hidden on the list is staged by 「Update view」, which says it applies to the view; the bar\'s Cancel drops it unwritten', async () => {
    mount(SHARED_NAME, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument());
    await hideAmount();
    expect(barSave()).toBeDisabled();
    const menu = await openSaveMenu();
    const stageItem = menu.querySelector('[data-testid="list-draft-save-to-view"]') as HTMLElement;
    expect(stageItem).toHaveTextContent('draft.stageToView');
    fireEvent.click(stageItem);
    await settle();
    expect(barSave()).toBeEnabled();
    expect(meta.client.save).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-cancel'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('discard-question-discard'));
    });
    await settle();
    expect(screen.queryByTestId('design-mode-bar')).toBeNull();
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(meta.client.publish).not.toHaveBeenCalled();
  });

  it('a view with a pending draft is refused when it is selected: its settings say why, and nothing lights the bar\'s Save', async () => {
    const pending = { item: { ...SHARED, columns: ['amount'] } };
    meta.client.getDraft.mockResolvedValue(pending);
    meta.client.layered.mockResolvedValue({ code: null, overlay: SHARED, overlayScope: 'env', effective: SHARED, draft: pending.item });
    mount(SHARED_NAME, { designMode: true });
    await settle();
    fireEvent.click(await screen.findByTestId('stub-config'));
    await waitFor(() => expect(screen.getByTestId('view-config-notice')).toHaveTextContent('designMode.viewPendingDraft'));
    const inspector = screen.queryByTestId('stub-inspector-columns');
    if (inspector) fireEvent.click(inspector);
    await settle();
    expect(barSave()).toBeDisabled();
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it.each([true, false])('a view with a pending draft, design mode %s: the save menu says why only where the mode refuses it (objectstack#42846)', async (designMode) => {
    meta.client.getDraft.mockResolvedValue({ item: { ...SHARED, columns: ['amount'] } });
    mount(SHARED_NAME, { designMode });
    await waitFor(() => expect(listProps.current).not.toBeNull());
    if (designMode) await waitFor(() => expect(meta.client.getDraft).toHaveBeenCalled());
    await hideAmount();
    const menu = await openSaveMenu();
    expect(menu.querySelector('[data-testid="list-draft-save-to-view"]')).toBeNull();
    expect(menu.querySelector('[data-testid="list-draft-save-as"]')).not.toBeNull();
    if (designMode) {
      await waitFor(() => expect(menu.querySelector('[data-testid="list-draft-save-refusal"]')).toHaveTextContent('designMode.viewPendingDraft'));
      expect(menu).toHaveAccessibleDescription(/designMode\.viewPendingDraft/);
      // The view settings menu says the same, where its Save would be.
      expect(listProps.current?.onSaveView).toBeUndefined();
      expect(listProps.current?.saveViewRefusal).toMatch(/designMode\.viewPendingDraft/);
      // A list that is the view's own again has nothing to save, so nothing to explain.
      fireEvent.click(screen.getByTestId('list-draft-discard'));
      await waitFor(() => expect(listProps.current?.saveViewRefusal).toBeNull());
    } else {
      // Outside the mode no shared view is changed from the list, a draft of it or none.
      expect(menu.querySelector('[data-testid="list-draft-save-refusal"]')).toBeNull();
      expect(listProps.current?.saveViewRefusal).toBeNull();
    }
  });
});

describe('objectstack#39377 — the reader\'s own views behave as before, under the design mode or not', () => {
  it.each([false, true])('design mode %s: 「Save to this view」 writes the reader\'s own view at once and stages nothing', async (designMode) => {
    const { dataSource } = mount(PERSONAL.id, { designMode });
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    await hideAmount();
    const menu = await openSaveMenu();
    const item = menu.querySelector('[data-testid="list-draft-save-to-view"]') as HTMLElement;
    expect(item).toHaveTextContent('draft.saveToView');
    fireEvent.click(item);
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(dataSource.update.mock.calls[0].slice(0, 2)).toEqual(['sys_personal_view', PERSONAL.id]);
    expect(meta.client.save).not.toHaveBeenCalled();
    if (designMode) expect(barSave()).toBeDisabled();
  });
});

/**
 * objectstack#39372 — two admins editing the same shared view: the commit's
 * publish is pinned to the published row the view's selection read, kept from
 * its first stage, so another admin's publish since refuses it. Nothing is
 * written over theirs, the draft this save wrote is taken back, and the edit
 * stays staged with the reason in the result list.
 */
describe('objectstack#39372 — a shared view published by someone else since it was staged is refused at Save, and stays staged', () => {
  it('change the published view after staging, then save: refused, nothing overwritten, the edit still staged', async () => {
    let live = 'live-1';
    meta.client.layered.mockImplementation(async () => ({
      code: null, overlay: SHARED, overlayScope: 'env', effective: SHARED, draft: null, overlayVersion: live,
    }));
    meta.client.save.mockResolvedValue({ version: 'draft-1' });
    meta.client.publish.mockImplementation(async (_t: string, _n: string, options?: { ifMatch?: string }) => {
      if (options?.ifMatch !== live) {
        throw Object.assign(new Error('the version token sent is not the current version'), {
          status: 409,
          code: 'METADATA_CONFLICT',
          body: { error: 'conflict', code: 'METADATA_CONFLICT', currentVersion: live },
        });
      }
      return { version: 'live-9' };
    });
    mount(SHARED_NAME, { designMode: true });
    await settle();
    await waitFor(() => expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument());
    await openViewSettings();
    await waitFor(() => expect(screen.queryByTestId('view-config-notice')).toBeNull());
    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    // Another admin publishes the view after this edit was staged.
    live = 'live-2';
    await act(async () => {
      fireEvent.click(barSave());
    });

    const line = await screen.findByTestId(`design-mode-result-view/${SHARED_NAME}`);
    expect(line).toHaveAttribute('data-outcome', 'failed');
    expect(line).toHaveTextContent('Changed by someone else since you opened it');
    // Pinned to the row the selection read, beside the draft it wrote.
    expect(meta.client.publish).toHaveBeenCalledTimes(1);
    expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, { ifMatch: 'live-1', draftVersion: 'draft-1' });
    // Nothing went live over theirs; the draft this save wrote is taken back, pinned to itself.
    expect(meta.client.reset).toHaveBeenCalledWith('view', SHARED_NAME, { state: 'draft', ifMatch: 'draft-1' });
    // Still in the mode, the edit still staged and drawn.
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(barSave()).toBeEnabled();
    expect(listProps.current?.schema.columns).toEqual(['amount', 'name']);
  });
});

/**
 * objectstack#45521 — a shared view an installed app brought: its package is
 * read-only, so the change goes to that package's customization, for
 * everyone. The view on screen is the served one, named in the reader's
 * language; what is stored is the authored one with the columns changed.
 */
describe('objectstack#45521 — an installed app\'s shared view is changed for everyone, in the app\'s customization', () => {
  /** The view as the package ships it. */
  const AUTHORED = {
    name: SHARED_NAME, object: OBJECT, viewKind: 'list', label: 'Team tasks', description: 'Open tasks of the team',
    config: {
      type: 'grid', columns: ['name', 'amount'], data: { provider: 'object', object: OBJECT },
      bulkActionDefs: [{ name: 'close', label: 'Close' }],
    },
  };
  /** The same view as the list is served it, in Chinese. */
  const SERVED = {
    name: SHARED_NAME, object: OBJECT, label: '团队任务', type: 'grid', columns: ['name', 'amount'],
    bulkActionDefs: [{ name: 'close', label: '关闭' }], _packageId: BASE_PACKAGE,
  };

  beforeEach(() => {
    doors.walled = false;
    doors.ensure.mockClear();
    doors.listed = new Map([[BASE_PACKAGE, { writable: false, manifest: { id: BASE_PACKAGE, version: '1.4.0' } }]]);
    meta.client.layered.mockImplementation(async (_type: string, _name: string, options?: { packageId?: string }) =>
      options?.packageId === CUSTOM_PACKAGE
        ? { code: null, overlay: null, effective: null, draft: null }
        : { code: { ...AUTHORED, _packageId: BASE_PACKAGE }, overlay: null, effective: AUTHORED, draft: null });
    meta.client.save.mockResolvedValue({ version: 'draft-1' });
  });

  /** Hide a column on the list, then 「Update view」 and the bar's 「Save」. */
  async function hideAmountAndSave() {
    await waitFor(() => expect(listProps.current).not.toBeNull());
    await hideAmount();
    await openSaveMenu();
    fireEvent.click(await screen.findByTestId('list-draft-save-to-view'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(doors.ensure).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalled());
  }

  it('Save writes the authored view with the columns changed into the customization, and publishes it', async () => {
    mount(SHARED_NAME, { designMode: true, served: SERVED });
    await hideAmountAndSave();

    expect(doors.ensure).toHaveBeenCalledWith(BASE_PACKAGE);
    expect(meta.client.save).toHaveBeenCalledTimes(1);
    expect(meta.client.save).toHaveBeenCalledWith('view', SHARED_NAME, {
      ...AUTHORED,
      config: { ...AUTHORED.config, columns: ['name'] },
      overrides: { package: BASE_PACKAGE, basedOn: '1.4.0' },
    }, { mode: 'draft', ifNoneMatch: '*', packageId: CUSTOM_PACKAGE });
    // Nothing of the view was published in the customization before.
    expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, {
      ifNoneMatch: '*', draftVersion: 'draft-1', packageId: CUSTOM_PACKAGE,
    });
  });

  it('a view of the workspace\'s own package keeps its name too, and is saved where it lives', async () => {
    mount(SHARED_NAME, { designMode: true, served: { ...SERVED, _packageId: CUSTOM_PACKAGE } });
    await waitFor(() => expect(listProps.current).not.toBeNull());
    meta.client.layered.mockClear();
    await hideAmount();
    await openSaveMenu();
    fireEvent.click(await screen.findByTestId('list-draft-save-to-view'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalled());
    expect(doors.ensure).not.toHaveBeenCalled();
    const [, name, body, options] = meta.client.save.mock.calls[0] as [string, string, Record<string, any>, unknown];
    expect(name).toBe(SHARED_NAME);
    expect(body).toMatchObject({ label: 'Team tasks', config: { ...AUTHORED.config, columns: ['name'] } });
    expect(options).toEqual({ mode: 'draft', ifNoneMatch: '*' });
  });

  /** The view of the workspace's own package with a column hidden, and `theirs` published of it before the bar's 「Save」. */
  async function hideAmountOverTheirs(theirs: Record<string, unknown>) {
    let live = { view: AUTHORED as Record<string, unknown>, version: 'live-1' };
    meta.client.layered.mockImplementation(async () => ({ code: null, overlay: live.view, effective: live.view, draft: null, overlayVersion: live.version }));
    mount(SHARED_NAME, { designMode: true, served: { ...SERVED, _packageId: CUSTOM_PACKAGE } });
    await waitFor(() => expect(listProps.current).not.toBeNull());
    await hideAmount();
    await openSaveMenu();
    fireEvent.click(await screen.findByTestId('list-draft-save-to-view'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    live = { view: { ...AUTHORED, ...theirs }, version: 'live-2' };
    await act(async () => {
      fireEvent.click(barSave());
    });
  }

  it('where both changed the columns, the side that is chosen goes live (ADR-0171 D5)', async () => {
    await hideAmountOverTheirs({ config: { ...AUTHORED.config, columns: ['name', 'amount', 'owner'] } });
    fireEvent.click(await screen.findByTestId('live-clash-ours', {}, { timeout: 8000 }));
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, { ifMatch: 'live-2', draftVersion: 'draft-1' }));
    expect((meta.client.save.mock.calls[0] as unknown[])[2]).toMatchObject({ config: { ...AUTHORED.config, columns: ['name'] } });
  });

  it('what went live of it since it was read is saved with the columns, and a line says so (ADR-0171 D5)', async () => {
    await hideAmountOverTheirs({ description: 'Tasks nobody has closed' });
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, { ifMatch: 'live-2', draftVersion: 'draft-1' }));
    expect((meta.client.save.mock.calls[0] as unknown[])[2]).toMatchObject({
      label: 'Team tasks', description: 'Tasks nobody has closed', config: { ...AUTHORED.config, columns: ['name'] },
    });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Saved together with changes made elsewhere', { description: 'Description' }), { timeout: 8000 });
  });

  it('…and where the server refuses the two together, a line says what came in (ADR-0171 D5)', async () => {
    meta.client.publish.mockRejectedValueOnce(Object.assign(new Error('config.columns[1]: no such field'), { status: 422 }));
    await hideAmountOverTheirs({ description: 'Tasks nobody has closed' });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('What was refused also held changes made elsewhere', { description: 'Description' }), { timeout: 8000 });
    await waitFor(() => expect(barSave()).toBeEnabled());
  });

  it('a view customized before is saved over that customization, whose base version is kept', async () => {
    const customized = {
      ...AUTHORED,
      config: { ...AUTHORED.config, columns: ['amount', 'name'] },
      overrides: { package: BASE_PACKAGE, basedOn: '1.2.0' },
    };
    doors.listed.set(CUSTOM_PACKAGE, { writable: true, manifest: { id: CUSTOM_PACKAGE, version: '1.0.0' } });
    meta.client.layered.mockImplementation(async (_type: string, _name: string, options?: { packageId?: string }) => ({
      code: options?.packageId === BASE_PACKAGE ? AUTHORED : null, overlay: customized, overlayScope: 'env', effective: customized, draft: null,
      overlayVersion: 'live-3',
    }));
    mount(SHARED_NAME, { designMode: true, served: { ...SERVED, columns: ['amount', 'name'], overrides: customized.overrides } });
    await hideAmountAndSave();

    expect(meta.client.save.mock.calls[0]?.[2]).toEqual({ ...customized, config: { ...customized.config, columns: ['name'] } });
    expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, {
      ifMatch: 'live-3', draftVersion: 'draft-1', packageId: CUSTOM_PACKAGE,
    });
  });

  it('a view restored to its factory version is changed again over what is stored now, not over the customization removed', async () => {
    const overrides = { package: BASE_PACKAGE, basedOn: '1.2.0' };
    const customized = { ...AUTHORED, config: { ...AUTHORED.config, columns: ['amount', 'name'] }, overrides };
    doors.listed.set(CUSTOM_PACKAGE, { writable: true, manifest: { id: CUSTOM_PACKAGE, version: '1.0.0' } });
    let restored = false;
    meta.client.layered.mockImplementation(async (_type: string, _name: string, options?: { packageId?: string }) => {
      const code = options?.packageId === BASE_PACKAGE ? AUTHORED : null;
      return restored
        ? { code, overlay: null, effective: code, draft: null }
        : { code, overlay: customized, overlayScope: 'env', effective: customized, draft: null, overlayVersion: 'live-3' };
    });
    const { dataSource } = mount(SHARED_NAME, { designMode: true, served: { ...SERVED, columns: ['amount', 'name'], overrides } });
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['amount', 'name']));
    dataSource.restoreFactoryView.mockImplementation(async () => {
      restored = true;
      dataSource.listViews.mockResolvedValue([SERVED]);
      return {};
    });
    fireEvent.click(await screen.findByTestId('stub-restore'));
    const confirm = await screen.findByRole('alertdialog');
    fireEvent.click(within(confirm).getByRole('button', { name: 'console.objectView.restoreFactory' }));
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['name', 'amount']));
    await hideAmountAndSave();

    // Nothing is stored in the customization any more: the publish is not pinned to the row that is gone.
    expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED_NAME, {
      ifNoneMatch: '*', draftVersion: 'draft-1', packageId: CUSTOM_PACKAGE,
    });
    expect(meta.client.save.mock.calls[0]?.[2]).toMatchObject({ config: { columns: ['name'] } });
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
  });

  it('the view settings are editable under the mode, and outside it say where the view is changed', async () => {
    mount(SHARED_NAME, { designMode: false, served: SERVED });
    await openViewSettings();
    expect(screen.getByTestId('view-config-notice')).toHaveTextContent('designMode.outsideMode');
    cleanup();

    mount(SHARED_NAME, { designMode: true, served: SERVED });
    await openViewSettings();
    await waitFor(() => expect(screen.queryByTestId('view-config-notice')).toBeNull());
    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalled());
    expect(meta.client.save.mock.calls[0]?.[2]).toMatchObject({ label: 'Team tasks', config: { ...AUTHORED.config, columns: ['amount', 'name'] } });
  });

  it('a change taken back before 「Save」 leaves nothing to save: no customization equal to the shipped view is made', async () => {
    mount(SHARED_NAME, { designMode: true, served: SERVED });
    await openViewSettings();
    await waitFor(() => expect(screen.queryByTestId('view-config-notice')).toBeNull());
    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await waitFor(() => expect(barSave()).toBeEnabled());
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['amount', 'name']));
    fireEvent.click(screen.getByTestId('stub-inspector-columns'));
    await waitFor(() => expect(barSave()).toBeDisabled());
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['name', 'amount']));
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it.each([
    ['the stored view', () => { meta.client.layered.mockRejectedValue(new Error('HTTP 500')); }],
    ['its draft', () => { meta.client.getDraft.mockRejectedValue(new Error('HTTP 500')); }],
  ])('a view of the workspace\'s own package is refused too when %s cannot be read: the translation on screen is never stored', async (_what, arrange) => {
    arrange();
    mount(SHARED_NAME, { designMode: true, served: { ...SERVED, _packageId: CUSTOM_PACKAGE } });
    fireEvent.click(await screen.findByTestId('stub-config'));
    await waitFor(() => expect(screen.getByTestId('view-config-notice')).toHaveTextContent('designMode.viewUnreadable'));
    await hideAmount();
    const menu = await openSaveMenu();
    expect(menu.querySelector('[data-testid="list-draft-save-to-view"]')).toBeNull();
    expect(barSave()).toBeDisabled();
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it.each([
    ['the customization door refuses this caller', () => { doors.walled = true; }, 'designMode.viewNotWritable'],
    ['the package records no version', () => { doors.listed = new Map([[BASE_PACKAGE, { writable: false, manifest: { id: BASE_PACKAGE } }]]); }, 'designMode.viewNotWritable'],
    ['the authored view cannot be read', () => { meta.client.layered.mockRejectedValue(new Error('HTTP 500')); }, 'designMode.viewUnreadable'],
    ['a draft of it is pending in the customization', () => {
      doors.listed.set(CUSTOM_PACKAGE, { writable: true, manifest: { id: CUSTOM_PACKAGE } });
      meta.client.getDraft.mockImplementation(async (_t: string, _n: string, options?: { packageId?: string }) =>
        options?.packageId === CUSTOM_PACKAGE ? { item: AUTHORED } : null);
    }, 'designMode.viewPendingDraft'],
  ])('is refused when it is selected when %s: its settings say why, and the list offers no save into it', async (_when, arrange, reason) => {
    arrange();
    mount(SHARED_NAME, { designMode: true, served: SERVED });
    await waitFor(() => expect(listProps.current).not.toBeNull());
    fireEvent.click(await screen.findByTestId('stub-config'));
    await waitFor(() => expect(screen.getByTestId('view-config-notice')).toHaveTextContent(reason));
    await hideAmount();
    const menu = await openSaveMenu();
    expect(menu.querySelector('[data-testid="list-draft-save-to-view"]')).toBeNull();
    expect(barSave()).toBeDisabled();
    expect(meta.client.save).not.toHaveBeenCalled();
  });
});

/** objectstack#45521 — a field created on the list: the object is written first, then the view that shows it. */
describe('objectstack#45521 — a field created from 「Add column」 is staged with its column, and saved before it', () => {
  const STORED = { name: OBJECT, label: 'Task', fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } } };

  beforeEach(() => {
    doors.walled = false;
    doors.listed = new Map([[CUSTOM_PACKAGE, { writable: true, manifest: { id: CUSTOM_PACKAGE, version: '1.0.0' } }]]);
    meta.client.layered.mockImplementation(async (type: string) => {
      const body = type === 'object' ? STORED : SHARED;
      return { code: null, overlay: body, overlayScope: 'env', effective: body, draft: null };
    });
    meta.client.save.mockResolvedValue({ version: 'draft-1' });
  });

  async function createStage(label = 'Stage') {
    fireEvent.click(await screen.findByTestId('stub-new-field'));
    fireEvent.change(await screen.findByTestId('new-field-name'), { target: { value: label } });
    await waitFor(() => expect(screen.getByTestId('new-field-add')).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(screen.getByTestId('new-field-add'));
    await waitFor(() => expect(barSave()).toBeEnabled());
  }
  /** To a record's page, which takes the list off the screen, and back. */
  async function leaveAndReturn() {
    fireEvent.click(screen.getByText('record'));
    await waitFor(() => expect(screen.queryByTestId('list-stand-in')).toBeNull());
    listProps.current = null;
    fireEvent.click(screen.getByText('back'));
    await screen.findByTestId('list-stand-in');
  }
  const written = () => meta.client.save.mock.calls.map(([type, name]: any[]) => `${type} ${name}`);

  it('on a shared view: the column is drawn at once and marked, nothing is written until 「Save」, then the object goes first', async () => {
    mount(SHARED_NAME, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['name', 'amount', 'stage']));
    expect(listProps.current?.fieldCreation.columnMarks).toHaveProperty('stage');
    expect(written()).toEqual([]);
    fireEvent.click(barSave());
    await waitFor(() => expect(written()).toEqual([`object ${OBJECT}`, `view ${SHARED_NAME}`]));
    expect(Object.keys(meta.client.save.mock.calls[0][2].fields)).toEqual(['name', 'amount', 'stage']);
    expect(meta.client.save.mock.calls[1][2].config.columns).toEqual(['name', 'amount', 'stage']);
  });

  it('a field the object takes no more leaves no column behind it', async () => {
    mount(SHARED_NAME, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    meta.client.layered.mockImplementation(async (type: string) => {
      const body = type === 'object' ? { ...STORED, fields: { ...STORED.fields, stage: { type: 'text' } } } : SHARED;
      return { code: null, overlay: body, overlayScope: 'env', effective: body, draft: null };
    });
    fireEvent.click(barSave());
    await waitFor(() => expect(screen.getByTestId(`design-mode-result-view/${SHARED_NAME}`)).not.toHaveAttribute('data-outcome', 'saved'));
    expect(written()).toEqual([]);
  });

  it('on one of the reader\'s own views: the field is everyone\'s, the column goes into their view', async () => {
    const { dataSource } = mount(PERSONAL.id, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    expect(dataSource.update).not.toHaveBeenCalled();
    fireEvent.click(barSave());
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect(written()).toEqual([`object ${OBJECT}`]);
    const [resource, id, patch] = dataSource.update.mock.calls[0] as any[];
    expect([resource, id, patch.config.columns]).toEqual(['sys_personal_view', PERSONAL.id, ['name', 'amount', 'stage']]);
  });

  it('on their own view, saved from another object\'s list: the column joins the view as it is stored by then', async () => {
    const { dataSource } = mount(PERSONAL.id, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    fireEvent.click(screen.getByText('elsewhere'));
    await waitFor(() => expect(listProps.current?.schema.objectName).toBe(OTHER));
    const sort = [{ field: 'name', order: 'desc' }];
    await dataSource.update('sys_personal_view', PERSONAL.id, { config: { ...PERSONAL.config, sort } });
    fireEvent.click(barSave());
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(2));
    expect((dataSource.update.mock.calls[1][2] as any).config).toEqual({ ...PERSONAL.config, sort, columns: ['name', 'amount', 'stage'] });
  });

  it('on their own view, left and opened again before 「Save」: the list on screen keeps the column', async () => {
    const { dataSource } = mount(PERSONAL.id, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    await leaveAndReturn();
    await waitFor(() => expect(listProps.current?.schema.columns).toEqual(['name', 'amount', 'stage']));
    fireEvent.click(barSave());
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    // Saved: nothing is staged, and the mode is left.
    await waitFor(() => expect(screen.queryByTestId('design-mode-save')).toBeNull());
    expect(listProps.current?.schema.columns).toEqual(['name', 'amount', 'stage']);
  });

  it.each([['a shared view', SHARED_NAME, SHARED], ['the generated list', 'all', null]])(
    'on %s, left and opened again before 「Save」: the list on screen reads the views again',
    async (_what, viewId, served) => {
      const { dataSource } = mount(viewId, { designMode: true, packageId: CUSTOM_PACKAGE, served });
      await createStage();
      await leaveAndReturn();
      await waitFor(() => expect(listProps.current?.schema.columns).toContain('stage'));
      const reads = dataSource.listViews.mock.calls.length;
      fireEvent.click(barSave());
      await waitFor(() => expect(written()).toHaveLength(2));
      await waitFor(() => expect(dataSource.listViews.mock.calls.length).toBeGreaterThan(reads));
    },
  );

  it('on their own view, deleted meanwhile: the column is reported not saved', async () => {
    const { dataSource } = mount(PERSONAL.id, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    dataSource.findOne.mockResolvedValue(null);
    fireEvent.click(barSave());
    await waitFor(() => expect(screen.getByTestId(`design-mode-result-personal_view/${PERSONAL.id}`)).toHaveAttribute('data-outcome', 'failed'));
    expect(dataSource.update).not.toHaveBeenCalled();
    // Said once: the next change is not held up by it.
    dataSource.findOne.mockResolvedValue(PERSONAL);
    await createStage('Region');
    fireEvent.click(barSave());
    await waitFor(() => expect((dataSource.update.mock.calls[0]?.[2] as any)?.config.columns).toEqual(['name', 'amount', 'region']));
  });

  it('「Save to this view」 on their own view stores nothing of a field that is not saved', async () => {
    const { dataSource } = mount(PERSONAL.id, { designMode: true, packageId: CUSTOM_PACKAGE });
    await createStage();
    await act(async () => {
      listProps.current?.onAddedFieldsChange?.(['stage']);
      listProps.current?.onHiddenFieldsChange?.(['amount']);
      listProps.current?.onPersonalizationChange?.(['hiddenFields']);
    });
    fireEvent.click(within(await openSaveMenu()).getByTestId('list-draft-save-to-view'));
    await waitFor(() => expect(dataSource.update).toHaveBeenCalledTimes(1));
    expect((dataSource.update.mock.calls[0][2] as any).config.columns).toEqual(['name']);
  });

  it('on the generated list of an object without a view: the list is kept as a shared view, with its columns and the new one', async () => {
    const { dataSource } = mount('all', { designMode: true, packageId: CUSTOM_PACKAGE, served: null });
    await createStage();
    const drawn = [...listProps.current!.schema.columns];
    expect(drawn.at(-1)).toBe('stage');
    fireEvent.click(barSave());
    await waitFor(() => expect(written()).toEqual([`object ${OBJECT}`, `view ${OBJECT}.all`]));
    const [, , body, options] = meta.client.save.mock.calls[1] as any[];
    expect(body).toMatchObject({ name: `${OBJECT}.all`, object: OBJECT, viewKind: 'list', config: { type: 'grid', columns: drawn } });
    expect(body.config).not.toHaveProperty('id');
    // Made, never written over a view of that name; then the views are read again.
    expect(options).toMatchObject({ createOnly: true });
    await waitFor(() => expect(dataSource.listViews.mock.calls.length).toBeGreaterThan(1));
  });

  it('is not offered on the generated list when the views could not be read: there may be some', async () => {
    const failing = vi.spyOn(console, 'error').mockImplementation(() => {});
    mount('all', { designMode: true, packageId: CUSTOM_PACKAGE, served: 'fails' });
    await waitFor(() => expect(failing).toHaveBeenCalledWith('[ObjectView] Failed to load overlay views:', expect.anything()));
    await waitFor(() => expect(listProps.current).not.toBeNull());
    expect(screen.queryByTestId('stub-new-field')).toBeNull();
    failing.mockRestore();
  });
});
