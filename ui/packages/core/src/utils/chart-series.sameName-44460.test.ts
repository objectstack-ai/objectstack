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
 * that read alike. A chart keys its series, categories and clicks by the stored
 * values (`datasetBucketRows`) and draws the labels.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildChartSeries, chartRowBucketId, findChartSeriesRow } from './chart-series.js';
import { datasetBucketRows } from './dataset-pivot.js';

type Row = Record<string, unknown>;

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
const TOTAL = 536;

/** The answer a chart is built from: labelled rows, and the rows to key by. */
const answer = (raw: Row[]) => {
  const rows = raw.map(label);
  return { rows, bucketRows: datasetBucketRows({ rows, drillRawRows: raw.map(stored) }).rows };
};
const build = (raw: Row[], dims: string[]) => {
  const { rows, bucketRows } = answer(raw);
  return buildChartSeries(rows, dims, ['amount'], null, { bucketRows });
};
/** Every number the chart draws. */
const drawn = (chart: ReturnType<typeof buildChartSeries>): number =>
  chart.data.reduce((sum, row) => sum + chart.series.reduce((s, { dataKey }) => s + Number(row[dataKey] ?? 0), 0), 0);

/** Click every mark the chart draws, and read the stored row each one resolves to. */
const clickAll = (raw: Row[], dims: string[]) => {
  const { rows, bucketRows } = answer(raw);
  const chart = buildChartSeries(rows, dims, ['amount'], null, { bucketRows });
  return chart.data.flatMap((row) =>
    chart.series
      .filter(({ dataKey }) => dataKey in row)
      .map(({ dataKey }) => {
        const at = findChartSeriesRow(rows, dims, ['amount'], String(row[chart.xAxisKey!] ?? ''), dataKey, {
          bucketRows,
          bucketId: chartRowBucketId(row),
        });
        return { ...raw[at], drawn: row[dataKey] } as Row;
      }));
};

afterEach(() => vi.restoreAllMocks());

describe('two records of one name stay two groups in a chart (objectstack#44460)', () => {
  it('split by customer: a series each, every value drawn, and both read alike', () => {
    const chart = build(RAW, ['stage', 'customer']);
    expect(chart.series.map((s) => s.label)).toEqual(['Acme', 'Acme', 'Globex']);
    expect(new Set(chart.series.map((s) => s.dataKey)).size).toBe(3);
    const [acme1, acme2, globex] = chart.series.map((s) => s.dataKey);
    expect(chart.data).toEqual([
      { stage: 'won', [acme1]: 200, [acme2]: 45 },
      { stage: 'proposal', [acme1]: 120, [acme2]: 81, [globex]: 60 },
      { stage: 'lost', [acme2]: 30 },
    ]);
    expect(drawn(chart)).toBe(TOTAL);
  });

  it('customer on the axis, split by stage: a category each, every value drawn', () => {
    const chart = build(RAW, ['customer', 'stage']);
    expect(chart.data.map((r) => r.customer)).toEqual(['Acme', 'Acme', 'Globex']);
    expect(chart.data.map(({ won, proposal, lost }) => [won, proposal, lost])).toEqual([
      [200, 120, undefined],
      [45, 81, 30],
      [undefined, 60, undefined],
    ]);
    expect(drawn(chart)).toBe(TOTAL);
  });

  it('both dimensions: neither side merges', () => {
    const raw: Row[] = [
      { customer: 'c1', partner: 'c1', amount: 1 },
      { customer: 'c1', partner: 'c2', amount: 2 },
      { customer: 'c2', partner: 'c1', amount: 4 },
      { customer: 'c2', partner: 'c2', amount: 8 },
    ];
    const chart = build(raw, ['customer', 'partner']);
    expect(chart.data.map((r) => chart.series.map((s) => r[s.dataKey]))).toEqual([[1, 2], [4, 8]]);
    expect(clickAll(raw, ['customer', 'partner']).map((r) => [r.amount, r.drawn])).toEqual([[1, 1], [2, 2], [4, 4], [8, 8]]);
  });

  it.each([
    ['one dimension', BY_CUSTOMER, ['customer']],
    ['split by customer', RAW, ['stage', 'customer']],
    ['customer on the axis', RAW, ['customer', 'stage']],
  ])('%s: a click on every mark finds the row it was drawn from', (_name, raw, dims) => {
    const clicks = clickAll(raw, dims);
    expect(clicks).toHaveLength(raw.length);
    for (const row of clicks) expect(row.drawn).toBe(row.amount);
    expect(new Set(clicks.map((r) => JSON.stringify(stored(r)))).size).toBe(raw.length);
  });

  it('rows that were put in another order are keyed by their own stored values', () => {
    const { rows, bucketRows } = answer(BY_CUSTOMER);
    const order = [2, 1, 0];
    const chart = buildChartSeries(order.map((i) => rows[i]), ['customer'], ['amount'], null, {
      bucketRows: order.map((i) => bucketRows[i]),
    });
    const last = chart.data[2];
    expect(last.amount).toBe(320);
    expect(findChartSeriesRow(rows, ['customer'], ['amount'], 'Acme', 'amount', {
      bucketRows,
      bucketId: chartRowBucketId(last),
    })).toBe(0);
  });

  it('names that differ draw the same bytes with and without the stored values', () => {
    const rows: Row[] = [
      { stage: 'won', customer: 'Acme', amount: 1 },
      { stage: 'won', customer: null, amount: 2 },
      { stage: null, customer: 'Globex', amount: 3 },
    ];
    const drillRawRows = [
      { stage: 'closed_won', customer: 'c1' },
      { stage: 'closed_won', customer: null },
      { stage: null, customer: 'c3' },
    ];
    const { rows: bucketRows } = datasetBucketRows({ rows, drillRawRows });
    for (const dims of [['stage', 'customer'], ['customer', 'stage'], ['customer']]) {
      expect(JSON.stringify(buildChartSeries(rows, dims, ['amount'], null, { bucketRows })))
        .toBe(JSON.stringify(buildChartSeries(rows, dims, ['amount'])));
    }
  });

  it.each([
    ['none', undefined],
    ['some rows only', RAW.slice(0, 2).map(stored)],
  ])('an answer that states the stored values for %s draws what it always drew', (_name, drillRawRows) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rows = RAW.map(label);
    const { rows: bucketRows } = datasetBucketRows({ rows, drillRawRows });
    const chart = buildChartSeries(rows, ['stage', 'customer'], ['amount'], null, { bucketRows });
    expect(chart).toEqual(buildChartSeries(rows, ['stage', 'customer'], ['amount']));
    expect(chart.series).toEqual([{ dataKey: 'Acme', label: 'Acme' }, { dataKey: 'Globex', label: 'Globex' }]);
    expect(chart.data[0]).toEqual({ stage: 'won', Acme: 45 });
  });

  it('rows to key by that do not match the drawn rows one to one are not used', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { rows, bucketRows } = answer(RAW);
    expect(buildChartSeries(rows, ['stage', 'customer'], ['amount'], null, { bucketRows: bucketRows.slice(1) }))
      .toEqual(buildChartSeries(rows, ['stage', 'customer'], ['amount']));
  });

  it('a second value for one mark is reported once, not dropped in silence', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const rows = [
      { region: 'North', product: 'Desk', size: 's', amount: 1 },
      { region: 'North', product: 'Desk', size: 'm', amount: 2 },
    ];
    buildChartSeries(rows, ['region', 'product', 'size'], ['amount']);
    buildChartSeries(rows, ['region', 'product', 'size'], ['amount']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('"amount"');
    warn.mockClear();
    build(RAW, ['stage', 'customer']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('two records with a blank name never read out an id', () => {
    const rows = [
      { stage: 'won', customer: '', amount: 1 },
      { stage: 'won', customer: '', amount: 2 },
    ];
    const chart = buildChartSeries(rows, ['stage', 'customer'], ['amount'], null, {
      bucketRows: [{ stage: 'won', customer: 'c1' }, { stage: 'won', customer: 'c2' }],
    });
    // The renderer falls back to the key for a series without a label.
    for (const s of chart.series) {
      expect(s.label).not.toBe('');
      expect(s.label.trim()).toBe('');
    }
    expect(chart.series.map((s) => chart.data[0][s.dataKey])).toEqual([1, 2]);
  });
});
