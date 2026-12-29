/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack-ai/objectstack#40423 — a report drill the record list cannot be
 * scoped by opens the drill dialog on its 'unavailable' notice, never a list.
 *
 * The report renderer hands `ReportView.handleDatasetDrill` a drill with
 * `notice: 'unavailable'` and no `objectFilter` when the report's own filter
 * names a relationship path the nested-relation form cannot say (past
 * ADR-0071's hop limit, an empty segment, under `$not`, compared with a
 * `$field`), and when a relationship dimension cannot be resolved. Without an
 * `objectFilter` the view used to take its older-server fallback: read the
 * dataset definition and list the clicked bucket ALONE, which drops the
 * report's scope. The legs drive the REAL report renderer and click the row.
 *
 * ## Discrimination
 *
 * `REPORT_FILTER_PATH_IS_A_NOTICE` and `RELATIONSHIP_DIMENSION_IS_A_NOTICE`
 * red when the notice is ignored (no dialog, or the bucket-only fallback list).
 * `SAYABLE_PATH_CONTROL`: a path the nested form says opens the list.
 */

import '@testing-library/jest-dom/vitest';
// The report body sits behind `ReportView`'s `React.lazy` boundary: import it
// at module scope (same specifier) so the lazy factory resolves at once.
import '@object-ui/plugin-report';
// `ReportView` reaches a dynamic `import('@objectstack/lint')` (through
// `ReportConfigPanel`, statically): pay its load at collection, never inside a
// case's clocked window (`check:test-source-alias`).
import '@objectstack/lint';
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import type { DataSource } from '@object-ui/types';

vi.mock('@object-ui/plugin-dashboard', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  DrillDownDrawer: ({ open, objectName, filter, notice }: { open: boolean; objectName: string; filter?: unknown; notice?: string }) =>
    open ? <div data-testid="drill-target">{JSON.stringify({ objectName, filter, notice })}</div> : null,
}));
vi.mock('./ReportConfigPanel', () => ({ ReportConfigPanel: () => null }));

const meta = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../providers/MetadataProvider', () => ({ useMetadata: () => meta.value }));

const client = vi.hoisted(() => ({ get: undefined as unknown as ReturnType<typeof vi.fn> }));
vi.mock('./metadata-admin/useMetadata', () => ({ useMetadataClient: () => client }));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ reportName: 'order_line_report' }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/report/order_line_report', search: '' }),
}));
vi.mock('./useOpenRecordList', () => ({
  useRecordListDrillNavigation: () => ({ openRecordList: vi.fn(), canOpenRecordList: () => true }),
}));
vi.mock('./MetadataInspector', () => ({
  MetadataPanel: () => null,
  useMetadataInspector: () => ({ showDebug: false }),
}));
vi.mock('./runtime-metadata-persistence', () => ({ persistRuntimeMetadata: vi.fn() }));
vi.mock('../providers/AdapterProvider', () => ({ useAdapter: () => ({}) }));
vi.mock('../providers/ExpressionProvider', () => ({ useExpressionContext: () => ({ app: undefined }) }));
vi.mock('@object-ui/auth', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useWorkspaceAdminStatus: () => ({ isAdmin: false, isResolved: true }),
}));

import { ReportView } from './ReportView';

// The report body's own metadata probes answer from this double, never the
// network; installed once for the whole file and never torn down.
vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })));

const REPORT = {
  name: 'order_line_report',
  label: 'Order lines by status',
  type: 'summary',
  dataset: 'order_metrics',
  rows: ['status'],
  values: ['amount'],
};

/** The current server's answer: the object, the equality drill metadata and the measure's scope. */
const ANSWER = {
  rows: [{ status: 'Open', amount: 300 }],
  fields: [{ name: 'status', label: 'Status' }, { name: 'amount', label: 'Amount' }],
  object: 'crm_order_line',
  dimensionFields: { status: 'status' },
  drillRawRows: [{ status: 'open' }],
  drillScopes: { amount: {} },
};

function renderReport(report: Record<string, unknown>, answer: Record<string, unknown>) {
  meta.value = {
    apps: [],
    objects: [],
    dashboards: [],
    reports: [report],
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
  const dataSource = {
    find: vi.fn(async () => ({ data: [] })),
    queryDataset: vi.fn(async () => answer),
    // One schema read per hop of a relationship dimension: `status` is no lookup.
    getObjectSchema: vi.fn(async () => ({ fields: { status: { type: 'select' } } })),
  } as unknown as DataSource;
  return render(<ReportView dataSource={dataSource} />);
}

const drillTarget = async () => JSON.parse((await screen.findByTestId('drill-target')).textContent ?? '');

beforeEach(() => {
  client.get = vi.fn(async () => ({ name: 'order_metrics', object: 'crm_order_line', dimensions: [{ name: 'status', field: 'status' }] }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('objectstack#40423 — a drill the list cannot be scoped by opens the unavailable notice', () => {
  it('REPORT_FILTER_PATH_IS_A_NOTICE — a report filter path past the hop limit opens the notice, never the bucket-only list', async () => {
    renderReport({ ...REPORT, runtimeFilter: { 'a.b.c.d.status': 'open' } }, ANSWER);
    fireEvent.click(await screen.findByTestId('dataset-drill-row'));
    const target = await drillTarget();
    expect(target.notice).toBe('unavailable');
    expect(target.filter).toBeUndefined();
    // The older-server fallback (definition read, bucket-only filter) is not taken.
    expect(client.get).not.toHaveBeenCalled();
  });

  it('RELATIONSHIP_DIMENSION_IS_A_NOTICE — a relationship dimension that cannot be resolved opens the notice', async () => {
    renderReport(REPORT, { ...ANSWER, dimensionFields: { status: 'status.label' } });
    fireEvent.click(await screen.findByTestId('dataset-drill-row'));
    const target = await drillTarget();
    expect(target.notice).toBe('unavailable');
    expect(target.filter).toBeUndefined();
    expect(client.get).not.toHaveBeenCalled();
  });

  it('SAYABLE_PATH_CONTROL — a path the nested form says opens the list, scoped, with no notice', async () => {
    renderReport({ ...REPORT, runtimeFilter: { 'order.region': 'emea' } }, ANSWER);
    fireEvent.click(await screen.findByTestId('dataset-drill-row'));
    expect(await drillTarget()).toEqual({
      objectName: 'crm_order_line',
      filter: { $and: [{ order: { region: 'emea' } }, { status: 'open' }] },
    });
    expect(client.get).not.toHaveBeenCalled();
  });
});
