/**
 * DatasetReportRenderer tests (ADR-0021 single-form).
 *
 * Covers:
 *  - isDatasetReport guard (dataset-bound report / joined-with-dataset-blocks)
 *  - summary report → grouped table via dataSource.queryDataset
 *  - joined report → one dataset-bound table per block
 *  - report-level runtimeFilter merged into the dataset query
 *  - missing queryDataset → a clear error instead of a blank
 *  - matrix → true rows × columns cross-tab (ADR-0021 D2)
 *  - matrix totals: requests `totals.groupings` [rows, columns, []] and
 *    renders the SERVER-supplied subtotals/grand total; no totals in the
 *    response (older server) → no totals UI (never re-aggregated client-side)
 *  - drill-down: clickable rows/cells emit {dataset, groupKey, runtimeFilter}
 *  - ordering (framework#3916): `report.order` / `blocks[].order` lowered onto
 *    the selection, scoped per sub-selection, and part of the refetch key
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nProvider } from '@object-ui/i18n';
import { ComponentRegistry } from '@object-ui/core';
import { DatasetReportRenderer, isDatasetReport } from '../DatasetReportRenderer';

type MockRows = Array<Record<string, unknown>>;
type MockField = { name: string; type?: string; label?: string; format?: string; currency?: string; aggregate?: string };
type MockResult = {
  rows: MockRows;
  fields?: MockField[];
  object?: string;
  dimensionFields?: Record<string, string>;
  drillRawRows?: MockRows;
  drillRanges?: Array<Record<string, { field: string; gte: unknown; lt: unknown }>>;
  drillScopes?: Record<string, Record<string, unknown>>;
  totals?: Array<{ dimensions: string[]; rows: MockRows }>;
};

function makeSource(byDataset: Record<string, MockRows | MockResult>) {
  const calls: Array<{ dataset: string; selection: any }> = [];
  return {
    calls,
    queryDataset: vi.fn(async (dataset: string, selection: unknown) => {
      calls.push({ dataset, selection: selection as any });
      const entry = byDataset[dataset];
      if (Array.isArray(entry)) return { rows: entry };
      return {
        rows: entry?.rows ?? [],
        ...(entry?.fields ? { fields: entry.fields } : {}),
        ...(entry?.object ? { object: entry.object } : {}),
        ...(entry?.dimensionFields ? { dimensionFields: entry.dimensionFields } : {}),
        ...(entry?.drillRawRows ? { drillRawRows: entry.drillRawRows } : {}),
        ...(entry?.drillRanges ? { drillRanges: entry.drillRanges } : {}),
        ...(entry?.drillScopes ? { drillScopes: entry.drillScopes } : {}),
        ...(entry?.totals ? { totals: entry.totals } : {}),
      };
    }),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * objectui#5225 — the metadata probe this file used to send to the REAL network
 *
 * Nothing in `packages/plugin-report/src` calls `fetch`, yet this file made 8
 * live TCP connections per run to `http://localhost:3000` (16 stderr lines —
 * two per attempt). The path, traced with a `net.Socket.prototype.connect`
 * probe:
 *
 *   DatasetReportRenderer  (tabular / matrix / chart branches)
 *     → useDatasetDimensionLabels        (re-export of @object-ui/react's hook)
 *       → useDatasetDimensionMeta        packages/react/src/hooks/useDatasetDimensionLabels.ts
 *         → `const doFetch = apiFetch ?? fetch`  ← the escape
 *           → loadDimensionFieldMeta     packages/core/src/utils/chart-series.ts
 *             GET /api/v1/meta/object/<object>
 *
 * The hook reads the host's AUTHENTICATED `apiFetch` off `SchemaRendererContext`
 * and, with no `SchemaRendererProvider` in the tree, degrades to the GLOBAL
 * `fetch` on purpose (objectui#4121 property 1 — a standalone embed must keep
 * rendering, not crash). Under happy-dom that global `fetch` is a real HTTP
 * client, and vitest's happy-dom environment defaults the document URL to
 * `http://localhost:3000`, so the relative `/api/v1/...` resolved to a live
 * request to whatever happens to own port 3000 in a shared container.
 *
 * Why the tests' own mock never intercepted it: this read is a SECOND data
 * channel. `dataSource.queryDataset` (the prop double below) serves the report
 * ROWS; the dimension-label metadata never goes through `dataSource` at all.
 * Only the ~8 cases whose mock result carries `object` reach it — that field is
 * what the hook keys on.
 *
 * The read is best-effort (`catch {}` leaves rows exactly as the server sent
 * them), which is why 42 tests stayed green while the request always failed.
 *
 * Answer it from a RECORDING double, the shape objectui#3339 / #4106 settled on
 * and this package's own `DatasetReportRenderer.localSelectI18n.test.tsx`
 * already uses. It is deliberately NOT a blanket network stub: it records every
 * URL it is handed, `afterEach` fails on any URL that is not the metadata route,
 * and the probe's shape — previously asserted by nobody — is pinned below.
 *
 * The default document declares no option-bearing fields, so
 * `deriveDimensionLabelMaps` resolves nothing and `relabelDimensions` returns
 * the rows by identity: byte-identical to what the failing request produced.
 * No pre-existing assertion changes meaning.
 * ──────────────────────────────────────────────────────────────────────────── */

const META_OBJECT_ROUTE = /^\/api\/v1\/meta\/object\/(.+)$/;
/**
 * The dataset definition an unlabelled column reads to find its source field
 * (objectstack#39427). Answered "not found", so every header stays as the
 * answer named it; it is a known route, not an escape.
 */
const META_DATASET_ROUTE = /^\/api\/v1\/meta\/dataset\/[^?]+(\?.*)?$/;

type MetaFieldDoc = { type?: string; options?: Array<{ value: string; label?: string }> };
type MetaObjectDoc = { name: string; fields?: Record<string, MetaFieldDoc> };

let metaCalls: Array<{ url: string; init?: { headers?: Record<string, string>; credentials?: string } }> = [];
let metaDocs: Record<string, MetaObjectDoc> = {};

/** Serve `/api/v1/meta/object/<name>` from `metaDocs`; record everything. */
function installMetaObjectDouble() {
  metaCalls = [];
  metaDocs = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: unknown, init?: unknown) => {
      const url = String(
        input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input,
      );
      metaCalls.push({ url, init: init as { headers?: Record<string, string>; credentials?: string } });
      const m = META_OBJECT_ROUTE.exec(url);
      if (!m) return { ok: false, status: 404, json: async () => ({}) };
      const name = decodeURIComponent(m[1]);
      const doc = metaDocs[name] ?? { name, fields: {} };
      return { ok: true, status: 200, json: async () => ({ item: doc }) };
    }),
  );
}

/** The object names this render probed, in request order. */
const probedObjects = () =>
  metaCalls.map((c) => META_OBJECT_ROUTE.exec(c.url)?.[1]).filter((n): n is string => Boolean(n)).map(decodeURIComponent);

beforeEach(() => {
  installMetaObjectDouble();
});

afterEach(() => {
  // The double is a router, not a sink: an escape to any OTHER endpoint fails
  // here instead of vanishing into the hook's best-effort `catch`.
  expect(metaCalls.filter((c) => !META_OBJECT_ROUTE.test(c.url) && !META_DATASET_ROUTE.test(c.url)).map((c) => c.url)).toEqual([]);
  // Unmount BEFORE restoring the real `fetch`. Vitest runs `afterEach` hooks in
  // reverse registration order, so the setup file's RTL cleanup runs after this
  // one: unstubbing first leaves the tree mounted with the real global back in
  // place, and a metadata effect that settles in that window escapes again.
  // Measured — one run in six leaked a single attempt that way.
  cleanup();
  vi.unstubAllGlobals();
});

describe('isDatasetReport', () => {
  it('matches a report bound to a dataset', () => {
    expect(isDatasetReport({ name: 'r', dataset: 'task_metrics', values: ['c'] })).toBe(true);
  });
  it('matches a joined report whose blocks are dataset-bound', () => {
    expect(isDatasetReport({ type: 'joined', blocks: [{ dataset: 'task_metrics', values: ['c'] }] })).toBe(true);
  });
  it('does not match a legacy object-bound report', () => {
    expect(isDatasetReport({ name: 'r', objectName: 'task', columns: [{ field: 'x' }] })).toBe(false);
    expect(isDatasetReport(null)).toBe(false);
  });
});

describe('DatasetReportRenderer', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders a summary report as a grouped table', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }, { status: 'Done', est_hours: 24 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'hours', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.getByText('30')).toBeInTheDocument();
    // headers are the row + value names
    expect(screen.getByText('status')).toBeInTheDocument();
    expect(screen.getByText('est_hours')).toBeInTheDocument();
    expect(src.queryDataset).toHaveBeenCalledWith('task_metrics', expect.objectContaining({
      dimensions: ['status'], measures: ['est_hours'],
    }));
  });

  it('renders a joined report as one table per block', async () => {
    const src = makeSource({ task_metrics: [{ status: 'To Do', task_count: 4 }] });
    render(
      <DatasetReportRenderer
        report={{
          name: 'overview', type: 'joined',
          blocks: [
            { name: 'open_block', label: 'Open Tasks', dataset: 'task_metrics', rows: ['status'], values: ['task_count'], runtimeFilter: { done: false } },
            { name: 'done_block', label: 'Completed Tasks', dataset: 'task_metrics', rows: ['status'], values: ['task_count'], runtimeFilter: { done: true } },
          ],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Open Tasks')).toBeInTheDocument());
    expect(screen.getByText('Completed Tasks')).toBeInTheDocument();
    expect(screen.getAllByTestId('dataset-report-block')).toHaveLength(2);
    // each block forwards its own runtimeFilter
    expect(src.queryDataset).toHaveBeenCalledWith('task_metrics', expect.objectContaining({ runtimeFilter: { done: false } }));
    expect(src.queryDataset).toHaveBeenCalledWith('task_metrics', expect.objectContaining({ runtimeFilter: { done: true } }));
  });

  it('merges the report-level runtimeFilter into the dataset query', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', task_count: 1 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] }}
        dataSource={src}
        runtimeFilter={{ owner: 'me' }}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(src.calls[0].selection.runtimeFilter).toMatchObject({ owner: 'me' });
  });

  it('pivots a matrix report into a rows × columns cross-tab (ADR-0021 D2)', async () => {
    const src = makeSource({
      task_metrics: [
        { status: 'Backlog', priority: 'High', est_hours: 10 },
        { status: 'Backlog', priority: 'Low', est_hours: 20 },
        { status: 'Done', priority: 'High', est_hours: 14 },
      ],
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // One query over ALL dimensions (down + across).
    expect(src.queryDataset).toHaveBeenCalledWith('task_metrics', expect.objectContaining({
      dimensions: ['status', 'priority'], measures: ['est_hours'],
    }));
    // Across buckets become column headers (single measure → bucket label only).
    expect(screen.getByRole('columnheader', { name: 'High' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Low' })).toBeInTheDocument();
    // Cells land at row × column intersections; missing pairs render '—'.
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
    expect(screen.getByText('14')).toBeInTheDocument();
    expect(screen.getByText('—')).toBeInTheDocument(); // Done × Low has no bucket
  });

  it('matrix requests server-side totals groupings: [rows, columns, []]', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', priority: 'High', est_hours: 10 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.queryDataset).toHaveBeenCalled());
    expect(src.calls[0].selection.totals).toEqual({ groupings: [['status'], ['priority'], []] });
  });

  it('matrix renders server-supplied totals: row subtotal column, totals row, grand total', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [
          { status: 'Backlog', priority: 'High', est_hours: 10 },
          { status: 'Backlog', priority: 'Low', est_hours: 20 },
          { status: 'Done', priority: 'High', est_hours: 14 },
        ],
        totals: [
          { dimensions: ['status'], rows: [{ status: 'Backlog', est_hours: 30 }, { status: 'Done', est_hours: 14 }] },
          { dimensions: ['priority'], rows: [{ priority: 'High', est_hours: 24 }, { priority: 'Low', est_hours: 20 }] },
          { dimensions: [], rows: [{ est_hours: 44 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // Trailing "Total" column header (single measure → plain label).
    expect(screen.getByTestId('matrix-total-col-header')).toHaveTextContent('Total');
    // Per-row subtotals, matched to row headers by bucketId.
    expect(screen.getAllByTestId('matrix-row-total').map((el) => el.textContent)).toEqual(['30', '14']);
    // Totals row: per-column subtotals in cellCols order (High, Low).
    const totalRow = screen.getByTestId('matrix-total-row');
    expect(totalRow).toHaveTextContent('Total');
    expect(totalRow).toHaveTextContent('24');
    expect(totalRow).toHaveTextContent('20');
    // Grand total ([] grouping) sits at the totals row × Total column corner.
    expect(screen.getByTestId('matrix-grand-total')).toHaveTextContent('44');
  });

  it('matrix keeps a null bucket apart from the literal placeholder character, on BOTH axes (objectui#4056)', async () => {
    // The last encoding in this family that relied on "the data will not
    // contain this character": `bucketId` fed `String(row[d] ?? '∅')` into the
    // JSON encoder, so an unset dimension became the STRING "∅" and collided
    // with a row whose value literally IS that character — one bucket, the later
    // row overwriting the earlier one (the objectstack#5473 symptom class,
    // reached through the placeholder). An empty value is now JSON `null`.
    //
    // Both axes in one fixture because this renderer keys row headers, column
    // headers, cells and BOTH subtotal maps off the same `bucketId`.
    const src = makeSource({
      task_metrics: {
        rows: [
          { status: null, priority: null, est_hours: 1 },
          { status: null, priority: '∅', est_hours: 2 },
          { status: '∅', priority: null, est_hours: 3 },
          { status: '∅', priority: '∅', est_hours: 4 },
        ],
        totals: [
          { dimensions: ['status'], rows: [{ status: null, est_hours: 10 }, { status: '∅', est_hours: 20 }] },
          { dimensions: ['priority'], rows: [{ priority: null, est_hours: 30 }, { priority: '∅', est_hours: 40 }] },
          { dimensions: [], rows: [{ est_hours: 50 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());

    // Four distinct (row, column) combinations → four cells, none overwritten.
    // Display layer untouched: null still renders as the em dash
    // `formatDimensionValue` has always produced, the literal character as
    // itself — the placeholders only ever entered the ids.
    const matrix = screen.getByTestId('dataset-matrix');
    const bodyRows = [...matrix.querySelectorAll('tbody tr')];
    expect(bodyRows.slice(0, 2).map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent))).toEqual([
      ['—', '1', '2', '10'],
      ['∅', '3', '4', '20'],
    ]);
    // Column headers split the same way, and each column subtotal lands under
    // ITS OWN header — the card's radius: header ids and `colTotalById` keys are
    // built by the same expression and must change together.
    expect(screen.getByRole('columnheader', { name: '—' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: '∅' })).toBeInTheDocument();
    const totalRow = screen.getByTestId('matrix-total-row');
    expect([...totalRow.querySelectorAll('td')].map((td) => td.textContent)).toEqual(['Total', '30', '40', '50']);
  });

  it('matrix degrades gracefully when the server returns no totals (older server)', async () => {
    const src = makeSource({
      task_metrics: [
        { status: 'Backlog', priority: 'High', est_hours: 10 },
        { status: 'Done', priority: 'High', est_hours: 14 },
      ],
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(screen.queryByTestId('matrix-total-col-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('matrix-row-total')).not.toBeInTheDocument();
    expect(screen.queryByTestId('matrix-total-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('matrix-grand-total')).not.toBeInTheDocument();
  });

  it('matrix without `columns` degrades to the flat grouped table', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', priority: 'High', est_hours: 10 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status', 'priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(screen.queryByTestId('dataset-matrix')).not.toBeInTheDocument();
  });

  it('drill: clicking a grouped row emits dataset + dimension groupKey + scope filter', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
        runtimeFilter={{ owner: 'me' }}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    expect(onDrill).toHaveBeenCalledWith({
      dataset: 'task_metrics',
      groupKey: { status: 'Backlog' },
      runtimeFilter: { owner: 'me' },
    });
  });

  it('drill: clicking a matrix cell emits row + across dimension values', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', priority: 'High', est_hours: 10 }] });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    fireEvent.click(screen.getAllByTestId('dataset-drill-cell')[0]);
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      dataset: 'task_metrics',
      groupKey: { status: 'Backlog', priority: 'High' },
    }));
  });

  it('drilldown: false disables row clicks even with an onDrill sink', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'], drilldown: false }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(screen.queryByTestId('dataset-drill-row')).not.toBeInTheDocument();
  });

  // ── label headers ────────────────────────────────────────────────────────
  it('renders the dataset display label for headers, not the raw field name', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'Backlog', task_count: 4 }],
        object: 'task',
        fields: [
          { name: 'status', type: 'string', label: 'Stage' },
          { name: 'task_count', type: 'number', label: 'Tasks' },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    // Headers use the server field label, not the raw name.
    expect(screen.getByRole('columnheader', { name: 'Stage' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'status' })).not.toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'task_count' })).not.toBeInTheDocument();
  });

  it('falls back to the raw field name when the result carries no field labels', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', task_count: 4 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(screen.getByRole('columnheader', { name: 'status' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'task_count' })).toBeInTheDocument();
  });

  it('uses the dataset display label for matrix row + measure headers', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'Backlog', priority: 'High', est_hours: 10, billed: 5 }],
        object: 'task',
        fields: [
          { name: 'status', type: 'string', label: 'Stage' },
          { name: 'priority', type: 'string', label: 'Priority' },
          { name: 'est_hours', type: 'number', label: 'Estimated Hours' },
          { name: 'billed', type: 'number', label: 'Billed Hours' },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours', 'billed'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // Row-dimension header uses the field label (was Title-Cased name before).
    expect(screen.getByRole('columnheader', { name: 'Stage' })).toBeInTheDocument();
    // Multi-measure cell header reads "<bucket> · <measure label>", not the raw name.
    expect(screen.getByRole('columnheader', { name: 'High · Estimated Hours' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'High · Billed Hours' })).toBeInTheDocument();
  });

  // ── currency-aware measure formatting ──────────────────────────────────────
  it('formats an amount with NO declared currency as a plain number (no $)', async () => {
    const src = makeSource({
      revenue_metrics: {
        rows: [{ region: 'East', revenue: 1234 }],
        fields: [
          { name: 'region', type: 'string', label: 'Region' },
          { name: 'revenue', type: 'number', label: 'Revenue', format: '0,0' },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'revenue_metrics', rows: ['region'], values: ['revenue'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    expect(screen.getByText('1,234')).toBeInTheDocument();
    expect(screen.queryByText('$1,234')).not.toBeInTheDocument();
  });

  it('uses the declared currency (Intl symbol) for measure cells', async () => {
    const src = makeSource({
      revenue_metrics: {
        rows: [{ region: 'East', revenue: 1234 }],
        fields: [
          { name: 'region', type: 'string', label: 'Region' },
          { name: 'revenue', type: 'number', label: 'Revenue', format: '0,0', currency: 'CNY' },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'revenue_metrics', rows: ['region'], values: ['revenue'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('East')).toBeInTheDocument());
    // Intl renders CNY with the ¥ symbol — never a bare number, never a wrong $.
    const cell = screen.getByText((t) => t.includes('1,234') && /[¥￥]|CN¥/.test(t));
    expect(cell).toBeInTheDocument();
  });

  it('formats matrix cells + server totals with the measure currency', async () => {
    const src = makeSource({
      revenue_metrics: {
        rows: [{ region: 'East', segment: 'SMB', revenue: 1000 }],
        object: 'deal',
        fields: [
          { name: 'region', type: 'string', label: 'Region' },
          { name: 'segment', type: 'string', label: 'Segment' },
          { name: 'revenue', type: 'number', label: 'Revenue', format: '0,0', currency: 'USD' },
        ],
        totals: [
          { dimensions: ['region'], rows: [{ region: 'East', revenue: 1000 }] },
          { dimensions: ['segment'], rows: [{ segment: 'SMB', revenue: 1000 }] },
          { dimensions: [], rows: [{ revenue: 1000 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'revenue_metrics', rows: ['region'], columns: ['segment'], values: ['revenue'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // Both the body cell and the server-supplied row subtotal carry the $ symbol.
    expect(screen.getByTestId('matrix-row-total')).toHaveTextContent('$1,000');
    expect(screen.getByTestId('matrix-grand-total')).toHaveTextContent('$1,000');
  });

  // ── i18n ───────────────────────────────────────────────────────────────────
  it('renders the English fallback for the totals label with no i18n provider', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'Backlog', priority: 'High', est_hours: 10 }],
        totals: [
          { dimensions: ['status'], rows: [{ status: 'Backlog', est_hours: 10 }] },
          { dimensions: ['priority'], rows: [{ priority: 'High', est_hours: 10 }] },
          { dimensions: [], rows: [{ est_hours: 10 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // graceful fallback → the English default, never a raw "report.total" key.
    expect(screen.getByTestId('matrix-total-col-header')).toHaveTextContent('Total');
    expect(screen.getByTestId('matrix-total-row')).toHaveTextContent('Total');
    expect(screen.queryByText('report.total')).not.toBeInTheDocument();
  });

  it('uses the mounted i18n translation for the totals label (zh → 总计)', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'Backlog', priority: 'High', est_hours: 10 }],
        totals: [
          { dimensions: ['status'], rows: [{ status: 'Backlog', est_hours: 10 }] },
          { dimensions: ['priority'], rows: [{ priority: 'High', est_hours: 10 }] },
          { dimensions: [], rows: [{ est_hours: 10 }] },
        ],
      },
    });
    render(
      <I18nProvider config={{ defaultLanguage: 'zh', detectBrowserLanguage: false }}>
        <DatasetReportRenderer
          report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
          dataSource={src}
        />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // report.total resolves to its zh bundle value — the provider wins over the
    // English fallback, and never leaks the raw key.
    expect(screen.getByTestId('matrix-total-col-header')).toHaveTextContent('总计');
    expect(screen.getByTestId('matrix-total-row')).toHaveTextContent('总计');
    expect(screen.queryByText('report.total')).not.toBeInTheDocument();
  });

  // ── raw-value drill (ADR-0021 D2) ──────────────────────────────────────────
  it('drill: emits object + raw objectFilter (stored value, not display label)', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'In Progress', est_hours: 30 }],
        object: 'task',
        drillScopes: { est_hours: {} },
        dimensionFields: { status: 'status' },
        // the visible row carries the DISPLAY label; the raw row carries the stored value
        drillRawRows: [{ status: 'in_progress' }],
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
        runtimeFilter={{ owner: 'me' }}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      dataset: 'task_metrics',
      object: 'task',
      groupKey: { status: 'In Progress' },
      // raw stored value, mapped to the underlying object field, ANDed with
      // scope — a real `$and` since objectui#9137, where the report scope
      // stopped being SPREAD into the drill filter and became a conjunction
      // through `composeDrillFilter`. This renderer is the second consumer of
      // that helper; its own `runtimeFilter` type is unchanged.
      objectFilter: { $and: [{ owner: 'me' }, { status: 'in_progress' }] },
    }));
  });

  it('#1752 drill: a date-bucketed row emits a half-open RANGE objectFilter (not equality)', async () => {
    const src = makeSource({
      pipe_by_quarter: {
        rows: [{ close_date: '2026-Q2', revenue: 1000 }],
        object: 'opportunity',
        drillScopes: { revenue: {} },
        // A date bucket isn't equality-drillable → no dimensionFields; a range sidecar instead.
        drillRanges: [{ close_date: { field: 'close_date', gte: '2026-04-01', lt: '2026-07-01' } }],
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'pipe_by_quarter', rows: ['close_date'], values: ['revenue'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      dataset: 'pipe_by_quarter',
      object: 'opportunity',
      // the clicked quarter scopes the drilled list to [2026-04-01, 2026-07-01)
      objectFilter: { close_date: { $gte: '2026-04-01', $lt: '2026-07-01' } },
    }));
  });

  it('drill: raw objectFilter filters a lookup dim by its FK id, not the record name', async () => {
    const src = makeSource({
      deal_metrics: {
        rows: [{ account: 'Acme Corp', amount: 1000 }],
        object: 'deal',
        drillScopes: { amount: {} },
        dimensionFields: { account: 'account_id' },
        drillRawRows: [{ account: 'acc_123' }],
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'deal_metrics', rows: ['account'], values: ['amount'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      object: 'deal',
      objectFilter: { account_id: 'acc_123' },
    }));
  });

  it('matrix drill: cell emits raw objectFilter over both row + across dims', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'In Progress', priority: 'High', est_hours: 10 }],
        object: 'task',
        drillScopes: { est_hours: {} },
        dimensionFields: { status: 'status', priority: 'priority' },
        drillRawRows: [{ status: 'in_progress', priority: 'p1' }],
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['est_hours'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    fireEvent.click(screen.getAllByTestId('dataset-drill-cell')[0]);
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      object: 'task',
      groupKey: { status: 'In Progress', priority: 'High' },
      objectFilter: { status: 'in_progress', priority: 'p1' },
    }));
  });

  it('drill: omits objectFilter when the server returns no drill metadata (older server)', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    const args = onDrill.mock.calls[0][0];
    expect(args.groupKey).toEqual({ status: 'Backlog' });
    expect(args.objectFilter).toBeUndefined();
  });

  /**
   * framework#3916 — a report's `order` must reach the SELECTION.
   *
   * The schema gained `order` on the framework side and the executor applies
   * it, but this renderer built the selection it posts and never carried the
   * declaration into it — so an authored ordering did nothing. These pin the
   * lowering, its per-path scoping, and the cache key.
   */
  it('lowers report.order onto the selection, keys in declared order', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    render(
      <DatasetReportRenderer
        report={{
          name: 'hours', type: 'summary', dataset: 'task_metrics',
          rows: ['status'], values: ['est_hours'],
          order: [{ by: 'est_hours', direction: 'desc' }, { by: 'status' }],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    const order = src.calls[0].selection.order;
    expect(order).toEqual({ est_hours: 'desc', status: 'asc' });
    // Key ORDER is the contract — it is how sort significance survives the
    // lowering from a list into a plain object.
    expect(Object.keys(order)).toEqual(['est_hours', 'status']);
  });

  it('omits `order` entirely when the report declares none', async () => {
    // Not `{}` — the field must be absent so the server's own default (a
    // selected time dimension sorts ascending) still applies.
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'hours', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect('order' in src.calls[0].selection).toBe(false);
  });

  it('matrix sends the order alongside the totals groupings', async () => {
    const src = makeSource({
      task_metrics: [{ status: 'Backlog', closed_month: '2026-06', est_hours: 10 }],
    });
    render(
      <DatasetReportRenderer
        report={{
          name: 'm', type: 'matrix', dataset: 'task_metrics',
          rows: ['status'], columns: ['closed_month'], values: ['est_hours'],
          order: [{ by: 'closed_month', direction: 'desc' }],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(src.calls[0].selection.order).toEqual({ closed_month: 'desc' });
    expect(src.calls[0].selection.totals).toEqual({ groupings: [['status'], ['closed_month'], []] });
  });

  it('matrix column headers follow the row order the server returned', async () => {
    // The pivot collects colHeaders in row-ARRIVAL order, so the server's
    // ordering IS the across-axis order — the whole point of #3916.
    const src = makeSource({
      task_metrics: [
        { status: 'Backlog', closed_month: '2026-08', est_hours: 1 },
        { status: 'Backlog', closed_month: '2026-07', est_hours: 2 },
        { status: 'Backlog', closed_month: '2026-06', est_hours: 3 },
      ],
    });
    render(
      <DatasetReportRenderer
        report={{
          name: 'm', type: 'matrix', dataset: 'task_metrics',
          rows: ['status'], columns: ['closed_month'], values: ['est_hours'],
          order: [{ by: 'closed_month', direction: 'desc' }],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    const headers = screen.getAllByRole('columnheader').map((el) => el.textContent);
    expect(headers).toEqual(expect.arrayContaining(['2026-08', '2026-07', '2026-06']));
    expect(headers.indexOf('2026-08')).toBeLessThan(headers.indexOf('2026-07'));
    expect(headers.indexOf('2026-07')).toBeLessThan(headers.indexOf('2026-06'));
  });

  it('scopes the order to each sub-selection — the chart drops keys it does not plot', async () => {
    // The chart queries xAxis × yAxis only. Forwarding a key naming some other
    // row dimension would have the server reject the query outright (an order
    // key must name something the selection projects), turning a valid report
    // into a broken chart.
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    render(
      <DatasetReportRenderer
        report={{
          name: 'hours', type: 'summary', dataset: 'task_metrics',
          rows: ['status', 'owner'], values: ['est_hours'],
          chart: { type: 'bar', xAxis: 'status', yAxis: 'est_hours' },
          order: [{ by: 'owner' }, { by: 'est_hours', direction: 'desc' }],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(src.calls.length).toBeGreaterThan(1));
    const chartCall = src.calls.find((c) => Array.isArray(c.selection.dimensions) && c.selection.dimensions.length === 1)!;
    const tableCall = src.calls.find((c) => Array.isArray(c.selection.dimensions) && c.selection.dimensions.length === 2)!;
    // Chart keeps only the measure it plots; `owner` is not in its selection.
    expect(chartCall.selection.order).toEqual({ est_hours: 'desc' });
    // The table selects both, so it keeps the full declaration.
    expect(tableCall.selection.order).toEqual({ owner: 'asc', est_hours: 'desc' });
  });

  it('a joined report orders per block, never from the container', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', task_count: 2 }] });
    render(
      <DatasetReportRenderer
        report={{
          name: 'j', type: 'joined',
          blocks: [
            { name: 'a', dataset: 'task_metrics', rows: ['status'], values: ['task_count'], order: [{ by: 'task_count', direction: 'desc' }] },
            { name: 'b', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] },
          ],
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getAllByTestId('dataset-report-block')).toHaveLength(2));
    const withOrder = src.calls.filter((c) => 'order' in c.selection);
    expect(withOrder).toHaveLength(1);
    expect(withOrder[0].selection.order).toEqual({ task_count: 'desc' });
  });

  /**
   * `ReportSchema.hideZeroRows` (objectstack#44467). The server leaves the rows
   * out; what is pinned here is the drawn row each face names, because that is
   * what decides whether a cross-tab row goes whole or loses a cell.
   */
  describe('hideZeroRows', () => {
    const base = { name: 'stock', dataset: 'task_metrics', rows: ['status', 'owner'], values: ['est_hours'] };
    const rows = [{ status: 'Backlog', owner: 'Ann', closed_month: '2026-06', est_hours: 30 }];
    const posted = async (report: Record<string, unknown>, calls = 1) => {
      const src = makeSource({ task_metrics: rows });
      const { unmount } = render(<DatasetReportRenderer report={report} dataSource={src} />);
      await waitFor(() => expect(src.calls).toHaveLength(calls));
      unmount();
      return src.calls.map((c) => c.selection as Record<string, unknown>);
    };

    it('a flat table names every dimension it groups by, and its totals are asked for as before', async () => {
      const [off] = await posted({ ...base, type: 'summary' });
      expect('hideZeroRowsBy' in off).toBe(false);
      const [on] = await posted({ ...base, type: 'summary', hideZeroRows: true });
      expect(on).toEqual({ ...off, hideZeroRowsBy: ['status', 'owner'] });
      expect('hideZeroRowsBy' in (await posted({ ...base, type: 'summary', hideZeroRows: false }))[0]).toBe(false);
    });

    it('a cross-tab names its down axis alone, so a listed row keeps its zero cells', async () => {
      const [on] = await posted({ ...base, type: 'matrix', columns: ['closed_month'], hideZeroRows: true });
      expect(on.dimensions).toEqual(['status', 'owner', 'closed_month']);
      expect(on.hideZeroRowsBy).toEqual(['status', 'owner']);
    });

    it('a report with no grouping is one number, which has no row to leave out', async () => {
      const [on] = await posted({ ...base, rows: [], type: 'summary', hideZeroRows: true });
      expect('hideZeroRowsBy' in on).toBe(false);
    });

    it('a joined report sets it per block', async () => {
      const block = { dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] };
      const calls = await posted({
        name: 'j', type: 'joined', blocks: [{ ...block, name: 'a', hideZeroRows: true }, { ...block, name: 'b' }],
      }, 2);
      expect(calls.map((c) => c.hideZeroRowsBy)).toEqual([['status'], undefined]);
    });

    it('the chart follows by its category, except where its marks are joined across categories', async () => {
      const chartCall = async (chart: Record<string, unknown>) =>
        (await posted({ ...base, type: 'summary', hideZeroRows: true, chart: { xAxis: 'status', yAxis: 'est_hours', ...chart } }, 2))
          .find((c) => !('totals' in c))!;
      for (const type of ['bar', 'column', 'horizontal-bar', 'pie', 'donut', 'funnel', 'treemap']) {
        expect([type, (await chartCall({ type })).hideZeroRowsBy]).toEqual([type, ['status']]);
      }
      // A category goes only with all its series.
      expect((await chartCall({ type: 'bar', seriesBy: 'owner' })).hideZeroRowsBy).toEqual(['status']);
      for (const type of ['line', 'area', 'radar', 'combo', 'metric']) {
        expect([type, (await chartCall({ type })).hideZeroRowsBy]).toEqual([type, undefined]);
      }
    });

    it('turning it on asks again: it changes the rows, not the view', async () => {
      const src = makeSource({ task_metrics: rows });
      const { rerender } = render(<DatasetReportRenderer report={{ ...base, type: 'summary' }} dataSource={src} />);
      await waitFor(() => expect(src.calls).toHaveLength(1));
      rerender(<DatasetReportRenderer report={{ ...base, type: 'summary', hideZeroRows: true }} dataSource={src} />);
      await waitFor(() => expect(src.calls).toHaveLength(2));
      expect(src.calls[1].selection.hideZeroRowsBy).toEqual(['status', 'owner']);
    });
  });

  it('drops malformed order entries rather than failing the report', async () => {
    // Stored report JSON crosses the repo boundary; the authoring-time schema
    // is where a bad `order` is caught, not here. Deliberately violates the
    // declared shape (that is the point), so it is built as `unknown` first.
    const malformed: unknown = [
      { by: 42 },                                 // non-string key
      null,                                       // not an object at all
      { direction: 'desc' },                      // no key
      { by: 'status', direction: 'sideways' },    // unrecognised direction
    ];
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    render(
      <DatasetReportRenderer
        report={{
          name: 'hours', type: 'summary', dataset: 'task_metrics',
          rows: ['status'], values: ['est_hours'],
          order: malformed as Array<{ by?: unknown; direction?: unknown }>,
        }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    // Only the one usable key survives; an unrecognised direction falls to asc.
    expect(src.calls[0].selection.order).toEqual({ status: 'asc' });
  });

  it('refetches when the order changes (it changes the rows, not just the view)', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    const report = (direction: string) => ({
      name: 'hours', type: 'summary', dataset: 'task_metrics',
      rows: ['status'], values: ['est_hours'],
      order: [{ by: 'est_hours', direction }],
    });
    const { rerender } = render(<DatasetReportRenderer report={report('asc')} dataSource={src} />);
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(src.calls).toHaveLength(1);
    rerender(<DatasetReportRenderer report={report('desc')} dataSource={src} />);
    await waitFor(() => expect(src.calls).toHaveLength(2));
    expect(src.calls[1].selection.order).toEqual({ est_hours: 'desc' });
  });

  it('shows an error when the data source cannot run dataset queries', async () => {
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] }}
        dataSource={{}}
      />,
    );
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    expect(screen.getByRole('alert')).toHaveTextContent('This data source does not support reports.');
  });
});

/**
 * Matrix bucket / cell-key encoding (objectstack#5665).
 *
 * The cross-tab keys three lookups off dimension-value tuples: the DOWN bucket,
 * the ACROSS bucket, and the (row, column) cell that meets them. All three were
 * spelled by concatenation — the bucket id joined its values with the EMPTY
 * string, the cell key joined the two bucket ids with a PLAIN SPACE — so a
 * boundary existed only where the data happened not to reach across it. Two
 * different buckets then produced ONE key: the later row silently overwrote the
 * earlier one, the cell showed another row's measure, the overwritten row was
 * unreachable, and drill-through followed the same wrong index into the wrong
 * records. Same defect as the dashboard widget's (objectstack#5473).
 *
 * These cases assert BEHAVIOUR — which bucket renders which measure, which raw
 * record a cell drills to — not key spelling. The pre-existing pivot cases use
 * one row dimension and space-free values, where an empty separator is
 * indistinguishable from a correct one, which is why they stayed green
 * throughout.
 */
describe('DatasetReportRenderer — matrix bucket encoding (objectstack#5665)', () => {
  beforeEach(() => vi.clearAllMocks());

  /** Data rows of the rendered cross-tab, as text — the totals row excluded. */
  const matrixBodyRows = (): string[][] =>
    [...screen.getByTestId('dataset-matrix').querySelectorAll('tbody tr')]
      .filter((tr) => tr.getAttribute('data-testid') !== 'matrix-total-row')
      .map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent ?? ''));

  it('keeps two DOWN buckets whose values concatenate identically apart ("x"+"yz" vs "xy"+"z")', async () => {
    // The empty join gave these two rows one id, "xyz". Nothing about the values
    // is exotic — any two adjacent dimensions can spell each other's boundary.
    const src = makeSource({
      sales: [
        { region: 'x', segment: 'yz', priority: 'High', amount: 1 },
        { region: 'xy', segment: 'z', priority: 'High', amount: 2 },
      ],
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'sales', rows: ['region', 'segment'], columns: ['priority'], values: ['amount'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(matrixBodyRows()).toEqual([
      ['x', 'yz', '1'],
      ['xy', 'z', '2'],
    ]);
  });

  it('keeps two ACROSS buckets whose values concatenate identically apart', async () => {
    // The across axis runs through the same encoder, so it collides the same
    // way: "Q"+"1x" and "Q1"+"x" both spelled "Q1x", collapsing two columns into
    // one and making the first bucket's measure unreachable.
    const src = makeSource({
      sales: {
        rows: [
          { region: 'East', quarter: 'Q', channel: '1x', amount: 1 },
          { region: 'East', quarter: 'Q1', channel: 'x', amount: 2 },
        ],
        totals: [
          { dimensions: ['quarter', 'channel'], rows: [{ quarter: 'Q', channel: '1x', amount: 10 }, { quarter: 'Q1', channel: 'x', amount: 20 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'sales', rows: ['region'], columns: ['quarter', 'channel'], values: ['amount'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(screen.getByRole('columnheader', { name: 'Q / 1x' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Q1 / x' })).toBeInTheDocument();
    expect(matrixBodyRows()).toEqual([['East', '1', '2']]);
    // Column subtotals key the across buckets with the SAME encoder, so they
    // must land under their own column rather than share one.
    expect(screen.getByTestId('matrix-total-row').textContent).toContain('10');
    expect(screen.getByTestId('matrix-total-row').textContent).toContain('20');
  });

  it('does not merge cells when a dimension value contains a space ("New" × "York Q1" vs "New York" × "Q1")', async () => {
    // The space-joined cell key spelled both pairs "New York Q1" — and values
    // with spaces are the norm, not the exception ("New York", "In Progress").
    const src = makeSource({
      sales: [
        { region: 'New', quarter: 'York Q1', amount: 111 },
        { region: 'New York', quarter: 'Q1', amount: 222 },
      ],
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'sales', rows: ['region'], columns: ['quarter'], values: ['amount'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // Each bucket pair holds its own measure; the two absent pairs render '—'.
    expect(matrixBodyRows()).toEqual([
      ['New', '111', '—'],
      ['New York', '—', '222'],
    ]);
  });

  it('drills a colliding cell to ITS raw record, not the one that overwrote it', async () => {
    // The cell entry carries the flat row INDEX that drill-through reads
    // `drillRawRows` by, so a merged key drilled to another row's records with
    // no error — the quiet half of the same bug.
    const src = makeSource({
      sales: {
        rows: [
          { region: 'New', quarter: 'York Q1', amount: 111 },
          { region: 'New York', quarter: 'Q1', amount: 222 },
        ],
        object: 'opportunity',
        drillScopes: { amount: {} },
        dimensionFields: { region: 'billing_state', quarter: 'close_quarter' },
        drillRawRows: [
          { region: 'NEW', quarter: 'YORK-Q1' },
          { region: 'NEW-YORK', quarter: 'Q1' },
        ],
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'sales', rows: ['region'], columns: ['quarter'], values: ['amount'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    // First clickable cell = row "New" × column "York Q1" (flat row 0).
    fireEvent.click(screen.getAllByTestId('dataset-drill-cell')[0]);
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      groupKey: { region: 'New', quarter: 'York Q1' },
      objectFilter: { billing_state: 'NEW', close_quarter: 'YORK-Q1' },
    }));
  });

  it('matches per-row subtotals to multi-dimension row buckets', async () => {
    // `rowTotalById` keys the server's subtotal rows with the same encoder as
    // the row headers, so the collision reached the Total column too: two
    // subtotals under one id, one of them unreachable.
    const src = makeSource({
      sales: {
        rows: [
          { region: 'x', segment: 'yz', priority: 'High', amount: 1 },
          { region: 'xy', segment: 'z', priority: 'High', amount: 2 },
        ],
        totals: [
          { dimensions: ['region', 'segment'], rows: [{ region: 'x', segment: 'yz', amount: 1 }, { region: 'xy', segment: 'z', amount: 2 }] },
          { dimensions: ['priority'], rows: [{ priority: 'High', amount: 3 }] },
          { dimensions: [], rows: [{ amount: 3 }] },
        ],
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'sales', rows: ['region', 'segment'], columns: ['priority'], values: ['amount'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(screen.getAllByTestId('matrix-row-total').map((el) => el.textContent)).toEqual(['1', '2']);
    expect(screen.getByTestId('matrix-grand-total')).toHaveTextContent('3');
  });
});

/**
 * objectui#5225 — the dimension-metadata probe's own shape.
 *
 * Before this file answered the probe from the double above, the request went
 * to the real network and always failed, so nothing here had ever asserted it
 * and its SUCCESS path had never once executed in this suite. These three pins
 * state what the renderer's own wiring asks for — which object, how many times,
 * and that a resolved document actually reaches the rendered cells — so a
 * future widening of the read shows up as a red test rather than as a silent
 * extra request to whatever owns port 3000.
 *
 * (The label-resolution RULES are `@object-ui/core`'s and are unit-tested
 * there; the locale half is pinned in `DatasetReportRenderer.localSelectI18n.test.tsx`.
 * What is new here is only this renderer's request wiring.)
 */
describe('DatasetReportRenderer — dimension metadata probe (objectui#5225)', () => {
  it('probes exactly the result-declared object, once, over the metadata route', async () => {
    const src = makeSource({
      task_metrics: {
        rows: [{ status: 'Backlog', est_hours: 30 }],
        object: 'task',
        dimensionFields: { status: 'status' },
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    await waitFor(() => expect(probedObjects()).toEqual(['task']));
    // The rows come from `dataSource`; the metadata is a separate channel that
    // never touches it, which is why the prop double could not intercept this.
    expect(metaCalls.map((c) => c.url)).toEqual(['/api/v1/meta/object/task']);
    expect(metaCalls[0].init?.headers).toMatchObject({ accept: 'application/json' });
  });

  it('issues no metadata probe when the result declares no object', async () => {
    const src = makeSource({ task_metrics: [{ status: 'Backlog', est_hours: 30 }] });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('Backlog')).toBeInTheDocument());
    expect(metaCalls).toEqual([]);
  });

  it('applies the probed document: a select dimension renders its option label', async () => {
    metaDocs.task = {
      name: 'task',
      fields: { status: { type: 'select', options: [{ value: 'in_progress', label: 'In Progress' }] } },
    };
    const src = makeSource({
      task_metrics: {
        // The server sent the STORED value here; the probe is what turns it
        // into the authored label — the path that never ran while the request
        // was failing.
        rows: [{ status: 'in_progress', est_hours: 30 }],
        object: 'task',
        dimensionFields: { status: 'status' },
      },
    });
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['est_hours'] }}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getByText('In Progress')).toBeInTheDocument());
    expect(screen.queryByText('in_progress')).not.toBeInTheDocument();
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * objectstack-ai/objectstack#30615 — a drill lists the records the NUMBER counted
 *
 * The number is computed under the dataset's and the measure's own filter as
 * well as the report scope; the answer states the first two per measure as
 * `drillScopes`. The fixture is the app-showcase `revenue-pulse` shape:
 * `invoice_count` (a plain count, scope `{}`), `paid_count` (`filter: { status:
 * 'paid' }`) and `paid_rate` (derived, no entry), grouped by `status`.
 * ──────────────────────────────────────────────────────────────────────────── */
describe('DatasetReportRenderer — measure drill scopes (#30615)', () => {
  afterEach(() => cleanup());

  const invoiceAnswer = (drillScopes?: Record<string, Record<string, unknown>>) => ({
    showcase_invoice_metrics: {
      rows: [{ status: 'Open', invoice_count: 3, paid_count: 0, paid_rate: 0 }],
      object: 'showcase_invoice',
      dimensionFields: { status: 'status' },
      drillRawRows: [{ status: 'open' }],
      ...(drillScopes ? { drillScopes } : {}),
    },
  });
  const SCOPES = { invoice_count: {}, paid_count: { status: 'paid' } };

  const renderSummary = (src: ReturnType<typeof makeSource>, values: string[], onDrill = vi.fn()) => {
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'showcase_invoice_metrics', rows: ['status'], values }}
        dataSource={src}
        runtimeFilter={{ region: 'emea' }}
        onDrill={onDrill}
      />,
    );
    return onDrill;
  };

  it('a filtered measure cell drills bucket AND report scope AND the measure scope', async () => {
    const onDrill = renderSummary(makeSource(invoiceAnswer(SCOPES)), ['invoice_count', 'paid_count', 'paid_rate']);
    await waitFor(() => expect(screen.getAllByTestId('dataset-drill-cell')).toHaveLength(2));
    // Two measures that select different records: the line is no one list.
    expect(screen.queryByTestId('dataset-drill-row')).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByTestId('dataset-drill-cell')[1]);
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0]).toMatchObject({
      object: 'showcase_invoice',
      groupKey: { status: 'Open' },
      // The measure scope joins the report scope first, then the bucket.
      objectFilter: { $and: [{ $and: [{ region: 'emea' }, { status: 'paid' }] }, { status: 'open' }] },
    });
  });

  it.each([
    ['tabular', {}],
    ['summary', {}],
    ['matrix', { columns: ['reason'] }],
  ])('a filtered measure names the field it adds up, in a %s (objectstack#46781)', async (type, extra) => {
    const onDrill = vi.fn();
    const sold = { $and: [{ reason: { $in: ['sale'] } }, { quantity: { $null: false } }] };
    const line = { item: 'Desk', reason: 'sale', sold: 5, bought: 9 };
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type, dataset: 'stock', rows: ['item'], values: ['sold', 'bought'], ...extra }}
        dataSource={makeSource({
          stock: {
            rows: [line],
            object: 'stock_ledger',
            dimensionFields: { item: 'item', reason: 'reason' },
            drillRawRows: [{ item: 'i1', reason: 'sale' }],
            drillScopes: { sold, bought: { $and: [{ reason: 'purchase' }, { quantity: { $null: false } }] } },
            totals: [{ dimensions: [], rows: [{ sold: 5, bought: 9 }] }],
          },
        })}
        onDrill={onDrill}
      />,
    );
    fireEvent.click((await screen.findAllByText('5'))[0]);
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0].fields).toEqual(type === 'matrix' ? ['item', 'reason', 'quantity'] : ['item', 'quantity']);
  });

  it('an unfiltered measure cell (`{}`) drills bucket AND report scope only', async () => {
    const onDrill = renderSummary(makeSource(invoiceAnswer(SCOPES)), ['invoice_count', 'paid_count', 'paid_rate']);
    await waitFor(() => expect(screen.getAllByTestId('dataset-drill-cell')).toHaveLength(2));
    fireEvent.click(screen.getAllByTestId('dataset-drill-cell')[0]);
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [{ region: 'emea' }, { status: 'open' }] });
  });

  it('a measure with no entry (derived) offers no drill', async () => {
    const onDrill = renderSummary(makeSource(invoiceAnswer(SCOPES)), ['paid_rate']);
    await waitFor(() => expect(screen.getByText('Open')).toBeInTheDocument());
    expect(screen.queryByTestId('dataset-drill-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('dataset-drill-cell')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Open'));
    expect(onDrill).not.toHaveBeenCalled();
  });

  it('an answer with an object but no drillScopes offers no drill', async () => {
    const onDrill = renderSummary(makeSource(invoiceAnswer()), ['invoice_count']);
    await waitFor(() => expect(screen.getByText('Open')).toBeInTheDocument());
    expect(screen.queryByTestId('dataset-drill-row')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Open'));
    expect(onDrill).not.toHaveBeenCalled();
  });

  it('a line whose measures share one scope drills as a line, carrying it', async () => {
    const onDrill = renderSummary(makeSource(invoiceAnswer(SCOPES)), ['paid_count']);
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    expect(screen.queryByTestId('dataset-drill-cell')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({
      $and: [{ $and: [{ region: 'emea' }, { status: 'paid' }] }, { status: 'open' }],
    });
  });

  it('matrix: a cell drills with its own measure scope; a measure with no entry does not drill', async () => {
    const src = makeSource({
      showcase_invoice_metrics: {
        rows: [{ status: 'Open', region: 'EMEA', paid_count: 0, paid_rate: 0 }],
        object: 'showcase_invoice',
        dimensionFields: { status: 'status', region: 'region' },
        drillRawRows: [{ status: 'open', region: 'emea' }],
        drillScopes: { paid_count: { status: 'paid' } },
      },
    });
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'm', type: 'matrix', dataset: 'showcase_invoice_metrics', rows: ['status'], columns: ['region'], values: ['paid_count', 'paid_rate'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-matrix')).toBeInTheDocument());
    expect(screen.getAllByTestId('dataset-drill-cell')).toHaveLength(1);
    fireEvent.click(screen.getByTestId('dataset-drill-cell'));
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({
      $and: [{ status: 'paid' }, { $and: [{ status: 'open' }, { region: 'emea' }] }],
    });
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * ADR-0150 D3 — every dataset selection of a report names the report's own
 * served package (`_packageId`) as the reader's package (`callerPackage`), the
 * joined blocks' included. A report authored in the environment sends none,
 * and a refusal is shown as it came, never retried bare.
 * ──────────────────────────────────────────────────────────────────────────── */
describe('DatasetReportRenderer — the report\'s package as the reader\'s package on its dataset queries (ADR-0150 D3)', () => {
  afterEach(() => cleanup());

  type Report = Parameters<typeof DatasetReportRenderer>[0]['report'];
  const served = (report: Record<string, unknown>, packageId?: string): Report =>
    ({ ...report, ...(packageId !== undefined ? { _packageId: packageId } : {}) }) as Report;
  const summary = { name: 'hours', type: 'summary', dataset: 'sales', rows: ['region'], values: ['revenue'] };

  /** Two packages each ship a `sales` dataset; the adapter answers per caller, as the server's D3 read does. */
  const twoHolderSource = () => ({
    queryDataset: vi.fn(async (_dataset: string, _selection: unknown, options?: { callerPackage?: string }) => {
      if (options?.callerPackage === 'com.acme.alpha') return { rows: [{ region: 'Alpha region', revenue: 1 }] };
      if (options?.callerPackage === 'com.acme.beta') return { rows: [{ region: 'Beta region', revenue: 2 }] };
      throw new Error(
        'Dataset query failed: 409 Conflict — dataset "sales" is held by 2 packages in this environment and the caller '
        + 'names no package: package "com.acme.alpha", package "com.acme.beta". Nothing picks one of them: address it by its package.',
      );
    }),
  });

  it('two packages hold one dataset name: each report queries its own, as its own reader', async () => {
    const src = twoHolderSource();
    const { unmount } = render(<DatasetReportRenderer report={served(summary, 'com.acme.alpha')} dataSource={src} />);
    expect(await screen.findByText('Alpha region')).toBeInTheDocument();
    unmount();
    render(<DatasetReportRenderer report={served(summary, 'com.acme.beta')} dataSource={src} />);
    expect(await screen.findByText('Beta region')).toBeInTheDocument();
    expect(src.queryDataset.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['sales', { callerPackage: 'com.acme.alpha' }],
      ['sales', { callerPackage: 'com.acme.beta' }],
    ]);
  });

  it('a report in P whose dataset only P\'s dependency holds renders that dataset: the server resolves it for P', async () => {
    const src = {
      queryDataset: vi.fn(async (_dataset: string, _selection: unknown, options?: { callerPackage?: string; packageId?: string }) => {
        if (options?.callerPackage === 'com.acme.app' && options.packageId === undefined) return { rows: [{ region: 'Lib region', revenue: 3 }] };
        if (options?.packageId !== undefined) throw new Error(`Dataset query failed: 409 Conflict — not held by package "${options.packageId}".`);
        return { rows: [{ region: 'Bare region', revenue: 9 }] };
      }),
    };
    render(<DatasetReportRenderer report={served(summary, 'com.acme.app')} dataSource={src} />);
    expect(await screen.findByText('Lib region')).toBeInTheDocument();
    expect(screen.queryByText('Bare region')).not.toBeInTheDocument();
    expect(src.queryDataset.mock.calls.map((c) => c[2])).toEqual([{ callerPackage: 'com.acme.app' }]);
  });

  it('a 409 for the report\'s reader is shown, naming the candidates, and never retried bare', async () => {
    const src = {
      queryDataset: vi.fn(async (_dataset: string, _selection: unknown, options?: { callerPackage?: string }) => {
        if (options?.callerPackage === undefined) return { rows: [{ region: 'Bare region', revenue: 9 }] };
        throw new Error('Dataset query failed: 409 Conflict — dataset "sales" is held by 2 packages in the closure of '
          + `package "${options.callerPackage}": package "com.acme.lib1", package "com.acme.lib2".`);
      }),
    };
    render(<DatasetReportRenderer report={served(summary, 'com.acme.app')} dataSource={src} />);
    const alert = await screen.findByText(/in the closure of package "com\.acme\.app"/);
    expect(alert.textContent).toContain('com.acme.lib1');
    expect(alert.textContent).toContain('com.acme.lib2');
    expect(screen.queryByText('Bare region')).not.toBeInTheDocument();
    expect(src.queryDataset).toHaveBeenCalledTimes(1);
  });

  it('the package is part of each selection\'s signature: the same report under another package queries again', async () => {
    const src = twoHolderSource();
    const { rerender } = render(<DatasetReportRenderer report={served(summary, 'com.acme.alpha')} dataSource={src} />);
    expect(await screen.findByText('Alpha region')).toBeInTheDocument();
    rerender(<DatasetReportRenderer report={served(summary, 'com.acme.beta')} dataSource={src} />);
    expect(await screen.findByText('Beta region')).toBeInTheDocument();
    expect(src.queryDataset.mock.calls.map((c) => c[2])).toEqual([{ callerPackage: 'com.acme.alpha' }, { callerPackage: 'com.acme.beta' }]);
  });

  it('a joined report names its package on every block', async () => {
    const src = twoHolderSource();
    render(
      <DatasetReportRenderer
        report={served({
          name: 'overview', type: 'joined',
          blocks: [
            { name: 'a', dataset: 'sales', rows: ['region'], values: ['revenue'], runtimeFilter: { done: false } },
            { name: 'b', dataset: 'sales', rows: ['region'], values: ['revenue'], runtimeFilter: { done: true } },
          ],
        }, 'com.acme.beta')}
        dataSource={src}
      />,
    );
    await waitFor(() => expect(screen.getAllByText('Beta region')).toHaveLength(2));
    expect(src.queryDataset.mock.calls.map((c) => c[2])).toEqual([{ callerPackage: 'com.acme.beta' }, { callerPackage: 'com.acme.beta' }]);
  });

  it('CONTROL: a report with no package, where two packages hold the name, sends none and shows the conflict naming both', async () => {
    const src = twoHolderSource();
    render(<DatasetReportRenderer report={served(summary)} dataSource={src} />);
    const alert = await screen.findByText(/held by 2 packages/);
    expect(alert.textContent).toContain('com.acme.alpha');
    expect(alert.textContent).toContain('com.acme.beta');
    expect(src.queryDataset).toHaveBeenCalledTimes(1);
    expect(src.queryDataset.mock.calls[0]).toHaveLength(2);
  });
});

// objectstack#34907 — a dimension whose `field` is a `relationship.field` path
// drills with one nested-relation condition beneath the relationship field
// (objectstack#34990: no related id is read); the data API refuses the dotted
// path itself.
describe('DatasetReportRenderer — drilling a relationship-path dimension (objectstack#34907)', () => {
  const relationshipSource = (field: string, accounts: Array<{ id: string }>) => ({
    ...makeSource({
      sales: {
        rows: [{ owner: 'Zhang Wei', amount: 300 }],
        object: 'crm_order',
        drillScopes: { amount: {} },
        dimensionFields: { owner: field },
        drillRawRows: [{ owner: 'user_zhang' }],
      },
    }),
    find: vi.fn(async (_object: string, _params: unknown) => ({ data: accounts })),
    getObjectSchema: vi.fn(async (object: string) => (object === 'crm_order'
      ? { fields: { crm_account: { type: 'lookup', reference: 'crm_account' } } }
      : { fields: { owner_id: { type: 'user' } } })),
  });

  it('emits an objectFilter with the nested condition beneath the lookup field, reading no related record', async () => {
    const src = relationshipSource('crm_account.owner_id', [{ id: 'acc1' }]);
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'sales', rows: ['owner'], values: ['amount'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    await waitFor(() => expect(onDrill).toHaveBeenCalled());
    expect(src.find).not.toHaveBeenCalled();
    expect(onDrill).toHaveBeenCalledWith(expect.objectContaining({
      object: 'crm_order',
      objectFilter: { crm_account: { owner_id: 'user_zhang' } },
    }));
    expect(onDrill.mock.calls[0][0]).not.toHaveProperty('notice');
  });

  it('drills to the unavailable notice, with no list filter, when the relationship cannot be resolved (objectstack#40423)', async () => {
    const src = relationshipSource('status.label', []);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'sales', rows: ['owner'], values: ['amount'] }}
        dataSource={src}
        onDrill={onDrill}
      />,
    );
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
    await waitFor(() => expect(onDrill).toHaveBeenCalledTimes(1));
    expect(onDrill.mock.calls[0][0]).toMatchObject({ dataset: 'sales', object: 'crm_order', notice: 'unavailable' });
    expect(onDrill.mock.calls[0][0]).not.toHaveProperty('objectFilter');
    expect(warn).toHaveBeenCalled();
    expect(src.find).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

/**
 * objectstack#36722 — `chart.showEmptyGroups`: the report chart adds the x-axis
 * field's DECLARED options the dataset answer left out, valued by the
 * executor's empty-group table (`emptyGroupValueFor`): `0` for count and sum,
 * empty for avg. The answer below is server-resolved to the authored label
 * (ADR-0021) and holds two of the four declared stages.
 *
 * DIRECTIONS, written before the ablation: with the call site's fill removed
 * (the chart plots `state.rows` as before), every "adds" case goes RED and the
 * three controls stay GREEN on both sides, on purpose.
 */
describe('DatasetReportRenderer — chart.showEmptyGroups (objectstack#36722)', () => {
  const STAGES = [
    { value: 'prospecting', label: 'Prospecting' },
    { value: 'qualification', label: 'Qualification' },
    { value: 'proposal', label: 'Proposal' },
    { value: 'closed_won', label: 'Closed Won' },
  ];
  let chartSchema: { data?: Array<Record<string, unknown>> } | null = null;
  let chartClick: ((ev: Record<string, unknown>) => void) | undefined;

  beforeEach(() => {
    chartSchema = null;
    chartClick = undefined;
    metaDocs.deal = {
      name: 'deal',
      fields: { stage: { type: 'select', options: STAGES }, region: { type: 'text' }, owner: { type: 'select', options: [{ value: 'amy', label: 'Amy' }, { value: 'bo', label: 'Bo' }] } },
    };
    ComponentRegistry.register('chart', (props: { schema: { data?: Array<Record<string, unknown>> }; onChartClick?: (ev: Record<string, unknown>) => void }) => {
      chartSchema = props.schema;
      chartClick = props.onChartClick;
      return null;
    });
  });

  const answer = (aggregate: string | undefined, extra: Partial<MockResult> = {}): MockResult => ({
    rows: [
      { stage: 'Closed Won', deals: 3 },
      { stage: 'Qualification', deals: 5 },
    ],
    fields: [
      { name: 'stage', type: 'string', label: 'Stage' },
      { name: 'deals', type: 'number', label: 'Deals', ...(aggregate ? { aggregate } : {}) },
    ],
    object: 'deal',
    dimensionFields: { stage: 'stage' },
    drillRawRows: [{ stage: 'closed_won' }, { stage: 'qualification' }],
    drillScopes: { deals: {} },
    ...extra,
  });
  const report = (chart: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    name: 'deals_by_stage',
    type: 'summary',
    dataset: 'deal_metrics',
    rows: ['stage'],
    values: ['deals'],
    chart: { type: 'bar', xAxis: 'stage', yAxis: 'deals', ...chart },
    ...extra,
  });
  /** The plotted categories once the option metadata has landed (the declared order moves them). */
  const plotted = async (key = 'stage') => {
    await waitFor(() => expect(chartSchema?.data?.[0]?.[key]).toBe('Qualification'));
    return chartSchema!.data!;
  };

  it('adds the empty declared options in their declared place, at 0 for a count', async () => {
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={makeSource({ deal_metrics: answer('count') })} />);
    await waitFor(() => expect(chartSchema?.data?.map((r) => r.stage)).toEqual(['Prospecting', 'Qualification', 'Proposal', 'Closed Won']));
    expect(chartSchema!.data).toEqual([
      { stage: 'Prospecting', deals: 0 },
      { stage: 'Qualification', deals: 5 },
      { stage: 'Proposal', deals: 0 },
      { stage: 'Closed Won', deals: 3 },
    ]);
  });

  it('a group the server labelled in its own words is matched by the stored value its raw twin carries: no false zero', async () => {
    // The server translated `closed_won` at the request locale as "Gewonnen";
    // the client knows the option only as "Closed Won". `drillRawRows` states
    // `closed_won`, so the real group is recognised and only the two empty
    // stages are added.
    const translated = answer('count', { rows: [{ stage: 'Gewonnen', deals: 3 }, { stage: 'Qualification', deals: 5 }] });
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={makeSource({ deal_metrics: translated })} />);
    await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
    expect(chartSchema!.data!.map((r) => r.stage).sort()).toEqual(['Gewonnen', 'Proposal', 'Prospecting', 'Qualification']);
    expect(chartSchema!.data!.find((r) => r.stage === 'Closed Won')).toBeUndefined();
    expect(chartSchema!.data!.find((r) => r.stage === 'Gewonnen')).toEqual({ stage: 'Gewonnen', deals: 3 });
  });

  it('a sum reads 0 too; an avg is left empty (nothing to average)', async () => {
    const { unmount } = render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={makeSource({ deal_metrics: answer('sum') })} />);
    await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
    expect(chartSchema!.data!.find((r) => r.stage === 'Proposal')).toEqual({ stage: 'Proposal', deals: 0 });
    unmount();
    chartSchema = null;
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={makeSource({ deal_metrics: answer('avg') })} />);
    await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
    const proposal = chartSchema!.data!.find((r) => r.stage === 'Proposal')!;
    expect(proposal).toEqual({ stage: 'Proposal' });
    expect('deals' in proposal).toBe(false);
  });

  it('with a seriesBy split, an added stage reads 0 in every series', async () => {
    const src = makeSource({
      deal_metrics: answer('count', {
        rows: [
          { stage: 'Closed Won', owner: 'Amy', deals: 3 },
          { stage: 'Qualification', owner: 'Bo', deals: 5 },
        ],
        dimensionFields: { stage: 'stage', owner: 'owner' },
      }),
    });
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true, seriesBy: 'owner' })} dataSource={src} />);
    await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
    const prospecting = chartSchema!.data!.find((r) => r.stage === 'Prospecting')!;
    expect(Object.values(prospecting).filter((v) => typeof v === 'number')).toEqual([0, 0]);
  });

  it('a mark on an added stage opens no list; a real one still drills', async () => {
    const onDrill = vi.fn();
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={makeSource({ deal_metrics: answer('count') })} onDrill={onDrill} />);
    await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
    await waitFor(() => expect(chartClick).toBeTypeOf('function'));
    chartClick!({ category: 'Proposal', series: 'deals' });
    expect(onDrill).not.toHaveBeenCalled();
    chartClick!({ category: 'Qualification', series: 'deals' });
    await waitFor(() => expect(onDrill).toHaveBeenCalledTimes(1));
  });

  it('CONTROL — switch off (absent): only the groups the answer holds', async () => {
    render(<DatasetReportRenderer report={report({})} dataSource={makeSource({ deal_metrics: answer('count') })} />);
    expect((await plotted()).map((r) => r.stage)).toEqual(['Qualification', 'Closed Won']);
  });

  it('CONTROL — an order reaching the chart (a measure): not filled, the server placed every row', async () => {
    const src = makeSource({ deal_metrics: answer('count') });
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true }, { order: [{ by: 'deals', direction: 'desc' }] })} dataSource={src} />);
    await waitFor(() => expect(chartSchema?.data).toBeDefined());
    // The option read lands, and still nothing is added.
    await waitFor(() => expect(probedObjects()).toContain('deal'));
    await new Promise((r) => setTimeout(r, 20));
    expect(chartSchema!.data!.map((r) => r.stage)).toEqual(['Closed Won', 'Qualification']);
    const chartCall = src.calls.find((c) => c.selection.dimensions?.length === 1);
    expect(chartCall?.selection.order).toEqual({ deals: 'desc' });
  });

  it('CONTROL — a field with no declared options (text): nothing to fill', async () => {
    const src = makeSource({
      deal_metrics: answer('count', {
        rows: [{ region: 'North', deals: 2 }],
        fields: [{ name: 'region', type: 'string' }, { name: 'deals', type: 'number', aggregate: 'count' }],
        dimensionFields: { region: 'region' },
      }),
    });
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true, xAxis: 'region' }, { rows: ['region'] })} dataSource={src} />);
    await waitFor(() => expect(probedObjects()).toContain('deal'));
    await new Promise((r) => setTimeout(r, 20));
    expect(chartSchema!.data).toEqual([{ region: 'North', deals: 2 }]);
  });

  it('CONTROL — a chart that sizes its marks by value (pie, donut, funnel, treemap, sankey): nothing is added', async () => {
    for (const type of ['pie', 'donut', 'funnel', 'treemap', 'sankey']) {
      chartSchema = null;
      const { unmount } = render(<DatasetReportRenderer report={report({ showEmptyGroups: true, type })} dataSource={makeSource({ deal_metrics: answer('count') })} />);
      // The option read has landed (the declared order moved Qualification first), and still nothing is added.
      expect([type, (await plotted()).map((r) => r.stage)]).toEqual([type, ['Qualification', 'Closed Won']]);
      unmount();
    }
  });

  it('a category-axis type the builder does not draw (area, column) is filled like a bar', async () => {
    for (const type of ['area', 'column']) {
      chartSchema = null;
      const { unmount } = render(<DatasetReportRenderer report={report({ showEmptyGroups: true, type })} dataSource={makeSource({ deal_metrics: answer('count') })} />);
      await waitFor(() => expect(chartSchema?.data).toHaveLength(4));
      expect([type, chartSchema!.data!.map((r) => r.stage)]).toEqual([type, ['Prospecting', 'Qualification', 'Proposal', 'Closed Won']]);
      unmount();
    }
  });

  it('the switch is presentation only: the dataset selection posted is the same with it on or off', async () => {
    const off = makeSource({ deal_metrics: answer('count') });
    const { unmount } = render(<DatasetReportRenderer report={report({})} dataSource={off} />);
    await waitFor(() => expect(off.calls.length).toBeGreaterThan(0));
    unmount();
    const on = makeSource({ deal_metrics: answer('count') });
    render(<DatasetReportRenderer report={report({ showEmptyGroups: true })} dataSource={on} />);
    await waitFor(() => expect(on.calls.length).toBe(off.calls.length));
    expect(on.calls).toEqual(off.calls);
  });
});

/* ────────────────────────────────────────────────────────────────────────────
 * objectstack-ai/objectstack#40423 — a `relationship.field` key in the
 * report's own filter reaches the drilled list as the nested-relation
 * condition, the form the record list serves (it refuses the dotted key). The
 * rewrite is the dashboard drill's (`nestWidgetFilterPaths`, `@object-ui/core`).
 * A path the nested form cannot say exactly opens no list.
 * ──────────────────────────────────────────────────────────────────────────── */
describe('DatasetReportRenderer — a relationship path in the report filter (objectstack#40423)', () => {
  afterEach(() => cleanup());

  const orderAnswer = {
    order_metrics: {
      rows: [{ status: 'Open', amount: 300 }],
      object: 'crm_order_line',
      dimensionFields: { status: 'status' },
      drillRawRows: [{ status: 'open' }],
      drillScopes: { amount: {} },
    },
  };
  const renderRow = (runtimeFilter: Record<string, unknown>, onDrill = vi.fn()) => {
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'order_metrics', rows: ['status'], values: ['amount'] }}
        dataSource={makeSource(orderAnswer)}
        runtimeFilter={runtimeFilter}
        onDrill={onDrill}
      />,
    );
    return onDrill;
  };
  const clickRow = async () => {
    await waitFor(() => expect(screen.getByTestId('dataset-drill-row')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('dataset-drill-row'));
  };
  /** Every object key anywhere in `value`. */
  const keysOf = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.flatMap(keysOf)
      : value && typeof value === 'object'
        ? Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)])
        : [];

  it('a two-hop path reaches the list as the nested-relation form', async () => {
    const onDrill = renderRow({ 'order.account.status': { $ne: 'cancelled' } });
    await clickRow();
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({
      $and: [{ order: { account: { status: { $ne: 'cancelled' } } } }, { status: 'open' }],
    });
  });

  it('a one-hop path goes the same way', async () => {
    const onDrill = renderRow({ 'order.region': 'emea' });
    await clickRow();
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [{ order: { region: 'emea' } }, { status: 'open' }] });
    // CONTROL for the notice cases below: a sayable path carries no notice.
    expect(onDrill.mock.calls[0][0]).not.toHaveProperty('notice');
  });

  it('a measure scope that names a related record reaches the list as the server wrote it (objectstack#46448)', async () => {
    const onDrill = vi.fn();
    const scope = { $and: [{ order: { status: 'open' } }, { amount: { $null: false } }] };
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'order_metrics', rows: ['status'], values: ['amount'] }}
        dataSource={makeSource({ order_metrics: { ...orderAnswer.order_metrics, drillScopes: { amount: scope } } })}
        onDrill={onDrill}
      />,
    );
    await clickRow();
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [scope, { status: 'open' }] });
    expect(onDrill.mock.calls[0][0]).not.toHaveProperty('notice');
  });

  it('beside a relationship-path dimension, both reach the list nested and nothing names a dotted key', async () => {
    const src = {
      ...makeSource({
        sales: {
          rows: [{ owner: 'Zhang Wei', amount: 300 }],
          object: 'crm_order',
          drillScopes: { amount: {} },
          dimensionFields: { owner: 'crm_account.owner_id' },
          drillRawRows: [{ owner: 'user_zhang' }],
        },
      }),
      find: vi.fn(async () => ({ data: [] })),
      getObjectSchema: vi.fn(async (object: string) => (object === 'crm_order'
        ? { fields: { crm_account: { type: 'lookup', reference: 'crm_account' } } }
        : { fields: { owner_id: { type: 'user' } } })),
    };
    const onDrill = vi.fn();
    render(
      <DatasetReportRenderer
        report={{ name: 'r', type: 'summary', dataset: 'sales', rows: ['owner'], values: ['amount'] }}
        dataSource={src}
        runtimeFilter={{ 'crm_account.region': 'emea' }}
        onDrill={onDrill}
      />,
    );
    await clickRow();
    await waitFor(() => expect(onDrill).toHaveBeenCalledTimes(1));
    expect(src.find).not.toHaveBeenCalled();
    const { objectFilter } = onDrill.mock.calls[0][0];
    expect(keysOf(objectFilter).filter((k) => k.includes('.'))).toEqual([]);
    expect(JSON.stringify(objectFilter)).toContain(JSON.stringify({ crm_account: { region: 'emea' } }));
    expect(JSON.stringify(objectFilter)).toContain(JSON.stringify({ crm_account: { owner_id: 'user_zhang' } }));
  });

  // A path the nested form cannot say drills to the 'unavailable' notice: the
  // host says the records cannot be listed from here, and carries no
  // `objectFilter` to list from — never the bucket alone, which drops the scope.
  for (const [label, path, runtimeFilter] of [
    ['past the hop limit', 'a.b.c.d.status', { 'a.b.c.d.status': 'open' }],
    ['with an empty segment', 'order..status', { 'order..status': 'open' }],
    ['under $not', 'order.status', { $not: { 'order.status': 'cancelled' } }],
    ['compared with a $field reference', 'order.amount', { 'order.amount': { $gt: { $field: 'amount' } } }],
  ] as const) {
    it(`a path ${label} drills to the unavailable notice with no list filter, and the warning names the path`, async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const onDrill = renderRow(runtimeFilter as Record<string, unknown>);
      await clickRow();
      expect(onDrill).toHaveBeenCalledTimes(1);
      const args = onDrill.mock.calls[0][0];
      expect(args).toMatchObject({ dataset: 'order_metrics', object: 'crm_order_line', notice: 'unavailable' });
      expect(args).not.toHaveProperty('objectFilter');
      expect(warn.mock.calls.map((c) => c.map(String).join(' ')).some((m) => m.includes(path))).toBe(true);
      warn.mockRestore();
    });
  }

  it('CONTROL — a report filter with no path drills exactly as before', async () => {
    const onDrill = renderRow({ region: 'emea' });
    await clickRow();
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [{ region: 'emea' }, { status: 'open' }] });
  });
});

/**
 * objectstack#44687 — on a phone the table's measures stood outside the
 * screen. The same cells are drawn as lines (the flat and the grouped table)
 * or as a cross-tab whose names stay in place (the matrix); the table stays in
 * the page, for print alone. jsdom does no layout: which of the two a class
 * hides is what is pinned here, and that nothing is cut is a browser reading.
 */
describe('DatasetReportRenderer — on a phone (objectstack#44687)', () => {
  const realWidth = window.innerWidth;
  const setWindowWidth = (value: number) =>
    Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
  beforeEach(() => setWindowWidth(390));
  afterEach(() => setWindowWidth(realWidth));

  const FIELDS: MockField[] = [
    { name: 'item', label: 'Item' },
    { name: 'code', label: 'Item code' },
    { name: 'warehouse', label: 'Warehouse' },
    { name: 'bin', label: 'Bin' },
    { name: 'quantity', type: 'number', label: 'Quantity', format: '0,0' },
    { name: 'value', type: 'number', label: 'Stock value', format: '0,0' },
  ];
  const textsOf = (testId: string) => screen.getAllByTestId(testId).map((el) => el.textContent);
  /** The table is in the page once, inside the box only print shows. */
  const expectTableForPrintOnly = () => {
    const printed = screen.getByTestId('report-print-table');
    expect(printed.className.split(' ')).toEqual(['hidden', 'print:block']);
    expect(printed.querySelectorAll('table')).toHaveLength(1);
    return printed;
  };

  it('a detail report: four names and the measure stand in one line, under their column names', async () => {
    const onDrill = vi.fn();
    const source = makeSource({
      stock: {
        fields: FIELDS,
        rows: [
          { item: 'Hex bolt M8', code: 'ITM-0001', warehouse: 'Main warehouse', bin: 'A-04', quantity: 1250 },
          { item: 'Washer M8', code: 'ITM-0002', warehouse: 'Main warehouse', bin: 'A-05', quantity: 8 },
        ],
      },
    });
    const report = { name: 'r', type: 'tabular', dataset: 'stock', rows: ['item', 'code', 'warehouse', 'bin'], values: ['quantity'] };
    render(<DatasetReportRenderer report={report as never} dataSource={source} onDrill={onDrill} />);

    await screen.findByTestId('report-phone-lines');
    expect(screen.getByTestId('report-phone-lines').querySelector('table')).toBeNull();
    expect(screen.getByTestId('report-phone-head')).toHaveTextContent('Item · Item code · Warehouse · BinQuantity');
    expect(textsOf('report-phone-detail')).toEqual([
      'Hex bolt M8ITM-0001 · Main warehouse · A-04Quantity 1,250',
      'Washer M8ITM-0002 · Main warehouse · A-05Quantity 8',
    ]);
    // The measure's name is on the line for a screen reader alone: the eye has
    // it in the head.
    expect(screen.getByRole('button', { name: /Washer M8.*Quantity 8$/ })).toBeInTheDocument();
    expect(within(screen.getAllByTestId('report-phone-measure')[0]).getByText('Quantity')).toHaveClass('sr-only');
    // Each separator belongs to the name after it, and the row clips what
    // stands before its start: a head that wraps leaves none at a line's end.
    const names = Array.from(screen.getByTestId('report-phone-head').querySelectorAll('[data-report-name]'));
    expect(names.map((name) => name.textContent)).toEqual(['Item', ' · Item code', ' · Warehouse', ' · Bin']);
    expect(screen.queryByTestId('report-phone-total')).toBeNull();
    // Print keeps the table.
    expectTableForPrintOnly();

    // A button, so a tap, Enter and Space all open the line's records.
    fireEvent.click(screen.getByRole('button', { name: /Washer M8/ }));
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0].groupKey).toEqual({ item: 'Washer M8', code: 'ITM-0002', warehouse: 'Main warehouse', bin: 'A-05' });
  });

  it('more than one measure: each stands under its own name, and all of them are drawn', async () => {
    const onDrill = vi.fn();
    const source = makeSource({
      stock: {
        object: 'stock_move',
        dimensionFields: { item: 'item' },
        drillRawRows: [{ item: 'i1' }],
        // The two measures count different records, so each cell drills alone.
        drillScopes: { quantity: { moved: true }, value: { priced: true } },
        fields: FIELDS,
        rows: [{ item: 'Hex bolt M8', quantity: 1250, value: 5000 }],
      },
    });
    const report = { name: 'r', type: 'tabular', dataset: 'stock', rows: ['item'], values: ['quantity', 'value'] };
    render(<DatasetReportRenderer report={report as never} dataSource={source} onDrill={onDrill} />);

    await screen.findByTestId('report-phone-lines');
    expect(screen.getByTestId('report-phone-head')).toHaveTextContent(/^Item$/);
    expect(textsOf('report-phone-measure')).toEqual(['Quantity1,250', 'Stock value5,000']);
    const buttons = screen.getAllByRole('button').filter((b) => b.dataset.testid === 'report-phone-measure');
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[1]);
    expect(onDrill).toHaveBeenCalledTimes(1);
    expect(onDrill.mock.calls[0][0].objectFilter).toEqual({ $and: [{ priced: true }, { item: 'i1' }] });
  });

  it('a summary: subtotals name their group and keep their number, and the grand total closes the list', async () => {
    const onDrill = vi.fn();
    const source = makeSource({
      stock: {
        fields: FIELDS,
        rows: [
          { warehouse: 'Main warehouse', item: 'Hex bolt M8', quantity: 1250 },
          { warehouse: 'Main warehouse', item: 'Washer M8', quantity: 8 },
          { warehouse: 'North yard', item: 'Hex bolt M8', quantity: 40 },
        ],
        totals: [
          { dimensions: ['warehouse'], rows: [{ warehouse: 'Main warehouse', quantity: 1258 }, { warehouse: 'North yard', quantity: 40 }] },
          { dimensions: [], rows: [{ quantity: 1298 }] },
        ],
      },
    });
    const report = { name: 'r', type: 'summary', dataset: 'stock', rows: ['warehouse', 'item'], values: ['quantity'] };
    render(<DatasetReportRenderer report={report as never} dataSource={source} onDrill={onDrill} />);

    await screen.findByTestId('report-phone-lines');
    const lines = Array.from(screen.getByTestId('report-phone-lines').querySelectorAll('li')).map((li) => li.textContent);
    expect(lines).toEqual([
      'Main warehouse',
      'Hex bolt M8Quantity 1,250',
      'Washer M8Quantity 8',
      'SubtotalMain warehouseQuantity 1,258',
      'North yard',
      'Hex bolt M8Quantity 40',
      'SubtotalNorth yardQuantity 40',
      'TotalQuantity 1,298',
    ]);
    expectTableForPrintOnly();
    // A subtotal opens its whole group; the grand total and a group's line open nothing.
    fireEvent.click(screen.getByRole('button', { name: /Subtotal.*North yard/ }));
    expect(onDrill.mock.calls[0][0].groupKey).toEqual({ warehouse: 'North yard' });
    expect(screen.getByTestId('report-phone-total').querySelector('button')).toBeNull();
    expect(screen.getAllByTestId('report-phone-group')[0].querySelector('button')).toBeNull();
  });

  it('a matrix: the names stay in place, every cell keeps its drill, and an edge shadow says there is more', async () => {
    // The box is 324px wide and its cross-tab 700px.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(324);
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(700);
    const onDrill = vi.fn();
    const source = makeSource({
      stock: {
        fields: FIELDS,
        rows: [
          { item: 'Hex bolt M8', code: 'ITM-0001', warehouse: 'Main warehouse', quantity: 1250 },
          { item: 'Hex bolt M8', code: 'ITM-0001', warehouse: 'North yard', quantity: 40 },
        ],
        totals: [
          { dimensions: ['item', 'code'], rows: [{ item: 'Hex bolt M8', code: 'ITM-0001', quantity: 1290 }] },
          { dimensions: ['warehouse'], rows: [{ warehouse: 'Main warehouse', quantity: 1250 }, { warehouse: 'North yard', quantity: 40 }] },
          { dimensions: [], rows: [{ quantity: 1290 }] },
        ],
      },
    });
    const report = { name: 'r', type: 'matrix', dataset: 'stock', rows: ['item', 'code'], columns: ['warehouse'], values: ['quantity'] };
    render(<DatasetReportRenderer report={report as never} dataSource={source} onDrill={onDrill} />);

    const box = await screen.findByTestId('report-phone-matrix');
    const rows = Array.from(box.querySelectorAll('tr')).map((tr) => Array.from(tr.children).map((c) => c.textContent));
    expect(rows).toEqual([
      ['Item · Item code', 'Main warehouse', 'North yard', 'Total'],
      ['Hex bolt M8ITM-0001', '1,250', '40', '1,290'],
      ['Total', '1,250', '40', '1,290'],
    ]);
    for (const name of box.querySelectorAll('tr > :first-child')) {
      expect(name.className.split(' ')).toEqual(expect.arrayContaining(['sticky', 'start-0']));
    }
    expect(screen.getByTestId('horizontal-overflow-shadow')).toBeInTheDocument();
    expect(expectTableForPrintOnly()).toContainElement(screen.getByTestId('dataset-matrix'));

    const cells = Array.from(box.querySelectorAll('button'));
    expect(cells.map((c) => c.textContent)).toEqual(['1,250', '40']);
    fireEvent.click(cells[1]);
    expect(onDrill.mock.calls[0][0].groupKey).toEqual({ item: 'Hex bolt M8', code: 'ITM-0001', warehouse: 'North yard' });
    vi.restoreAllMocks();
  });

  it('from 768px up the table alone is drawn', async () => {
    setWindowWidth(768);
    const report = { name: 'r', type: 'tabular', dataset: 'stock', rows: ['item'], values: ['quantity'] };
    render(
      <DatasetReportRenderer
        report={report as never}
        dataSource={makeSource({ stock: [{ item: 'Hex bolt M8', quantity: 1 }] })}
      />,
    );
    await screen.findByRole('table');
    expect(screen.queryByTestId('report-phone-lines')).toBeNull();
    expect(screen.queryByTestId('report-print-table')).toBeNull();
  });
});

/**
 * objectstack#42555: what a report says when it has nothing to draw. A Chinese
 * console read "The dataset returned no rows for this report’s scope." and its
 * users took the English sentence for a failure.
 */
describe('a report with nothing to draw speaks the reader’s language (objectstack#42555)', () => {
  const summary = { name: 'r', type: 'summary', dataset: 'task_metrics', rows: ['status'], values: ['task_count'] };
  const matrix = { name: 'm', type: 'matrix', dataset: 'task_metrics', rows: ['status'], columns: ['priority'], values: ['task_count'] };
  const joined = {
    name: 'j',
    type: 'joined',
    blocks: [
      { ...summary, name: 'open_tasks', label: '未完成任务' },
      { ...matrix, name: 'late_tasks', label: '逾期任务' },
    ],
  };

  function draw(report: unknown, dataSource: unknown = makeSource({ task_metrics: [] }), language = 'zh') {
    return render(
      <I18nProvider config={{ defaultLanguage: language, detectBrowserLanguage: false }} persistLanguage={false}>
        <DatasetReportRenderer report={report as never} dataSource={dataSource as never} />
      </I18nProvider>,
    );
  }

  it.each([
    ['summary', summary, 1],
    ['matrix', matrix, 1],
    ['joined, once under each block', joined, 2],
  ] as const)('no rows: %s', async (_name, report, times) => {
    const { container } = draw(report);
    await waitFor(() => expect(screen.getAllByText('暂无数据')).toHaveLength(times));
    expect(container.textContent).not.toMatch(/[A-Za-z]{2,}/);
  });

  it('no rows, in English: plain words, no "dataset" and no "scope"', async () => {
    const { container } = draw(summary, undefined, 'en');
    await screen.findByText('No data');
    expect(container.textContent?.trim()).toBe('No data');
  });

  it.each([
    ['summary', summary],
    ['matrix', matrix],
  ] as const)('while the rows are read: %s', (_name, report) => {
    const { container } = draw(report, { queryDataset: () => new Promise(() => {}) });
    expect(container.textContent?.trim()).toBe('加载中…');
  });

  it('while the chart is read, and when its type cannot be drawn', async () => {
    const pending = { queryDataset: () => new Promise(() => {}) };
    const first = draw({ ...summary, chart: { type: 'bar', xAxis: 'status', yAxis: 'task_count' } }, pending);
    expect(first.container.textContent).toContain('图表加载中…');
    expect(first.container.textContent).not.toMatch(/[A-Za-z]{2,}/);
    cleanup();

    draw({ ...summary, chart: { type: 'sunburst', xAxis: 'status', yAxis: 'task_count' } });
    await waitFor(() =>
      expect(screen.getByTestId('dataset-report-chart-unsupported').textContent).toBe(
        '无法绘制“sunburst”类型的图表，数据请看报表里的表格。',
      ),
    );
  });

  it.each([
    ['summary', summary],
    ['matrix', matrix],
  ] as const)('no measure chosen: %s', (_name, report) => {
    const { container } = draw({ ...report, values: [] });
    expect(container.textContent).toBe('这张报表还没有指标，请至少选择一个指标。');
  });

  it('a data source that cannot run reports', async () => {
    draw(summary, {});
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('这个数据来源不支持报表。'));
  });
});
