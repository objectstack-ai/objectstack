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
 * that read alike. A dashboard chart draws a mark for each and a click opens the
 * records of the customer the mark was drawn from.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { ComponentRegistry, chartRowBucketId, type ChartSegmentClickEvent } from '@object-ui/core';
import { DatasetWidget } from '../DatasetWidget';

type Row = Record<string, unknown>;
type Series = { dataKey: string; label: string };
type ChartProps = {
  schema: { data: Row[]; xAxisKey: string; series: Series[] };
  onSegmentClick: (ev: ChartSegmentClickEvent) => void;
};

let chart: ChartProps | null = null;
const drills: Array<{ filter: unknown; title: unknown }> = [];
vi.mock('../DrillDownDrawer', () => ({
  DrillDownDrawer: ({ filter, title }: { filter: unknown; title: unknown }) => {
    drills.push({ filter, title });
    return null;
  },
}));

beforeAll(() => {
  ComponentRegistry.register('chart', (props: ChartProps) => {
    chart = props;
    return null;
  });
});

afterEach(() => {
  cleanup();
  chart = null;
  drills.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NAME: Record<string, string> = { c1: 'Acme', c2: 'Acme', c3: 'Globex' };
const label = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).map(([k, v]) => [k, NAME[String(v)] ?? v]));
const stored = ({ amount: _amount, ...dims }: Row): Row => dims;

const BY_CUSTOMER: Row[] = [
  { customer: 'c1', amount: 320 },
  { customer: 'c2', amount: 156 },
  { customer: 'c3', amount: 60 },
];
const RAW: Row[] = [
  { stage: 'won', customer: 'c1', amount: 200 },
  { stage: 'won', customer: 'c2', amount: 45 },
  { stage: 'proposal', customer: 'c1', amount: 120 },
  { stage: 'proposal', customer: 'c2', amount: 81 },
  { stage: 'proposal', customer: 'c3', amount: 60 },
  { stage: 'lost', customer: 'c2', amount: 30 },
];

function draw(type: string, dimensions: string[], raw: Row[], sidecar: Row = {}, fields: Row = {}) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ item: { name: 'deal', fields } }) })));
  const dataSource = {
    queryDataset: vi.fn(async () => ({
      rows: raw.map(label),
      fields: [...dimensions, 'amount'].map((name) => ({ name, type: name === 'amount' ? 'number' : 'string' })),
      object: 'deal',
      dimensionFields: Object.fromEntries(dimensions.map((d) => [d, d])),
      drillScopes: { amount: {} },
      drillRawRows: raw.map(stored),
      ...sidecar,
    })),
  };
  render(
    <DatasetWidget
      widget={{ type, dataset: 'deals', dimensions, values: ['amount'], drillDown: { enabled: true } }}
      dataSource={dataSource as never}
    />,
  );
}

/** Each mark drawn: its value, and the records and title a click on it opens. */
async function clickAll() {
  const { schema, onSegmentClick } = chart!;
  const opened: Array<{ value: unknown; filter: unknown; title: unknown }> = [];
  for (const row of schema.data) {
    for (const s of schema.series.filter(({ dataKey }) => dataKey in row)) {
      const before = drills.length;
      onSegmentClick({
        category: String(row[schema.xAxisKey]),
        categoryId: chartRowBucketId(row),
        series: s.dataKey,
        seriesLabel: s.label,
      });
      await waitFor(() => expect(drills.length).toBeGreaterThan(before));
      opened.push({ value: row[s.dataKey], ...drills.at(-1)! });
    }
  }
  return opened;
}

describe('dashboard chart: two records of one name stay two groups (objectstack#44460)', () => {
  it.each(['bar', 'line', 'pie', 'donut', 'funnel', 'treemap', 'sankey'])('%s by customer: each mark opens its own customer', async (type) => {
    draw(type, ['customer'], BY_CUSTOMER);
    await waitFor(() => expect(chart?.schema.data).toHaveLength(3));
    expect(chart!.schema.data.map((r) => r.customer)).toEqual(['Acme', 'Acme', 'Globex']);
    expect(await clickAll()).toEqual([
      { value: 320, filter: { customer: 'c1' }, title: 'Acme' },
      { value: 156, filter: { customer: 'c2' }, title: 'Acme' },
      { value: 60, filter: { customer: 'c3' }, title: 'Globex' },
    ]);
  });

  it('bar split by customer: a series each, every value drawn, each bar opens its own customer', async () => {
    draw('bar', ['stage', 'customer'], RAW);
    await waitFor(() => expect(chart?.schema.series.map((s) => s.label)).toEqual(['Acme', 'Acme', 'Globex']));
    expect(await clickAll()).toEqual([
      { value: 200, filter: { stage: 'won', customer: 'c1' }, title: 'won / Acme' },
      { value: 45, filter: { stage: 'won', customer: 'c2' }, title: 'won / Acme' },
      { value: 120, filter: { stage: 'proposal', customer: 'c1' }, title: 'proposal / Acme' },
      { value: 81, filter: { stage: 'proposal', customer: 'c2' }, title: 'proposal / Acme' },
      { value: 60, filter: { stage: 'proposal', customer: 'c3' }, title: 'proposal / Globex' },
      { value: 30, filter: { stage: 'lost', customer: 'c2' }, title: 'lost / Acme' },
    ]);
  });

  it('a declared stage order moves the bars, and each still opens its own customer', async () => {
    const options = ['lost', 'proposal', 'won'].map((value) => ({ value, label: `${value} stage` }));
    draw('bar', ['stage', 'customer'], RAW, {}, { stage: { type: 'select', options } });
    await waitFor(() =>
      expect(chart?.schema.data.map((r) => r.stage)).toEqual(['lost stage', 'proposal stage', 'won stage']));
    const opened = await clickAll();
    expect(opened.map((o) => [o.value, o.filter])).toEqual([
      [30, { stage: 'lost', customer: 'c2' }],
      [81, { stage: 'proposal', customer: 'c2' }],
      [120, { stage: 'proposal', customer: 'c1' }],
      [60, { stage: 'proposal', customer: 'c3' }],
      [45, { stage: 'won', customer: 'c2' }],
      [200, { stage: 'won', customer: 'c1' }],
    ]);
  });

  it('an answer without the stored values draws what it always drew', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    draw('bar', ['stage', 'customer'], RAW, { drillRawRows: undefined });
    await waitFor(() => expect(chart?.schema.series.map((s) => s.dataKey)).toEqual(['Acme', 'Globex']));
    expect(chart!.schema.data[0]).toEqual({ stage: 'won', Acme: 45 });
  });
});
