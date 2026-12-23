// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#42831 — a dashboard or report an installed app ships, customized
 * by this deployment, is marked on its own page, and its mark restores the
 * shipped one.
 *
 * Only a packaged list view had a mark and a Restore: a customized dashboard
 * or report drew exactly as the shipped one does, in the design mode and out
 * of it. What is pinned, on the real `DashboardView` and `ReportView` over a
 * metadata client double and the two package doors:
 *
 *  - the mark is the served declaration's: drawn where the item is served
 *    under the package its `overrides` names, and nowhere else;
 *  - it is for the people who may design the item (the Studio entry gate);
 *  - Restore deletes the customization's draft and then its row, both naming
 *    the customization package the ensure door answered, and re-reads the page;
 *  - Restore removes the names typed for the item in other languages first
 *    (objectstack#43802), and no other translation of the package;
 *  - in the design mode it drops the staged change, made over the document
 *    that is gone;
 *  - where the ensure door refuses this caller, the mark offers no Restore;
 *  - a refused Restore deletes nothing and says why;
 *  - the confirmation says a pending draft goes too: asked before the package
 *    list has answered it waits for it, and where the draft cannot be read it
 *    says one would go, never nothing.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { MetadataCtx } from '@object-ui/react';
// Paid at collection, never inside a case's clocked window (check:test-source-alias).
import '@objectstack/lint';
import '@objectstack/formula';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toasts }));

const meta = vi.hoisted(() => ({ value: null as any }));
const client = vi.hoisted(() => ({ value: null as any }));
const gate = vi.hoisted(() => ({ entry: null as null | { path: string; posture: 'edit' }, walled: false }));
const doors = vi.hoisted(() => ({ listed: new Map<string, any>(), list: null as any, ensure: null as any }));

vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));
vi.mock('react-router-dom', () => ({
  useParams: () => ({ dashboardName: 'ops', reportName: 'ops' }),
  useNavigate: () => () => {},
  useLocation: () => ({ pathname: '/apps/crm/x/ops', search: '', hash: '', key: 'k', state: null }),
}));
vi.mock('./useOpenRecordList', () => ({
  useRecordListDrillNavigation: () => ({ openRecordList: vi.fn(), canOpenRecordList: () => true }),
}));
vi.mock('./MetadataInspector', () => ({ MetadataPanel: () => null, useMetadataInspector: () => ({ showDebug: false }) }));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('../providers/ExpressionProvider', () => ({ useExpressionContext: () => ({ app: undefined }) }));
vi.mock('../hooks/useStudioDesignGate', () => ({
  useStudioEntryGate: () => gate.entry,
  useStudioEntryGateRead: () => gate.entry,
}));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => client.value }));
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: (base: string) => doors.ensure(base),
}));
vi.mock('./studio-design/packageSummaryRead', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchListedPackageSummaries: () => doors.list(),
}));
vi.mock('./studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => gate.walled,
}));
/** objectstack#43802 — the deployment's languages (`GET /i18n/locales`), read where a name is typed for an installed app. */
vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: 'en', sourceLocale: 'en' }),
}));
vi.mock('./metadata-admin/inspectors/DashboardDefaultInspector', () => ({
  DashboardDefaultInspector: (p: any) => (
    <button type="button" data-testid="stub-edit" onClick={() => p.onPatch({ label: 'Staged' })}>
      edit
    </button>
  ),
}));
vi.mock('@object-ui/plugin-report', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ReportRenderer: () => null,
  // The builder reduced to one edit; its header end is where the host draws the mark.
  ReportBuilder: ({ report, onChange, headerEnd }: any) => (
    <div data-testid="report-builder">
      {headerEnd}
      <button type="button" data-testid="stub-edit" onClick={() => onChange({ ...report, label: 'Staged' })}>
        edit
      </button>
    </div>
  ),
}));
vi.mock('./metadata-admin/previews/useDatasetCatalog', () => ({
  useDatasetCatalog: () => ({ datasets: [], loading: false, error: null }),
  useDatasetSemantics: () => ({ dimensions: [], measures: [], loading: false, error: null }),
}));
vi.mock('@object-ui/plugin-dashboard', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DrillDownDrawer: () => null,
}));

import { subscribeMetadataRefresh } from '../assistant/assistantBus';
import { DesignModeBar } from '../layout/DesignModeBar';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DashboardView } from './DashboardView';
import { servedCustomizationOf } from './PackagedItemCustomizationMark';
import { ReportView } from './ReportView';

const BASE = 'crm';
const PAIR = 'crm.custom';
const OVERRIDE = { package: BASE, basedOn: '1.4.0' };

/** Each type's page: its shipped document, the page, and the Edit that enters the design mode. */
const PAGES = [
  {
    type: 'dashboard',
    list: 'dashboards',
    doc: { name: 'ops', label: 'Operations', widgets: [] },
    view: () => <DashboardView dataSource={{}} />,
    edit: 'dashboard-edit',
  },
  {
    type: 'report',
    list: 'reports',
    doc: { name: 'ops', label: 'Operations', type: 'summary', dataset: 'metrics', rows: ['status'], values: ['hours'] },
    view: () => <ReportView dataSource={{ find: vi.fn(async () => ({ data: [] })) } as any} />,
    edit: 'report-edit-button',
  },
] as const;
type Page = (typeof PAGES)[number];

function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

function mount(page: Page, extra: Record<string, unknown>) {
  const stored = { ...page.doc, ...extra };
  client.value = {
    get: vi.fn(async () => null),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: page.doc, overlay: null, overlayScope: null, effective: stored })),
    save: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({ success: true, reset: true })),
    list: vi.fn(async () => []),
    listDrafts: vi.fn(async () => []),
  };
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [],
    reports: [],
    pages: [],
    [page.list]: [{ ...stored, _packageId: BASE }],
    loading: false,
    error: null,
    refresh: vi.fn(async () => {}),
    invalidate: () => {},
    ensureType: async () => [],
    getItem: vi.fn(async () => null),
    getItemsByType: () => [],
    getTypeStatus: () => 'ready',
  };
  render(
    <MetadataCtx.Provider value={meta.value}>
      <Shell>{page.view()}</Shell>
    </MetadataCtx.Provider>,
  );
}

const chip = () => screen.queryByTestId('studio-override-chip');

async function askRestore() {
  fireEvent.click(await screen.findByTestId('studio-override-chip'));
  fireEvent.click(await screen.findByTestId('studio-override-restore'));
  return screen.findByTestId('studio-restore-original-dialog');
}

async function confirmRestore() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('studio-restore-original-confirm'));
  });
}

beforeEach(() => {
  gate.entry = { path: '/studio/crm', posture: 'edit' };
  gate.walled = false;
  doors.listed = new Map([
    [BASE, { id: BASE, name: 'Acme CRM', writable: false, manifest: { id: BASE, version: '1.4.0' } }],
    [PAIR, { id: PAIR, name: 'Acme CRM (custom)', writable: true, manifest: { id: PAIR, version: '0.1.0' } }],
  ]);
  doors.list = async () => doors.listed;
  doors.ensure = vi.fn(async () => ({ packageId: PAIR, writable: true }));
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each(PAGES.map((page) => [page.type, page] as const))('a customized packaged %s on its page (objectstack#42831)', (type, page) => {
  it('is marked with the package it overrides, and Restore deletes the draft, then the row, at the customization package', async () => {
    const refreshed = vi.fn();
    const unsubscribe = subscribeMetadataRefresh(refreshed);
    mount(page, { overrides: OVERRIDE });
    await waitFor(() => expect(chip()).toHaveTextContent('Acme CRM'));

    await askRestore();
    // The draft is looked for at the listed pair; nothing is sent before the confirm.
    expect(client.value.getDraft).toHaveBeenCalledWith(type, 'ops', { packageId: PAIR });
    expect(client.value.reset).not.toHaveBeenCalled();
    expect(doors.ensure).not.toHaveBeenCalled();

    await confirmRestore();
    await waitFor(() => expect(toasts.success).toHaveBeenCalledTimes(1));
    expect(doors.ensure).toHaveBeenCalledWith(BASE);
    expect(client.value.reset.mock.calls).toEqual([
      [type, 'ops', { state: 'draft', packageId: PAIR }],
      [type, 'ops', { packageId: PAIR }],
    ]);
    expect(refreshed).toHaveBeenCalled();
    unsubscribe();
  });

  it('Restore removes the item\'s own translations in the customization package too, before its row (objectstack#43802)', async () => {
    mount(page, { overrides: OVERRIDE });
    client.value.list.mockResolvedValue([
      { name: `ops_${type}_zh_cn`, locale: 'zh-CN' },
      { name: `ops_${type}_ja`, locale: 'ja' },
      // Another item's, the menu's, and one somebody named themselves.
      { name: `ops_${type}_two_${type}_ja`, locale: 'ja' },
      { name: 'crm_menu_zh_cn', locale: 'zh-CN' },
      { name: 'crm_zh', locale: 'zh-CN' },
    ]);
    await askRestore();
    await confirmRestore();
    await waitFor(() => expect(toasts.success).toHaveBeenCalledTimes(1));
    expect(client.value.list).toHaveBeenCalledWith('translation', { packageId: PAIR });
    expect(client.value.reset.mock.calls.map(([t, n]: [string, string]) => `${t}/${n}`)).toEqual([
      `translation/ops_${type}_zh_cn`,
      `translation/ops_${type}_zh_cn`,
      `translation/ops_${type}_ja`,
      `translation/ops_${type}_ja`,
      `${type}/ops`,
      `${type}/ops`,
    ]);
  });

  it('is marked in the design mode too, where Restore drops the staged change', async () => {
    mount(page, { overrides: OVERRIDE });
    fireEvent.click(await screen.findByTestId(page.edit));
    fireEvent.click(await screen.findByTestId('stub-edit'));
    await waitFor(() => expect(screen.getByTestId('design-mode-save')).toBeEnabled());

    await askRestore();
    await confirmRestore();
    await waitFor(() => expect(screen.getByTestId('design-mode-save')).toBeDisabled());
    expect(client.value.reset).toHaveBeenCalledTimes(2);
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('offers no Restore where the ensure door refuses this caller; the mark stays', async () => {
    gate.walled = true;
    mount(page, { overrides: OVERRIDE });
    fireEvent.click(await screen.findByTestId('studio-override-chip'));
    await screen.findByTestId('studio-override-popover');
    expect(screen.queryByTestId('studio-override-restore')).toBeNull();
  });

  it('says why a refused Restore did nothing', async () => {
    doors.ensure = vi.fn(async () => {
      throw new Error('Only the platform operator may do this.');
    });
    mount(page, { overrides: OVERRIDE });
    await askRestore();
    await confirmRestore();
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Only the platform operator may do this.'));
    expect(client.value.reset).not.toHaveBeenCalled();
    expect(toasts.success).not.toHaveBeenCalled();
    expect(chip()).not.toBeNull();
  });

  it('CONTROL: the shipped one is not marked, nor is any to a reader who may not design it', async () => {
    mount(page, {});
    await screen.findByTestId(page.edit);
    expect(chip()).toBeNull();
    cleanup();

    gate.entry = null;
    mount(page, { overrides: OVERRIDE });
    await screen.findAllByText('Operations');
    expect(chip()).toBeNull();
  });
});

describe('what the confirmation says of the pending draft (objectstack#42831)', () => {
  const page = PAGES[0];
  const DRAFT = 'Its unpublished draft is discarded first.';
  const UNKNOWN = 'If it has an unpublished draft, that is discarded first.';

  it('says nothing of a draft where there is none', async () => {
    mount(page, { overrides: OVERRIDE });
    const dialog = await askRestore();
    expect(dialog).not.toHaveTextContent(DRAFT);
    expect(dialog).not.toHaveTextContent(UNKNOWN);
  });

  it('asked while the package list is read, waits for it and says the draft goes too', async () => {
    let answer: (listed: unknown) => void = () => {};
    const pending = new Promise((resolve) => { answer = resolve; });
    doors.list = () => pending;
    mount(page, { overrides: OVERRIDE });
    client.value.getDraft.mockResolvedValue({ item: { ...page.doc, label: 'Drafted' } });
    fireEvent.click(await screen.findByTestId('studio-override-chip'));
    fireEvent.click(await screen.findByTestId('studio-override-restore'));
    expect(screen.queryByTestId('studio-restore-original-dialog')).toBeNull();
    await act(async () => answer(doors.listed));
    expect(await screen.findByTestId('studio-restore-original-dialog')).toHaveTextContent(DRAFT);
    expect(client.value.getDraft).toHaveBeenCalledWith('dashboard', 'ops', { packageId: PAIR });
  });

  it.each([
    ['the package list cannot be read', () => { doors.list = async () => { throw new Error('down'); }; }],
    ['the list does not name the customization package', () => { doors.listed.delete(PAIR); }],
    ['the draft cannot be read', () => { client.value.getDraft.mockRejectedValue(new Error('down')); }],
  ])('says a draft would go where %s', async (_case, fail) => {
    mount(page, { overrides: OVERRIDE });
    fail();
    expect(await askRestore()).toHaveTextContent(UNKNOWN);
  });
});

describe('servedCustomizationOf', () => {
  it('is the declaration of the package the item is served from, and of no other', () => {
    expect(servedCustomizationOf({ _packageId: BASE, overrides: OVERRIDE })).toEqual({ base: BASE, basedOn: '1.4.0' });
    expect(servedCustomizationOf({ _packageId: 'other', overrides: OVERRIDE })).toBeNull();
    expect(servedCustomizationOf({ overrides: OVERRIDE })).toBeNull();
    expect(servedCustomizationOf({ _packageId: BASE })).toBeNull();
    expect(servedCustomizationOf(null)).toBeNull();
  });
});
