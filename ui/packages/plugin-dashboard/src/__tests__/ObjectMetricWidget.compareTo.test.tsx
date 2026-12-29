// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * objectui#3337 — the inline KPI half of the legacy `compareTo` path under the
 * converged `{ kind, dimension? }` shape (objectstack#5011).
 *
 * The widget issues a second aggregate over the shifted window and derives the
 * trend from the two values; the i18n label names the window compared with
 * (objectstack#45811).
 *
 * The window is deliberately a QUARTER: the two kinds then disagree about both
 * the window (`previousYear` = same quarter −1y, `previousPeriod` = the quarter
 * before) and the label (`vs previous year` /
 * `vs previous quarter`), so each case can
 * only pass by reading `.kind`. A year-scoped filter would have let a
 * `previousYear` that fell through to the previousPeriod branch pass anyway.
 *
 * ## Promoted to the member pin for `object-metric.compareTo` (objectui#8071)
 *
 * objectui#8071's eighth slice registers this file as the pin for that key: the
 * cases below already assert the member SET the renderer reads — `kind` selects
 * both the comparison window and the label, `dimension` is carried but inert on
 * this inline path, and an absent `compareTo` leaves the tile at one pass with
 * no trend — which is what a member-shape claim has to say.
 *
 * The four cases above drive `ObjectMetricWidget` directly. The registered
 * block `object-metric` is the same reader: its `ElementDataSourceGate` shell
 * re-binds only `objectName` and `filter` and forwards every other authored key
 * untouched, so `compareTo` arrives at this component exactly as authored. That
 * is asserted rather than assumed by the last case in this file, which mounts
 * `type: 'object-metric'` through `SchemaRenderer`.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { SchemaRenderer, SchemaRendererProvider } from '@object-ui/react';
import { ObjectMetricWidget } from '../ObjectMetricWidget';
// Registers `object-metric` at MODULE scope, never inside a hook
// (object-ui/no-dynamic-import-in-test-hook).
import '../index';

afterEach(cleanup);

/** The current window's own bounds, resolved the same way the widget resolves them. */
const quarterStart = (d: Date) => new Date(d.getFullYear(), Math.floor(d.getMonth() / 3) * 3, 1);
const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const CURRENT_FROM = iso(quarterStart(new Date()));
/** Same quarter, one year earlier — string surgery, independent of the shifter. */
const PREVIOUS_YEAR_FROM = `${Number(CURRENT_FROM.slice(0, 4)) - 1}${CURRENT_FROM.slice(4)}`;

const makeSource = () => ({
  aggregate: vi.fn(async (_object: string, q: any) => [
    { amount_sum: String(q?.filter?.close_date?.$gte) === CURRENT_FROM ? 120 : 100 },
  ]),
});

const comparisonFilterOf = (src: { aggregate: any }) => {
  const call = src.aggregate.mock.calls.find(
    (c: any[]) => String(c[1].filter.close_date.$gte) !== CURRENT_FROM,
  );
  return call?.[1].filter.close_date;
};

const renderWidget = (
  compareTo: unknown,
  dataSource: unknown,
  filter: unknown = { close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } },
) =>
  render(
    <ObjectMetricWidget
      objectName="deal"
      label="Revenue"
      aggregate={{ field: 'amount', function: 'sum' }}
      filter={filter as any}
      compareTo={compareTo as any}
      dataSource={dataSource as any}
    />,
  );

describe('ObjectMetricWidget — compareTo under { kind }', () => {
  it('previousYear shifts the SAME quarter back one year and labels "vs previous year"', async () => {
    const src = makeSource();
    renderWidget({ kind: 'previousYear' }, src);

    await waitFor(() => expect(src.aggregate).toHaveBeenCalledTimes(2));
    expect(comparisonFilterOf(src).$gte).toBe(PREVIOUS_YEAR_FROM);

    // 120 vs 100 → +20%, labelled off `.kind` and NOT off the filter's quarter
    // tokens (which is what the previousPeriod arm reads).
    expect(await screen.findByText('20%')).toBeInTheDocument();
    expect(await screen.findByText(/vs previous year/i)).toBeInTheDocument();
    expect(screen.queryByText(/vs previous quarter/i)).not.toBeInTheDocument();
  });

  it('previousPeriod compares with the quarter before and labels "vs previous quarter"', async () => {
    const src = makeSource();
    renderWidget({ kind: 'previousPeriod' }, src);

    await waitFor(() => expect(src.aggregate).toHaveBeenCalledTimes(2));
    const cmp = comparisonFilterOf(src);
    // The PREVIOUS QUARTER, which is not the same quarter a year earlier.
    expect(cmp.$gte).not.toBe(PREVIOUS_YEAR_FROM);
    expect(cmp.$lte < CURRENT_FROM).toBe(true);

    expect(await screen.findByText('20%')).toBeInTheDocument();
    expect(await screen.findByText(/vs previous quarter/i)).toBeInTheDocument();
  });

  it('previousYear compares a hand-picked range with the same dates a year earlier, never with itself (objectstack#46032)', async () => {
    const src = {
      aggregate: vi.fn(async (_object: string, q: any) => [
        { amount_sum: q.filter.close_date.$gte === '2026-12-03' ? 121 : 100 },
      ]),
    };
    renderWidget({ kind: 'previousYear' }, src, { close_date: { $gte: '2026-12-03', $lte: '2026-12-20' } });
    expect(await screen.findByText('21%')).toBeInTheDocument();
    expect(await screen.findByText(/vs previous year/i)).toBeInTheDocument();
    expect(src.aggregate.mock.calls.map((c: any[]) => c[1].filter.close_date)).toEqual([
      { $gte: '2026-12-03', $lte: '2026-12-20' },
      { $gte: '2025-12-03', $lte: '2025-12-20' },
    ]);
  });

  it('previousYear draws the number alone when no condition moves with the year (objectstack#46032)', async () => {
    const src = { aggregate: vi.fn(async () => [{ amount_sum: 7 }]) };
    renderWidget({ kind: 'previousYear' }, src, { stage: 'won' });
    expect(await screen.findByText('7')).toBeInTheDocument();
    expect(src.aggregate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/vs previous/i)).not.toBeInTheDocument();
  });

  it('carries a dimension without letting it touch the query', async () => {
    // `dimension` addresses a DATASET time dimension, resolved by the executor.
    // This inline path shifts the widget's own filter, so it must be inert here.
    const src = makeSource();
    renderWidget({ kind: 'previousYear', dimension: 'close_date' }, src);
    await waitFor(() => expect(src.aggregate).toHaveBeenCalledTimes(2));
    for (const call of src.aggregate.mock.calls) {
      expect(Object.keys(call[1].filter)).toEqual(['close_date']);
    }
    expect(comparisonFilterOf(src).$gte).toBe(PREVIOUS_YEAR_FROM);
  });

  it('runs a single pass and shows no trend without compareTo', async () => {
    const src = makeSource();
    renderWidget(undefined, src);
    await waitFor(() => expect(src.aggregate).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/vs previous/i)).not.toBeInTheDocument();
  });

  it('arrives unchanged through the registered `object-metric` block', async () => {
    // What makes the four cases above a pin on the BLOCK's key rather than on
    // one component's prop: authored on the schema, `compareTo` passes the
    // `ElementDataSourceGate` shell untouched and shifts the window exactly as
    // it does when handed straight to the widget.
    const src = makeSource();
    render(
      <SchemaRendererProvider dataSource={src as never}>
        <SchemaRenderer
          schema={{
            type: 'object-metric',
            objectName: 'deal',
            label: 'Revenue',
            aggregate: { field: 'amount', function: 'sum' },
            filter: { close_date: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' } },
            compareTo: { kind: 'previousYear' },
          } as never}
        />
      </SchemaRendererProvider>,
    );

    await waitFor(() => expect(src.aggregate).toHaveBeenCalledTimes(2));
    expect(comparisonFilterOf(src).$gte).toBe(PREVIOUS_YEAR_FROM);
    expect(await screen.findByText(/vs previous year/i)).toBeInTheDocument();
  });
});

// objectstack#45811 — the window compared with is the one the filter resolves to.
describe('ObjectMetricWidget — a window that is not written with date words', () => {
  const tile = (filter: unknown, src: unknown, fn = 'sum') =>
    render(
      <ObjectMetricWidget
        objectName="deal"
        label="Revenue"
        aggregate={{ field: 'amount', function: fn as 'sum' }}
        filter={filter as any}
        compareTo={{ kind: 'previousPeriod' }}
        dataSource={src as any}
      />,
    );

  it('a hand-picked range compares with the days before it, not with itself', async () => {
    const src = {
      aggregate: vi.fn(async (_object: string, q: any) => [
        { amount_sum: q.filter.close_date.$gte === '2026-03-03' ? 120 : 100 },
      ]),
    };
    tile({ close_date: { $gte: '2026-03-03', $lte: '2026-03-20' } }, src);
    expect(await screen.findByText('20%')).toBeInTheDocument();
    expect(await screen.findByText('vs previous period')).toBeInTheDocument();
    expect(src.aggregate.mock.calls.map((c: any[]) => c[1].filter.close_date)).toContainEqual({
      $gte: '2026-02-13', $lte: '2026-03-02',
    });
  });

  it.each([
    ['dates nothing', { stage: 'won' }],
    ['is open on one side', { close_date: { $gte: '{current_year_start}' } }],
  ])('draws no comparison when the filter %s', async (_name, filter) => {
    const src = { aggregate: vi.fn(async () => [{ amount_sum: 120 }]) };
    tile(filter, src);
    expect(await screen.findByText('120')).toBeInTheDocument();
    expect(src.aggregate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/vs previous/i)).not.toBeInTheDocument();
  });

  it.each([
    ['answers null', [{ amount_avg: null }]],
    ['has no rows', []],
  ])('draws no change when the average of the earlier window %s', async (_name, earlier) => {
    const src = {
      aggregate: vi.fn(async (_object: string, q: any) =>
        (q.filter.close_date.$gte === '2026-03-03' ? [{ amount_avg: 120 }] : earlier)),
    };
    tile({ close_date: { $gte: '2026-03-03', $lte: '2026-03-20' } }, src, 'avg');
    expect(await screen.findByText('120')).toBeInTheDocument();
    expect(src.aggregate).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/vs previous/i)).not.toBeInTheDocument();
  });
  // The server counts `> 2026-03-01` from the first moment of 1 March on a datetime, and from 2 March on a date.
  it.each([
    ['datetime', { $gt: '2026-02-01', $lte: '2026-02-28' }, 'vs previous month'],
    ['date', { $gt: '2026-01-30', $lte: '2026-03-01' }, 'vs previous period'],
  ])('$gt with a bare day on a %s field compares with the days just before (objectstack#46033)', async (type, expected, label) => {
    const src = {
      getObjectSchema: vi.fn(async () => ({ name: 'deal', fields: { amount: { type: 'number' }, close_date: { type } } })),
      aggregate: vi.fn(async (_object: string, q: any) => [{ amount_sum: q.filter.close_date.$gt === '2026-03-01' ? 120 : 100 }]),
    };
    tile({ close_date: { $gt: '2026-03-01', $lte: '2026-03-31' } }, src);
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(src.aggregate.mock.calls.map((c: any[]) => c[1].filter.close_date)).toEqual([{ $gt: '2026-03-01', $lte: '2026-03-31' }, expected]);
  });
});
