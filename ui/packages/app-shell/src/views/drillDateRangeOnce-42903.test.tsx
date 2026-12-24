/**
 * objectstack-ai/objectstack#42903 — a dashboard drill lists its date range
 * once, in the display zone, over exactly the records the number counted.
 *
 * The real dashboard and the real standard list. The data source plays
 * the server: `queryDataset` counts the window it is sent and answers the
 * `[gte, lt)` it counted by in `drillRanges` (service-analytics'
 * `drill-window.ts`: a bare day on a date-time column is the organization's
 * day, ADR-0053 D-D1 items 11-14), and `find` applies whatever filter the
 * drill's list sends. The organization is in Asia/Shanghai, UTC+8 all year.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import { ComponentRegistry, chartRowBucketId, setDisplayTimeZone } from '@object-ui/core';
import { DrillNavigationProvider, SchemaRendererProvider } from '@object-ui/react';
import { DashboardRenderer } from '@object-ui/plugin-dashboard';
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
/** Rows on both sides of each edge of October to December 2026, `created_at` at Shanghai's midnight. */
const DEALS: Deal[] = [
  { id: 'd1', name: 'Before', stage: 'won', close_date: '2026-09-30', due_date: '2026-10-05', created_at: '2026-09-30T15:59:59.000Z' },
  { id: 'd2', name: 'First', stage: 'won', close_date: '2026-10-01', due_date: '2026-10-05', created_at: '2026-09-30T16:00:00.000Z' },
  { id: 'd3', name: 'Middle', stage: 'open', close_date: '2026-11-15', due_date: '2026-11-20', created_at: '2026-11-15T08:00:00.000Z' },
  { id: 'd4', name: 'Last', stage: 'won', close_date: '2026-12-31', due_date: '2027-01-05', created_at: '2026-12-31T15:59:59.000Z' },
  { id: 'd5', name: 'After', stage: 'won', close_date: '2027-01-01', due_date: '2027-01-05', created_at: '2026-12-31T16:00:00.000Z' },
];

const nextDay = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10);
/** Where the server cuts `field` for a bare `day`: the day itself, or its first instant in Shanghai. */
const startOf = (field: string, day: string) =>
  field === 'created_at' ? new Date(`${day}T00:00:00+08:00`).toISOString() : day;
const inWindow = (row: Deal, field: string, [from, to]: [string, string]) =>
  row[field] >= startOf(field, from) && row[field] < startOf(field, nextDay(to));

/** The filter the drill's list reads by: its AST, the platform's whole-day `<=` included. */
function matches(node: any, row: Deal): boolean {
  if (node == null || (Array.isArray(node) && node.length === 0)) return true;
  if (!Array.isArray(node)) throw new Error(`unread filter: ${JSON.stringify(node)}`);
  if (node[0] === 'and') return node.slice(1).every((n: unknown) => matches(n, row));
  if (Array.isArray(node[0])) return node.every((n: unknown) => matches(n, row));
  const [field, op, value] = node as [string, string, string];
  const have = row[field];
  if (op === '=' || op === 'equals') return have === value;
  const isDay = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const bound = isDay ? startOf(field, value) : value;
  if (op === '>=') return have >= bound;
  if (op === '<' || op === 'before') return have < bound;
  if (op === '<=') return isDay ? have < startOf(field, nextDay(value)) : have <= value;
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
    const ranges = Object.fromEntries(windows.map(({ dimension: field, dateRange: [from, to] }) =>
      [field, { field, gte: startOf(field, from), lt: startOf(field, nextDay(to)) }]));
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
  vi.useFakeTimers({ now: new Date('2026-12-22T04:00:00Z'), toFake: ['Date'] });
  setDisplayTimeZone('Asia/Shanghai');
  ComponentRegistry.register('chart', ((props: any) => { chartProps = props; return null; }) as never);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: structuredClone(DEFINITION) }) })));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  chartProps = null;
  lastRead = [];
  setDisplayTimeZone(undefined);
  vi.unstubAllGlobals();
});

function mount(
  widget: Record<string, unknown>,
  { stageRows = null, dateRange }: { stageRows?: string[] | null; dateRange?: { field: string; defaultRange: string } } = {},
) {
  const ds = server(stageRows);
  const openRecordList = vi.fn();
  const schema = {
    type: 'dashboard',
    name: 'sales',
    ...(dateRange ? { dateRange } : {}),
    widgets: [{
      id: 'w1', title: 'Deals won', dataset: 'deals', values: ['n'],
      compareTo: { kind: 'previousPeriod' }, layout: { x: 0, y: 0, w: 4, h: 4 }, ...widget,
    }],
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <DrillNavigationProvider value={{ openRecord: vi.fn(), openRecordList }}>
        <DashboardRenderer schema={schema as any} dataSource={ds as any} />
      </DrillNavigationProvider>
    </SchemaRendererProvider>,
  );
  return { ds, openRecordList };
}

const CHIP = /^filter-chip-/;
/** The drilled list's chips, as the reader sees them. */
async function chips(): Promise<string[]> {
  const dialog = await screen.findByTestId('drill-down-dialog');
  await within(dialog).findAllByTestId(CHIP);
  await waitFor(() => expect(lastRead.length).toBeGreaterThan(0));
  return within(dialog).getAllByTestId(CHIP)
    // A chip's own parts carry the same id prefix: the outer one is the chip.
    .filter((c) => !c.parentElement?.closest('[data-testid^="filter-chip-"]'))
    .map((c) => c.textContent?.trim() ?? '');
}

const CLOSE = ['Close date: ≥ Oct 1, 2026', 'Close date: before Jan 1, 2027'];
/** The query cuts a bare day at the organization's midnight, the zone the page shows. */
const CREATED = ['Created: ≥ Oct 1, 2026, 12:00 AM', 'Created: before Jan 1, 2027, 12:00 AM'];

describe('a dashboard drill lists its date range once (#42903)', () => {
  it('a KPI with its own window on a date column', async () => {
    mount({ type: 'metric', filter: { stage: 'won', close_date: Q4 } });
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('2');
    fireEvent.click(tile);
    expect(await chips()).toEqual(['Stage: equals won', ...CLOSE]);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd4']);
  });

  it("a KPI under the dashboard's range on a date-time column reads in the display zone", async () => {
    mount({ type: 'metric' }, { dateRange: { field: 'created_at', defaultRange: 'this_quarter' } });
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('3');
    fireEvent.click(tile);
    expect(await chips()).toEqual(CREATED);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd3', 'd4']);
  });

  it('a widget window and a dashboard range on different columns both stay', async () => {
    mount(
      { type: 'metric', compareTo: { kind: 'previousPeriod', dimension: 'close_date' }, filter: { due_date: { $gte: '2026-10-01', $lte: '2026-12-31' } } },
      { dateRange: { field: 'close_date', defaultRange: 'this_quarter' } },
    );
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('2');
    fireEvent.click(tile);
    expect((await chips()).filter((c) => c.startsWith('Close date'))).toEqual(CLOSE);
    expect((await chips()).filter((c) => c.startsWith('Due date'))).toHaveLength(2);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd3']);
  });

  it('two different windows on one column both stay, over their intersection', async () => {
    mount(
      { type: 'metric', filter: { close_date: { $gte: '2026-11-01', $lte: '2027-01-31' } } },
      { dateRange: { field: 'close_date', defaultRange: 'this_quarter' } },
    );
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent('2');
    fireEvent.click(tile);
    expect((await chips()).length).toBeGreaterThan(2);
    expect(lastRead.map((r) => r.id)).toEqual(['d3', 'd4']);
  });

  it.each(['table', 'pivot'])('a %s row', async (type) => {
    mount({ type, dimensions: ['stage'], filter: { close_date: Q4 } }, { stageRows: ['won', 'open'] });
    fireEvent.click((await screen.findAllByTestId('dataset-drill-row'))[0]);
    expect((await chips()).filter((c) => c.startsWith('Close date'))).toEqual(CLOSE);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd4']);
  });

  it('a chart mark', async () => {
    mount({ type: 'bar', dimensions: ['stage'], filter: { close_date: Q4 } }, { stageRows: ['won', 'open'] });
    await waitFor(() => expect(chartProps?.schema?.data?.length).toBe(2));
    const row = chartProps.schema.data[0];
    chartProps.onSegmentClick({ category: String(row.stage), categoryId: chartRowBucketId(row) });
    expect((await chips()).filter((c) => c.startsWith('Close date'))).toEqual(CLOSE);
    expect(lastRead.map((r) => r.id)).toEqual(['d2', 'd4']);
  });

  it('"open in list" hands the host the range once', async () => {
    const { openRecordList } = mount({ type: 'metric', filter: { close_date: Q4 } });
    fireEvent.click(await screen.findByTestId('dataset-metric-drill'));
    await chips();
    fireEvent.click(await screen.findByTestId('drill-open-in-list'));
    expect(openRecordList).toHaveBeenCalledWith('deal_42903', { close_date: { $gte: '2026-10-01', $lt: '2027-01-01' } });
  });
});
