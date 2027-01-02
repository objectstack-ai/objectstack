// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect, vi } from 'vitest';
import type { IAnalyticsService, AnalyticsQuery, AnalyticsResult } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { compileDataset } from '../dataset-compiler.js';
import {
  DatasetExecutor,
  evaluateDerivedMeasures,
  combineFilters,
  shiftRange,
} from '../dataset-executor.js';

describe('evaluateDerivedMeasures', () => {
  const rows = [{ region: 'NA', won_amount: 60, total_amount: 100, a: 3, b: 4 }];

  it('computes ratio with div-by-zero → null', () => {
    expect(evaluateDerivedMeasures(rows, [{ name: 'wr', op: 'ratio', of: ['won_amount', 'total_amount'] }])[0].wr).toBe(0.6);
    expect(evaluateDerivedMeasures([{ x: 1, y: 0 }], [{ name: 'r', op: 'ratio', of: ['x', 'y'] }])[0].r).toBeNull();
  });

  it('computes sum / difference / product', () => {
    expect(evaluateDerivedMeasures(rows, [{ name: 's', op: 'sum', of: ['a', 'b'] }])[0].s).toBe(7);
    expect(evaluateDerivedMeasures(rows, [{ name: 'd', op: 'difference', of: ['b', 'a'] }])[0].d).toBe(1);
    expect(evaluateDerivedMeasures(rows, [{ name: 'p', op: 'product', of: ['a', 'b'] }])[0].p).toBe(12);
  });

  it('[#48120] difference, sum and product of decimals answer the exact number', () => {
    const answer = (op: 'difference' | 'sum' | 'product', ...nums: unknown[]) => {
      const names = nums.map((_, i) => `m${i}`);
      const row = Object.fromEntries(names.map((name, i) => [name, nums[i]]));
      return evaluateDerivedMeasures([row], [{ name: 'x', op, of: names }])[0].x;
    };
    expect([answer('difference', 0.3, 0.1), answer('difference', '0.3', '0.1'), answer('difference', 1.1, 0.4, 0.05)]).toEqual([0.2, 0.2, 0.65]);
    // `toEqual` tells 0 from -0: nothing left is 0.
    expect([answer('difference', 0.3, 0.1, 0.2), answer('difference', 0.1, 0.1), answer('sum', -0.3, 0.1, 0.2)]).toEqual([0, 0, 0]);
    expect([answer('sum', 0.1, 0.2), answer('sum', 1234567.89, 0.001), answer('sum', -0.7, -0.1)]).toEqual([0.3, 1234567.891, -0.8]);
    expect([answer('product', 0.1, 0.2), answer('product', 1.1, 1.1, 1.1), answer('product', -19.99, 3), answer('product', 1e-7, 3), answer('product', 1e21, 0.1), answer('product', -0.5, 0)])
      .toEqual([0.02, 1.331, -59.97, 3e-7, 1e20, 0]);
    // An operand with no last decimal place keeps its digits.
    expect(answer('sum', 1 / 3, 1)).toBe(1 / 3 + 1);
    expect(answer('product', 1 / 3, 3)).toBe(0.9999999999999999);
    expect(answer('sum', 0.1, null)).toBeNull();
  });

  it('yields null when an operand is missing', () => {
    expect(evaluateDerivedMeasures([{ a: 1 }], [{ name: 'r', op: 'ratio', of: ['a', 'missing'] }])[0].r).toBeNull();
  });
});

describe('combineFilters', () => {
  it('ANDs two filters, passes through one, undefined for none', () => {
    expect(combineFilters({ a: 1 }, { b: 2 })).toEqual({ $and: [{ a: 1 }, { b: 2 }] });
    expect(combineFilters({ a: 1 }, undefined)).toEqual({ a: 1 });
    expect(combineFilters(undefined, undefined)).toBeUndefined();
  });
});

describe('shiftRange', () => {
  // [#45811] One rule for every chart: whole calendar months step back by that many
  // months, any other window by its number of days. The rule itself is
  // `previousWindow`'s (`@objectstack/spec/shared`), pinned in its own file; these
  // are the windows the PUBLISHED `shiftRange` answers with it.
  it.each([
    ['a month', '2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28'],
    ['a quarter', '2026-04-01', '2026-06-30', '2026-01-01', '2026-03-31'],
    ['a year', '2026-01-01', '2026-12-31', '2025-01-01', '2025-12-31'],
    ['the year after a leap year', '2025-01-01', '2025-12-31', '2024-01-01', '2024-12-31'],
    ['February to April', '2026-02-01', '2026-04-30', '2025-11-01', '2026-01-31'],
  ])('previousPeriod steps whole months back by months: %s', (_name, start, end, previousStart, previousEnd) => {
    expect(shiftRange([start, end], 'previousPeriod')).toEqual([previousStart, previousEnd]);
  });
  it.each([
    ['one day', '2026-03-15', '2026-03-15', '2026-03-14', '2026-03-14'],
    ['a week', '2026-03-09', '2026-03-15', '2026-03-02', '2026-03-08'],
    ['a rolling 30 days', '2026-02-13', '2026-03-15', '2026-01-13', '2026-02-12'],
    ['a hand-picked range', '2026-03-03', '2026-03-20', '2026-02-13', '2026-03-02'],
  ])('CONTROL — previousPeriod steps any other window back by its days: %s', (_name, start, end, previousStart, previousEnd) => {
    expect(shiftRange([start, end], 'previousPeriod')).toEqual([previousStart, previousEnd]);
  });
  it('previousPeriod reads a timestamped bound as the day it falls on', () => {
    // The explicit-array arm takes ISO instants. Their day decides, whatever the
    // time part: a March that ends at 23:59:59.999 is 31 days, not 32.
    expect(shiftRange(['2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z'], 'previousPeriod'))
      .toEqual(['2026-02-01', '2026-02-28']);
    expect(shiftRange(['2026-03-10T00:00:00.000Z', '2026-03-12T23:59:59.999Z'], 'previousPeriod'))
      .toEqual(['2026-03-07', '2026-03-09']);
    // An explicit upper bound is INCLUSIVE, so one written as the next month's
    // first instant names a day of that month, and the window is no whole month.
    expect(shiftRange(['2026-03-01T00:00:00.000Z', '2026-04-01T00:00:00.000Z'], 'previousPeriod'))
      .toEqual(['2026-01-28', '2026-02-28']);
  });
  it('previousPeriod still refuses a bound that is no date', () => {
    let thrown: (Error & { code?: string; status?: number }) | undefined;
    try {
      shiftRange(['2026-03-01', 'the-first-of-never'], 'previousPeriod');
    } catch (e) {
      thrown = e as Error & { code?: string; status?: number };
    }
    expect(thrown).toMatchObject({ code: 'DATASET_INVALID', status: 400 });
  });
  it('previousYear = same window minus one year', () => {
    expect(shiftRange(['2026-03-01', '2026-03-31'], 'previousYear')).toEqual(['2025-03-01', '2025-03-31']);
  });
});

const dataset = DatasetSchema.parse({
  name: 'sales', label: 'Sales', object: 'opportunity', include: ['account'],
  filter: { is_deleted: { $ne: true } },
  dimensions: [{ name: 'region', field: 'account.region', type: 'string' }],
  measures: [
    { name: 'revenue', aggregate: 'sum', field: 'amount' },
    { name: 'won_amount', aggregate: 'sum', field: 'amount', filter: { stage: 'won' } },
    { name: 'win_rate', aggregate: 'sum', derived: { op: 'ratio', of: ['won_amount', 'revenue'] } },
  ],
});

function fakeService(handler: (q: AnalyticsQuery) => AnalyticsResult): IAnalyticsService {
  return {
    query: vi.fn(async (q: AnalyticsQuery) => handler(q)),
    getMeta: async () => [],
  };
}

describe('DatasetExecutor', () => {
  it('combines dataset.filter with runtimeFilter and returns aggregated rows', async () => {
    const svc = fakeService((q) => {
      expect(q.cube).toBe('sales');
      expect(q.where).toEqual({ $and: [{ is_deleted: { $ne: true } }, { region: 'NA' }] });
      return { rows: [{ region: 'NA', revenue: 100 }], fields: [{ name: 'revenue', type: 'number' }] };
    });
    const compiled = compileDataset(dataset);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['region'], measures: ['revenue'], runtimeFilter: { region: 'NA' },
    });
    expect(res.rows).toEqual([{ region: 'NA', revenue: 100 }]);
  });

  it('runs a supplementary query for a measure-scoped filter and merges by dimension', async () => {
    const seen: AnalyticsQuery[] = [];
    const svc = fakeService((q) => {
      seen.push(q);
      if (q.measures.includes('revenue')) return { rows: [{ region: 'NA', revenue: 100 }], fields: [] };
      // won_amount query — scoped with stage=won
      return { rows: [{ region: 'NA', won_amount: 60 }], fields: [] };
    });
    const compiled = compileDataset(dataset);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['region'], measures: ['revenue', 'won_amount'],
    });
    // measure filter applied
    const wonQuery = seen.find((q) => q.measures.includes('won_amount'))!;
    expect(wonQuery.where).toEqual({ $and: [{ is_deleted: { $ne: true } }, { stage: 'won' }] });
    expect(res.rows[0]).toMatchObject({ region: 'NA', revenue: 100, won_amount: 60 });
  });

  it('evaluates a derived measure from its (filtered + unfiltered) dependencies', async () => {
    const svc = fakeService((q) =>
      q.measures.includes('won_amount')
        ? { rows: [{ region: 'NA', won_amount: 60 }], fields: [] }
        : { rows: [{ region: 'NA', revenue: 100 }], fields: [] },
    );
    const compiled = compileDataset(dataset);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['region'], measures: ['win_rate'],
    });
    expect(res.rows[0].win_rate).toBe(0.6);
  });

  it('totals groupings re-run the selection per dimension subset (#1753)', async () => {
    const matrix = DatasetSchema.parse({
      name: 'hours', label: 'Hours', object: 'task',
      dimensions: [
        { name: 'owner', field: 'owner', type: 'string' },
        { name: 'status', field: 'status', type: 'string' },
      ],
      measures: [{ name: 'avg_hours', aggregate: 'avg', field: 'est_hours' }],
    });
    const seen: AnalyticsQuery[] = [];
    const svc = fakeService((q) => {
      seen.push(q);
      const dims = (q.dimensions ?? []).join(',');
      if (dims === 'owner,status') return { rows: [{ owner: 'alice', status: 'done', avg_hours: 2 }], fields: [] };
      if (dims === 'owner') return { rows: [{ owner: 'alice', avg_hours: 3 }], fields: [] };
      if (dims === 'status') return { rows: [{ status: 'done', avg_hours: 4 }], fields: [] };
      // grand total — the TRUE avg over all rows, not an avg of bucket avgs
      return { rows: [{ avg_hours: 3.5 }], fields: [] };
    });
    const compiled = compileDataset(matrix);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['owner', 'status'], measures: ['avg_hours'],
      order: { avg_hours: 'desc' }, limit: 50,
      totals: { groupings: [['owner'], ['status'], []] },
    });
    expect(res.rows).toEqual([{ owner: 'alice', status: 'done', avg_hours: 2 }]);
    expect(res.totals).toEqual([
      { dimensions: ['owner'], rows: [{ owner: 'alice', avg_hours: 3 }] },
      { dimensions: ['status'], rows: [{ status: 'done', avg_hours: 4 }] },
      { dimensions: [], rows: [{ avg_hours: 3.5 }] },
    ]);
    // primary query keeps order/limit; totals queries drop them (totals cover
    // the full selection, and an order key may reference a dropped dimension)
    const primary = seen.find((q) => (q.dimensions ?? []).length === 2)!;
    expect(primary.order).toEqual({ avg_hours: 'desc' });
    expect(primary.limit).toBe(50);
    for (const q of seen.filter((s) => (s.dimensions ?? []).length < 2)) {
      expect(q.order).toBeUndefined();
      expect(q.limit).toBeUndefined();
    }
  });

  it('totals carry measure-scoped filters and derived measures', async () => {
    const svc = fakeService((q) => {
      const grandTotal = (q.dimensions ?? []).length === 0;
      if (q.measures.includes('won_amount')) {
        // measure-scoped filter must also reach the totals query
        expect(JSON.stringify(q.where)).toContain('"stage":"won"');
        return { rows: [grandTotal ? { won_amount: 120 } : { region: 'NA', won_amount: 60 }], fields: [] };
      }
      return { rows: [grandTotal ? { revenue: 200 } : { region: 'NA', revenue: 100 }], fields: [] };
    });
    const compiled = compileDataset(dataset);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['region'], measures: ['win_rate'],
      totals: { groupings: [[]] },
    });
    expect(res.rows[0].win_rate).toBe(0.6);
    expect(res.totals).toEqual([{ dimensions: [], rows: [{ revenue: 200, won_amount: 120, win_rate: 0.6 }] }]);
  });

  it('rejects a totals grouping that is not a subset of the selected dimensions', async () => {
    const svc = fakeService(() => ({ rows: [], fields: [] }));
    const compiled = compileDataset(dataset);
    await expect(
      new DatasetExecutor(svc).execute(compiled, {
        dimensions: ['region'], measures: ['revenue'],
        totals: { groupings: [['stage']] },
      }),
    ).rejects.toThrow(/not a subset of the selected dimensions/);
  });

  it('compareTo runs a shifted query and attaches <measure>__compare', async () => {
    const seen: AnalyticsQuery[] = [];
    const svc = fakeService((q) => {
      seen.push(q);
      const isShifted = JSON.stringify(q.timeDimensions).includes('2025-12');
      return { rows: [{ region: 'NA', revenue: isShifted ? 80 : 100 }], fields: [] };
    });
    const compiled = compileDataset(dataset);
    const res = await new DatasetExecutor(svc).execute(compiled, {
      dimensions: ['region'], measures: ['revenue'],
      timeDimensions: [{ dimension: 'close_date', dateRange: ['2026-01-01', '2026-01-31'] }],
      compareTo: { kind: 'previousPeriod', dimension: 'close_date' },
    });
    expect(res.rows[0]).toMatchObject({ region: 'NA', revenue: 100, revenue__compare: 80 });
    // the shifted query used the previous period
    const shifted = seen.find((q) => JSON.stringify(q.timeDimensions).includes('2025-12'))!;
    expect(shifted.timeDimensions![0].dateRange).toEqual(['2025-12-01', '2025-12-31']);
  });
});
