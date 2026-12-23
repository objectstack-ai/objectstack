// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.
//
// ADR-0037 P3 — draft data preview: the evaluator computes a dataset
// selection over pending seed-draft rows in memory, and queryDataset routes
// through it (bypassing the engine entirely) when previewDrafts is set and a
// pending seed exists.

import { describe, it, expect, vi } from 'vitest';
import { DatasetSchema } from '@objectstack/spec/ui';
import { AnalyticsService } from '../analytics-service.js';
import { AnalyticsServicePlugin } from '../plugin.js';
import { evaluateAnalyticsQueryOverRows, bucketDate, matchesWhere } from '../preview-evaluator.js';
import type { Cube } from '@objectstack/spec/data';
import type { AnalyticsQuery } from '@objectstack/spec/contracts';

const SEED_ROWS = [
  { title: 'Flight', amount: 1200, category: 'travel', spent_on: '2026-05-03' },
  { title: 'Hotel', amount: 800, category: 'travel', spent_on: '2026-05-12' },
  { title: 'Lunch', amount: 60, category: 'meals', spent_on: '2026-06-01' },
  { title: 'Dinner', amount: 140, category: 'meals', spent_on: '2026-06-02' },
];

const DATASET = DatasetSchema.parse({
  name: 'expense_ds',
  label: 'Expense',
  object: 'expense',
  dimensions: [
    { name: 'category', field: 'category', type: 'string' },
    { name: 'spent_on', field: 'spent_on', type: 'date', dateGranularity: 'month' },
  ],
  measures: [
    { name: 'count', aggregate: 'count' },
    { name: 'total_amount', aggregate: 'sum', field: 'amount' },
  ],
});

function previewService(rows: Record<string, unknown>[] | null) {
  // No strategies, no fallback: if the engine path is ever reached the call
  // throws — which is exactly how we prove preview bypasses it.
  return new AnalyticsService({
    draftRowsResolver: vi.fn(async () => rows),
  });
}

describe('queryDataset({ previewDrafts }) — seed-overlay preview', () => {
  it('charts the drafted seed rows without touching the engine', async () => {
    const result = await previewService(SEED_ROWS).queryDataset(
      DATASET,
      { dimensions: ['category'], measures: ['count', 'total_amount'] },
      undefined,
      { previewDrafts: true },
    );
    const byCat = Object.fromEntries(result.rows.map((r) => [r.category, r]));
    expect(byCat.travel).toMatchObject({ count: 2, total_amount: 2000 });
    expect(byCat.meals).toMatchObject({ count: 2, total_amount: 200 });
  });

  it('buckets date dimensions by the dataset granularity (month)', async () => {
    const result = await previewService(SEED_ROWS).queryDataset(
      DATASET,
      { dimensions: ['spent_on'], measures: ['total_amount'] },
      undefined,
      { previewDrafts: true },
    );
    const byMonth = Object.fromEntries(result.rows.map((r) => [r.spent_on, r.total_amount]));
    expect(byMonth['2026-05']).toBe(2000);
    expect(byMonth['2026-06']).toBe(200);
  });

  it('falls through to the real engine when the object has NO pending seed', async () => {
    // resolver → null ⇒ live-data path ⇒ the bare service (no strategies,
    // no fallback) rejects — proof the preview branch stepped aside.
    await expect(
      previewService(null).queryDataset(
        DATASET,
        { dimensions: ['category'], measures: ['count'] },
        undefined,
        { previewDrafts: true },
      ),
    ).rejects.toThrow();
  });

  it('ignores the flag entirely when no resolver is configured', async () => {
    const svc = new AnalyticsService({});
    await expect(
      svc.queryDataset(DATASET, { dimensions: [], measures: ['count'] }, undefined, { previewDrafts: true }),
    ).rejects.toThrow(); // straight to the (absent) engine — no preview detour
  });
});

describe('[#42669] the plugin reads each pending seed by the package that holds it', () => {
  type SeedRead = { type: string; name: string; state?: string; packageId?: string };
  const refusal = (code: string, status: number) => Object.assign(new Error(code), { code, status });

  /**
   * The metadata protocol's answers for one seed name: the `previewDrafts` list
   * serves one entry per holding package, and the strict draft read answers a
   * named package's own draft, `404 NO_DRAFT` where it holds none, and `409`
   * for a read naming no package over two or more drafts, as the real one does.
   */
  const protocolOver = (drafts: Record<string, Record<string, unknown>[]>, published: string[] = []) => ({
    getMetaItems: async () => ({
      items: [
        ...published.map((_packageId) => ({ name: 'expense_seed', object: 'expense', records: [], _packageId })),
        ...Object.entries(drafts).map(([_packageId, records]) => ({ name: 'expense_seed', object: 'expense', records, _packageId, _draft: true })),
      ],
    }),
    getMetaItem: async ({ packageId }: SeedRead) => {
      const holders = Object.keys(drafts);
      if (packageId === undefined && holders.length > 1) throw refusal('RESOURCE_CONFLICT', 409);
      // …and names the published item's address, which holds no draft.
      if (packageId === undefined && published.length > 0) throw refusal('NO_DRAFT', 404);
      const held = packageId === undefined ? holders[0] : packageId;
      if (held === undefined || !drafts[held]) throw refusal('NO_DRAFT', 404);
      return { item: { object: 'expense', records: drafts[held] } };
    },
  });

  async function previewOver(protocol: unknown) {
    const warn = vi.fn();
    const logger = { debug() {}, info() {}, warn, error() {}, trace() {}, fatal() {}, child: () => logger } as Record<string, unknown>;
    const registered: Record<string, unknown> = {};
    // The object's declaration only: the preview reads no stored row.
    const data = {
      getObject: () => ({
        name: 'expense',
        fields: { title: { type: 'text' }, amount: { type: 'number' }, category: { type: 'text' }, spent_on: { type: 'date' } },
      }),
    };
    const provided: Record<string, unknown> = { data, protocol };
    await new AnalyticsServicePlugin({} as never).init({
      getService: (name: string) => provided[name] ?? registered[name],
      registerService: (name: string, svc: unknown) => { registered[name] = svc; },
      replaceService: (name: string, svc: unknown) => { registered[name] = svc; },
      hook: () => {},
      logger,
    } as never);
    const result = (registered.analytics as AnalyticsService).queryDataset(
      DATASET,
      { dimensions: ['category'], measures: ['count', 'total_amount'] },
      undefined,
      { previewDrafts: true },
    );
    return { result, warn };
  }

  it('one seed name drafted in two packages: both packages\' rows are previewed', async () => {
    const { result } = await previewOver(protocolOver({ 'com.acme.a': SEED_ROWS.slice(0, 2), 'com.acme.b': SEED_ROWS.slice(2) }));
    const byCat = Object.fromEntries((await result).rows.map((r) => [r.category, r]));
    expect(byCat.travel).toMatchObject({ count: 2, total_amount: 2000 });
    expect(byCat.meals).toMatchObject({ count: 2, total_amount: 200 });
  });

  it('published in one package and drafted in another: only the draft is previewed', async () => {
    const { result } = await previewOver(protocolOver({ 'com.acme.b': SEED_ROWS.slice(2) }, ['com.acme.a']));
    expect((await result).rows).toEqual([expect.objectContaining({ category: 'meals', count: 2, total_amount: 200 })]);
  });

  it('a draft read that fails for any other reason is reported, never previewed without that seed', async () => {
    const { result, warn } = await previewOver({
      ...protocolOver({ 'com.acme.a': SEED_ROWS }),
      getMetaItem: async () => { throw refusal('RESOURCE_CONFLICT', 409); },
    });
    // The preview steps aside for live data, which this host has none of.
    await expect(result).rejects.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('draft preview resolver failed for "expense"'));
  });
});

describe('evaluateAnalyticsQueryOverRows', () => {
  const CUBE: Cube = {
    name: 'expense_ds',
    sql: 'expense',
    dimensions: {
      category: { type: 'string', sql: 'category' },
      spent_on: { type: 'time', sql: 'spent_on', granularities: ['month'] },
    },
    measures: {
      count: { type: 'count', sql: '*' },
      total_amount: { type: 'sum', sql: 'amount' },
    },
  } as unknown as Cube;

  it('applies Mongo-style where filters', () => {
    const r = evaluateAnalyticsQueryOverRows(
      { measures: ['count'], dimensions: [], where: { category: 'travel' } },
      CUBE,
      SEED_ROWS,
    );
    expect(r.rows[0].count).toBe(2);
    expect(
      evaluateAnalyticsQueryOverRows(
        { measures: ['count'], dimensions: [], where: { amount: { $gte: 800 } } },
        CUBE,
        SEED_ROWS,
      ).rows[0].count,
    ).toBe(2);
  });

  it('filters by timeDimension dateRange and buckets by granularity', () => {
    const r = evaluateAnalyticsQueryOverRows(
      {
        measures: ['total_amount'],
        dimensions: ['spent_on'],
        timeDimensions: [{ dimension: 'spent_on', granularity: 'month', dateRange: ['2026-05-01', '2026-05-31'] }],
      },
      CUBE,
      SEED_ROWS,
    );
    expect(r.rows).toEqual([{ spent_on: '2026-05', total_amount: 2000 }]);
  });

  it('orders and limits', () => {
    const r = evaluateAnalyticsQueryOverRows(
      { measures: ['total_amount'], dimensions: ['category'], order: { total_amount: 'desc' }, limit: 1 },
      CUBE,
      SEED_ROWS,
    );
    expect(r.rows).toEqual([{ category: 'travel', total_amount: 2000 }]);
  });

  it('a zero-dimension query over zero rows still yields one row (count 0)', () => {
    const r = evaluateAnalyticsQueryOverRows({ measures: ['count'], dimensions: [] }, CUBE, []);
    expect(r.rows).toEqual([{ count: 0 }]);
  });

  it('helpers: bucketDate + matchesWhere edge ops', () => {
    expect(bucketDate('2026-06-11', 'quarter')).toBe('2026-Q2');
    expect(bucketDate('not-a-date', 'month')).toBeNull();
    expect(matchesWhere({ a: 'x' }, { $or: [{ a: 'y' }, { a: 'x' }] })).toBe(true);
    expect(matchesWhere({ a: 5 }, { a: { $in: [1, 5] } })).toBe(true);
    expect(matchesWhere({ a: 'Hello World' }, { a: { $contains: 'World' } })).toBe(true);
    // [#36189] case-EXACT, as every live face answers it (#4706 Q2 = A).
    expect(matchesWhere({ a: 'Hello World' }, { a: { $contains: 'world' } })).toBe(false);
  });

  it('a bare-day $lte covers the whole day on a declared datetime — the shared lowering\'s rule, not the matcher\'s (#3777, #5930 step 4)', () => {
    // [ADR-0053 D-D1, amended — #5930 step 4] `matchesWhere` compares the bound
    // it is handed, like every other operator: a bare day is that day's
    // midnight to it. The whole day is the shared lowering's, which
    // `evaluateAnalyticsQueryOverRows` runs with the drafted object's declared
    // types — the same answer the SQL paths give, so a drafted chart shows the
    // numbers the published one will.
    expect(matchesWhere({ at: '2026-07-28T21:40:00.000Z' }, { at: { $lte: '2026-07-28' } })).toBe(false);
    const CUBE = { name: 'c', sql: 'c', dimensions: { id: { sql: 'id', type: 'string' } }, measures: { n: { sql: '*', type: 'count' } } } as unknown as Cube;
    const rows = [
      { id: 'late', at: '2026-07-28T21:40:00.000Z', on: '2026-07-28', note: '2026-07-28 late' },
      { id: 'next', at: '2026-07-29T00:00:00.000Z', on: '2026-07-29', note: '2026-07-29' },
    ];
    const declared = (field: string) => ({ at: 'datetime', on: 'date', note: 'text' } as Record<string, string>)[field];
    const ids = (where: Record<string, unknown>, declaredType?: (field: string) => string | undefined) =>
      evaluateAnalyticsQueryOverRows({ measures: ['n'], dimensions: ['id'], where } as AnalyticsQuery, CUBE, rows.map((r) => ({ ...r })), declaredType)
        .rows.map((r) => String(r.id)).sort();
    // A declared datetime: the whole final day, and not the next midnight.
    expect(ids({ at: { $lte: '2026-07-28' } }, declared)).toEqual(['late']);
    // A declared date: the comparison as written, which orders exactly as the whole day.
    expect(ids({ on: { $lte: '2026-07-28' } }, declared)).toEqual(['late']);
    // A declared text column: as written, as the engine compares it — the
    // `'2026-07-28 late'` text sorts after `'2026-07-28'`.
    expect(ids({ note: { $lte: '2026-07-28' } }, declared)).toEqual([]);
    // No declared type: type-blind (ADR-0053 D-D1 item 7).
    expect(ids({ note: { $lte: '2026-07-28' } })).toEqual(['late']);
    // Full-ISO bounds keep instant semantics.
    expect(ids({ at: { $lte: '2026-07-28T12:00:00.000Z' } }, declared)).toEqual([]);
  });

  it('a timeDimension dateRange keeps the final day of the window on timestamps (#3777)', () => {
    const rows = [
      { spent_at: '2026-05-31T09:15:00.000Z', amount: 70 },
      { spent_at: '2026-05-31T00:00:00.000Z', amount: 5 },
      { spent_at: '2026-06-01T00:00:00.000Z', amount: 900 },
    ];
    const r = evaluateAnalyticsQueryOverRows(
      {
        measures: ['total_amount'],
        dimensions: ['spent_at'],
        timeDimensions: [{ dimension: 'spent_at', granularity: 'month', dateRange: ['2026-05-01', '2026-05-31'] }],
      },
      {
        name: 'expenses',
        sql: 'expenses',
        dimensions: { spent_at: { sql: 'spent_at', type: 'time' } },
        measures: { total_amount: { sql: 'amount', type: 'sum' } },
      } as unknown as Cube,
      rows,
    );
    // Pre-fix the 09:15 row survived only via the `'~'`-suffix trick; the
    // half-open bound keeps it AND excludes June 1st's midnight exactly.
    expect(r.rows).toEqual([{ spent_at: '2026-05', total_amount: 75 }]);
  });

  it('helpers: bucketDate resolves the calendar day in a reference timezone', () => {
    // 2024-03-01T03:00Z is still 2024-02-29 in America/New_York.
    const near = '2024-03-01T03:00:00.000Z';
    expect(bucketDate(near, 'day', 'America/New_York')).toBe('2024-02-29');
    expect(bucketDate(near, 'month', 'America/New_York')).toBe('2024-02');
    // Unset / UTC keep the historical UTC bucketing.
    expect(bucketDate(near, 'day')).toBe('2024-03-01');
    expect(bucketDate(near, 'day', 'UTC')).toBe('2024-03-01');
  });
});
