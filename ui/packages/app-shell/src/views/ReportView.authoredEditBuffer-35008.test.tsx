// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectstack#35008 — the report quick edit edits the report as its author
 * wrote it, never the report as it is served.
 *
 * ## The defect this pins
 *
 * `ReportView` seeded its editor with `reportData`, the report from the served
 * `/meta/report` list. In a zh-CN session that read is translated (`label`,
 * `description`, each block's `label`), and the save door stores a report body
 * verbatim, so a quick edit of any one field stored the translations as the
 * source text: measured live, an en reader was served `任务概览（联合）` after
 * the publish. A pending draft took the same route a second way: the draft
 * bar's resume handed the inspector the SERVED draft, translated likewise.
 *
 * ## What runs
 *
 * The real `ReportView`, the real `ReportConfigPanel` and the real
 * persistence seam, over a metadata client
 * double: its served reads (the list, `get(…, { state: 'draft' })`) answer the
 * translated report, its layered read the stored source. The panel's spec
 * inspector is reduced to one edit of `description` that also shows the label
 * and block labels it was handed.
 *
 * Direction, written before the run: with the buffer seeded from `reportData`
 * (the unmodified tree) the first two cases go RED on the stored labels, and
 * the description control stays GREEN; with the panel's draft-bar resume
 * restored, the pending-draft case goes RED.
 *
 * objectstack#39374 — the panel is drawn inside the shell's design mode, and
 * the mode's bar saves: the page is mounted in the mode's real controller and
 * bar, Edit enters the mode, and a draft already pending where the save would
 * land is refused when the report is selected (drawn read-only with the
 * reason) instead of opening on it.
 */

import * as React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, cleanup } from '@testing-library/react';
import { toast } from 'sonner';
// First loads of the source's dynamic imports, paid here at collection (`check:test-source-alias`).
import '@objectstack/formula/eval-permissions';
import '@objectstack/metadata-core';
import '@objectstack/formula/formula-return';

vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    success: vi.fn(), error: vi.fn(), info: vi.fn(),
    warning: vi.fn(), loading: vi.fn(), dismiss: vi.fn(),
  }),
}));

vi.mock('@object-ui/plugin-report', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ReportRenderer: () => null,
}));
vi.mock('@object-ui/plugin-dashboard', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DrillDownDrawer: () => null,
}));
// The panel's spec inspector, reduced to one edit of an unrelated field.
vi.mock('./metadata-admin/inspectors/ReportDefaultInspector', () => ({
  ReportDefaultInspector: ({ onPatch, draft }: any) => (
    <button
      type="button"
      data-testid="stub-report-edit"
      data-label={String(draft?.label)}
      data-blocks={JSON.stringify((draft?.blocks ?? []).map((b: any) => b?.label))}
      onClick={() => onPatch({ description: 'Edited description' })}
    >
      edit
    </button>
  ),
}));

// objectstack#36716 — the editor reads where its Save would land from the
// package list: the report's package is listed, and writable.
vi.mock('./studio-design/packageSummaryRead', () => ({
  fetchListedPackageSummaries: vi.fn(async () => new Map([['com.qa.tr', { writable: true, manifest: { id: 'com.qa.tr' } }]])),
}));

const meta = vi.hoisted(() => ({ value: null as any }));
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ reportName: 'task_overview' }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/apps/com.qa.tr/report/task_overview', search: '' }),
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
vi.mock('../hooks/useStudioDesignGate', () => ({ useStudioEntryGate: () => ({ path: '/studio/com.qa.tr', posture: 'edit' }) }));

// `ReportView` reaches a dynamic `import('@objectstack/lint')` (through the panel's
// inspector): pay its load at collection, never inside a case's clocked window
// (`check:test-source-alias`).
import '@objectstack/lint';
import { ReportView } from './ReportView';
import { DesignModeProvider, useDesignModeController } from '../layout/designMode';
import { DesignModeBar } from '../layout/DesignModeBar';

/** The app shell's hold on the design mode, with its bar. */
function Shell({ children }: { children: React.ReactNode }) {
  const mode = useDesignModeController({ appName: 'com.qa.tr', appBasePath: '/apps/com.qa.tr', enabled: true });
  return (
    <DesignModeProvider value={mode}>
      {mode.active && <DesignModeBar mode={mode} />}
      {children}
    </DesignModeProvider>
  );
}

const PKG = 'com.qa.tr';

/** The report as its author stored it (en source). */
const SOURCE = {
  name: 'task_overview',
  label: 'Task Overview (Joined)',
  description: 'Multiple task sub-reports stacked into one joined view.',
  type: 'joined',
  blocks: [
    { name: 'open_block', label: 'Open Tasks', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] },
    { name: 'done_block', label: 'Completed Tasks', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] },
  ],
};

/** The same report as the zh-CN read serves it: translated, with the read's decorations. */
function served(doc: typeof SOURCE) {
  return {
    ...doc,
    label: '任务概览（联合）',
    description: '将多个任务子报表堆叠在一个联合视图中。',
    blocks: [
      { ...doc.blocks[0], label: '未完成任务' },
      { ...doc.blocks[1], label: '已完成任务' },
    ],
    _packageId: PKG,
  };
}

const refresh = vi.fn(async () => {});

function mountReport() {
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [],
    reports: [served(SOURCE)],
    pages: [],
    loading: false,
    error: null,
    refresh,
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

/** A client whose served reads translate and whose layered read is the stored row. */
function makeClient({ draft }: { draft: typeof SOURCE | null }) {
  return {
    // The served draft read: translated, like every served read.
    get: vi.fn(async () => (draft ? served(draft) : null)),
    // The served draft read the editor hands `authoredBuffer` (objectstack#35054), and the draft bar's
    // (`getDraft(type, name)`, objectstack#36350: the envelope keeps the version its Publish pins): translated.
    getDraft: vi.fn(async () => (draft ? { type: 'report', name: draft.name, item: served(draft) } : null)),
    layered: vi.fn(async () => ({ code: null, overlay: null, overlayScope: null, effective: SOURCE, draft })),
    save: vi.fn(async () => ({})),
    list: vi.fn(async () => []),
    publish: vi.fn(async () => ({})),
    reset: vi.fn(async () => ({})),
  };
}

async function openEditAndSave() {
  fireEvent.click(await screen.findByTestId('report-edit-button'));
  await screen.findByTestId('report-config-panel');
  await act(async () => {});
  fireEvent.click(screen.getByTestId('stub-report-edit'));
  // objectstack#39374 — the mode's bar is the one Save.
  await act(async () => {
    fireEvent.click(screen.getByTestId('design-mode-save'));
  });
  await waitFor(() => expect(client.value.save).toHaveBeenCalledTimes(1));
  return client.value.save.mock.calls[0];
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('the report quick edit edits the authored report (objectstack#35008, ReportView)', () => {
  it('a zh-CN quick edit then save stores the source label and block labels, and the edited field changes', async () => {
    client.value = makeClient({ draft: null });
    mountReport();
    const [type, name, body, opts] = await openEditAndSave();

    // objectstack#36374 — Save stages the body and publishes it in the same press.
    // objectstack#36716 — saved in the writable package it is served from.
    expect([type, name, opts]).toEqual(['report', 'task_overview', { mode: 'draft', ifNoneMatch: '*', packageId: PKG }]);
    expect(client.value.publish).toHaveBeenCalledWith('report', 'task_overview', { packageId: PKG });
    // Read at the package the served report came from.
    expect(client.value.layered).toHaveBeenCalledWith('report', 'task_overview', { packageId: PKG });
    expect(body.label).toBe(SOURCE.label);
    expect(body.blocks.map((b: any) => b.label)).toEqual(['Open Tasks', 'Completed Tasks']);
    // Control: the edit itself is what the save carries.
    expect(body.description).toBe('Edited description');
    // The read's decoration is not the report's.
    expect(body).not.toHaveProperty('_packageId');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('a pending draft where the save would land is refused when the report is selected: no draft, served or stored, is opened (objectstack#39374)', async () => {
    const pending = { ...SOURCE, description: 'Draft description' };
    client.value = makeClient({ draft: pending });
    mountReport();
    fireEvent.click(await screen.findByTestId('report-edit-button'));

    const refused = await screen.findByTestId('report-design-refused');
    expect(refused.textContent).toContain(`unpublished changes in ${PKG}`);
    expect(client.value.getDraft).toHaveBeenCalledWith('report', 'task_overview', { packageId: PKG });
    expect(screen.queryByTestId('report-config-panel')).toBeNull();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('a pending draft whose stored copy the layers do not serve opens no editor (objectstack#35054)', async () => {
    const pending = { ...SOURCE, description: 'Draft description' };
    client.value = {
      ...makeClient({ draft: pending }),
      // The served draft read answers a pending draft; the layered read serves no `draft` layer.
      layered: vi.fn(async () => ({ code: null, overlay: null, overlayScope: null, effective: SOURCE })),
    };
    mountReport();
    fireEvent.click(await screen.findByTestId('report-edit-button'));

    // objectstack#39374 — refused when the report is selected, drawn read-only with the reason.
    await screen.findByTestId('report-design-refused');
    // Read at the address the layers were read at.
    expect(client.value.getDraft).toHaveBeenCalledWith('report', 'task_overview', { packageId: PKG });
    expect(screen.queryByTestId('report-config-panel')).toBeNull();
    expect(client.value.save).not.toHaveBeenCalled();
  });

  it('control: the same layers with no draft pending open the published report', async () => {
    client.value = {
      ...makeClient({ draft: null }),
      layered: vi.fn(async () => ({ code: null, overlay: null, overlayScope: null, effective: SOURCE })),
    };
    mountReport();
    fireEvent.click(await screen.findByTestId('report-edit-button'));

    await screen.findByTestId('report-config-panel');
    expect(screen.queryByTestId('report-design-refused')).toBeNull();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('with nothing authored to read the editor does not open, and nothing is saved from the served copy', async () => {
    client.value = {
      ...makeClient({ draft: null }),
      layered: vi.fn(async () => {
        throw Object.assign(new Error('Layered read refused'), { status: 403 });
      }),
    };
    mountReport();
    fireEvent.click(await screen.findByTestId('report-edit-button'));

    const refused = await screen.findByTestId('report-design-refused');
    expect(refused.textContent).toContain('Layered read refused');
    expect(screen.queryByTestId('report-config-panel')).toBeNull();
    expect(client.value.save).not.toHaveBeenCalled();
  });
});
