// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #45989 — a bucket of the current window that has no counterpart in the
 * compared one answers `null` in `<measure>__compare`, never `0`.
 *
 * March by day is compared with February, which has no 29th to 31st. The
 * empty-group fill wrote `0` there for a count or a sum, and a chart drew a fall
 * to zero on three days that do not exist. The bucket that DOES have a
 * counterpart, with no records in it, keeps its `0`: every end-to-end case below
 * carries one as its control.
 *
 * The end-to-end cases run over a service that filters and groups a real row
 * set, so the compared pass answers the keys of the window it was given.
 */

import { describe, it, expect } from 'vitest';
import type { IAnalyticsService, AnalyticsQuery, DatasetSelection } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { bucketDateKey } from '@objectstack/core';
import { compileDataset } from '../dataset-compiler.js';
import {
  alignedCompareBucketKey,
  bucketKeyAtOrdinal,
  bucketOrdinalOfDay,
  DatasetExecutor,
  NO_CURRENT_COUNTERPART,
  shiftRange,
  type CompareTo,
  type DateGranularityValue,
} from '../dataset-executor.js';
import { hasCompareCounterpart, type ComparedAxis } from '../compare-counterpart.js';

// ── the judgment, against the alignment it must agree with ──────────────────

const axisOf = (
  kind: CompareTo['kind'],
  granularity: DateGranularityValue,
  current: [string, string],
): ComparedAxis => {
  const compared = shiftRange(current, kind);
  return { dimension: 'day', kind, granularity, current, compared, origin: [current[0], compared[0]], ordinalOfDay: bucketOrdinalOfDay };
};

/** The current window's buckets, and those of them no compared bucket is placed on. */
function uncompared(kind: CompareTo['kind'], granularity: DateGranularityValue, current: [string, string]) {
  const axis = axisOf(kind, granularity, current);
  const keys: string[] = [];
  for (let o = bucketOrdinalOfDay(current[0], granularity); o <= bucketOrdinalOfDay(current[1], granularity); o++) {
    keys.push(bucketKeyAtOrdinal(o, granularity));
  }
  const placed = new Set<unknown>();
  const [from, to] = axis.compared;
  for (let o = bucketOrdinalOfDay(from, granularity); o <= bucketOrdinalOfDay(to, granularity); o++) {
    placed.add(alignedCompareBucketKey(bucketKeyAtOrdinal(o, granularity), granularity, kind, current, axis.compared));
  }
  return { axis, keys, notPlaced: keys.filter((k) => !placed.has(k)) };
}

describe('hasCompareCounterpart', () => {
  it.each([
    ['previousPeriod', 'day', ['2026-03-01', '2026-03-31'], ['2026-03-29', '2026-03-30', '2026-03-31']],
    ['previousPeriod', 'day', ['2028-03-01', '2028-03-31'], ['2028-03-30', '2028-03-31']],
    ['previousPeriod', 'week', ['2026-03-01', '2026-03-31'], ['2026-W14']],
    // A hand-picked range over two months, compared with one that lies in one.
    ['previousPeriod', 'month', ['2026-07-20', '2026-08-05'], ['2026-08']],
    ['previousYear', 'day', ['2028-02-28', '2028-03-01'], ['2028-02-29']],
    ['previousYear', 'day', ['2028-02-29', '2028-02-29'], ['2028-02-29']],
    // Controls: the same number of buckets on both sides, or fewer on this one.
    ['previousPeriod', 'day', ['2026-04-01', '2026-04-30'], []],
    ['previousPeriod', 'day', ['2026-12-21', '2026-12-27'], []],
    ['previousPeriod', 'month', ['2026-04-01', '2026-06-30'], []],
    ['previousYear', 'day', ['2026-02-01', '2026-03-31'], []],
    ['previousYear', 'day', ['2029-02-01', '2029-03-31'], []],
    ['previousYear', 'day', ['2028-02-01', '2028-02-29'], ['2028-02-29']],
    ['previousYear', 'month', ['2028-02-01', '2028-02-29'], []],
  ] as const)('%s by %s, %j: %j have none', (kind, granularity, current, expected) => {
    const { axis, keys } = uncompared(kind, granularity, [...current]);
    expect(keys.filter((k) => !hasCompareCounterpart(k, axis))).toEqual(expected);
  });

  it('agrees with alignedCompareBucketKey on every bucket of every window it is asked about', () => {
    const day = (ms: number) => String(bucketDateKey(ms, 'day'));
    const DAY = 86_400_000;
    let judged = 0;
    let without = 0;
    const disagree: string[] = [];
    for (const kind of ['previousPeriod', 'previousYear'] as const) {
      for (const granularity of ['day', 'week', 'month', 'quarter', 'year'] as const) {
        // Starts spread over a leap year and its neighbours; lengths from a day to over a year.
        // Seventeen days apart, so the starts fall on every weekday and all over the month.
        for (let start = Date.UTC(2027, 10, 20); start < Date.UTC(2029, 3, 10); start += 17 * DAY) {
          for (const length of [1, 7, 17, 28, 31, 92, 366]) {
            const current: [string, string] = [day(start), day(start + (length - 1) * DAY)];
            const { axis, keys, notPlaced } = uncompared(kind, granularity, current);
            const none = keys.filter((k) => !hasCompareCounterpart(k, axis));
            if (none.join() !== notPlaced.join()) disagree.push(`${kind} ${granularity} ${current}: ${none} / ${notPlaced}`);
            judged += keys.length;
            without += notPlaced.length;
          }
        }
      }
    }
    expect(disagree).toEqual([]);
    // Neither side of the agreement was vacuous.
    expect(judged).toBeGreaterThan(10_000);
    expect(without).toBeGreaterThan(100);
  });

  it.each([
    [['2024-02-01', '2024-02-29'], ['2023-02-01', '2023-02-28']],
    [['2024-02-29', '2024-02-29'], ['2023-02-28', '2023-02-28']],
    [['2025-02-01', '2025-03-01'], ['2024-02-01', '2024-03-01']],
  ] as const)('the year before %j is %j (#46032)', (current, compared) => {
    expect(shiftRange([...current], 'previousYear')).toEqual(compared);
  });

  it('places no two compared buckets on one current bucket (#46032)', () => {
    const compared = shiftRange(['2025-02-01', '2025-03-31'], 'previousYear');
    const at = (key: string) => alignedCompareBucketKey(key, 'day', 'previousYear', ['2025-02-01', '2025-03-31'], compared);
    expect(['2024-02-28', '2024-02-29', '2024-03-01'].map(at)).toEqual(['2025-02-28', NO_CURRENT_COUNTERPART, '2025-03-01']);
  });

  it('a bucket outside the current window has none: the alignment places nothing there', () => {
    // An explicit window written as instants is read on the UTC calendar, and a zone
    // east of it keys the last hours of April 30 as May 1.
    const april = axisOf('previousPeriod', 'day', ['2026-04-01', '2026-04-30']);
    expect(hasCompareCounterpart('2026-04-30', april)).toBe(true);
    expect(alignedCompareBucketKey('2026-03-31', 'day', 'previousPeriod', april.current, april.compared)).toBe(NO_CURRENT_COUNTERPART);
    expect(hasCompareCounterpart('2026-05-01', april)).toBe(false);
  });

  it('leaves a key that is no calendar bucket alone', () => {
    const axis = axisOf('previousPeriod', 'day', ['2026-03-01', '2026-03-31']);
    for (const key of [null, undefined, '', '2026-03', '2026-03-31T09:30:00Z', 7]) {
      expect(hasCompareCounterpart(key, axis), String(key)).toBe(true);
    }
  });
});

// ── end to end ──────────────────────────────────────────────────────────────

const deals = DatasetSchema.parse({
  name: 'deals', label: 'Deals', object: 'deal',
  dimensions: [
    { name: 'owner', field: 'owner', type: 'string' },
    { name: 'closed', field: 'closed', type: 'date', dateGranularity: 'day' },
  ],
  measures: [
    { name: 'cnt', aggregate: 'count' },
    { name: 'total', aggregate: 'sum', field: 'amount' },
    { name: 'mean', aggregate: 'avg', field: 'amount' },
    { name: 'share', derived: { op: 'ratio', of: ['total', 'cnt'] } },
  ],
});

interface Deal { owner: string; closed: string; amount: number }

/** A service that filters by the query's window and groups by its dimensions, dates by day. */
const serviceOver = (deals: Deal[]) => ({
  query: async (q: AnalyticsQuery) => {
    const window = q.timeDimensions?.find((t) => t.dimension === 'closed')?.dateRange as [string, string] | undefined;
    const groups = new Map<string, Deal[]>();
    for (const deal of deals) {
      if (window && (deal.closed < window[0] || deal.closed > window[1])) continue;
      const key = JSON.stringify((q.dimensions ?? []).map((d) => deal[d as 'owner' | 'closed']));
      groups.set(key, [...(groups.get(key) ?? []), deal]);
    }
    const rows = [...groups].map(([key, members]) => {
      const row: Record<string, unknown> = {};
      (JSON.parse(key) as unknown[]).forEach((v, i) => { row[(q.dimensions ?? [])[i]] = v; });
      const total = members.reduce((sum, m) => sum + m.amount, 0);
      const values: Record<string, number> = { cnt: members.length, total, mean: total / members.length };
      for (const m of q.measures) row[m] = values[m];
      return row;
    });
    return { rows, fields: [] };
  },
}) as unknown as IAnalyticsService;

/** Nothing on 27 February, so 27 March is the control: compared, and nothing was found. */
const DEALS: Deal[] = [
  { owner: 'ann', closed: '2026-02-26', amount: 40 },
  { owner: 'bob', closed: '2026-02-28', amount: 60 },
  { owner: 'ann', closed: '2026-03-26', amount: 10 },
  { owner: 'ann', closed: '2026-03-27', amount: 50 },
  { owner: 'ann', closed: '2026-03-28', amount: 20 },
  { owner: 'bob', closed: '2026-03-30', amount: 30 },
  { owner: 'bob', closed: '2027-02-28', amount: 5 },
  { owner: 'ann', closed: '2028-03-01', amount: 4 },
  { owner: 'bob', closed: '2028-03-01', amount: 6 },
  // After 1 March: of two rows placed on one bucket, the later one is kept.
  { owner: 'bob', closed: '2028-02-29', amount: 9 },
];

const run = (selection: Partial<DatasetSelection>) =>
  new DatasetExecutor(serviceOver(DEALS)).execute(compileDataset(deals), {
    dimensions: ['closed'],
    measures: ['cnt'],
    timeDimensions: [{ dimension: 'closed', dateRange: ['2026-03-01', '2026-03-31'] }],
    compareTo: { kind: 'previousPeriod' },
    ...selection,
  });

const lastDays = (rows: Record<string, unknown>[], from: string) => rows.filter((r) => String(r.closed) >= from);

describe('a bucket with no counterpart answers a null comparison (#45989)', () => {
  it('whatever the measure, and a day that was counted and found empty keeps its 0', async () => {
    const { rows } = await run({ measures: ['cnt', 'total', 'mean'] });
    expect(rows).toHaveLength(31);
    expect(lastDays(rows, '2026-03-26')).toEqual([
      { closed: '2026-03-26', cnt: 1, total: 10, mean: 10, cnt__compare: 1, total__compare: 40, mean__compare: 40 },
      // 27 February exists and holds nothing: 0 for a count and a sum, no average.
      { closed: '2026-03-27', cnt: 1, total: 50, mean: 50, cnt__compare: 0, total__compare: 0 },
      { closed: '2026-03-28', cnt: 1, total: 20, mean: 20, cnt__compare: 1, total__compare: 60, mean__compare: 60 },
      { closed: '2026-03-29', cnt: 0, total: 0, cnt__compare: null, total__compare: null, mean__compare: null },
      { closed: '2026-03-30', cnt: 1, total: 30, mean: 30, cnt__compare: null, total__compare: null, mean__compare: null },
      { closed: '2026-03-31', cnt: 0, total: 0, cnt__compare: null, total__compare: null, mean__compare: null },
    ]);
  });

  it('29 February under previousYear, between two days that have one', async () => {
    const { rows } = await run({
      timeDimensions: [{ dimension: 'closed', dateRange: ['2028-02-28', '2028-03-01'] }],
      compareTo: { kind: 'previousYear' },
    });
    expect(rows).toEqual([
      { closed: '2028-02-28', cnt: 0, cnt__compare: 1 },
      { closed: '2028-02-29', cnt: 1, cnt__compare: null },
      { closed: '2028-03-01', cnt: 2, cnt__compare: 0 },
    ]);
  });

  it('1 March after a leap year is compared with 1 March, and 29 February is left out by day and counted in the total (#46032)', async () => {
    const { rows, totals } = await run({
      measures: ['cnt', 'total', 'mean'],
      timeDimensions: [{ dimension: 'closed', dateRange: ['2029-02-28', '2029-03-01'] }],
      compareTo: { kind: 'previousYear' },
      totals: { groupings: [[]] },
    });
    expect(rows).toEqual([
      { closed: '2029-02-28', cnt: 0, total: 0, cnt__compare: 0, total__compare: 0 },
      // The two of 1 March 2028; the 9 of 29 February is on neither day.
      { closed: '2029-03-01', cnt: 0, total: 0, cnt__compare: 2, total__compare: 10, mean__compare: 5 },
    ]);
    expect(totals![0].rows[0]).toMatchObject({ cnt__compare: 3, total__compare: 19 });
  });

  it('a February that ends on the 29th is compared with a whole February, not with 1 March too (#46032)', async () => {
    const march = { owner: 'ann', closed: '2027-03-01', amount: 100 };
    const { rows } = await new DatasetExecutor(serviceOver([...DEALS, march])).execute(compileDataset(deals), {
      dimensions: ['owner'],
      measures: ['total'],
      timeDimensions: [{ dimension: 'closed', dateRange: ['2028-02-01', '2028-02-29'] }],
      compareTo: { kind: 'previousYear' },
    });
    expect(rows).toEqual([{ owner: 'bob', total: 9, total__compare: 5 }]);
  });

  it('a second dimension: every group of that day, and only of that day', async () => {
    const { rows } = await run({ dimensions: ['owner', 'closed'] });
    const cells = (closed: string) => rows.filter((r) => r.closed === closed).map((r) => [r.owner, r.cnt, r.cnt__compare]).sort();
    expect(cells('2026-03-28')).toEqual([['ann', 1, 0], ['bob', 0, 1]]);
    expect(cells('2026-03-30')).toEqual([['ann', 0, null], ['bob', 1, null]]);
  });

  it('a cross-tab\'s totals: the total of such a day is null, the others count the whole earlier window', async () => {
    const { totals } = await run({
      dimensions: ['owner', 'closed'],
      totals: { groupings: [['owner'], ['closed'], []] },
    });
    const [byOwner, byDay, all] = totals!.map((t) => t.rows);
    expect(byOwner).toEqual([
      { owner: 'ann', cnt: 3, cnt__compare: 1 },
      { owner: 'bob', cnt: 1, cnt__compare: 1 },
    ]);
    expect(lastDays(byDay, '2026-03-28').map((r) => r.cnt__compare)).toEqual([1, null, null, null]);
    expect(all).toEqual([{ cnt: 4, cnt__compare: 2 }]);
  });

  it('a derived measure reads the current window alone, so it is untouched', async () => {
    const { rows, fields } = await run({ measures: ['share'] });
    expect(fields.map((f) => f.name)).not.toContain('share__compare');
    expect(lastDays(rows, '2026-03-30').map((r) => r.share)).toEqual([30, null]);
  });

  it('ordered by the comparison, such a day comes last in both directions', async () => {
    for (const dir of ['asc', 'desc'] as const) {
      const { rows } = await run({ order: { cnt__compare: dir } });
      expect(rows.map((r) => r.cnt__compare), dir).toEqual(dir === 'asc' ? [0, 1, 1, null] : [1, 1, 0, null]);
    }
  });

  it('a window that is not an axis of the grid has no such row', async () => {
    const { rows } = await run({ dimensions: ['owner'] });
    expect(rows).toEqual([
      { owner: 'ann', cnt: 3, cnt__compare: 1 },
      { owner: 'bob', cnt: 1, cnt__compare: 1 },
    ]);
  });
});
