/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The report page's export control reads `ReportSchema.exportOptions`
 * (objectstack-ai/objectstack#25873, ruling 6408567749 letter B).
 *
 * - the download is the table AS DRAWN: its header row, its rows and the
 *   server total, compared cell by cell against the rendered table;
 * - `formats` picks what is offered (absent = csv + xlsx, `[]` = no control);
 * - the control is gated on `export` in the viewer's effective API operations
 *   on the dataset's base object, the list toolbar's predicate; an absent
 *   operation set (no provider) keeps it;
 * - `includeHeaders: false` drops the header row, `fileNamePrefix` names the file;
 * - the XLSX carries measure cells as numbers;
 * - a matrix exports its cross-tab, totals column and row included.
 */

import '@testing-library/jest-dom/vitest';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
// Imported at module scope so the control's lazy `import('exceljs')` resolves
// at once and the parse-back below reads the same module.
import ExcelJS from 'exceljs';
import { I18nProvider } from '@object-ui/i18n';
import { MePermissionsProvider, type MePermissionsResponse, type MePermissionsAuthenticatedResponse } from '@object-ui/permissions';
import { ReportSchema } from '@objectstack/spec/ui';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

const OBJECT = 'crm_opportunity';

// A result that names its `object` makes the dimension-label hook read
// `/api/v1/meta/object/NAME` through the global `fetch` (no host `apiFetch`
// here). Answered by ONE module-scope double that stays up for the whole file
// (the network-escape guard's prescription), declaring no option fields, so
// the rows are drawn exactly as the server sent them. Any other URL is refused.
const META_OBJECT_ROUTE = /^\/api\/v1\/meta\/object\/(.+)$/;
const strayUrls: string[] = [];
vi.stubGlobal(
  'fetch',
  vi.fn(async (input: unknown) => {
    const url = String(input && typeof input === 'object' && 'url' in input ? (input as { url: unknown }).url : input);
    const m = META_OBJECT_ROUTE.exec(url);
    if (!m) {
      strayUrls.push(url);
      return { ok: false, status: 404, json: async () => ({}) };
    }
    return { ok: true, status: 200, json: async () => ({ item: { name: decodeURIComponent(m[1]), fields: {} } }) };
  }),
);

function makeSource(result: Record<string, unknown>) {
  return { queryDataset: vi.fn(async () => result) };
}

const SUMMARY_RESULT = {
  rows: [
    { stage: 'Prospecting', amount: 1200, n: 3 },
    { stage: 'Closed, Won', amount: 5000.5, n: 2 },
    { stage: '=HYPERLINK("x")', amount: -40, n: 1 },
  ],
  fields: [
    { name: 'stage', type: 'string', label: 'Stage' },
    { name: 'amount', type: 'number', label: 'Amount' },
    { name: 'n', type: 'number', label: 'Deals' },
  ],
  object: OBJECT,
  totals: [{ dimensions: [], rows: [{ amount: 6160.5, n: 6 }] }],
};

const SUMMARY = {
  name: 'pipeline_by_stage',
  label: 'Pipeline by Stage',
  type: 'summary',
  dataset: 'opportunity_metrics',
  rows: ['stage'],
  values: ['amount', 'n'],
};

type Captured = { blob: Blob; fileName: string };
let downloads: Captured[] = [];

beforeEach(() => {
  downloads = [];
  let lastBlob: Blob | null = null;
  (URL as unknown as { createObjectURL: (b: Blob) => string }).createObjectURL = vi.fn((b: Blob) => {
    lastBlob = b;
    return 'blob:report-export';
  });
  (URL as unknown as { revokeObjectURL: (u: string) => void }).revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ blob: lastBlob!, fileName: this.download });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  expect(strayUrls).toEqual([]);
});

function permissions(apiOperations?: string[]): MePermissionsAuthenticatedResponse {
  return {
    authenticated: true,
    userId: 'usr_1',
    tenantId: null,
    hasAnyQueue: false,
    objectsUsingQueues: [],
    positions: [],
    permissionSets: [],
    objects: { [OBJECT]: { allowRead: true, ...(apiOperations ? { apiOperations } : {}) } },
    fields: {},
  };
}

function renderReport(report: Record<string, unknown>, opts: { result?: Record<string, unknown>; perms?: MePermissionsResponse } = {}) {
  const tree = <DatasetReportRenderer report={report as never} dataSource={makeSource(opts.result ?? SUMMARY_RESULT)} />;
  return render(
    <I18nProvider>{opts.perms ? <MePermissionsProvider initialPermissions={opts.perms}>{tree}</MePermissionsProvider> : tree}</I18nProvider>,
  );
}

async function openMenu() {
  fireEvent.click(await screen.findByRole('button', { name: 'Export' }));
}

/** The rendered table, one array of cell texts per row (header first). */
function drawnTable(): string[][] {
  const table = screen.getByRole('table');
  return Array.from(table.querySelectorAll('tr')).map((tr) =>
    Array.from(tr.querySelectorAll('th,td')).flatMap((c) => {
      const span = Number((c as HTMLTableCellElement).colSpan || 1);
      return [c.textContent ?? '', ...Array.from({ length: span - 1 }, () => '')];
    }),
  );
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\r' && text[i + 1] === '\n') { row.push(field); rows.push(row); row = []; field = ''; i++; }
    else field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows;
}

async function blobText(blob: Blob): Promise<string> {
  const text = await blob.text();
  return text.replace(/^\uFEFF/, '');
}

describe('report export control (exportOptions, #25873)', () => {
  it('a phone, which draws lines in place of the table, exports the same rows (objectstack#44687)', async () => {
    const realWidth = window.innerWidth;
    const setWindowWidth = (value: number) =>
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value });
    setWindowWidth(390);
    try {
      renderReport(SUMMARY);
      await screen.findByTestId('report-phone-lines');
      await openMenu();
      fireEvent.click(await screen.findByTestId('report-export-csv'));
      await waitFor(() => expect(downloads).toHaveLength(1));
      const csv = parseCsv(await blobText(downloads[0].blob));
      expect(csv[0]).toEqual(['Stage', 'Amount', 'Deals']);
      expect(csv.map((row) => row[2])).toEqual(['Deals', '3', '2', '1', '6']);
    } finally {
      setWindowWidth(realWidth);
    }
  });

  it('CSV of a summary report is the header row, the drawn rows and the server total', async () => {
    renderReport(SUMMARY);
    await screen.findByTestId('dataset-report-total-row');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));

    const csv = parseCsv(await blobText(downloads[0].blob));
    const drawn = drawnTable();
    expect(drawn[0]).toEqual(['Stage', 'Amount', 'Deals']);
    expect(csv).toHaveLength(drawn.length);
    // Cell for cell, except the data cell that opens with a formula character,
    // which carries the tab guard.
    csv.forEach((row, r) =>
      row.forEach((cell, c) => expect(cell).toBe(drawn[r][c].startsWith('=') ? `\t${drawn[r][c]}` : drawn[r][c])),
    );
    expect(csv[csv.length - 1][0]).toBe('Total');
    // A drawn negative measure keeps its minus: only data cells are guarded.
    expect(csv[3][1].startsWith('\t')).toBe(false);
    expect(downloads[0].fileName).toMatch(/^Pipeline by Stage-\d{8}-\d{6}\.csv$/);
    expect(downloads[0].blob.type).toContain('text/csv');
  });

  it('a total that cannot be added up says why in the file, which has no hint to hover (objectstack#39768)', async () => {
    renderReport(SUMMARY, {
      result: { ...SUMMARY_RESULT, totals: [{ dimensions: [], rows: [{ amount: null, n: 6 }], notAdded: { amount: 'currency' } }] },
    });
    await screen.findByTestId('dataset-report-total-row');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const csv = parseCsv(await blobText(downloads[0].blob));
    expect(csv.at(-1)).toEqual(['Total', '— (Not added up: different currencies)', '6']);
  });

  it('CSV of a two-level summary is the drawn grouped table: headers, inner rows, subtotals, total', async () => {
    // objectstack-ai/objectstack#27975 — the export writes the grouped face cell for cell.
    renderReport(
      { ...SUMMARY, rows: ['owner', 'stage'], values: ['amount'] },
      {
        result: {
          rows: [
            { owner: 'Amy Chen', stage: 'Prospecting', amount: 1200 },
            { owner: 'Amy Chen', stage: 'Proposal', amount: 300 },
            { owner: 'Zoe Admin', stage: 'Proposal', amount: 50 },
          ],
          object: OBJECT,
          totals: [
            { dimensions: ['owner'], rows: [{ owner: 'Amy Chen', amount: 1500 }, { owner: 'Zoe Admin', amount: 50 }] },
            { dimensions: [], rows: [{ amount: 1550 }] },
          ],
        },
      },
    );
    await screen.findByTestId('dataset-report-total-row');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));

    const csv = parseCsv(await blobText(downloads[0].blob));
    expect(csv).toEqual(drawnTable());
    expect(csv.map((row) => row[0])).toEqual(['owner', 'Amy Chen', '', '', 'Subtotal', 'Zoe Admin', '', 'Subtotal', 'Total']);
  });

  it('CSV of a two-level summary with `hideSubtotals` is one line for each combination, and the total', async () => {
    // objectstack-ai/objectstack#46774.
    renderReport(
      { ...SUMMARY, rows: ['owner', 'stage'], values: ['amount'], hideSubtotals: true },
      {
        result: {
          rows: [
            { owner: 'Amy Chen', stage: 'Prospecting', amount: 1200 },
            { owner: 'Amy Chen', stage: 'Proposal', amount: 300 },
          ],
          object: OBJECT,
          totals: [{ dimensions: [], rows: [{ amount: 1500 }] }],
        },
      },
    );
    await screen.findByTestId('dataset-report-total-row');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));

    const csv = parseCsv(await blobText(downloads[0].blob));
    expect(csv).toEqual(drawnTable());
    expect(csv.map((row) => row.slice(0, 2))).toEqual([
      ['owner', 'stage'], ['Amy Chen', 'Prospecting'], ['Amy Chen', 'Proposal'], ['Total', ''],
    ]);
  });

  it('absent formats offers both CSV and XLSX', async () => {
    renderReport(SUMMARY);
    await openMenu();
    expect(await screen.findByTestId('report-export-csv')).toBeInTheDocument();
    expect(screen.getByTestId('report-export-xlsx')).toBeInTheDocument();
  });

  it("formats: ['csv'] offers only CSV", async () => {
    renderReport({ ...SUMMARY, exportOptions: { formats: ['csv'] } });
    await openMenu();
    expect(await screen.findByTestId('report-export-csv')).toBeInTheDocument();
    expect(screen.queryByTestId('report-export-xlsx')).not.toBeInTheDocument();
  });

  it('formats: [] draws no control', async () => {
    renderReport({ ...SUMMARY, exportOptions: { formats: [] } });
    await screen.findByTestId('dataset-report-total-row');
    expect(screen.queryByTestId('report-export')).not.toBeInTheDocument();
  });

  it("a viewer whose apiOperations on the base object exclude 'export' sees no control", async () => {
    renderReport(SUMMARY, { perms: permissions(['find', 'get']) });
    await screen.findByTestId('dataset-report-total-row');
    expect(screen.queryByTestId('report-export')).not.toBeInTheDocument();
  });

  it("CONTROL: the same provider with 'export' in apiOperations shows it", async () => {
    renderReport(SUMMARY, { perms: permissions(['find', 'get', 'export']) });
    expect(await screen.findByTestId('report-export')).toBeInTheDocument();
  });

  it('CONTROL: with no permissions provider the control is shown', async () => {
    renderReport(SUMMARY);
    expect(await screen.findByTestId('report-export')).toBeInTheDocument();
  });

  it('includeHeaders: false drops the header row; fileNamePrefix names the file', async () => {
    renderReport({ ...SUMMARY, exportOptions: { includeHeaders: false, fileNamePrefix: 'pipeline' } });
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const csv = parseCsv(await blobText(downloads[0].blob));
    expect(csv[0][0]).toBe('Prospecting');
    expect(csv).toHaveLength(4);
    expect(downloads[0].fileName).toMatch(/^pipeline-\d{8}-\d{6}\.csv$/);
  });

  it('the declared default of `includeHeaders` is what the download does without the key (objectstack#45858)', async () => {
    const hasHeaderRow = async (exportOptions: Record<string, unknown>) => {
      const before = downloads.length;
      renderReport({ ...SUMMARY, exportOptions });
      await openMenu();
      fireEvent.click(await screen.findByTestId('report-export-csv'));
      await waitFor(() => expect(downloads).toHaveLength(before + 1));
      cleanup();
      return parseCsv(await blobText(downloads[before].blob))[0][0] !== 'Prospecting';
    };
    const without = await hasHeaderRow({});
    expect(ReportSchema.shape.exportOptions.unwrap().shape.includeHeaders.meta()?.default).toBe(without);
    expect(await hasHeaderRow({ includeHeaders: !without })).toBe(!without);
  });

  it('XLSX carries the header, the drawn dimension text and the measures as numbers', async () => {
    renderReport(SUMMARY);
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-xlsx'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].fileName).toMatch(/\.xlsx$/);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await downloads[0].blob.arrayBuffer());
    const ws = wb.worksheets[0];
    expect(ws.name).toBe('Pipeline by Stage');
    expect(ws.getRow(1).values).toEqual([undefined, 'Stage', 'Amount', 'Deals']);
    expect(ws.getRow(3).values).toEqual([undefined, 'Closed, Won', 5000.5, 2]);
    expect(ws.getRow(5).values).toEqual([undefined, 'Total', 6160.5, 6]);
  });

  it('a matrix exports its cross-tab with the totals column and row', async () => {
    const result = {
      rows: [
        { stage: 'A', quarter: 'Q1', amount: 1 },
        { stage: 'A', quarter: 'Q2', amount: 2 },
        { stage: 'B', quarter: 'Q1', amount: 3 },
      ],
      fields: [
        { name: 'stage', type: 'string', label: 'Stage' },
        { name: 'quarter', type: 'string', label: 'Quarter' },
        { name: 'amount', type: 'number', label: 'Amount' },
      ],
      object: OBJECT,
      totals: [
        { dimensions: ['stage'], rows: [{ stage: 'A', amount: 3 }, { stage: 'B', amount: 3 }] },
        { dimensions: ['quarter'], rows: [{ quarter: 'Q1', amount: 4 }, { quarter: 'Q2', amount: 2 }] },
        { dimensions: [], rows: [{ amount: 6 }] },
      ],
    };
    renderReport(
      { name: 'by_stage_quarter', type: 'matrix', dataset: 'opportunity_metrics', rows: ['stage'], columns: ['quarter'], values: ['amount'] },
      { result },
    );
    const matrix = await screen.findByTestId('dataset-matrix');
    await within(matrix).findByTestId('matrix-total-row');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const csv = parseCsv(await blobText(downloads[0].blob));
    expect(csv).toEqual(drawnTable());
    expect(csv[0][csv[0].length - 1]).toBe('Total');
    expect(downloads[0].fileName).toMatch(/^by_stage_quarter-/);
  });

  it('a matrix across-axis value opening with a formula character is guarded in the CSV header', async () => {
    const result = {
      rows: [
        { stage: 'A', quarter: '=HYPERLINK("x")', amount: 1 },
        { stage: 'A', quarter: 'Q2', amount: 2 },
      ],
      fields: [
        { name: 'stage', type: 'string', label: 'Stage' },
        { name: 'quarter', type: 'string', label: 'Quarter' },
        { name: 'amount', type: 'number', label: 'Amount' },
      ],
      object: OBJECT,
    };
    renderReport(
      { name: 'by_stage_quarter', type: 'matrix', dataset: 'opportunity_metrics', rows: ['stage'], columns: ['quarter'], values: ['amount'] },
      { result },
    );
    await screen.findByTestId('dataset-matrix');
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    const header = parseCsv(await blobText(downloads[0].blob))[0];
    expect(drawnTable()[0]).toContain('=HYPERLINK("x")');
    expect(header).toContain('\t=HYPERLINK("x")');
    expect(header).not.toContain('=HYPERLINK("x")');
    // Authored labels pass through unchanged.
    expect(header[0]).toBe('Stage');
  });

  it('a joined report draws no export control', async () => {
    renderReport({
      name: 'joined_one',
      type: 'joined',
      blocks: [{ name: 'b1', type: 'summary', dataset: 'opportunity_metrics', rows: ['stage'], values: ['amount'] }],
    });
    await screen.findByTestId('dataset-report-total-row');
    expect(screen.queryByTestId('report-export')).not.toBeInTheDocument();
  });
});

describe('a measure with decimals in brackets (objectstack#44681)', () => {
  const STOCK = { ...SUMMARY, name: 'stock_on_date', label: 'Stock on Date', rows: ['item'], values: ['qty'] };
  const STOCK_RESULT = {
    rows: [{ item: 'Bolt', qty: 12 }, { item: 'Cable', qty: 10.785 }, { item: 'Nut', qty: 1234.5 }],
    fields: [
      { name: 'item', type: 'string', label: 'Item' },
      { name: 'qty', type: 'number', label: 'Quantity', format: '0,0.[00000]' },
    ],
    object: OBJECT,
    totals: [{ dimensions: [], rows: [{ qty: 1257.285 }] }],
  };

  it('reads the same on the screen, in the total and in the CSV', async () => {
    renderReport(STOCK, { result: STOCK_RESULT });
    await screen.findByTestId('dataset-report-total-row');
    expect(drawnTable().map((row) => row[1])).toEqual(['Quantity', '12', '10.785', '1,234.5', '1,257.285']);
    await openMenu();
    fireEvent.click(await screen.findByTestId('report-export-csv'));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(parseCsv(await blobText(downloads[0].blob))).toEqual(drawnTable());
  });
});
