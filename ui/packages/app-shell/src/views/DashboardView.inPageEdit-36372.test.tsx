/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#36372 — a dashboard is edited on its own page by the people who
 * may design its package; since objectstack#39371, inside the shell's design
 * mode, whose bar is the one Save/Cancel.
 *
 * Through the real `DashboardView`, the real `DashboardRenderer`, the real
 * design mode and its bar, and the real save seam (`saveDashboardInPlace` over
 * a recording metadata client), this file pins:
 *   - the Edit button is drawn only when the app → Studio gate lets the
 *     principal in;
 *   - Edit enters the mode with the dashboard drawn over its stored document
 *     (the layered read's `effective`, never the served copy), with the
 *     Editing badge, the panel and the cards in design mode; the bar's Save is
 *     off until something changes;
 *   - a corner resize, then the bar's Save, stages the body in the owning
 *     package under the first-write pin and publishes that one item, and the
 *     mode is left;
 *   - an installed (read-only) package saves into its customization pair,
 *     declaring the override of its base, and the pair is asked of the
 *     ensure door (which creates it) at Save only: an edit then the bar's
 *     Cancel there creates no pair and writes nothing;
 *   - where Studio's Customize is walled for the caller, or a draft is
 *     already pending, the dashboard is refused when it is selected: drawn
 *     read-only with the reason, and nothing is written;
 *   - the bar's Cancel drops every change and writes nothing;
 *   - objectstack#39630: a card's New dataset publishes into the dashboard's
 *     own writable package and picks the dataset for the card; an installed
 *     app's dashboard offers none.
 *
 * Studio's two dashboard panels and the add-card picker are stubbed to the
 * props this view hands them: their own behaviour is pinned beside them. The
 * objectstack#39630 cases draw the real card panel (`inspector.real`).
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { toast } from 'sonner';
import { MetadataCtx } from '@object-ui/react';
// Paid during collection, not inside a case's clock: Studio's card panel
// reaches `@objectstack/lint` through a dynamic import (check:test-source-alias),
// and its New dataset dialog `@objectstack/formula` (objectstack#39630).
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const meta = vi.hoisted(() => ({ value: null as unknown }));
/** `reading`: the gate's package list not answered yet (objectstack#39459). */
const gate = vi.hoisted(() => ({ entry: null as null | { path: string; posture: 'edit' | 'view' }, walled: false, reading: false }));
const client = vi.hoisted(() => ({ value: null as any }));
const packages = vi.hoisted(() => ({
  listed: new Map<string, any>(),
  ensure: null as null | ((base: string) => Promise<{ packageId: string; writable: boolean }>),
  ensured: [] as string[],
  /** objectstack#39494 — the package list read fails with this. */
  listError: null as null | Error,
  /** objectstack#39494 — resolving where the dashboard would save throws with this. */
  resolveError: null as null | Error,
}));
/** objectstack#36364 — the navigation state the page is reached with, and its replaces. */
const route = vi.hoisted(() => ({
  name: 'ops_board',
  state: null as unknown,
  search: '',
  navigate: null as null | ((...a: unknown[]) => void),
}));
const toasts = vi.hoisted(() => ({ success: [] as unknown[], error: [] as unknown[] }));
/** objectstack#39630 — draw Studio's real card panel instead of its stub. */
const inspector = vi.hoisted(() => ({ real: false }));

vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));
vi.mock('react-router-dom', () => ({
  useParams: () => ({ dashboardName: route.name }),
  useNavigate: () => route.navigate ?? (() => {}),
  useLocation: () => ({ pathname: '/apps/crm/dashboard/ops_board', search: route.search, hash: '', key: 'landing', state: route.state }),
}));
vi.mock('./useOpenRecordList', () => ({
  useRecordListDrillNavigation: () => ({ openRecordList: vi.fn(), canOpenRecordList: () => true }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('../providers/ExpressionProvider', () => ({ useExpressionContext: () => ({ app: undefined }) }));
vi.mock('../hooks/useStudioDesignGate', () => ({
  useStudioEntryGate: () => (gate.reading ? null : gate.entry),
  useStudioEntryGateRead: () => (gate.reading ? undefined : gate.entry),
}));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => client.value }));
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: (base: string) => {
    packages.ensured.push(base);
    return packages.ensure!(base);
  },
}));
vi.mock('./studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: async () => {
    if (packages.listError) throw packages.listError;
    return packages.listed;
  },
}));
vi.mock('./runtime-metadata-persistence', async (importOriginal) => {
  const original = await importOriginal<Record<string, any>>();
  return {
    ...original,
    resolveDashboardEditTarget: (...a: unknown[]) => {
      if (packages.resolveError) throw packages.resolveError;
      return original.resolveDashboardEditTarget(...a);
    },
  };
});
vi.mock('./studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => gate.walled,
}));
/** objectstack#43802 — the deployment's languages (`GET /i18n/locales`), read where a name is typed for an installed app. */
const languages = vi.hoisted(() => ({ source: 'en' }));
vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: languages.source, sourceLocale: languages.source }),
}));
vi.mock('sonner', () => ({
  toast: {
    success: (...a: unknown[]) => toasts.success.push(a),
    error: (...a: unknown[]) => toasts.error.push(a),
    info: vi.fn(),
  },
}));
vi.mock('./metadata-admin/inspectors/DashboardWidgetInspector', async (importOriginal) => {
  // objectstack#36373: the stub reads the served title the real panel reads.
  const { useServedWidgetText } = await import('./studio-design/servedDashboardText');
  const { DashboardWidgetInspector: Real } = await importOriginal<Record<string, any>>();
  const Stub = (p: any) => {
    const pair = useServedWidgetText()?.widgets.get(p.selection.id);
    return (
      <div data-testid="stub-widget-inspector">
        {p.selection.id}
        <span data-testid="stub-widget-served-title">{pair ? `${pair.served} ← ${pair.authored}` : 'none'}</span>
        <span data-testid="stub-widget-shipped">{JSON.stringify(p.shipped ?? null)}</span>
      </div>
    );
  };
  return {
    DashboardWidgetInspector: (p: any) => (inspector.real ? <Real {...p} /> : <Stub {...p} />),
  };
});
vi.mock('./metadata-admin/inspectors/DashboardDefaultInspector', () => ({
  DashboardDefaultInspector: (p: any) => (
    <div data-testid="stub-default-inspector">
      <span data-testid="stub-draft-label">{p.draft.label}</span>
      <button type="button" onClick={() => p.onPatch({ label: 'Renamed (36372)' })}>stub-rename</button>
    </div>
  ),
}));
vi.mock('./metadata-admin/previews/AddWidgetPicker', () => ({
  AddWidgetPicker: (p: any) => (
    <button type="button" data-testid="stub-add-card" onClick={() => p.onAdd('bar')}>{p.label}</button>
  ),
}));

import { DashboardView } from './DashboardView';
import {
  DesignModeProvider,
  designModeItemKey,
  useDesignModeChange,
  useDesignModeController,
  useDesignModeOpening,
  type DesignModeOpening,
} from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';
import { useDesignModeArrival } from '../layout/useDesignModeArrival';
import { t } from './metadata-admin/i18n';

/** The served dashboard: translated for the session, with its read's decorations. */
const served = {
  name: 'ops_board',
  label: 'Operations (served)',
  _packageId: 'crm',
  widgets: [{ id: 'widget_total', type: 'kpi', title: 'Total (served)', options: { value: 42 } }],
};

/**
 * The same dashboard as stored: what the edit state opens (the layered read
 * carries no `_packageId`). Its card is bound, as the spec requires: an
 * unbound card is unfinished, and the bar's Save holds it unsent
 * (objectstack#41934).
 */
const stored = {
  name: 'ops_board',
  label: 'Operations (stored)',
  widgets: [{ id: 'widget_total', type: 'kpi', title: 'Total (stored)', dataset: 'ops_metrics', values: ['count'], options: { value: 42 } }],
};

function makeClient(over: Partial<Record<'getDraft' | 'layered' | 'save' | 'publish', any>> = {}) {
  return {
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: null, overlay: null, effective: stored })),
    save: vi.fn(async () => undefined),
    list: vi.fn(async () => []),
    publish: vi.fn(async () => undefined),
    reset: vi.fn(async () => undefined),
    ...over,
  };
}

/**
 * The app shell's hold on the mode, as `ConsoleLayout` holds it: never on a
 * phone (below 768 px), the bar drawn while it is on.
 */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: window.innerWidth >= 768 });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      <button type="button" data-testid="enter-design-mode" onClick={() => mode.enter()}>
        enter
      </button>
      {children}
    </DesignModeProvider>
  );
}

/**
 * objectstack#39375 — the shell as `ConsoleLayout` holds it, with the reader
 * of the arrivals that enter the mode.
 */
function ArrivingShell({ children }: { children: React.ReactNode }) {
  const enabled = window.innerWidth >= 768;
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled });
  useDesignModeArrival(mode, enabled);
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

function mount(dashboard: Record<string, unknown> = served, dataSource?: object, TheShell: React.ComponentType<{ children: React.ReactNode }> = Shell) {
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [dashboard],
    reports: [],
    pages: [],
    loading: false,
    error: null,
    refresh: async () => {},
    invalidate: () => {},
    ensureType: async () => [],
    getItem: vi.fn(async () => null),
    getItemsByType: () => [],
    getTypeStatus: () => 'ready',
  };
  return render(
    <MetadataCtx.Provider value={meta.value as React.ContextType<typeof MetadataCtx>}>
      <TheShell>
        <DashboardView dataSource={dataSource} />
      </TheShell>
    </MetadataCtx.Provider>,
  );
}

async function openEdit() {
  fireEvent.click(await screen.findByTestId('dashboard-edit'));
  await screen.findByTestId('dashboard-editing-badge');
  expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
}

const barSave = () => screen.getByTestId('design-mode-save');
const barCancel = () => screen.getByTestId('design-mode-cancel');

beforeEach(() => {
  languages.source = 'en';
  gate.entry = { path: '/studio/crm', posture: 'edit' };
  gate.walled = false;
  gate.reading = false;
  client.value = makeClient();
  packages.listed = new Map([['crm', { id: 'crm', writable: true, manifest: { id: 'crm', version: '1.4.0' } }]]);
  packages.ensure = async (base) => ({ packageId: `${base}.custom`, writable: true });
  packages.ensured = [];
  packages.listError = null;
  packages.resolveError = null;
  toasts.success = [];
  toasts.error = [];
  route.name = 'ops_board';
  route.state = null;
  route.search = '';
  route.navigate = null;
  inspector.real = false;
});

afterEach(() => {
  cleanup();
});

describe('DashboardView in-page edit (objectstack#36372)', () => {
  it('draws no Edit button for a principal the Studio gate keeps out', async () => {
    gate.entry = null;
    mount();
    await screen.findAllByText('Total (served)');
    expect(screen.queryByTestId('dashboard-edit')).not.toBeInTheDocument();
  });

  it('Edit enters the mode over the stored document, with the badge and the panel; the bar\'s Save waits for a change', async () => {
    mount();
    await openEdit();
    expect(client.value.layered).toHaveBeenCalledWith('dashboard', 'ops_board', { packageId: 'crm' });
    // The stored title, not the served one.
    expect((await screen.findAllByText('Total (stored)')).length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Total (served)')).toHaveLength(0);
    expect(screen.getByTestId('dashboard-preview-widget-widget_total')).toBeInTheDocument();
    expect(screen.getByTestId('stub-default-inspector')).toBeInTheDocument();
    expect(barSave()).toBeDisabled();

    // A click on a card selects it, and the panel swaps to the card's.
    fireEvent.click(screen.getByTestId('dashboard-preview-widget-widget_total'));
    expect(screen.getByTestId('stub-widget-inspector')).toHaveTextContent('widget_total');
  });

  it('while editing, "saved changes apply to everyone" is in the header, and the description stays behind the info icon (objectstack#43766)', async () => {
    mount({ ...served, description: 'What the ops team watches' });
    await screen.findByTestId('dashboard-edit');
    expect(screen.queryByTestId('dashboard-editing-hint')).toBeNull();

    await openEdit();
    const header = screen.getByTestId('page-header');
    const hint = within(header).getByTestId('dashboard-editing-hint');
    expect(hint).toHaveTextContent('Saved changes apply to everyone at once');
    expect(hint.previousElementSibling).toBe(within(header).getByTestId('dashboard-editing-badge'));
    fireEvent.click(within(header).getByTestId('page-header-info'));
    expect(screen.getByTestId('page-header-description')).toHaveTextContent('What the ops team watches');
  });

  it('a corner resize then the bar\'s Save stages and publishes the one item in its package, and leaves the mode', async () => {
    mount();
    await openEdit();
    fireEvent.keyDown(screen.getByTestId('dashboard-widget-resize-handle'), { key: 'ArrowRight' });
    const save = barSave();
    expect(save).not.toBeDisabled();
    await act(async () => {
      fireEvent.click(save);
    });

    expect(client.value.save).toHaveBeenCalledTimes(1);
    const [type, name, body, options] = client.value.save.mock.calls[0];
    expect([type, name, options]).toEqual(['dashboard', 'ops_board', { mode: 'draft', ifNoneMatch: '*', packageId: 'crm' }]);
    expect(body).not.toHaveProperty('_packageId');
    expect(body.label).toBe('Operations (stored)');
    expect(body.widgets[0].layout).toMatchObject({ w: 2, h: 1 });
    expect(client.value.publish).toHaveBeenCalledWith('dashboard', 'ops_board', { packageId: 'crm' });
    await waitFor(() => expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument());
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    expect(toasts.error).toEqual([]);
  });

  it('in the edit state, a dataset card still queries as the dashboard\'s package', async () => {
    const queryDataset = vi.fn(async () => ({ rows: [], fields: [] }));
    const dsWidget = { id: 'widget_ds', type: 'bar', title: 'By stage', dataset: 'ops_metrics', values: ['n'] };
    client.value = makeClient({
      layered: vi.fn(async () => ({ code: null, overlay: null, effective: { ...stored, widgets: [dsWidget] } })),
    });
    mount({ ...served, widgets: [dsWidget] }, { queryDataset });
    await waitFor(() => expect(queryDataset).toHaveBeenCalled());
    expect(queryDataset.mock.calls.every((c: unknown[]) => (c[2] as { callerPackage?: string })?.callerPackage === 'crm')).toBe(true);
    queryDataset.mockClear();
    await openEdit();
    await waitFor(() => expect(queryDataset).toHaveBeenCalled());
    expect(queryDataset.mock.calls.every((c: unknown[]) => (c[2] as { callerPackage?: string })?.callerPackage === 'crm')).toBe(true);
  });

  it('the card panel reads the served title beside the stored one (objectstack#36373)', async () => {
    mount();
    await openEdit();
    fireEvent.click(screen.getByTestId('dashboard-preview-widget-widget_total'));
    // The pair the title box shows and writes by: served for the session, authored as stored.
    expect(screen.getByTestId('stub-widget-served-title')).toHaveTextContent('Total (served) ← Total (stored)');
  });

  it('the card panel is handed the dashboard as its package ships it (objectstack#37031)', async () => {
    packages.listed = new Map([
      ['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }],
      ['crm.custom', { id: 'crm.custom', writable: true, manifest: { id: 'crm.custom', version: '0.0.0' } }],
    ]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    const shipped = { ...stored, widgets: [{ ...stored.widgets[0], filterBindings: { dateRange: 'signed_on' } }] };
    const customized = {
      ...stored,
      overrides: { package: 'crm', basedOn: '1.4.0' },
      widgets: [{ ...stored.widgets[0], filterBindings: { dateRange: false } }],
    };
    client.value = makeClient({ layered: vi.fn(async () => ({ code: shipped, overlay: customized, effective: customized })) });
    mount();
    await openEdit();
    fireEvent.click(screen.getByTestId('dashboard-preview-widget-widget_total'));
    expect(JSON.parse(screen.getByTestId('stub-widget-shipped').textContent ?? 'null')).toEqual(shipped);
  });

  it('Add card appends a card and selects it', async () => {
    mount();
    await openEdit();
    fireEvent.click(screen.getByTestId('stub-add-card'));
    expect(screen.getByTestId('stub-widget-inspector')).toHaveTextContent('widget_1');
    expect(screen.getByTestId('dashboard-preview-widget-widget_1')).toBeInTheDocument();
  });

  it('an installed package saves into its customization pair, declaring the override of its base', async () => {
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    client.value = makeClient({
      // The pair does not hold the dashboard yet: the base's is opened.
      layered: vi.fn(async (_t: string, _n: string, o: { packageId?: string }) =>
        o.packageId === 'crm' ? { code: stored, overlay: null, effective: stored } : { code: null, overlay: null, effective: null },
      ),
    });
    mount();
    await openEdit();
    // Opening wrote nothing: the pair is asked for at Save.
    expect(packages.ensured).toEqual([]);
    fireEvent.click(screen.getByText('stub-rename'));
    await act(async () => {
      fireEvent.click(barSave());
    });

    expect(packages.ensured).toEqual(['crm']);
    const [, , body, options] = client.value.save.mock.calls[0];
    expect(options).toEqual({ mode: 'draft', ifNoneMatch: '*', packageId: 'crm.custom' });
    expect(body).toMatchObject({ label: 'Renamed (36372)', overrides: { package: 'crm', basedOn: '1.4.0' } });
    // objectstack#39372 — no pair was listed when the dashboard was opened, so nothing was published
    // there: the publish lands only where that still holds.
    expect(client.value.publish).toHaveBeenCalledWith('dashboard', 'ops_board', { packageId: 'crm.custom', ifNoneMatch: '*' });
  });

  it('a name typed outside the source language is saved as that language\'s translation, and the stored name stays (objectstack#43802)', async () => {
    languages.source = 'zh-CN';
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    client.value = makeClient({
      layered: vi.fn(async (type: string, _n: string, o: { packageId?: string }) =>
        type === 'dashboard' && o.packageId === 'crm'
          ? { code: stored, overlay: null, effective: stored }
          : { code: null, overlay: null, effective: null },
      ),
    });
    mount();
    await openEdit();
    await waitFor(() => expect(screen.getByTestId('dashboard-edit-language-note')).toHaveTextContent('Shown only in English'));
    fireEvent.click(screen.getByText('stub-rename'));
    await act(async () => {
      fireEvent.click(barSave());
    });

    await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(2));
    const [translation, dashboard] = client.value.save.mock.calls;
    expect(translation).toEqual([
      'translation',
      'ops_board_dashboard_en',
      { name: 'ops_board_dashboard_en', locale: 'en', dashboards: { ops_board: { label: 'Renamed (36372)' } } },
      { mode: 'draft', packageId: 'crm.custom', ifNoneMatch: '*' },
    ]);
    expect(dashboard[2]).toMatchObject({ label: 'Operations (stored)', overrides: { package: 'crm', basedOn: '1.4.0' } });
  });

  it('an edit then the bar\'s Cancel on an installed app creates no customization package and writes nothing', async () => {
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    mount();
    await openEdit();
    fireEvent.click(screen.getByText('stub-rename'));
    fireEvent.click(barCancel());
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(packages.ensured).toEqual([]);
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();
    expect(client.value.reset).not.toHaveBeenCalled();
  });

  it('where the customization door is walled for this caller, an installed app\'s dashboard is refused at selection, read-only with why', async () => {
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    gate.walled = true;
    mount();
    const edit = await screen.findByTestId('dashboard-edit');
    await act(async () => {
      fireEvent.click(edit);
    });
    expect(await screen.findByTestId('dashboard-design-refused')).toHaveTextContent('only the platform operator');
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(toasts.error).toEqual([]);
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit-panel')).not.toBeInTheDocument();
    expect(packages.ensured).toEqual([]);
    expect(client.value.layered).not.toHaveBeenCalled();
  });

  it('a draft already pending in the package refuses the dashboard at selection: read-only with why, nothing staged or written', async () => {
    client.value = makeClient({ getDraft: vi.fn(async () => ({ item: { name: 'ops_board', label: 'Studio draft' } })) });
    mount();
    const edit = await screen.findByTestId('dashboard-edit');
    await act(async () => {
      fireEvent.click(edit);
    });
    expect(await screen.findByTestId('dashboard-design-refused')).toHaveTextContent('unpublished changes in App Studio');
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-widget-resize-handle')).not.toBeInTheDocument();
    expect(barSave()).toBeDisabled();
    expect(client.value.layered).not.toHaveBeenCalled();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('the bar\'s Cancel drops every change and writes nothing', async () => {
    mount();
    await openEdit();
    fireEvent.click(screen.getByText('stub-rename'));
    fireEvent.click(barCancel());
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect((await screen.findAllByText('Total (served)')).length).toBeGreaterThan(0);
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();
  });
});

describe('DashboardView refusal says why (objectstack#39494)', () => {
  async function selectRefused() {
    const edit = await screen.findByTestId('dashboard-edit');
    await act(async () => {
      fireEvent.click(edit);
    });
    return screen.findByTestId('dashboard-design-refused');
  }

  it('a load failure shows the error under the refusal line; nothing is staged', async () => {
    client.value = makeClient({ layered: vi.fn(async () => { throw new Error('metadata read exploded (39494)'); }) });
    mount();
    expect(await selectRefused()).toHaveTextContent('could not be opened for editing');
    expect(screen.getByTestId('dashboard-design-refused-detail')).toHaveTextContent('metadata read exploded (39494)');
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(barSave()).toBeDisabled();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('a no-package refusal shows its detail under the refusal line; nothing is staged', async () => {
    packages.listed = new Map();
    gate.entry = { path: '/studio/crm', posture: 'view' };
    mount();
    expect(await selectRefused()).toHaveTextContent('has no package this account can customize');
    expect(screen.getByTestId('dashboard-design-refused-detail').textContent?.trim()).not.toBe('');
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(barSave()).toBeDisabled();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('a refusal with nothing to add draws no detail line', async () => {
    client.value = makeClient({ getDraft: vi.fn(async () => ({ item: { name: 'ops_board' } })) });
    mount();
    await selectRefused();
    expect(screen.queryByTestId('dashboard-design-refused-detail')).not.toBeInTheDocument();
  });

  it('a package list that fails to read refuses as no-package, with the error under the line', async () => {
    packages.listError = new Error('package list unreachable (39494)');
    mount();
    expect(await selectRefused()).toHaveTextContent('has no package this account can customize');
    expect(screen.getByTestId('dashboard-design-refused-detail')).toHaveTextContent('package list unreachable (39494)');
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('a check that throws shows a reason line with the error\'s message; nothing is staged', async () => {
    packages.resolveError = new Error('package list unreachable (39494)');
    mount();
    expect(await selectRefused()).toHaveTextContent('Could not check whether this dashboard can be edited');
    expect(screen.getByTestId('dashboard-design-refused-detail')).toHaveTextContent('package list unreachable (39494)');
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(barSave()).toBeDisabled();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();
  });
});

describe('DashboardView arrival from the design mode (objectstack#36364)', () => {
  it('a dashboard the design mode just created enters the mode on arrival with it selected, and the landing is cleared', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = { designModeNewDashboard: 'ops_board' };
    mount();
    expect(await screen.findByTestId('dashboard-editing-badge')).toBeInTheDocument();
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(client.value.layered).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith('/apps/crm/dashboard/ops_board', { replace: true, state: null });
  });

  it("a landing that names another dashboard opens nothing", async () => {
    route.state = { designModeNewDashboard: 'another_board' };
    mount();
    await screen.findByTestId('dashboard-edit');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(client.value.layered).not.toHaveBeenCalled();
  });

  it('without the Edit button (the Studio gate keeps the principal out), the landing opens nothing', async () => {
    gate.entry = null;
    route.state = { designModeNewDashboard: 'ops_board' };
    mount();
    await screen.findAllByText('Total (served)');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(client.value.layered).not.toHaveBeenCalled();
  });
});

describe('DashboardView opened from a Studio list (objectstack#36906)', () => {
  const studioList = '/studio/crm/metadata/dashboard?q=ops';
  const fromStudio = `?studio=${encodeURIComponent(studioList)}`;

  let widthBefore = 0;
  beforeEach(() => {
    widthBefore = window.innerWidth;
  });
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: widthBefore });
  });

  it('lands in the mode with the dashboard selected, and x goes back to the Studio list', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = { designModeNewDashboard: 'ops_board' };
    route.search = fromStudio;
    mount();
    expect(await screen.findByTestId('dashboard-editing-badge')).toBeInTheDocument();
    // The landing is cleared, and the address keeps the way back.
    expect(navigate).toHaveBeenCalledWith(`/apps/crm/dashboard/ops_board${fromStudio}`, { replace: true, state: null });
    const close = screen.getByTestId('studio-return');
    expect(close).toHaveAttribute('data-target', studioList);
    fireEvent.click(close);
    expect(navigate).toHaveBeenLastCalledWith(studioList);
  });

  it('after a reload (no landing), the viewer still draws x back to the Studio list', async () => {
    route.search = fromStudio;
    mount();
    await screen.findByTestId('dashboard-edit');
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('studio-return')).toHaveAttribute('data-target', studioList);
  });

  it('x over changes the mode holds asks first, and staying keeps them', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.search = fromStudio;
    // This DOM ships no window.confirm: install one, and put back what was there.
    const before = window.confirm;
    const confirm = vi.fn(() => false);
    window.confirm = confirm as unknown as typeof window.confirm;
    try {
      mount();
      await openEdit();
      fireEvent.keyDown(screen.getByTestId('dashboard-widget-resize-handle'), { key: 'ArrowRight' });
      fireEvent.click(screen.getByTestId('studio-return'));
      expect(confirm).toHaveBeenCalledTimes(1);
      expect(navigate).not.toHaveBeenCalledWith(studioList);
      expect(screen.getByTestId('dashboard-editing-badge')).toBeInTheDocument();
      confirm.mockReturnValue(true);
      fireEvent.click(screen.getByTestId('studio-return'));
      expect(navigate).toHaveBeenLastCalledWith(studioList);
    } finally {
      window.confirm = before;
    }
  });

  it('on a phone, where the mode is never on, the landing enters nothing: it is cleared and the page stays a viewer', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = { designModeNewDashboard: 'ops_board' };
    route.search = fromStudio;
    mount();
    await screen.findAllByText('Total (served)');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(navigate).toHaveBeenCalledWith(`/apps/crm/dashboard/ops_board${fromStudio}`, { replace: true, state: null });
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit')).not.toBeInTheDocument();
    expect(client.value.layered).not.toHaveBeenCalled();
    // The way back is still there.
    expect(screen.getByTestId('studio-return')).toBeInTheDocument();
  });

  it('a ?studio= value that is not a Studio address draws no x', async () => {
    route.search = `?studio=${encodeURIComponent('https://example.com/studio/crm')}`;
    mount();
    await screen.findByTestId('dashboard-edit');
    expect(screen.queryByTestId('studio-return')).not.toBeInTheDocument();
  });
});

describe('DashboardView with no cards yet (objectstack#36364)', () => {
  it('a dashboard with no cards says so instead of drawing a blank page; one with cards does not', async () => {
    mount({ name: 'ops_board', label: 'Payment analysis', _packageId: 'crm', widgets: [] });
    expect(await screen.findByTestId('dashboard-no-cards')).toHaveTextContent('No cards yetThis dashboard has no cards yet.');
    cleanup();
    mount();
    await screen.findAllByText('Total (served)');
    expect(screen.queryByTestId('dashboard-no-cards')).not.toBeInTheDocument();
  });

  it('designed under the mode, it draws no such notice: the editor is the place to add cards', async () => {
    route.state = { designModeNewDashboard: 'ops_board' };
    route.navigate = vi.fn();
    client.value = makeClient({ layered: vi.fn(async () => ({ code: null, overlay: null, effective: { name: 'ops_board', label: 'P', widgets: [] } })) });
    mount({ name: 'ops_board', label: 'Payment analysis', _packageId: 'crm', widgets: [] });
    await screen.findByTestId('dashboard-editing-badge');
    expect(screen.queryByTestId('dashboard-no-cards')).not.toBeInTheDocument();
  });
});

/**
 * objectstack#39371 — the dashboard no longer excludes the shell's design mode
 * (it superseded objectstack#36692 for dashboards): the mode on, the dashboard
 * on screen is designed in place, its Edit not drawn and its change staged
 * with the bar; the mode left, it is a viewer with its Edit again.
 */
describe('DashboardView inside the design mode (objectstack#39371)', () => {
  it('entered from its door, the mode draws the dashboard editable in place; Cancel returns it read-only with Edit again', async () => {
    mount();
    await screen.findByTestId('dashboard-edit');
    fireEvent.click(screen.getByTestId('enter-design-mode'));
    expect(await screen.findByTestId('dashboard-editing-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit')).not.toBeInTheDocument();
    expect(screen.getByTestId('dashboard-edit-panel')).toBeInTheDocument();
    expect(toasts.error).toEqual([]);
    fireEvent.click(barCancel());
    expect(await screen.findByTestId('dashboard-edit')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit-panel')).not.toBeInTheDocument();
  });
});

/**
 * objectstack#39459 (epic objectstack#39368 invariant 3) — a menu entry can
 * open a dashboard served from another package than the app's: under the
 * mode, the dashboard's own gate is read for that package, and a gate that
 * answers no refuses it at selection, with the reason, instead of drawing it
 * read-only unsaid.
 */
describe('DashboardView of another package, selected inside the design mode (objectstack#39459)', () => {
  const otherPackage = { ...served, _packageId: 'com.acme.ops' };

  it("refuses the dashboard when its own package's gate answers no: read-only with why, nothing read, staged or written", async () => {
    gate.entry = null;
    mount(otherPackage);
    await screen.findAllByText('Total (served)');
    fireEvent.click(screen.getByTestId('enter-design-mode'));
    expect(await screen.findByTestId('dashboard-design-refused')).toHaveTextContent(
      'This dashboard cannot be saved here: its app has no package this account can customize.',
    );
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit-panel')).not.toBeInTheDocument();
    expect(barSave()).toBeDisabled();
    expect(client.value.getDraft).not.toHaveBeenCalled();
    expect(client.value.layered).not.toHaveBeenCalled();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('control: while the gate is still reading, nothing is said', async () => {
    gate.reading = true;
    mount(otherPackage);
    await screen.findAllByText('Total (served)');
    fireEvent.click(screen.getByTestId('enter-design-mode'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(screen.queryByTestId('dashboard-design-refused')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
  });

  it('control: a gate that lets the principal in opens the dashboard for editing in place', async () => {
    gate.entry = { path: '/studio/com.acme.ops', posture: 'edit' };
    packages.listed = new Map([['com.acme.ops', { id: 'com.acme.ops', writable: true, manifest: { id: 'com.acme.ops', version: '1.0.0' } }]]);
    mount(otherPackage);
    await screen.findByTestId('dashboard-edit');
    fireEvent.click(screen.getByTestId('enter-design-mode'));
    expect(await screen.findByTestId('dashboard-editing-badge')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-design-refused')).not.toBeInTheDocument();
  });
});

/**
 * objectstack#39371 — the card's acceptance, through the real mode, its bar
 * and two dashboards of the app: one Save/Cancel on screen; a change staged
 * under the dashboard's item key survives a move to another dashboard and
 * back, and one bar Save publishes both; the bar's Cancel drops both and
 * leaves no editor open; the header's Edit lands in the mode with the
 * dashboard selected; the menu that opens a dashboard commits after it.
 */
describe('dashboards designed in place under the design mode (objectstack#39371)', () => {
  const sales = {
    name: 'sales_board',
    label: 'Sales (served)',
    _packageId: 'crm',
    widgets: [{ id: 'widget_won', type: 'kpi', title: 'Won (served)', options: { value: 7 } }],
  };
  const salesStored = {
    name: 'sales_board',
    label: 'Sales (stored)',
    widgets: [{ id: 'widget_won', type: 'kpi', title: 'Won (stored)', dataset: 'sales_metrics', values: ['count'], options: { value: 7 } }],
  };
  const storedOf: Record<string, unknown> = { ops_board: stored, sales_board: salesStored };

  /** The writes, in the order they reached the server: `save NAME` and `publish NAME`. */
  let writes: string[] = [];

  /** A menu staged with the mode, pointing at `ops_board` the way `menuReferences` names it. */
  function MenuStager() {
    const change = useDesignModeChange<string>('app-menu');
    return (
      <button
        type="button"
        onClick={() =>
          change.stage('menu', async () => void writes.push('save app'), {
            label: 'App menu',
            references: [designModeItemKey('dashboard', 'ops_board')],
          })
        }
      >
        stage menu
      </button>
    );
  }

  /** Whatever opening the mode still holds, not taken. */
  function HeldOpening() {
    const { opening } = useDesignModeOpening((o: DesignModeOpening | null): o is DesignModeOpening => o !== null);
    return <output data-testid="held-opening">{opening ? JSON.stringify(opening) : 'none'}</output>;
  }

  function tree() {
    return (
      <MetadataCtx.Provider value={meta.value as React.ContextType<typeof MetadataCtx>}>
        <Shell>
          <MenuStager />
          <HeldOpening />
          <DashboardView />
        </Shell>
      </MetadataCtx.Provider>
    );
  }

  /** Both dashboards served; `ops_board` on screen. `goTo` moves to the other page of the app. */
  function mountApp() {
    writes = [];
    client.value = makeClient({
      layered: vi.fn(async (_t: string, name: string) => ({ code: null, overlay: null, effective: storedOf[name] })),
      save: vi.fn(async (_t: string, name: string) => void writes.push(`save ${name}`)),
      publish: vi.fn(async (_t: string, name: string) => void writes.push(`publish ${name}`)),
    });
    meta.value = {
      apps: [],
      objects: [],
      dashboards: [served, sales],
      reports: [],
      pages: [],
      loading: false,
      error: null,
      refresh: async () => {},
      invalidate: () => {},
      ensureType: async () => [],
      getItem: vi.fn(async () => null),
      getItemsByType: () => [],
      getTypeStatus: () => 'ready',
    };
    const result = render(tree());
    return {
      goTo: async (name: string) => {
        route.name = name;
        result.rerender(tree());
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
      },
    };
  }

  const draftLabel = async (label: string) =>
    waitFor(() => expect(screen.getByTestId('stub-draft-label')).toHaveTextContent(label));

  /** Edit A, open B and edit it, return to A. */
  async function editBoth(app: ReturnType<typeof mountApp>) {
    await openEdit();
    await draftLabel('Operations (stored)');
    fireEvent.click(screen.getByText('stub-rename'));
    await app.goTo('sales_board');
    await draftLabel('Sales (stored)');
    fireEvent.keyDown(screen.getByTestId('dashboard-widget-resize-handle'), { key: 'ArrowRight' });
    await app.goTo('ops_board');
  }

  it('in the mode, exactly one Save and one Cancel are on screen: the bar\'s', async () => {
    mountApp();
    await openEdit();
    fireEvent.click(screen.getByText('stub-rename'));
    expect(screen.getAllByRole('button', { name: 'Save' })).toEqual([barSave()]);
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toEqual([barCancel()]);
    expect(screen.queryByRole('button', { name: 'Discard' })).toBeNull();
    // The editor's only header action is Add card.
    expect(screen.getByTestId('dashboard-edit-actions')).toHaveTextContent(/^Add card$/);
  });

  it('A edited, B opened and edited, back to A: A\'s edits are there, and one bar Save publishes both', async () => {
    const app = mountApp();
    await editBoth(app);
    await draftLabel('Renamed (36372)');
    expect(writes).toEqual([]);

    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument());
    expect([...writes].sort()).toEqual(['publish ops_board', 'publish sales_board', 'save ops_board', 'save sales_board']);
    const bodies = Object.fromEntries(client.value.save.mock.calls.map((c: unknown[]) => [c[1], c[2]]));
    expect(bodies.ops_board).toMatchObject({ label: 'Renamed (36372)' });
    expect(bodies.sales_board.widgets[0].layout).toMatchObject({ w: 2, h: 1 });
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
  });

  it('the bar\'s Cancel discards both, writes nothing, and leaves no editor open; entering again starts from the stored documents', async () => {
    const app = mountApp();
    await editBoth(app);
    await draftLabel('Renamed (36372)');
    fireEvent.click(barCancel());
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('dashboard-edit')).toBeInTheDocument();
    expect(writes).toEqual([]);

    fireEvent.click(screen.getByTestId('enter-design-mode'));
    await draftLabel('Operations (stored)');
    await app.goTo('sales_board');
    await screen.findByTestId('dashboard-widget-resize-handle');
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
  });

  it('the header\'s Edit, outside the mode, lands in the mode with this dashboard selected, and the page takes that opening', async () => {
    mountApp();
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    await openEdit();
    expect(screen.getByTestId('dashboard-edit-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('held-opening')).toHaveTextContent('none'));
  });

  it('a menu staged first that opens the dashboard commits after it; when the dashboard fails, the menu is not sent and both stay staged', async () => {
    mountApp();
    await openEdit();
    fireEvent.click(screen.getByText('stage menu'));
    fireEvent.click(screen.getByText('stub-rename'));
    await act(async () => {
      fireEvent.click(barSave());
    });
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument());
    expect(writes).toEqual(['save ops_board', 'publish ops_board', 'save app']);

    // Again, with the dashboard's write refused.
    cleanup();
    mountApp();
    client.value.save.mockImplementation(async () => {
      throw new Error('boom (39371)');
    });
    await openEdit();
    fireEvent.click(screen.getByText('stage menu'));
    fireEvent.click(screen.getByText('stub-rename'));
    await act(async () => {
      fireEvent.click(barSave());
    });
    const results = await screen.findByTestId('design-mode-results');
    expect(writes).toEqual([]);
    const dashboardLine = screen.getByTestId(`design-mode-result-${designModeItemKey('dashboard', 'ops_board')}`);
    expect(dashboardLine).toHaveAttribute('data-outcome', 'failed');
    expect(dashboardLine).toHaveTextContent('Dashboard: Operations (served)');
    expect(screen.getByTestId('design-mode-result-app-menu')).toHaveAttribute('data-outcome', 'not-sent');
    expect(results).toBeInTheDocument();
    // Still in the mode, still editing, the edit still staged.
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    await draftLabel('Renamed (36372)');
  });
});

/**
 * objectstack#39375 — a Studio list's click on a dashboard opens its page in
 * the app with the select arrival (`designModeSelectArrival`) and the list in
 * the address (`?studio=`): the shell enters the mode with the dashboard
 * selected and editable, and the bar's × goes back to the list, asking first
 * while anything is staged. The page's own × is not drawn while the bar draws
 * one, and is back once the mode is off; after a reload it still returns.
 */
describe('a Studio list click lands in the design mode with the dashboard selected (objectstack#39375)', () => {
  const studioList = '/studio/crm/metadata/dashboard?q=ops';
  const fromStudio = `?studio=${encodeURIComponent(studioList)}`;
  const arrival = { designModeSelect: { type: 'dashboard', name: 'ops_board' } };
  const barX = () => screen.queryByTestId('design-mode-studio-return');
  const pageX = () => screen.queryByTestId('studio-return');

  let widthBefore = 0;
  let confirmBefore: typeof window.confirm;
  const confirm = vi.fn((_message?: string) => false);
  beforeEach(() => {
    widthBefore = window.innerWidth;
    // This DOM ships no window.confirm: install one, and put back what was there.
    confirmBefore = window.confirm;
    confirm.mockReset();
    confirm.mockReturnValue(false);
    window.confirm = confirm as unknown as typeof window.confirm;
  });
  afterEach(() => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: widthBefore });
    window.confirm = confirmBefore;
  });

  it('the dashboard is selected and editable, the arrival is cleared, and the bar alone draws × back to the list', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = arrival;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    expect(await screen.findByTestId('dashboard-editing-badge')).toBeInTheDocument();
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(client.value.layered).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(`/apps/crm/dashboard/ops_board${fromStudio}`, { replace: true, state: null });
    expect(barX()).toHaveAttribute('data-target', studioList);
    expect(pageX()).not.toBeInTheDocument();
  });

  it('× with nothing staged leaves the mode and goes back to the list, asking nothing', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = arrival;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    await screen.findByTestId('dashboard-editing-badge');
    fireEvent.click(barX()!);
    expect(confirm).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenLastCalledWith(studioList);
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
  });

  it('× over a staged change asks first: staying keeps it, going goes back to the list and writes nothing', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = arrival;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    await screen.findByTestId('dashboard-editing-badge');
    fireEvent.keyDown(screen.getByTestId('dashboard-widget-resize-handle'), { key: 'ArrowRight' });
    expect(barSave()).not.toBeDisabled();
    fireEvent.click(barX()!);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalledWith(studioList);
    expect(screen.getByTestId('dashboard-editing-badge')).toBeInTheDocument();
    expect(barSave()).not.toBeDisabled();

    confirm.mockReturnValue(true);
    fireEvent.click(barX()!);
    expect(navigate).toHaveBeenLastCalledWith(studioList);
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();
  });

  it("the bar's Cancel leaves the mode, and the page's × is back, still going to the list", async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = arrival;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    await screen.findByTestId('dashboard-editing-badge');
    fireEvent.click(barCancel());
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(barX()).not.toBeInTheDocument();
    expect(pageX()).toHaveAttribute('data-target', studioList);
    fireEvent.click(pageX()!);
    expect(navigate).toHaveBeenLastCalledWith(studioList);
  });

  it("after a reload (no arrival), the page's × returns to the list, and Edit enters the mode with it kept", async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    await screen.findByTestId('dashboard-edit');
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    expect(pageX()).toHaveAttribute('data-target', studioList);
    // An entry that names no Studio list: the bar draws no ×, so the page keeps its own.
    await openEdit();
    expect(barX()).not.toBeInTheDocument();
    fireEvent.click(pageX()!);
    expect(navigate).toHaveBeenLastCalledWith(studioList);
  });

  it('on a phone, where the mode is never on, the arrival is cleared and the page stays a viewer with its ×', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 390 });
    const navigate = vi.fn();
    route.navigate = navigate;
    route.state = arrival;
    route.search = fromStudio;
    mount(served, undefined, ArrivingShell);
    await screen.findAllByText('Total (served)');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(navigate).toHaveBeenCalledWith(`/apps/crm/dashboard/ops_board${fromStudio}`, { replace: true, state: null });
    expect(screen.queryByTestId('design-mode-bar')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-editing-badge')).not.toBeInTheDocument();
    expect(client.value.layered).not.toHaveBeenCalled();
    expect(pageX()).toBeInTheDocument();
  });
});

/**
 * objectstack#39372 — two admins editing the same dashboard: the commit's
 * publish is pinned to the published row read when the dashboard was opened
 * for the mode, so another admin's publish since refuses it. Nothing is
 * written over theirs, the draft this save wrote is taken back, and the edit
 * stays staged with the reason in the result list. What they published before
 * the save is saved with the edit, where both changed something else.
 */
describe('a dashboard published by someone else since it was opened (objectstack#39372)', () => {
  /** What is live, and the version a publish has to name; `whileSaving` runs once, when the draft has been written. */
  const live = { body: stored as Record<string, unknown>, version: '', whileSaving: null as (() => void) | null };
  /** Another admin publishes the dashboard. */
  const publishTheirs = (change: Record<string, unknown>) => Object.assign(live, { body: { ...stored, ...change }, version: 'live-2' });

  beforeEach(() => {
    Object.assign(live, { body: stored, version: 'live-1', whileSaving: null });
    vi.mocked(toast.info).mockClear();
    client.value = makeClient({
      layered: vi.fn(async () => ({ code: null, overlay: live.body, effective: live.body, overlayVersion: live.version })),
      save: vi.fn(async () => {
        live.whileSaving?.();
        return { version: 'draft-1' };
      }),
      publish: vi.fn(async (_t: string, _n: string, options: { ifMatch?: string }) => {
        if (options.ifMatch === live.version) return { version: 'live-9' };
        throw Object.assign(new Error('the version token sent is not the current version'), {
          status: 409,
          code: 'METADATA_CONFLICT',
          body: { error: 'conflict', code: 'METADATA_CONFLICT', currentVersion: live.version },
        });
      }),
    });
  });

  async function stageRename(): Promise<void> {
    mount();
    await openEdit();
    fireEvent.click(screen.getByText('stub-rename'));
  }
  const save = () =>
    act(async () => {
      fireEvent.click(barSave());
    });

  async function expectRefusedAndStaged(): Promise<void> {
    const line = await screen.findByTestId(`design-mode-result-${designModeItemKey('dashboard', 'ops_board')}`);
    expect(line).toHaveAttribute('data-outcome', 'failed');
    expect(line).toHaveTextContent('Changed by someone else since you opened it');
    // Still in the mode, the edit still staged.
    expect(screen.getByTestId('design-mode-bar')).toBeInTheDocument();
    expect(barSave()).not.toBeDisabled();
    expect(screen.getByTestId('stub-draft-label')).toHaveTextContent('Renamed (36372)');
    expect(toast.info).not.toHaveBeenCalled();
  }

  it('while the save is being written: refused, nothing overwritten, the edit still staged', async () => {
    await stageRename();
    live.whileSaving = () => void publishTheirs({ description: 'Watched daily' });
    await save();

    await expectRefusedAndStaged();
    // Pinned to the row read at the selection, beside the draft it wrote.
    expect(client.value.publish).toHaveBeenCalledWith('dashboard', 'ops_board', {
      packageId: 'crm',
      ifMatch: 'live-1',
      draftVersion: 'draft-1',
    });
    // Nothing went live over theirs, and the draft this save wrote is taken back, pinned to itself.
    expect(client.value.publish).toHaveBeenCalledTimes(1);
    expect(client.value.reset).toHaveBeenCalledWith('dashboard', 'ops_board', { state: 'draft', ifMatch: 'draft-1', packageId: 'crm' });
  });

  it('with the same part changed: asked before anything is written. Undecided, the edit stays staged, and "mine" goes live (ADR-0171 D5)', async () => {
    await stageRename();
    publishTheirs({ label: 'Operations (theirs)' });
    await save();
    await waitFor(() => expect(screen.getByTestId('live-clash-places')).toHaveTextContent('Operations (theirs)'), { timeout: 8000 });
    fireEvent.click(screen.getByTestId('live-clash-cancel'));
    await expectRefusedAndStaged();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();

    await save();
    fireEvent.click(await screen.findByTestId('live-clash-ours', {}, { timeout: 8000 }));
    await waitFor(() => expect(client.value.publish).toHaveBeenCalledWith('dashboard', 'ops_board', {
      packageId: 'crm',
      ifMatch: 'live-2',
      draftVersion: 'draft-1',
    }));
    expect(client.value.save.mock.calls[0][2]).toEqual({ ...stored, label: 'Renamed (36372)' });
  });

  it('with another part changed: both go live, and a line says what came in (ADR-0171 D5)', async () => {
    await stageRename();
    publishTheirs({ description: 'Watched daily' });
    await save();

    await waitFor(() => expect(client.value.publish).toHaveBeenCalledWith('dashboard', 'ops_board', {
      packageId: 'crm',
      ifMatch: 'live-2',
      draftVersion: 'draft-1',
    }));
    expect(client.value.save.mock.calls[0][2]).toEqual({ ...stored, label: 'Renamed (36372)', description: 'Watched daily' });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Saved together with changes made elsewhere', { description: 'Description (added)' }));
    expect(screen.queryByTestId('design-mode-bar')).toBeNull();
  });

  it('refused over what both put together say: the edit stays staged, and a line says what came in (ADR-0171 D5)', async () => {
    await stageRename();
    publishTheirs({ description: 'Watched daily' });
    client.value.publish.mockRejectedValueOnce(Object.assign(new Error('widgets[0]: no such field'), { status: 422 }));
    await save();

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('What was refused also held changes made elsewhere', { description: 'Description (added)' }));
    expect(screen.getByTestId('stub-draft-label')).toHaveTextContent('Renamed (36372)');
    expect(barSave()).not.toBeDisabled();
  });
});

/**
 * objectstack#39630 — in the design mode, a card's dataset picker offers New
 * dataset (ruling record 7408596103, A): the dataset is saved and published
 * at once into the dashboard's own writable package, then picked for the
 * card. An installed app's dashboard (saved as an override in its pair)
 * offers none. Studio's REAL card panel, entry and dialog are drawn
 * here, over a metadata client that keeps what it is told.
 */
describe('DashboardView in the design mode: a card\'s New dataset (objectstack#39630)', () => {
  const REPAIR_ORDER = {
    name: 'repair_order',
    label: 'Repair order',
    _packageId: 'crm',
    fields: {
      name: { type: 'text', label: 'Name' },
      urgency: { type: 'select', label: 'Urgency', options: [{ value: 'high', label: 'High' }] },
    },
  };
  const OTHER_DATASET = { name: 'task_metrics', label: 'Task Metrics', object: 'sys_task', _packageId: 'platform', measures: [{ name: 'count', aggregate: 'count' }], dimensions: [] };

  /** What the server holds, written only through the client's doors. */
  let world: { datasets: Array<Record<string, unknown>>; drafts: Map<string, Record<string, unknown>>; publishRefusal: Error | null };
  /** Every write, in order: `[door, type, name, packageId]`. */
  let writes: Array<[string, string, string, string | undefined]>;
  /** Dataset catalog reads made in the draft world (the dialog's object reads are always draft-overlaid). */
  let draftDatasetReads: number;

  function worldClient(over: Partial<Record<'layered', any>> = {}) {
    const base = makeClient({
      save: vi.fn(async (type: string, name: string, body: Record<string, unknown>, options: { packageId?: string }) => {
        writes.push(['save', type, name, options?.packageId]);
        if (type === 'dataset') world.drafts.set(name, body);
        return { version: `${name}-draft` };
      }),
      publish: vi.fn(async (type: string, name: string, options: { packageId?: string }) => {
        writes.push(['publish', type, name, options?.packageId]);
        if (type !== 'dataset') return {};
        if (world.publishRefusal) throw world.publishRefusal;
        world.datasets = [...world.datasets, { ...world.drafts.get(name), _packageId: options?.packageId }];
        world.drafts.delete(name);
        return {};
      }),
      ...over,
    });
    const c: any = {
      ...base,
      reset: vi.fn(async (type: string, name: string, options: { packageId?: string }) => {
        writes.push(['reset', type, name, options?.packageId]);
        if (type === 'dataset') world.drafts.delete(name);
        return {};
      }),
      list: vi.fn(async (type: string) => (type === 'object' ? [REPAIR_ORDER] : world.datasets)),
      listDrafts: vi.fn(async () => [...world.drafts.values()]),
      get: vi.fn(async (type: string, name: string) =>
        type === 'object' ? (name === REPAIR_ORDER.name ? REPAIR_ORDER : null) : (world.datasets.find((d) => d.name === name) ?? null),
      ),
    };
    c.withPreviewDrafts = vi.fn(() => ({
      ...c,
      list: vi.fn(async (type: string) => {
        if (type === 'dataset') draftDatasetReads += 1;
        return c.list(type);
      }),
    }));
    return c;
  }

  const dataSource = { queryDataset: vi.fn(async () => ({ rows: [], fields: [] })) };

  beforeEach(() => {
    inspector.real = true;
    world = { datasets: [OTHER_DATASET], drafts: new Map(), publishRefusal: null };
    writes = [];
    draftDatasetReads = 0;
    client.value = worldClient();
  });

  /** Enter the mode and select the dashboard's one card. */
  async function selectCard() {
    mount(served, dataSource);
    await openEdit();
    fireEvent.click(screen.getByTestId('dashboard-preview-widget-widget_total'));
  }

  /** Open New dataset under the card's picker, name the dataset, group by Urgency, press Create. */
  async function createRepairOrders() {
    fireEvent.click(await screen.findByTestId('widget-new-dataset-open'));
    const dialog = await screen.findByRole('dialog', { name: t('engine.studio.interfaces.newDataset.publishTitle', 'en-US') });
    expect(dialog).toHaveTextContent(t('engine.studio.interfaces.newDataset.publishWidgetDescription', 'en-US'));
    fireEvent.change(within(dialog).getByLabelText(t('engine.studio.interfaces.newDataset.nameLabel', 'en-US')), {
      target: { value: 'Repair orders' },
    });
    // Opened on the app's one object: its fields are offered at once.
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: /^Urgency\b/ }));
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: t('engine.studio.createLive', 'en-US') }));
    });
    return dialog;
  }

  it('on a writable package the card offers New dataset; Create publishes it there and picks it; the bar\'s Save publishes the card reading it', async () => {
    await selectCard();
    // No dataset reads the app's objects yet: the card panel says so, in the app's words.
    expect(await screen.findByTestId('widget-new-dataset-hint')).toHaveTextContent(
      t('engine.studio.interfaces.newDataset.noAppDatasets', 'en-US'),
    );
    expect(writes).toEqual([]);
    await createRepairOrders();

    // Saved and published at once, in the dashboard's package, before anything of the dashboard.
    await waitFor(() => expect(writes).toEqual([
      ['save', 'dataset', 'repair_orders', 'crm'],
      ['publish', 'dataset', 'repair_orders', 'crm'],
    ]));
    expect(world.datasets.map((d) => d.name)).toEqual(['task_metrics', 'repair_orders']);
    expect(world.drafts.size).toBe(0);
    // The published world: the card's dataset catalog is never read from the drafts here.
    await waitFor(() => expect(client.value.list.mock.calls.filter((c: unknown[]) => c[0] === 'dataset').length).toBeGreaterThan(1));
    expect(draftDatasetReads).toBe(0);
    // Picked for the card: the dialog is gone, the edit is staged.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(barSave()).not.toBeDisabled());
    // The card keeps the measure the new dataset also offers (its seeded `count`): the pick is
    // judged against the catalog re-read after Create, not the one that did not hold it yet.
    expect(screen.queryByTestId('widget-field-held-hint-values')).toBeNull();
    await act(async () => {
      fireEvent.click(barSave());
    });
    const dashboardSave = client.value.save.mock.calls.find((c: unknown[]) => c[0] === 'dashboard');
    expect(dashboardSave?.[2].widgets[0]).toMatchObject({ id: 'widget_total', dataset: 'repair_orders', values: ['count'] });
    expect(writes.slice(2)).toEqual([
      ['save', 'dashboard', 'ops_board', 'crm'],
      ['publish', 'dashboard', 'ops_board', 'crm'],
    ]);
    // The dataset the saved card reads is a published one.
    expect(world.datasets.some((d) => d.name === 'repair_orders' && d._packageId === 'crm')).toBe(true);
  });

  it('an installed (read-only) app\'s dashboard, saved as an override in its pair, offers no New dataset', async () => {
    // Its cards read as the installed package, whose closure does not reach the pair: a dataset made
    // there would be refused to the card (ADR-0150 D3), in the editor and after the Save.
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    client.value = worldClient({
      layered: vi.fn(async (_t: string, _n: string, o: { packageId?: string }) =>
        o.packageId === 'crm' ? { code: stored, overlay: null, effective: stored } : { code: null, overlay: null, effective: null },
      ),
    });
    await selectCard();
    // The real card panel is drawn and its catalog read, with no entry under the picker.
    await waitFor(() => expect(client.value.list).toHaveBeenCalledWith('dataset'));
    expect(screen.getByText(t('engine.inspector.widget.datasetSection', 'en-US'))).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
    expect(screen.queryByTestId('widget-new-dataset-hint')).toBeNull();
    expect(packages.ensured).toEqual([]);
    expect(writes).toEqual([]);
  });

  it('a refused publish leaves no dataset, shows the server\'s reason, and picks nothing', async () => {
    world.publishRefusal = Object.assign(new Error('Dataset member "urgency" names no field of repair_order.'), { status: 422 });
    await selectCard();
    const dialog = await createRepairOrders();

    expect(await within(dialog).findByText(/names no field of repair_order/)).toBeInTheDocument();
    // The draft it wrote is taken back, pinned to its own version, in the same package.
    expect(writes).toEqual([
      ['save', 'dataset', 'repair_orders', 'crm'],
      ['publish', 'dataset', 'repair_orders', 'crm'],
      ['reset', 'dataset', 'repair_orders', 'crm'],
    ]);
    expect(client.value.reset).toHaveBeenCalledWith('dataset', 'repair_orders', {
      state: 'draft',
      ifMatch: 'repair_orders-draft',
      packageId: 'crm',
    });
    expect(world.drafts.size).toBe(0);
    expect(world.datasets.map((d) => d.name)).toEqual(['task_metrics']);
    // Nothing picked: the dashboard has no change to save.
    expect(barSave()).toBeDisabled();
  });

  it('a dashboard bound to no package offers no New dataset', async () => {
    mount({ ...served, _packageId: undefined }, dataSource);
    await openEdit();
    fireEvent.click(screen.getByTestId('dashboard-preview-widget-widget_total'));
    // The real card panel is drawn, with its dataset picker and no entry under it.
    await waitFor(() => expect(client.value.list).toHaveBeenCalledWith('dataset'));
    expect(screen.getByText(t('engine.inspector.widget.datasetSection', 'en-US'))).toBeInTheDocument();
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
  });

  it('a read-only base with no customization target is refused, and no New dataset is offered', async () => {
    packages.listed = new Map([['crm', { id: 'crm', writable: false, manifest: { id: 'crm', version: '1.4.0' } }]]);
    gate.entry = { path: '/studio/crm', posture: 'view' };
    gate.walled = true;
    mount(served, dataSource);
    const edit = await screen.findByTestId('dashboard-edit');
    await act(async () => {
      fireEvent.click(edit);
    });
    expect(await screen.findByTestId('dashboard-design-refused')).toBeInTheDocument();
    expect(screen.queryByTestId('dashboard-edit-panel')).toBeNull();
    expect(screen.queryByTestId('widget-new-dataset-open')).toBeNull();
    expect(packages.ensured).toEqual([]);
    expect(writes).toEqual([]);
  });
});
