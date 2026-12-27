/**
 * objectstack-ai/objectstack#45832 — the list behind a dashboard number holds
 * exactly the records the number counts, when the widget's filter says "has
 * no value" as `null`: alone, inside `$and`, or as one branch of an `$or`.
 *
 * The real dashboard and the real standard list. The data source plays the
 * server: both `queryDataset` and `find` select with one matcher, which reads
 * a `null` compared for equality as "has no value", as the server does.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import React from 'react';
import {
  ComponentRegistry,
  ValueDataSource,
  chartRowBucketId,
  composeDrillFilter,
  convertFiltersToAST,
  mergeFilterNodes,
} from '@object-ui/core';
import { DrillNavigationProvider, SchemaRendererProvider } from '@object-ui/react';
import { DashboardRenderer, ObjectPivotTable } from '@object-ui/plugin-dashboard';
import '@object-ui/plugin-list';
import { parseUrlFilterTriples } from './drillUrlFilters';
import { drillRecordListFilter, recordListPath } from './useOpenRecordList';

const DEFINITION = {
  name: 'meter_45832',
  label: 'Meter',
  nameField: 'name',
  fields: {
    name: { type: 'text', label: 'Name' },
    kind: { type: 'text', label: 'Kind' },
    active: { type: 'boolean', label: 'Active' },
    read_on: { type: 'date', label: 'Read on' },
  },
};

/** Today is 2026-12-26, so `{30_days_ago}` is 2026-11-26. */
const METERS = [
  { id: 'm1', name: 'Never read', kind: 'water', active: true, read_on: null },
  { id: 'm2', name: 'Read long ago', kind: 'power', active: true, read_on: '2026-10-01' },
  { id: 'm3', name: 'Read lately', kind: 'water', active: true, read_on: '2026-12-20' },
  { id: 'm4', name: 'Read today', kind: 'power', active: true, read_on: '2026-12-26' },
  { id: 'm5', name: 'Off, never read', kind: 'water', active: false, read_on: null },
];

const select = async (filter: unknown) => {
  const answer = await new ValueDataSource({ items: METERS as never }).find('meter_45832', (filter ? { $filter: filter } : {}) as never);
  return answer.data as unknown as typeof METERS;
};

let read: string[] | null = null;
const server = () => ({
  queryDataset: vi.fn(async (_name: string, selection: any) => {
    const counted = await select(selection.runtimeFilter);
    const kinds = selection.dimensions?.length ? [...new Set(counted.map((r) => r.kind))] : null;
    return {
      object: 'meter_45832',
      rows: kinds ? kinds.map((kind) => ({ kind, n: counted.filter((r) => r.kind === kind).length })) : [{ n: counted.length }],
      fields: [{ name: 'kind', type: 'string', label: 'Kind' }, { name: 'n', type: 'number', label: 'Meters' }],
      drillScopes: { n: {} },
      ...(kinds ? { dimensionFields: { kind: 'kind' }, drillRawRows: kinds.map((kind) => ({ kind })) } : {}),
    };
  }),
  // The ObjectStack adapter lowers an object filter before it sends it.
  find: vi.fn(async (_object: string, params: any = {}) => {
    const filter = params.$filter;
    const data = await select(filter && !Array.isArray(filter) ? convertFiltersToAST(filter) : filter);
    read = data.map((r) => r.id);
    return { data, total: data.length };
  }),
  getObjectSchema: vi.fn(async () => structuredClone(DEFINITION)),
});

let chartProps: any = null;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-26T04:00:00Z'), toFake: ['Date'] });
  ComponentRegistry.register('chart', ((props: any) => { chartProps = props; return null; }) as never);
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: structuredClone(DEFINITION) }) })));
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
  chartProps = null;
  read = null;
  vi.unstubAllGlobals();
});

function mount(widget: Record<string, unknown>) {
  const ds = server();
  const schema = {
    type: 'dashboard',
    name: 'maintenance',
    widgets: [{ id: 'w1', title: 'Due for a reading', dataset: 'meters', values: ['n'], layout: { x: 0, y: 0, w: 4, h: 4 }, ...widget }],
  };
  render(
    <SchemaRendererProvider dataSource={ds as any}>
      <DrillNavigationProvider value={{ openRecord: vi.fn() }}>
        <DashboardRenderer schema={schema as any} dataSource={ds as any} />
      </DrillNavigationProvider>
    </SchemaRendererProvider>,
  );
}

/** The records the opened list drew. */
async function listed(): Promise<string[]> {
  const dialog = await screen.findByTestId('drill-down-dialog');
  await waitFor(() => expect(read).not.toBeNull());
  await within(dialog).findByText(METERS.find((m) => m.id === read![0])!.name);
  return read!;
}

const DUE = { $or: [{ read_on: null }, { read_on: { $lte: '{30_days_ago}' } }] };

const FILTERS: Array<[string, Record<string, unknown>, string[]]> = [
  ['one branch of an $or', { active: true, ...DUE }, ['m1', 'm2']],
  ['one branch of an $or, as { $eq: null }', { active: true, $or: [{ read_on: { $eq: null } }, { read_on: { $lte: '{30_days_ago}' } }] }, ['m1', 'm2']],
  ['alone', { active: true, read_on: null }, ['m1']],
  ['a member of $and', { $and: [{ active: true }, { read_on: null }] }, ['m1']],
  ['an $or inside $and', { $and: [{ active: true }, DUE] }, ['m1', 'm2']],
];

describe('a dashboard number and its list, over a condition that says "has no value" (#45832)', () => {
  it.each(FILTERS)('a KPI: null %s', async (_label, filter, ids) => {
    mount({ type: 'metric', filter });
    const tile = await screen.findByTestId('dataset-metric-drill');
    expect(tile).toHaveTextContent(String(ids.length));
    fireEvent.click(tile);
    expect(await listed()).toEqual(ids);
  });

  it('a table row', async () => {
    mount({ type: 'table', dimensions: ['kind'], filter: { active: true, ...DUE } });
    const row = (await screen.findAllByTestId('dataset-drill-row'))[0];
    expect(row).toHaveTextContent(/water\s*1/);
    fireEvent.click(row);
    expect(await listed()).toEqual(['m1']);
  });

  it('a chart mark', async () => {
    mount({ type: 'bar', dimensions: ['kind'], filter: { active: true, ...DUE } });
    await waitFor(() => expect(chartProps?.schema?.data?.length).toBe(2));
    const row = chartProps.schema.data[1];
    expect(row).toMatchObject({ kind: 'power', n: 1 });
    chartProps.onSegmentClick({ category: String(row.kind), categoryId: chartRowBucketId(row) });
    expect(await listed()).toEqual(['m2']);
  });

  it('a pivot block counts the rows its cell lists', async () => {
    const ds = server();
    render(
      <SchemaRendererProvider dataSource={ds as any}>
        <DrillNavigationProvider value={{ openRecord: vi.fn() }}>
          <ObjectPivotTable
            schema={{ type: 'object-pivot', objectName: 'meter_45832', rowField: 'kind', columnField: 'active', valueField: 'id', aggregation: 'count', filter: { active: true, ...DUE }, drillDown: { enabled: true, target: 'dialog' } } as any}
            dataSource={ds as any}
          />
        </DrillNavigationProvider>
      </SchemaRendererProvider>,
    );
    const [cell] = await screen.findAllByRole('button', { name: /water/i });
    expect(read).toEqual(['m1', 'm2']);
    read = null;
    fireEvent.click(cell);
    expect(await listed()).toEqual(['m1']);
  });
});

/** The records the list page reads out of the address 「Open in list」 writes, or `null` when it is not offered. */
async function openedInList(filter: Record<string, unknown>): Promise<string[] | null> {
  const written = drillRecordListFilter('meter_45832', composeDrillFilter(filter, {}), {}, () => true);
  if (!written) return null;
  const search = recordListPath('app', 'meter_45832', written).split('?')[1] ?? '';
  return (await select(mergeFilterNodes(...parseUrlFilterTriples(new URLSearchParams(search))))).map((r) => r.id);
}

describe('「Open in list」 of the same number (#45832)', () => {
  it('lists the counted records where the address can say the condition', async () => {
    expect(await openedInList({ kind: 'water', read_on: null })).toEqual(['m1', 'm5']);
  });

  it('is not offered for an $or, which the address cannot say; never a wider list', async () => {
    expect(await openedInList({ kind: 'water', ...DUE })).toBeNull();
  });
});
