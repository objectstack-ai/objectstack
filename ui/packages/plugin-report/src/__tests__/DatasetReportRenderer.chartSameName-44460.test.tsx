/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * Two customers named Acme (c1, c2) and Globex (c3), by stage (objectstack#44460).
 * The server groups by the stored id and answers the label, so c1 and c2 are rows
 * that read alike. A report chart draws a mark for each and a click opens the
 * records of the customer the mark was drawn from.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { ComponentRegistry, chartRowBucketId, type ChartSegmentClickEvent } from '@object-ui/core';
import { DatasetReportRenderer } from '../DatasetReportRenderer';

type Row = Record<string, unknown>;
type Series = { dataKey: string; label: string; color?: string };
type ChartProps = {
  schema: { data: Row[]; xAxisKey: string; series: Series[] };
  onChartClick: (ev: ChartSegmentClickEvent) => void;
};

let chart: ChartProps | null = null;
let options: Row[] | undefined;
beforeEach(() => {
  chart = null;
  options = undefined;
  ComponentRegistry.register('chart', (props: ChartProps) => {
    chart = props;
    return null;
  });
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ item: { name: 'deal', fields: options ? { stage: { type: 'select', options } } : {} } }),
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NAME: Record<string, string> = { c1: 'Acme', c2: 'Acme', c3: 'Globex' };
const label = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, NAME[String(v)] ?? v]));
const stored = ({ amount: _amount, ...dims }: Row): Row => dims;

const RAW: Row[] = [
  { stage: 'won', customer: 'c1', amount: 200 },
  { stage: 'won', customer: 'c2', amount: 45 },
  { stage: 'proposal', customer: 'c1', amount: 120 },
  { stage: 'proposal', customer: 'c2', amount: 81 },
  { stage: 'proposal', customer: 'c3', amount: 60 },
  { stage: 'lost', customer: 'c2', amount: 30 },
];
const BY_CUSTOMER: Row[] = [
  { customer: 'c1', amount: 320 },
  { customer: 'c2', amount: 156 },
  { customer: 'c3', amount: 60 },
];
const FIELD: Row = { customer: 'customer_id', stage: 'stage' };

function draw(config: Row, raw: Row[], sidecar: Row = {}) {
  const dims = Object.keys(raw[0]).filter((k) => k !== 'amount');
  const answer = {
    object: 'deal',
    fields: [...dims, 'amount'].map((name) => ({ name, type: name === 'amount' ? 'number' : 'string', ...(name === 'amount' ? { aggregate: 'sum' } : {}) })),
    dimensionFields: Object.fromEntries(dims.map((d) => [d, FIELD[d]])),
    drillScopes: { amount: {} },
    rows: raw.map(label),
    drillRawRows: raw.map(stored),
    ...sidecar,
  };
  const onDrill = vi.fn();
  render(
    <DatasetReportRenderer
      report={{ name: 'r', type: 'summary', dataset: 'deals', rows: [dims[0]], values: ['amount'], chart: { yAxis: 'amount', ...config } } as never}
      dataSource={{ queryDataset: vi.fn(async (_d: string, s: { dimensions: string[] }) => (s.dimensions.join() === dims.join() ? answer : { rows: [] })) } as never}
      onDrill={onDrill}
    />,
  );
  return onDrill;
}

/** Each mark drawn, and the records a click on it opens. */
function clickAll(onDrill: ReturnType<typeof vi.fn>) {
  const { schema, onChartClick } = chart!;
  return schema.data.flatMap((row) =>
    schema.series.filter(({ dataKey }) => dataKey in row).map((s) => {
      onDrill.mockClear();
      onChartClick({ category: String(row[schema.xAxisKey]), categoryId: chartRowBucketId(row), series: s.dataKey, seriesLabel: s.label });
      return [row[s.dataKey], onDrill.mock.calls[0]?.[0].objectFilter];
    }));
}

const SPLIT = { type: 'bar', xAxis: 'stage', seriesBy: 'customer' };

describe('report chart: two records of one name stay two groups (objectstack#44460)', () => {
  it.each(['bar', 'line', 'pie', 'funnel'])('%s by customer: each mark opens its own customer', async (type) => {
    const onDrill = draw({ type, xAxis: 'customer' }, BY_CUSTOMER);
    await waitFor(() => expect(chart?.schema.data.map((r) => r.customer)).toEqual(['Acme', 'Acme', 'Globex']));
    expect(clickAll(onDrill)).toEqual([[320, { customer_id: 'c1' }], [156, { customer_id: 'c2' }], [60, { customer_id: 'c3' }]]);
  });

  it('split by customer: a series each, every value drawn, each bar opens its own customer', async () => {
    const onDrill = draw(SPLIT, RAW);
    await waitFor(() => expect(chart?.schema.series.map((s) => s.label)).toEqual(['Acme', 'Acme', 'Globex']));
    expect(clickAll(onDrill)).toEqual([
      [200, { stage: 'won', customer_id: 'c1' }],
      [45, { stage: 'won', customer_id: 'c2' }],
      [120, { stage: 'proposal', customer_id: 'c1' }],
      [81, { stage: 'proposal', customer_id: 'c2' }],
      [60, { stage: 'proposal', customer_id: 'c3' }],
      [30, { stage: 'lost', customer_id: 'c2' }],
    ]);
  });

  it('customer on the axis, split by stage: a category each', async () => {
    const onDrill = draw({ type: 'bar', xAxis: 'customer', seriesBy: 'stage' }, RAW.map(({ stage, customer, amount }) => ({ customer, stage, amount })));
    await waitFor(() => expect(chart?.schema.data.map((r) => r.customer)).toEqual(['Acme', 'Acme', 'Globex']));
    expect(clickAll(onDrill).reduce((sum, [value]) => sum + Number(value), 0)).toBe(536);
  });

  it('an authored series entry that names a customer styles every customer of that name', async () => {
    draw({ ...SPLIT, series: [{ name: 'Acme', color: '#ff0000', label: 'Acme Ltd' }] }, RAW);
    await waitFor(() => expect(chart?.schema.series).toHaveLength(3));
    expect(chart!.schema.series.map((s) => [s.label, s.color])).toEqual([
      ['Acme Ltd', '#ff0000'], ['Acme Ltd', '#ff0000'], ['Globex', undefined],
    ]);
    expect(new Set(chart!.schema.series.map((s) => s.dataKey)).size).toBe(3);
  });

  it('a stage with no records reads 0 for each customer, and the declared order holds', async () => {
    options = ['lost', 'proposal', 'demo', 'won'].map((value) => ({ value, label: `${value} stage` }));
    const onDrill = draw({ ...SPLIT, showEmptyGroups: true }, RAW);
    await waitFor(() =>
      expect(chart?.schema.data.map((r) => r.stage)).toEqual(['lost stage', 'proposal stage', 'demo stage', 'won stage']));
    const { data, series } = chart!.schema;
    expect(series.map((s) => s.label)).toEqual(['Acme', 'Acme', 'Globex']);
    expect(series.map((s) => data[2][s.dataKey])).toEqual([0, 0, 0]);
    expect(clickAll(onDrill)).toEqual([
      [30, { stage: 'lost', customer_id: 'c2' }],
      [81, { stage: 'proposal', customer_id: 'c2' }],
      [120, { stage: 'proposal', customer_id: 'c1' }],
      [60, { stage: 'proposal', customer_id: 'c3' }],
      [0, undefined], [0, undefined], [0, undefined],
      [45, { stage: 'won', customer_id: 'c2' }],
      [200, { stage: 'won', customer_id: 'c1' }],
    ]);
  });

  it('an answer without the stored values draws what it always drew', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    options = ['lost', 'proposal', 'demo', 'won'].map((value) => ({ value, label: value }));
    draw({ ...SPLIT, showEmptyGroups: true }, RAW, { drillRawRows: undefined });
    await waitFor(() => expect(chart?.schema.data).toHaveLength(4));
    expect(chart!.schema.data).toEqual([
      { stage: 'lost', Acme: 30 },
      { stage: 'proposal', Acme: 81, Globex: 60 },
      { stage: 'demo', Acme: 0, Globex: 0 },
      { stage: 'won', Acme: 45 },
    ]);
  });
});
