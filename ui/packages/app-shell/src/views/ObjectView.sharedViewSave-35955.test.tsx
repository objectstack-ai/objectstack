// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35955 — 「Save to this view」 on a shared view (ruling record
 * 7058616478): offered to a reader who may edit the view, saved and published
 * at once. A view with a pending draft is not saved: that draft is never
 * published on its saver's behalf. The reader's row height is never written
 * into the view.
 *
 * objectstack#39377 — a shared view's structure is changed under the design
 * mode only. Outside it the list's draft offers no save into a shared view
 * (Reset and Save as my view alone). Under it, the same save STAGES the list
 * for the bar under the view's item key (`view/OBJECT.KEY`), with no confirm
 * of its own, and 「Save」 on the bar commits it as above; a pending draft
 * refuses the view when it is selected, and a draft pending by the time of
 * 「Save」 fails that item and keeps it staged.
 *
 * What runs: the real `ObjectView` on a stub data source and a stub `/meta`
 * client, under the real design mode and its bar. `ListView` is a stand-in
 * that records the props it is handed, so a sort is told through its
 * `onSortChange` / `onPersonalizationChange`, and the save is pressed through
 * its `onSaveView` (the options menu's Save, wired to the same handler as the
 * condition row's Save to this view). No i18n provider is mounted, so copy
 * reads as its key.
 */

// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';
import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, act, waitFor, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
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
  // The shared view's saves are an administrator's.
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

// The harness has no i18n provider, so `t` answers keys. The name the save's
// result list calls the staged view also carries the name it was handed, so
// the name can be read back (objectstack#35955 L1-b S1).
vi.mock('@object-ui/i18n', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@object-ui/i18n')>();
  const React = await import('react');
  return {
    ...actual,
    useObjectTranslation: (...args: Parameters<typeof actual.useObjectTranslation>) => {
      const bound = actual.useObjectTranslation(...args);
      const t = React.useMemo(() => ((key: string, options?: Record<string, unknown>) => {
        const out = (bound.t as (k: string, o?: unknown) => unknown)(key, options);
        return key === 'console.objectView.designMode.viewItem' ? `${String(out)} [${String(options?.name)}]` : out;
      }) as typeof bound.t, [bound.t]);
      return { ...bound, t };
    },
  };
});

/** The props the list was last handed. */
const listProps = vi.hoisted(() => ({ current: null as Record<string, any> | null }));
vi.mock('@object-ui/plugin-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@object-ui/plugin-list')>()),
  ListView: (props: any) => {
    listProps.current = props;
    return null;
  },
}));

/** The `/meta` client the view saves go through. */
const meta = vi.hoisted(() => ({
  client: {
    save: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
    get: vi.fn(async () => null),
    list: vi.fn(async () => []),
    // objectstack#39377 — the selection-time check: no draft is pending.
    getDraft: vi.fn(async () => null),
    // objectstack#45521 — the stored view, which the change is written over.
    layered: vi.fn(async () => null),
  } as Record<string, any>,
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
import { toast } from 'sonner';
import { resetListDraftStoreForTests } from './listDraftStore';
import { listLayoutStorageKey, resetListLayoutStoreForTests } from './listLayoutStore';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';
import { objectChangeKey } from '../layout/designModeObjectChange';

/** The mode of the last render; `stage` is the store's own, under the value the pages read. */
const shell = {} as { mode: { stage: (key: string, change: object) => void } };
/** The shell's design mode, entered for the app on mount, with its bar drawn above the page. */
function DesignModeOn({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'demo', appBasePath: '/apps/demo', enabled: true });
  const { enter } = mode;
  shell.mode = mode as never;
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

const OBJECT = 'showcase_task';
const CUSTOM_PACKAGE = 'com.example.showcase.custom';
const SHIPPED_PACKAGE = 'com.example.showcase';

/** A shared view the console saved into the customization package. */
const SHARED = {
  name: `${OBJECT}.team_tasks`, object: OBJECT, label: 'Team tasks', type: 'grid',
  columns: ['name', 'amount'], rowHeight: 'short', kanban: { groupByField: 'status' }, _packageId: CUSTOM_PACKAGE,
};
/** A view the read-only code package ships. */
const SHIPPED = {
  name: `${OBJECT}.in_progress`, object: OBJECT, label: 'In progress', type: 'grid',
  columns: ['name', 'amount'], _packageId: SHIPPED_PACKAGE,
};
const PACKAGES = [
  { id: SHIPPED_PACKAGE, name: 'Showcase', writable: false, namespace: 'showcase' },
  { id: CUSTOM_PACKAGE, name: 'Showcase (custom)', writable: true, namespace: 'showcase' },
];

function mount(viewId: string, { designMode = true, shared = SHARED as object, object = {} as object | undefined } = {}) {
  const Shell = designMode ? DesignModeOn : React.Fragment;
  const dataSource = {
    find: vi.fn(async () => ({ data: [], total: 0 })),
    findOne: vi.fn(async () => null),
    create: vi.fn(async () => ({})),
    update: vi.fn(async () => ({})),
    delete: vi.fn(async () => ({})),
    getObjectSchema: vi.fn(async () => ({ name: OBJECT, fields: {} })),
    listViews: vi.fn(async () => [shared, SHIPPED]),
    updateView: vi.fn(async () => ({})),
  };
  const utils = render(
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
                  fields: {
                    name: { type: 'text', label: 'Name' },
                    amount: { type: 'number', label: 'Amount' },
                    status: { type: 'select', label: 'Status' },
                  },
                  ...object,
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
  return { ...utils, dataSource };
}

const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 300)));

/** A sort on the list: the draft holds it and the list reports the part. */
async function sortByAmount() {
  await act(async () => {
    listProps.current?.onSortChange?.([{ field: 'amount', order: 'desc' }]);
    listProps.current?.onPersonalizationChange?.(['sort']);
  });
  await settle();
}

/** The options menu's Save (the condition row's Save to this view takes the same handler): under the mode, it stages. */
async function pressSave() {
  await act(async () => {
    listProps.current?.onSaveView?.();
  });
  await settle();
}

/** 「Save」 on the design mode's bar. */
async function saveDesignMode() {
  const button = screen.getByTestId('design-mode-save') as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  await act(async () => {
    fireEvent.click(button);
  });
  await settle();
}

/** The design mode's key for the shared view: the whole item, `view/OBJECT.KEY`. */
const ITEM_KEY = `view/${OBJECT}.team_tasks`;

/**
 * objectstack#36395 — a board the reader switches to asks the object-level
 * `transfer` verdict (the grid-only Change Owner note). The read is served
 * here, at module scope for the whole file, so it never reaches a socket; it
 * answers a refusal, so no note joins what these cases read.
 */
vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
  const body = String(input).endsWith('/api/v1/security/explain') ? { allowed: false } : { data: [] };
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
}));

const metaConflict = () => Object.assign(new Error('A draft is pending'), { status: 409, code: 'METADATA_CONFLICT' });

beforeEach(() => {
  listProps.current = null;
  packageList.answer = () => Promise.resolve(PACKAGES);
  localStorage.clear();
  resetListDraftStoreForTests();
  resetListLayoutStoreForTests();
  meta.client.save.mockReset().mockResolvedValue({});
  meta.client.publish.mockReset().mockResolvedValue({});
  meta.client.reset.mockReset().mockResolvedValue({});
  meta.client.getDraft.mockReset().mockResolvedValue(null);
  meta.client.layered.mockReset().mockImplementation(async (_type: string, name: string) => {
    const stored = [SHARED, SHIPPED].find((view) => view.name === name) ?? null;
    return { code: null, overlay: stored, overlayScope: 'env', effective: stored, draft: null };
  });
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
});

afterEach(() => {
  cleanup();
});

describe('objectstack#39377 — outside the design mode, a shared view offers no save into it', () => {
  it('after a sort on the list, no save into the shared view is offered, and nothing is written', async () => {
    mount(SHARED.name, { designMode: false });
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    await sortByAmount();
    expect(listProps.current?.onSaveView).toBeUndefined();
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(meta.client.publish).not.toHaveBeenCalled();
  });
});

describe('objectstack#35955 + objectstack#39377 — under the design mode, the list\'s save stages the shared view, and the bar\'s Save publishes it', () => {
  it('staged, not written: the bar\'s Save writes the draft over no pending draft and publishes; the reader\'s row height stays theirs', async () => {
    // The reader's own row height (their layout in this browser, never a draft) differs from the view's.
    localStorage.setItem(listLayoutStorageKey('u1', OBJECT)!, JSON.stringify({ perView: { [SHARED.name]: { rowHeight: 'tall' } } }));
    mount(SHARED.name);
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    expect(listProps.current?.onSaveView).toBeUndefined();
    expect((screen.getByTestId('design-mode-save') as HTMLButtonElement).disabled).toBe(true);

    await sortByAmount();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
    await pressSave();
    // Staged: nothing is written, no confirm is asked, and the list's draft is the staged view now.
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'console.objectView.draft.saveToViewConfirmButton' })).toBeNull();
    await waitFor(() => expect(listProps.current?.onSaveView).toBeUndefined());
    expect(listProps.current?.schema.sort).toEqual([{ field: 'amount', order: 'desc' }]);

    await saveDesignMode();
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED.name));
    expect(meta.client.save).toHaveBeenCalledTimes(1);
    const [type, name, body, options] = meta.client.save.mock.calls[0] as any[];
    expect([type, name]).toEqual(['view', SHARED.name]);
    // The first-write pin: the server refuses the write over a pending draft.
    expect(options).toEqual({ mode: 'draft', ifNoneMatch: '*' });
    expect(body.config.sort).toEqual([{ field: 'amount', order: 'desc' }]);
    // F5: the view keeps its own row height, not this reader's.
    expect(body.config.rowHeight).toBe('short');
    expect(meta.client.save.mock.invocationCallOrder[0]).toBeLessThan(meta.client.publish.mock.invocationCallOrder[0]);
    expect(meta.client.reset).not.toHaveBeenCalled();
    // Every staged change saved: the mode is left.
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
  });

  it.each([
    // A stored view with no label reaches the page named by its name, which is
    // what its tab draws (`viewTabLabel`), never an empty 「“”」.
    ['no label', undefined, `${OBJECT}.team_tasks`],
    ['a label given as a locale map', { en: 'Team list', 'zh-CN': '团队列表' }, 'Team list'],
    ['CONTROL: a plain label', 'Team tasks', 'Team tasks'],
  ])('the save\'s result list names the staged view as its tab does when it has %s (L1-b S1)', async (_case, label, expected) => {
    const view = SHARED as Record<string, unknown>;
    const authored = view.label;
    if (label === undefined) delete view.label;
    else view.label = label;
    meta.client.publish.mockRejectedValue(Object.assign(new Error('Publish refused'), { status: 400 }));
    try {
      mount(SHARED.name);
      await settle();
      await sortByAmount();
      await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
      await pressSave();
      await saveDesignMode();
      const row = await screen.findByTestId(`design-mode-result-${ITEM_KEY}`);
      // Never 「“”」 or 「[object Object]」.
      expect(row.textContent).toContain(`console.objectView.designMode.viewItem [${expected}]`);
    } finally {
      view.label = authored;
    }
  });

  it('the bar\'s Cancel drops what was staged and writes nothing', async () => {
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
    await pressSave();
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-cancel'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('discard-question-discard'));
    });
    await settle();
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(meta.client.publish).not.toHaveBeenCalled();
    expect(screen.queryByTestId('design-mode-bar')).toBeNull();
    // The list is the view as stored again.
    expect(listProps.current?.schema.sort).toBeUndefined();
  });

  it('a view with a pending draft is refused when it is selected: no save into it is offered, and nothing is written', async () => {
    meta.client.getDraft.mockResolvedValue({ item: { name: SHARED.name, type: 'grid' } });
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    await settle();
    expect(meta.client.getDraft).toHaveBeenCalledWith('view', SHARED.name);
    expect(listProps.current?.onSaveView).toBeUndefined();
    expect(meta.client.save).not.toHaveBeenCalled();
  });

  it('a draft pending by the time of Save: nothing is published, the item fails with the reason, and stays staged', async () => {
    meta.client.save.mockRejectedValue(metaConflict());
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
    await pressSave();
    await saveDesignMode();
    await waitFor(() => expect(meta.client.save).toHaveBeenCalledTimes(1));
    expect(meta.client.publish).not.toHaveBeenCalled();
    expect(meta.client.reset).not.toHaveBeenCalled();
    const row = await screen.findByTestId(`design-mode-result-${ITEM_KEY}`);
    expect(row.getAttribute('data-outcome')).toBe('failed');
    expect(row.textContent).toContain('console.objectView.designMode.viewPendingDraft');
    // Still staged, the mode still on: Save can be pressed again.
    expect((screen.getByTestId('design-mode-save') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a refused publish discards the draft this save wrote and keeps the view staged', async () => {
    meta.client.publish.mockRejectedValue(Object.assign(new Error('Publish refused'), { status: 400 }));
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
    await pressSave();
    await saveDesignMode();
    await waitFor(() => expect(meta.client.reset).toHaveBeenCalledWith('view', SHARED.name, { state: 'draft' }));
    expect((await screen.findByTestId(`design-mode-result-${ITEM_KEY}`)).getAttribute('data-outcome')).toBe('failed');
    expect((screen.getByTestId('design-mode-save') as HTMLButtonElement).disabled).toBe(false);
  });

  it('a view of a read-only package whose listing cannot be read is offered no save into it (Save as my view stays the reader\'s)', async () => {
    mount(SHIPPED.name);
    await settle();
    await sortByAmount();
    await settle();
    expect(listProps.current?.onSaveView).toBeUndefined();
  });
});

describe('objectstack#35955 — the layout and the row colour the reader picks are the list\'s draft', () => {
  async function pickKanbanAndColour() {
    await act(async () => {
      listProps.current?.onViewChange?.('kanban');
      listProps.current?.onRowColorChange?.({ field: 'status', colors: {} });
      listProps.current?.onPersonalizationChange?.(['layout', 'rowColor']);
    });
    await settle();
  }

  it('they are laid into the list over the view\'s own, which goes to `viewDefaults`, and outlive a record opened as a page', async () => {
    mount(SHARED.name);
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    expect(listProps.current?.schema.viewType).toBe('grid');
    await pickKanbanAndColour();
    expect(listProps.current?.schema.viewType).toBe('kanban');
    expect(listProps.current?.schema.rowColor).toEqual({ field: 'status', colors: {} });
    expect(listProps.current?.viewDefaults).toMatchObject({ viewType: 'grid', rowColor: undefined });
    expect('rowColor' in (listProps.current?.viewDefaults ?? {})).toBe(true);
    // A pick under the mode stages nothing by itself.
    expect((screen.getByTestId('design-mode-save') as HTMLButtonElement).disabled).toBe(true);

    // The list page unmounts while a record is open as a page, and mounts again on Back.
    cleanup();
    listProps.current = null;
    mount(SHARED.name);
    await settle();
    await waitFor(() => expect(listProps.current).not.toBeNull());
    // Read through a cast: the assignment above narrows `current` to `null` for the checker.
    const remounted = listProps.current as Record<string, any> | null;
    expect(remounted?.schema.viewType).toBe('kanban');
    expect(remounted?.schema.rowColor).toEqual({ field: 'status', colors: {} });
  });

  it('picking the view\'s own layout and colour again drops those parts', async () => {
    mount(SHARED.name);
    await settle();
    await pickKanbanAndColour();
    await act(async () => {
      listProps.current?.onViewChange?.('grid');
      listProps.current?.onRowColorChange?.(null);
    });
    await settle();
    expect(listProps.current?.schema.viewType).toBe('grid');
    expect(listProps.current?.schema.rowColor).toBeUndefined();
  });

  it('staged and saved, they are kept: the view is retyped (its kanban lists the columns) and coloured', async () => {
    mount(SHARED.name);
    await settle();
    await pickKanbanAndColour();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
    await pressSave();
    await saveDesignMode();
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledTimes(1));
    const body = (meta.client.save.mock.calls[0] as any[])[2];
    expect(body.config.type).toBe('kanban');
    expect(body.config.kanban).toEqual({ groupByField: 'status', columns: ['name', 'amount'] });
    expect(body.config.rowColor).toEqual({ field: 'status', colors: {} });
  });
});

describe('objectstack#36194 + objectstack#36195 — a shared view\'s save carries the footer calculations, and waits for the package list', () => {
  it('a footer calculation picked is a part of the draft, staged and saved into the view with no write of its own; the reader\'s row height stays theirs', async () => {
    localStorage.setItem(listLayoutStorageKey('u1', OBJECT)!, JSON.stringify({ perView: { [SHARED.name]: { rowHeight: 'tall' } } }));
    mount(SHARED.name);
    await settle();
    await waitFor(() => expect(typeof listProps.current?.onColumnSummaryPick).toBe('function'));
    let kept: unknown;
    await act(async () => {
      kept = listProps.current?.onColumnSummaryPick?.('amount', 'sum');
    });
    await settle();
    expect(await kept).toBe(true);
    // The pick writes nothing: it is the draft's, and the list draws it.
    expect(meta.client.save).not.toHaveBeenCalled();
    expect(listProps.current?.schema.columns).toEqual([{ field: 'name' }, { field: 'amount', summary: 'sum' }]);
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));

    await pressSave();
    await saveDesignMode();
    await waitFor(() => expect(meta.client.publish).toHaveBeenCalledWith('view', SHARED.name));
    const body = (meta.client.save.mock.calls[0] as any[])[2];
    expect(body.config.columns).toEqual([{ field: 'name' }, { field: 'amount', summary: 'sum' }]);
    expect(body.config.rowHeight).toBe('short');
  });

  it('while the package list is unread, the save is not offered; it is once the list says the package takes saves', async () => {
    // Every reader of the package list waits on the same answer.
    const waiting: Array<(list: any[]) => void> = [];
    packageList.answer = () => new Promise<any[]>((resolve) => { waiting.push(resolve); });
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    expect(listProps.current?.onSaveView).toBeUndefined();
    await act(async () => {
      for (const resolve of waiting) resolve(PACKAGES);
    });
    await settle();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
  });

  it('a failed package read still offers it, as before: the server\'s gate refuses what it refuses', async () => {
    packageList.answer = () => Promise.reject(new Error('network'));
    mount(SHARED.name);
    await settle();
    await sortByAmount();
    await waitFor(() => expect(typeof listProps.current?.onSaveView).toBe('function'));
  });
});

describe('objectstack#45521 — a copy of a shared view staged on a field that is not saved', () => {
  const boardByStatus = { type: 'kanban', kanban: { groupByField: 'status', columns: SHARED.columns } };
  const noLane = { fields: { name: { type: 'text', label: 'Name' }, amount: { type: 'number', label: 'Amount' } } };
  it.each<[string, { view?: object; object?: object; staged?: object; then?: object }, object]>([
    ['is the layout stored, not a board without a lane', { staged: { groupByField: 'stage' }, then: { lanes: ['one'] } }, { type: 'grid', kanban: SHARED.kanban }],
    ['is the board on the saved lane field picked since', { staged: { groupByField: 'stage' }, then: { groupByField: 'status', lanes: null } }, boardByStatus],
    ['is the board stored, without the lanes of the field that is not saved',
      { view: { type: 'kanban' }, staged: { groupByField: 'stage' }, then: { lanes: ['one'] } }, boardByStatus],
    ['names the lane the board draws, picked on that field and not staged', { view: { kanban: undefined }, then: { groupByField: 'stage' } }, boardByStatus],
    ['names the lane the board draws, picked with no lane field', { view: { kanban: undefined } }, boardByStatus],
    ['is the layout stored where the board has no other lane', { view: { kanban: undefined }, object: noLane, then: { groupByField: 'stage' } }, { type: 'grid', kanban: undefined }],
  ])('%s, and keeps the sort beside it', async (_case, { view, object, staged, then }, expected) => {
    const { dataSource } = mount(SHARED.name, { shared: { ...SHARED, ...view }, object });
    await waitFor(() => expect(listProps.current).not.toBeNull());
    act(() => shell.mode.stage(objectChangeKey(OBJECT), {
      label: 'Task', commit: vi.fn(), value: { objectName: OBJECT, packageId: CUSTOM_PACKAGE, newFields: { added: { stage: { type: 'select', label: 'Stage' } } } },
    }));
    await act(async () => {
      listProps.current?.onViewChange?.('kanban');
      if (staged) listProps.current?.onKanbanChange?.(staged);
      listProps.current?.onPersonalizationChange?.(['layout']);
    });
    await waitFor(() => expect(listProps.current?.onSaveView).toBeTypeOf('function'));
    if (staged) await pressSave();
    await sortByAmount();
    if (then) await act(async () => listProps.current?.onKanbanChange?.(then));
    dataSource.create.mockResolvedValue({ id: 'p1' });
    render(<>{listProps.current?.conditionRowEnd}</>);
    fireEvent.pointerDown(screen.getByTestId('list-draft-save'), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    fireEvent.click(await screen.findByTestId('list-draft-save-as'));
    fireEvent.click(await screen.findByTestId('personal-view-name-submit'));
    await waitFor(() => expect(dataSource.create).toHaveBeenCalled());
    const { config } = (dataSource.create.mock.calls[0] as any[])[1];
    expect({ type: config.type, kanban: config.kanban, sort: config.sort }).toEqual({ ...expected, sort: [{ field: 'amount', order: 'desc' }] });
  });
});
