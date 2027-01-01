// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#36716: the report builder saves a report an installed app ships
 * into the app's customization package.
 *
 * ## The defect this pins
 *
 * `ReportView.saveSchema` wrote every report edit naming no package, so the
 * save of a report a read-only (installed) package ships addressed that
 * package, and the metadata write door answered 403: the admin's edit was
 * lost at Save. ADR-0146 (D2, D3, D11) and the maintainer's 「定制都进 .custom」
 * decide where such an edit goes: the owning package when it is writable,
 * else the app's customization package `<base>.custom`, declaring the
 * override of its base, the route the in-page dashboard editor already takes
 * (`resolveInPlaceEditTarget`).
 *
 * ## What runs
 *
 * The real `ReportView`, the real `ReportBuilderHost` and the real persistence
 * seam and target resolver, over a metadata client double and the two package
 * doors (the package list, the ensure door) answered here. The builder is
 * reduced to one edit and its buttons, as in `ReportView.saveRefusal-11583`.
 *
 * Direction, written before the run: on the unmodified tree the shipped-report
 * case goes RED (the save names no package and no override), and so does the
 * writable-owner control on its package naming alone (the old save named no
 * package); the unbound case stays GREEN on both trees.
 *
 * objectstack#39374 — the builder is drawn inside the shell's design mode,
 * and the mode's bar saves: the page is mounted in the mode's real controller
 * and bar, Edit enters the mode, and a report whose save could not land is
 * refused when it is selected (drawn read-only with the reason) instead of a
 * toast at open.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import { toast } from 'sonner';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('@object-ui/plugin-report', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ReportRenderer: ({ schema }: any) => <output data-testid="preview-blocks">{JSON.stringify(schema?.blocks?.map((b: any) => b.label))}</output>,
  ReportBuilder: ({ report, onChange, name, description }: any) => (
    <div data-testid="report-builder" data-chart={String(report?.chart?.type)}>
      <button type="button" data-testid="stub-builder-edit" onClick={() => onChange({ ...report, chart: { ...report?.chart, type: 'pie' } })}>
        edit
      </button>
      <button type="button" data-testid="stub-builder-rename" onClick={() => name.onChange('Renamed (43802)')}>
        rename
      </button>
      {name.note}
      {description.note}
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

/** objectstack#43802 — the deployment's languages (`GET /i18n/locales`), read where a name is typed for an installed app. */
const languages = vi.hoisted(() => ({ source: 'en' }));
vi.mock('../layout/designModeMenuSave', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchDeploymentLocales: async () => ({ codes: ['en', 'zh-CN'], defaultLocale: languages.source, sourceLocale: languages.source }),
}));

// The two package doors the target resolver asks: answered per case.
const doors = vi.hoisted(() => ({
  listed: new Map<string, any>(),
  ensure: null as any,
}));
vi.mock('./studio-design/packages-io', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ensureCustomizationPackage: vi.fn((base: string) => doors.ensure(base)),
}));
vi.mock('./studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: vi.fn(async () => doors.listed),
}));
const walled = vi.hoisted(() => ({ value: false }));
vi.mock('./studio-design/customizeOverride', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useCustomizeDoorWalled: () => walled.value,
}));

const meta = vi.hoisted(() => ({ value: null as any }));
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));
vi.mock('react-router-dom', () => ({
  useParams: () => ({ reportName: 'hours_by_status_chart' }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/apps/showcase/report/hours_by_status_chart', search: '', hash: '', key: 'k', state: null }),
}));
vi.mock('./useOpenRecordList', () => ({
  useRecordListDrillNavigation: () => ({ openRecordList: vi.fn(), canOpenRecordList: () => true }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));
const client = vi.hoisted(() => ({ value: null as any }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => client.value }));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('../providers/ExpressionProvider', () => ({ useExpressionContext: () => ({ app: undefined }) }));
// objectstack#39374 — the report is designed by whom the dashboard's gate lets in.
vi.mock('../hooks/useStudioDesignGate', () => ({ useStudioEntryGate: () => ({ path: '/studio/showcase', posture: 'edit' }) }));

// `ReportView` reaches a dynamic `import('@objectstack/lint')` (through the panel's
// inspector): pay its load at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { ReportView } from './ReportView';
import { ensureCustomizationPackage } from './studio-design/packages-io';
import { fetchListedPackageSummaries } from './studio-design/packageSummaryRead';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';

/** The app shell's hold on the design mode, with its bar. */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'showcase', appBasePath: '/apps/showcase', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

/**
 * The stored report: a dataset-bound chart report, the shape the builder
 * edits. Its chart names its axes, as the spec requires: a chart without them
 * is unfinished, and the bar's Save holds it unsent (objectstack#41934).
 */
const STORED = {
  name: 'hours_by_status_chart',
  label: 'Hours by status (chart)',
  type: 'summary',
  dataset: 'timesheet_metrics',
  rows: ['status'],
  values: ['hours'],
  chart: { type: 'bar', xAxis: 'status', yAxis: 'hours' },
};

function listed(entries: Record<string, { writable: boolean; version?: string }>) {
  doors.listed = new Map(
    Object.entries(entries).map(([id, e]) => [id, { writable: e.writable, manifest: { id, version: e.version } }]),
  );
}

function mount(served: Record<string, unknown>) {
  client.value = {
    get: vi.fn(async () => null),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async () => ({ code: STORED, overlay: null, overlayScope: null, effective: STORED, draft: null })),
    save: vi.fn(async () => ({})),
    list: vi.fn(async () => []),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
  };
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [],
    reports: [served],
    pages: [],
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
    <Shell>
      <ReportView dataSource={{ find: vi.fn(async () => ({ data: [] })) } as any} />
    </Shell>,
  );
}

async function openEditAndSave() {
  fireEvent.click(await screen.findByTestId('report-edit-button'));
  await screen.findByTestId('report-builder');
  fireEvent.click(screen.getByTestId('stub-builder-edit'));
  await act(async () => {
    fireEvent.click(screen.getByTestId('design-mode-save'));
  });
  await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(1));
}

beforeEach(() => {
  languages.source = 'en';
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  walled.value = false;
  doors.ensure = vi.fn(async (base: string) => ({ basePackageId: base, packageId: `${base}.custom`, writable: true }));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('the report builder saves a package-shipped report into <base>.custom (objectstack#36716)', () => {
  it('a name typed outside the source language is saved as that language\'s translation, and the stored name stays (objectstack#43802)', async () => {
    languages.source = 'zh-CN';
    listed({ showcase: { writable: false, version: '3.2.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    const reports = client.value.layered;
    client.value.layered = vi.fn(async (type: string, ...rest: unknown[]) =>
      type === 'report' ? reports(type, ...rest) : { code: null, overlay: null, overlayScope: null, effective: null },
    );
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    await waitFor(() => expect(screen.getByTestId('report-builder-description-note')).toHaveTextContent('Shown only in English'));
    expect(screen.queryByTestId('report-builder-name-note')).toBeNull();
    fireEvent.click(screen.getByTestId('stub-builder-rename'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });

    await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(2));
    const [translation, report] = client.value.save.mock.calls;
    expect(translation).toEqual([
      'translation',
      'hours_by_status_chart_report_en',
      { name: 'hours_by_status_chart_report_en', locale: 'en', reports: { hours_by_status_chart: { label: 'Renamed (43802)' } } },
      { mode: 'draft', packageId: 'showcase.custom', ifNoneMatch: '*' },
    ]);
    expect(report[2]).toMatchObject({ label: 'Hours by status (chart)', overrides: { package: 'showcase', basedOn: '3.2.0' } });
  });

  it('a joined report shows and previews its blocks as their readers do, and saves a block renamed so as a translation (objectstack#43802)', async () => {
    languages.source = 'zh-CN';
    listed({ showcase: { writable: false, version: '3.2.0' } });
    const block = { type: 'summary', dataset: 'timesheet_metrics', rows: ['status'], values: ['hours'] };
    const joined = {
      name: 'hours_by_status_chart',
      label: 'Hours',
      type: 'joined',
      blocks: [{ ...block, name: 'open', label: '未完成' }, { ...block, name: 'done', label: '已完成' }],
    };
    mount({ ...joined, blocks: [{ ...joined.blocks[0], label: 'Open' }, { ...joined.blocks[1], label: 'Done' }], _packageId: 'showcase' });
    client.value.layered = vi.fn(async (type: string) =>
      type === 'report'
        ? { code: joined, overlay: null, overlayScope: null, effective: joined, draft: null }
        : { code: null, overlay: null, overlayScope: null, effective: null },
    );
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    await waitFor(() => expect(screen.getByTestId('report-edit-language-note')).toHaveTextContent('Shown only in English'));
    fireEvent.click(screen.getByRole('button', { name: /— open/ }));
    fireEvent.change(await screen.findByDisplayValue('Open'), { target: { value: 'Unfinished' } });
    expect(screen.getByTestId('preview-blocks')).toHaveTextContent('["Unfinished","Done"]');
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });

    await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(2));
    const [translation, report] = client.value.save.mock.calls;
    expect(translation[2]).toMatchObject({ locale: 'en', reports: { hours_by_status_chart: { blocks: { open: { label: 'Unfinished' } } } } });
    expect(report[2].blocks).toEqual(joined.blocks);
  });

  it('a report a read-only package ships is saved and published in the app\'s customization package', async () => {
    listed({ showcase: { writable: false, version: '3.2.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    await openEditAndSave();

    // The buffer is still read at the package the report is served from.
    expect(client.value.layered).toHaveBeenCalledWith('report', 'hours_by_status_chart', { packageId: 'showcase' });
    expect(client.value.getDraft).toHaveBeenCalledWith('report', 'hours_by_status_chart', { packageId: 'showcase' });
    // The pair is asked of the ensure door at Save, and the save lands there.
    expect(ensureCustomizationPackage).toHaveBeenCalledWith('showcase');
    const [type, name, body, opts] = client.value.save.mock.calls[0];
    expect([type, name, opts]).toEqual([
      'report',
      'hours_by_status_chart',
      { mode: 'draft', ifNoneMatch: '*', packageId: 'showcase.custom' },
    ]);
    expect(body).toMatchObject({ chart: { type: 'pie' }, overrides: { package: 'showcase', basedOn: '3.2.0' } });
    expect(client.value.publish).toHaveBeenCalledWith('report', 'hours_by_status_chart', {
      packageId: 'showcase.custom',
      // objectstack#39372: the pair held no row when the report was opened.
      ifNoneMatch: '*',
    });
    // A commit that landed leaves the mode, and the builder with it.
    await waitFor(() => expect(screen.queryByTestId('report-builder')).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a report of a writable package is saved in that package, asking no pair (control)', async () => {
    listed({ showcase: { writable: true, version: '3.2.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    await openEditAndSave();

    expect(ensureCustomizationPackage).not.toHaveBeenCalled();
    const [, , body, opts] = client.value.save.mock.calls[0];
    expect(opts).toEqual({ mode: 'draft', ifNoneMatch: '*', packageId: 'showcase' });
    expect(body).toMatchObject({ chart: { type: 'pie' } });
    expect(body).not.toHaveProperty('overrides');
    expect(client.value.publish).toHaveBeenCalledWith('report', 'hours_by_status_chart', { packageId: 'showcase' });
  });

  it('a report that names no package is saved where it lives, naming none', async () => {
    mount({ ...STORED });
    await openEditAndSave();

    expect(fetchListedPackageSummaries).not.toHaveBeenCalled();
    expect(client.value.save.mock.calls[0][3]).toEqual({ mode: 'draft', ifNoneMatch: '*' });
    expect(client.value.publish).toHaveBeenCalledWith('report', 'hours_by_status_chart');
  });

  it('a report whose save could not land is refused when it is selected, and says why', async () => {
    // The owner is not in the package list: no package to save into.
    listed({});
    mount({ ...STORED, _packageId: 'showcase' });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    let refused = await screen.findByTestId('report-design-refused');
    // Its own sentence, never a failed load's.
    expect(refused.textContent).toContain('cannot be saved here');
    expect(refused.textContent).not.toContain('Failed to load');
    expect(client.value.layered).not.toHaveBeenCalled();
    expect(screen.queryByTestId('report-builder')).toBeNull();
    cleanup();

    // The ensure door is walled for this caller.
    walled.value = true;
    listed({ showcase: { writable: false, version: '3.2.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    refused = await screen.findByTestId('report-design-refused');
    expect(refused.textContent).toContain('only the platform operator can customize');
    expect(screen.queryByTestId('report-builder')).toBeNull();
    cleanup();

    // No listed base version to declare the override at.
    walled.value = false;
    listed({ showcase: { writable: false } });
    mount({ ...STORED, _packageId: 'showcase' });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    refused = await screen.findByTestId('report-design-refused');
    expect(refused.textContent).toContain('which version of showcase is installed');
    expect(screen.queryByTestId('report-builder')).toBeNull();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(ensureCustomizationPackage).not.toHaveBeenCalled();
  });

  it('a Studio draft pending in the listed pair is refused at selection, as the dashboard refuses it', async () => {
    listed({ showcase: { writable: false, version: '3.2.0' }, 'showcase.custom': { writable: true, version: '0.0.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    client.value.getDraft.mockImplementation(async (_t: string, _n: string, o?: { packageId?: string }) =>
      o?.packageId === 'showcase.custom' ? { item: { ...STORED, chart: { ...STORED.chart, type: 'line' } } } : null,
    );
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    const refused = await screen.findByTestId('report-design-refused');
    expect(client.value.getDraft).toHaveBeenCalledWith('report', 'hours_by_status_chart', { packageId: 'showcase.custom' });
    expect(refused.textContent).toContain('unpublished changes in showcase.custom');
    expect(screen.queryByTestId('report-builder')).toBeNull();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(ensureCustomizationPackage).not.toHaveBeenCalled();
  });

  it('a listed pair with no pending draft opens, and the save lands in it (control)', async () => {
    listed({ showcase: { writable: false, version: '3.2.0' }, 'showcase.custom': { writable: true, version: '0.0.0' } });
    mount({ ...STORED, _packageId: 'showcase' });
    await openEditAndSave();
    expect(client.value.getDraft).toHaveBeenCalledWith('report', 'hours_by_status_chart', { packageId: 'showcase.custom' });
    expect(client.value.save.mock.calls[0][3]).toEqual({ mode: 'draft', ifNoneMatch: '*', packageId: 'showcase.custom' });
  });
});
