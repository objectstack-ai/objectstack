// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#39374 — a report is designed in place inside the shell's design
 * mode, the model the dashboard set (objectstack#39371): both of its editors
 * (the report builder, and the inspector panel of a joined or pre-dataset
 * report) stage their edit with the mode, the mode's bar is the one
 * Save/Cancel, and the header's Edit enters the mode with the report
 * selected. The gate is the dashboard's.
 *
 * Through the real `ReportView`, the real `ReportBuilderHost` and
 * `ReportConfigPanel`, the real design mode and its bar, and the real save
 * seam over a recording metadata client, this file pins:
 *   - the Edit is offered only where the app → Studio gate lets the
 *     principal in (an admin without metadata authoring gets none), and not
 *     while the mode is on;
 *   - Edit enters the mode with the report selected; exactly one Save and one
 *     Cancel are on screen, the bar's, for either editor kind;
 *   - an edit, then the bar's Save, writes and publishes the report and leaves
 *     the mode; the bar's Cancel writes nothing and returns the page
 *     read-only;
 *   - an edit survives a move to another report and back, and one Save
 *     commits both;
 *   - a draft already pending where the save would land is refused when the
 *     report is selected: drawn read-only, with the reason;
 *   - a refused save keeps the edit staged and names the report in the
 *     result list.
 *
 * The builder is reduced to one edit and the buttons its host hands it (a
 * button is drawn only for a handler the host passes); the panel's spec
 * inspector to one edit. Their own behaviour is pinned beside them.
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
  ReportRenderer: ({ schema }: any) => <div data-testid="report-preview" data-label={String(schema?.label)} />,
  ReportBuilder: ({ report, onChange, onSave, onDiscard, onClose, headerEnd }: any) => (
    <div data-testid="report-builder" data-label={String(report?.label)}>
      <button type="button" data-testid="stub-builder-edit" onClick={() => onChange({ ...report, label: `${report.label} EDITED` })}>
        edit
      </button>
      {onSave && <button type="button" data-testid="report-builder-save" onClick={() => onSave()}>save</button>}
      {onDiscard && <button type="button" data-testid="report-builder-discard" onClick={() => onDiscard()}>discard</button>}
      {onClose && <button type="button" data-testid="report-builder-close" onClick={() => onClose()}>close</button>}
      {headerEnd}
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
vi.mock('./metadata-admin/inspectors/ReportDefaultInspector', () => ({
  ReportDefaultInspector: ({ onPatch, draft }: any) => (
    <button type="button" data-testid="stub-report-edit" data-label={String(draft?.label)} onClick={() => onPatch({ label: 'Revenue EDITED' })}>
      edit
    </button>
  ),
}));

const gate = vi.hoisted(() => ({ entry: { path: '/studio/crm', posture: 'edit' } as null | { path: string; posture: 'edit' | 'view' } }));
vi.mock('../hooks/useStudioDesignGate', () => ({ useStudioEntryGate: () => gate.entry }));
const meta = vi.hoisted(() => ({ value: null as any }));
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));
const route = vi.hoisted(() => ({ name: 'revenue_by_month', state: null as unknown, search: '', navigate: null as null | ((...a: unknown[]) => void) }));
vi.mock('react-router-dom', () => ({
  useParams: () => ({ reportName: route.name }),
  useNavigate: () => route.navigate ?? (() => {}),
  useLocation: () => ({ pathname: `/apps/crm/report/${route.name}`, search: route.search, hash: '', key: 'landing', state: route.state }),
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

// `ReportView` reaches a dynamic `import('@objectstack/lint')` (through the panel's
// inspector): pay its load at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
import '@objectstack/formula/eval-permissions';
import '@objectstack/formula/formula-return';
import '@objectstack/metadata-core';
import { ReportView } from './ReportView';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';
import { commitStagedReport, reportChangeKey, type StagedReport } from './reportInPageEdit';
import { reportHeldEdit } from './studio-design/metadataError';
import { tFormat } from './metadata-admin/i18n';

/** A dataset report opens in the builder; a pre-dataset one in the panel. */
const REVENUE = { name: 'revenue_by_month', label: 'Revenue by Month', type: 'summary', dataset: 'ds_revenue', values: ['amount'] };
const PIPELINE = { name: 'pipeline', label: 'Pipeline', type: 'summary', dataset: 'ds_pipeline', values: ['amount'] };
const LEGACY = { name: 'revenue_by_month', label: 'Revenue by Month', dataSource: { object: 'acct' } };

/** The app shell's hold on the mode, as `ConsoleLayout` holds it, with its bar. */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'crm', appBasePath: '/apps/crm', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

function makeClient(reports: Record<string, Record<string, unknown>>) {
  return {
    get: vi.fn(async () => null),
    getDraft: vi.fn(async () => null),
    layered: vi.fn(async (_type: string, name: string) => ({ code: null, overlay: null, overlayScope: null, effective: reports[name], draft: null })),
    save: vi.fn(async () => ({})),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
  };
}

const page = () => <ReportView dataSource={{ find: vi.fn(async () => ({ data: [] })) } as any} />;

function mount(reports: Record<string, Record<string, unknown>>) {
  client.value = makeClient(reports);
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [],
    reports: Object.values(reports),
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
  return render(<Shell>{page()}</Shell>);
}

/** The Save and Cancel buttons on screen, by any of the testids an editor or the bar draws them with. */
function saveCancelOnScreen() {
  const ids = ['design-mode-save', 'design-mode-cancel', 'report-builder-save', 'report-builder-discard', 'report-builder-close', 'report-config-save', 'report-config-discard', 'report-config-close'];
  return ids.filter((id) => screen.queryAllByTestId(id).length > 0);
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  gate.entry = { path: '/studio/crm', posture: 'edit' };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  route.name = 'revenue_by_month';
  route.state = null;
  route.search = '';
  route.navigate = null;
});

describe('the report Edit follows the dashboard gate (objectstack#39374, epic decision 1)', () => {
  it('an admin without metadata authoring (the gate answers no entry) sees no Edit', async () => {
    gate.entry = null;
    mount({ revenue_by_month: REVENUE });
    await screen.findByTestId('report-preview');
    expect(screen.queryByTestId('report-edit-button')).toBeNull();
  });

  it('the gate letting the principal in, Edit is offered; under the mode it is not', async () => {
    mount({ revenue_by_month: REVENUE });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    expect(await screen.findByTestId('design-mode-bar')).toBeTruthy();
    expect(screen.queryByTestId('report-edit-button')).toBeNull();
  });
});

describe('a report is designed in place inside the design mode (objectstack#39374)', () => {
  it('Edit enters the mode with the builder open; the bar is the one Save/Cancel', async () => {
    mount({ revenue_by_month: REVENUE });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    expect(await screen.findByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month');
    expect(saveCancelOnScreen()).toEqual(['design-mode-save', 'design-mode-cancel']);
    // Nothing to save until something changes.
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
  });

  it('the inspector panel of a pre-dataset report stages too: one Save/Cancel, the bar\'s', async () => {
    mount({ revenue_by_month: LEGACY });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    await screen.findByTestId('report-config-panel');
    expect(saveCancelOnScreen()).toEqual(['design-mode-save', 'design-mode-cancel']);
    fireEvent.click(screen.getByTestId('stub-report-edit'));
    // The preview follows the staged edit.
    await waitFor(() => expect(screen.getByTestId('report-preview')).toHaveAttribute('data-label', 'Revenue EDITED'));
    expect(client.value.save).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });
    await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(1));
    const [type, name, body, opts] = client.value.save.mock.calls[0];
    expect([type, name, opts]).toEqual(['report', 'revenue_by_month', { mode: 'draft', ifNoneMatch: '*' }]);
    expect(body).toMatchObject({ label: 'Revenue EDITED', dataSource: { object: 'acct' } });
    expect(client.value.publish).toHaveBeenCalledWith('report', 'revenue_by_month');
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
    expect(screen.queryByTestId('report-config-panel')).toBeNull();
    expect(meta.value.refresh).toHaveBeenCalled();
  });

  it('a builder edit, then the bar\'s Save, writes and publishes the report and leaves the mode', async () => {
    mount({ revenue_by_month: REVENUE });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    fireEvent.click(await screen.findByTestId('stub-builder-edit'));
    expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month EDITED');
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });
    await waitFor(() => expect(client.value.publish).toHaveBeenCalledWith('report', 'revenue_by_month'));
    expect(client.value.save.mock.calls[0][2]).toMatchObject({ label: 'Revenue by Month EDITED', dataset: 'ds_revenue' });
    await waitFor(() => expect(screen.queryByTestId('design-mode-bar')).toBeNull());
    expect(screen.queryByTestId('report-builder')).toBeNull();
    expect(await screen.findByTestId('report-edit-button')).toBeTruthy();
  });

  it('the bar\'s Cancel drops the edit, writes nothing and returns the page read-only', async () => {
    mount({ revenue_by_month: REVENUE });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    fireEvent.click(await screen.findByTestId('stub-builder-edit'));
    fireEvent.click(screen.getByTestId('design-mode-cancel'));
    fireEvent.click(screen.getByTestId('discard-question-discard'));
    await waitFor(() => expect(screen.queryByTestId('report-builder')).toBeNull());
    expect(screen.getByTestId('report-preview')).toHaveAttribute('data-label', 'Revenue by Month');
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();
  });

  it('an edit survives a move to another report and back, and one Save commits both', async () => {
    const view = mount({ revenue_by_month: REVENUE, pipeline: PIPELINE });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    fireEvent.click(await screen.findByTestId('stub-builder-edit'));

    route.name = 'pipeline';
    view.rerender(<Shell>{page()}</Shell>);
    await waitFor(() => expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Pipeline'));
    fireEvent.click(screen.getByTestId('stub-builder-edit'));

    route.name = 'revenue_by_month';
    view.rerender(<Shell>{page()}</Shell>);
    await waitFor(() => expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month EDITED'));
    expect(client.value.save).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });
    await waitFor(() => expect(client.value.publish).toHaveBeenCalledTimes(2));
    const saved = client.value.save.mock.calls.map((c: unknown[]) => [c[1], (c[2] as { label: string }).label]);
    expect(saved).toEqual([
      ['revenue_by_month', 'Revenue by Month EDITED'],
      ['pipeline', 'Pipeline EDITED'],
    ]);
  });

  it('a draft pending where the save would land is refused when the report is selected: read-only, with why', async () => {
    mount({ revenue_by_month: REVENUE });
    client.value.getDraft.mockResolvedValue({ item: { ...REVENUE, label: 'Revenue (draft)' } });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    const refused = await screen.findByTestId('report-design-refused');
    expect(refused.textContent).toContain('unpublished changes in App Studio');
    expect(screen.queryByTestId('report-builder')).toBeNull();
    expect(screen.getByTestId('design-mode-save')).toBeDisabled();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('a refused save keeps the edit staged, and the result list names the report with the door\'s reason', async () => {
    mount({ revenue_by_month: REVENUE });
    client.value.save.mockRejectedValue(
      Object.assign(new Error('Saving reports requires the Manage Metadata permission'), { status: 403 }),
    );
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    fireEvent.click(await screen.findByTestId('stub-builder-edit'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });
    const line = await screen.findByTestId(`design-mode-result-${reportChangeKey('revenue_by_month')}`);
    expect(line).toHaveAttribute('data-outcome', 'failed');
    expect(line.textContent).toContain('Report: Revenue by Month');
    expect(line.textContent).toContain('Saving reports requires the Manage Metadata permission');
    expect(client.value.publish).not.toHaveBeenCalled();
    // Still in the mode, the edit still staged and drawn.
    expect(screen.getByTestId('design-mode-bar')).toBeTruthy();
    expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month EDITED');
    expect(screen.getByTestId('design-mode-save')).not.toBeDisabled();
  });
});

describe('a report opened from a Studio list lands in the mode (objectstack#39374, objectstack#36906)', () => {
  const studioList = '/studio/crm/metadata/report?sort=-changed';
  const fromStudio = `?studio=${encodeURIComponent(studioList)}`;

  it('the page itself reads no landing: the shell enters the mode, and the page keeps the way back to the list', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.search = fromStudio;
    route.state = { designModeSelect: { type: 'report', name: 'revenue_by_month' } };
    mount({ revenue_by_month: REVENUE });
    await screen.findByTestId('report-edit-button');
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByTestId('studio-return').getAttribute('data-target')).toBe(studioList);
  });

  it('outside the mode, the page header draws x back to the Studio list beside Edit, after a reload too', async () => {
    const navigate = vi.fn();
    route.navigate = navigate;
    route.search = fromStudio;
    mount({ revenue_by_month: REVENUE });
    await screen.findByTestId('report-edit-button');
    expect(screen.queryByTestId('design-mode-bar')).toBeNull();
    fireEvent.click(screen.getByTestId('studio-return'));
    expect(navigate).toHaveBeenLastCalledWith(studioList);
  });
});

/**
 * objectstack#39372 — two admins editing the same report: the commit's
 * publish is pinned to the published row read when the report was opened for
 * the mode, so another admin's publish since refuses it. Nothing is written
 * over theirs, the draft this save wrote is taken back, and the edit stays
 * staged with the reason in the result list. What they published before the
 * save is saved with the edit, where both changed something else.
 */
describe('a report published by someone else since it was opened (objectstack#39372)', () => {
  /** What is live, and the version a publish has to name; `whileSaving` runs once, when the draft has been written. */
  const live = { body: REVENUE as Record<string, unknown>, version: '', whileSaving: null as (() => void) | null };
  /** Another admin publishes the report. */
  const publishTheirs = (change: Record<string, unknown>) => Object.assign(live, { body: { ...REVENUE, ...change }, version: 'live-2' });

  async function stageEdit(): Promise<void> {
    Object.assign(live, { body: REVENUE, version: 'live-1', whileSaving: null });
    vi.mocked(toast.info).mockClear();
    mount({ revenue_by_month: REVENUE });
    client.value.layered.mockImplementation(async () => ({
      code: null, overlay: live.body, overlayScope: 'env', effective: live.body, draft: null, overlayVersion: live.version,
    }));
    client.value.save.mockImplementation(async () => {
      live.whileSaving?.();
      return { version: 'draft-1' };
    });
    client.value.publish.mockImplementation(async (_t: string, _n: string, options: { ifMatch?: string }) => {
      if (options?.ifMatch === live.version) return { version: 'live-9' };
      throw Object.assign(new Error('the version token sent is not the current version'), {
        status: 409,
        code: 'METADATA_CONFLICT',
        body: { error: 'conflict', code: 'METADATA_CONFLICT', currentVersion: live.version },
      });
    });
    fireEvent.click(await screen.findByTestId('report-edit-button'));
    fireEvent.click(await screen.findByTestId('stub-builder-edit'));
  }
  const save = () =>
    act(async () => {
      fireEvent.click(screen.getByTestId('design-mode-save'));
    });

  async function expectRefusedAndStaged(): Promise<void> {
    const line = await screen.findByTestId(`design-mode-result-${reportChangeKey('revenue_by_month')}`);
    expect(line).toHaveAttribute('data-outcome', 'failed');
    expect(line.textContent).toContain('Changed by someone else since you opened it');
    // Still in the mode, the edit still staged and drawn.
    expect(screen.getByTestId('design-mode-bar')).toBeTruthy();
    expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month EDITED');
    expect(screen.getByTestId('design-mode-save')).not.toBeDisabled();
    expect(toast.info).not.toHaveBeenCalled();
  }

  it('while the save is being written: refused, nothing overwritten, the edit still staged', async () => {
    await stageEdit();
    live.whileSaving = () => void publishTheirs({ description: 'By month' });
    await save();

    await expectRefusedAndStaged();
    // Pinned to the row read at the selection, beside the draft it wrote.
    expect(client.value.publish).toHaveBeenCalledTimes(1);
    expect(client.value.publish).toHaveBeenCalledWith('report', 'revenue_by_month', { ifMatch: 'live-1', draftVersion: 'draft-1' });
    // Nothing went live over theirs; the draft this save wrote is taken back, pinned to itself.
    expect(client.value.reset).toHaveBeenCalledWith('report', 'revenue_by_month', { state: 'draft', ifMatch: 'draft-1' });
  });

  it('with the same part changed: asked before anything is written. Undecided, the edit stays staged, and "theirs" keeps what they published (ADR-0171 D5)', async () => {
    await stageEdit();
    publishTheirs({ label: 'Revenue (theirs)' });
    await save();
    await waitFor(() => expect(screen.getByTestId('live-clash-places')).toHaveTextContent('Revenue (theirs)'), { timeout: 8000 });
    fireEvent.click(screen.getByTestId('live-clash-cancel'));
    await expectRefusedAndStaged();
    expect(client.value.save).not.toHaveBeenCalled();
    expect(client.value.publish).not.toHaveBeenCalled();

    await save();
    fireEvent.click(await screen.findByTestId('live-clash-theirs', {}, { timeout: 8000 }));
    await waitFor(() => expect(client.value.publish).toHaveBeenCalledWith('report', 'revenue_by_month', { ifMatch: 'live-2', draftVersion: 'draft-1' }));
    expect(client.value.save.mock.calls[0][2]).toMatchObject({ label: 'Revenue (theirs)' });
  });

  it('with another part changed: both go live, and a line says what came in (ADR-0171 D5)', async () => {
    await stageEdit();
    publishTheirs({ description: 'By month' });
    await save();

    await waitFor(() => expect(client.value.publish).toHaveBeenCalledWith('report', 'revenue_by_month', { ifMatch: 'live-2', draftVersion: 'draft-1' }));
    expect(client.value.save.mock.calls[0][2]).toMatchObject({ label: 'Revenue by Month EDITED', description: 'By month' });
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('Saved together with changes made elsewhere', { description: 'Description (added)' }));
    expect(screen.queryByTestId('design-mode-bar')).toBeNull();
  });

  it('refused over what both put together say: the edit stays staged, and a line says what came in (ADR-0171 D5)', async () => {
    await stageEdit();
    publishTheirs({ description: 'By month' });
    client.value.publish.mockRejectedValueOnce(Object.assign(new Error('values[0]: no such measure'), { status: 422 }));
    await save();

    await waitFor(() => expect(toast.info).toHaveBeenCalledWith('What was refused also held changes made elsewhere', { description: 'Description (added)' }));
    expect(screen.getByTestId('report-builder')).toHaveAttribute('data-label', 'Revenue by Month EDITED');
    expect(screen.getByTestId('design-mode-save')).not.toBeDisabled();
  });
});

/**
 * objectstack#41934 — the bar's Save holds an unfinished report as it holds
 * an unfinished dashboard: an Order item added and left empty, or a chart
 * given its type before its axes, is not sent (no draft, no publish, no
 * customization pair), and the commit answers Studio's explicit-save held
 * line (`reportHeldEdit` in the designer's language). A finished one is
 * written as before.
 */
describe('the bar\'s Save holds an unfinished report, writing nothing (objectstack#41934)', () => {
  const texts = { pendingDraft: 'pending draft', noVersion: (base: string) => `no version of ${base}`, changedElsewhere: 'changed elsewhere' };
  const staged = (draft: Record<string, unknown>, target: StagedReport['target']): StagedReport => ({
    target,
    draft,
    authored: REVENUE,
    published: REVENUE,
  });
  const heldLine = (draft: Record<string, unknown>) =>
    tFormat('engine.studio.held.lineExplicit', 'en-US', { clause: reportHeldEdit(draft, 'en-US')!.clause });

  const SHAPES: Array<[string, Record<string, unknown>]> = [
    ['an Order item added and left empty', { order: [{}] }],
    ['a chart given its type, not its axes', { chart: { type: 'bar' } }],
  ];

  for (const [shape, extra] of SHAPES) {
    it(`${shape}: no write, no pair, and the held line`, async () => {
      const draft = { ...REVENUE, label: 'Revenue EDITED', ...extra };
      expect(reportHeldEdit(draft, 'en-US')).not.toBeNull();
      const recording = makeClient({ revenue_by_month: REVENUE });
      const ensureCustomization = vi.fn(async () => ({ packageId: 'crm.custom', writable: true }));
      const answer = await commitStagedReport(
        'revenue_by_month',
        staged(draft, { kind: 'customization', base: 'crm', basedOn: '1.0.0', pair: null }),
        { client: recording as never, texts, locale: 'en-US', doors: { ensureCustomization } as never },
      );
      expect(answer).toEqual({ held: heldLine(draft) });
      expect(recording.save).not.toHaveBeenCalled();
      expect(recording.publish).not.toHaveBeenCalled();
      expect(ensureCustomization).not.toHaveBeenCalled();
    });
  }

  it('CONTROL — a finished Order item is written, and the commit answers nothing', async () => {
    const draft = { ...REVENUE, order: [{ by: 'amount' }] };
    expect(reportHeldEdit(draft, 'en-US')).toBeNull();
    const recording = makeClient({ revenue_by_month: REVENUE });
    const answer = await commitStagedReport('revenue_by_month', staged(draft, { kind: 'package', packageId: 'crm' }), {
      client: recording as never,
      texts,
      locale: 'en-US',
    });
    expect(answer).toBeUndefined();
    expect(recording.save).toHaveBeenCalledWith('report', 'revenue_by_month', expect.objectContaining({ order: [{ by: 'amount' }] }), expect.anything());
  });
});
