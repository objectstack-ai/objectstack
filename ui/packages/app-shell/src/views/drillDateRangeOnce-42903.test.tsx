/**
 * objectstack-ai/objectstack#42903 — a dashboard drill lists its date range
 * once, in the display zone, over exactly the records the number counted.
 *
 * The real `DatasetWidget` and the real standard list. The data source plays
 * the server: `queryDataset` counts the window it is sent and answers the
 * `[gte, lt)` it counted by in `drillRanges` (service-analytics'
 * `drill-window.ts`: a bare day on a date-time column is midnight UTC), and
 * `find` applies whatever filter the drill's list sends.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry, setDisplayTimeZone } from '@object-ui/core';
import { DrillNavigationProvider, SchemaRendererProvider } from '@object-ui/react';
import { DatasetWidget } from '@object-ui/plugin-dashboard';
import '@object-ui/plugin-list';

const DEFINITION = {
  name: 'deal_42903',
  label: 'Deal',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    stage: { type: 'text', label: 'Stage' },
    close_date: { type: 'date', label: 'Close date' },
    due_date: { type: 'date', label: 'Due date' },
    created_at: { type: 'datetime', label: 'Created' },
  },
};

type Deal = Record<string, string>;
/** Rows on both sides of each edge of October to December 2026. */
const DEALS: Deal[] = [
  { id: 'd1', name: 'Before', stage: 'won', close_date: '2026-09-30', due_date: '2026-10-05', created_at: '2026-09-30T23:59:59.000Z' },
  { id: 'd2', name: 'First', stage: 'won', close_date: '2026-10-01', due_date: '2026-10-05', created_at: '2026-10-01T00:00:00.000Z' },
  { id: 'd3', name: 'Middle', stage: 'open', close_date: '2026-11-15', due_date: '2026-11-20', created_at: '2026-11-15T08:00:00.000Z' },
  { id: 'd4', name: 'Last', stage: 'won', close_date: '2026-12-31', due_date: '2027-01-05', created_at: '2026-12-31T23:59:59.000Z' },
  { id: 'd5', name: 'After', stage: 'won', close_date: '2027-01-01', due_date: '2027-01-05', created_at: '2027-01-01T00:00:00.000Z' },
];

const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
const inWindow = (row: Deal, field: string, [from, to]: [string, string]) => row[field] >= from && row[field] < nextDay(to);

/** The filter the drill's list reads by: its AST, the platform's whole-day `<=` included. */
function matches(node: any, row: Deal): boolean {
  if (node == null || (Array.isArray(node) && node.length === 0)) return true;
  if (!Array.isArray(node)) throw new Error(`unread filter: ${JSON.stringify(node)}`);
  if (node[0] === 'and') return node.slice(1).every((n: unknown) => matches(n, row));
  if (Array.isArray(node[0])) return node.every((n: unknown) => matches(n, row));
  const [field, op, value] = node as [string, string, string];
  const have = row[field];
  if (op === '=' || op === 'equals') return have === value;
  if (op === '>=') return have >= value;
  if (op === '<' || op === 'before') return have < value;
  if (op === '<=') return /^\d{4}-\d{2}-\d{2}$/.test(value) ? have < nextDay(value) : have <= value;
  throw new Error(`unread operator: ${JSON.stringify(node)}`);
}

let lastRead: Deal[] = [];
const conditionsOf = (filter: Record<string, any>): Array<[string, any]> =>
  Object.entries(filter ?? {}).flatMap(([k, v]) => (k === '$and' ? v.flatMap(conditionsOf) : [[k, v] as [string, any]]));

const server = (stageRows: string[] | null) => ({
  queryDataset: vi.fn(async (_name: string, selection: any) => {
    const windows: Array<{ dimension: string; dateRange: [string, string] }> = selection.timeDimensions ?? [];
    const counted = DEALS.filter((row) =>
      windows.every((w) => inWindow(row, w.dimension, w.dateRange))
      && conditionsOf(selection.runtimeFilter).every(([f, c]) =>
        typeof c === 'string' ? row[f] === c : inWindow(row, f, [c.$gte, c.$lte])));
    const ranges = Object.fromEntries(windows.map((w) => {
      const instant = w.dimension === 'created_at' ? 'T00:00:00.000Z' : '';
      return [w.dimension, { field: w.dimension, gte: `${w.dateRange[0]}${instant}`, lt: `${nextDay(w.dateRange[1])}${instant}` }];
    }));
    const rows = stageRows
      ? stageRows.map((stage) => ({ stage, n: counted.filter((r) => r.stage === stage).length }))
      : [{ n: counted.length, n__compare: 1 }];
    return {
      object: 'deal_42903',
      rows,
      fields: [{ name: 'stage', type: 'string', label: 'Stage' }, { name: 'n', type: 'number', label: 'Deals' }],
      drillScopes: { n: {} },
      ...(stageRows ? { dimensionFields: { stage: 'stage' }, drillRawRows: stageRows.map((stage) => ({ stage })) } : {}),
      ...(windows.length ? { drillRanges: rows.map(() => ranges) } : {}),
    };
  }),
  find: vi.fn(async (_object: string, params: any = {}) => {
    lastRead = DEALS.filter((row) => matches(params.$filter, row));
    return { data: lastRead, total: lastRead.length };
  }),
  getObjectSchema: vi.fn(async () => structuredClone(DEFINITION)),
});

const Q4 = { $gte: '2026-10-01', $lte: '2026-12-31' };

let chartProps: any = null;
beforeEach(() => {
  setDisplayTimeZone('Asia/Shanghai');
  ComponentRegistry.register('chart', ((props: any) => { chartProps = props; return null; }) as never);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: structuredClone(DEFINITION) }) })));
});
afterEach(() => {
  cleanup();
  chartProps = null;
  lastRead = [];
  setDisplayTimeZone(undefined);
  vi.unstubAllGlobals();
});

function mount(widget: Record<string, unknown>, stageRows: string[] | null = null) {
  const ds = server(stageRows);
  const openRecordList = vi.fn();
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <DrillNavigationProvider value={{ openRecord: vi.fn(), openRecordList }}>
        <DatasetWidget widget={{ dataset: 'deals', values: ['n'], compareTo: { kind: 'previousPeriod' }, ...widget } as any} dataSource={ds as any} />
      </DrillNavigationProvider>
    </SchemaRendererProvider>,
  );
  return { ds, openRecordList };
}

/** The drilled list's chips, as the reader sees them. */
async function chips(): Promise<string[]> {
  const dialog = await screen.findByTestId('drill-down-dialog');
  await within(dialog).findAllByTestId(/^filter-chip-(?!remove)/);
  await waitFor(() => expect(lastRead.length).toBeGreaterThan(0));
  return within(dialog).getAllByTestId(/^filter-chip-(?!remove)/).map((c) => c.textContent?.trim() ?? '');
}

describe('a dashboard drill lists its date range once (#42903)', () => {
  it('a KPI on a date column: one lower and one upper bound, over the rows it counted', async () => {
    mount({ type: 'metric', filter: { stage: 'won', close_date: Q4 } });
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('2');
    fireEvent.click(tile);
    expect(await chips()).toEqual(['PROBE']);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd4']);
  });

  it('a KPI on a date-time column: the instants it counted by, in the display zone', async () => {
    mount({ type: 'metric', filter: { created_at: Q4 } });
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('3');
    fireEvent.click(tile);
    expect(await chips()).toEqual(['PROBE']);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd3', 'd4']);
  });
});
