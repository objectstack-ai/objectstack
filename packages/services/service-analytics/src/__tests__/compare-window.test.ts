// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46033] A `compareTo` whose window is written with instants, in a workspace
 * outside UTC. `shiftRange` read each instant on the UTC calendar and the query
 * read the bare days it answered in the workspace's zone, so the comparison was
 * taken over other days than the ones just before the window.
 *
 * Read off the wire: the `dateRange` the comparison pass is given.
 */

import { describe, it, expect, vi } from 'vitest';
import type { AnalyticsQuery, IAnalyticsService } from '@objectstack/spec/contracts';
import { DatasetSchema } from '@objectstack/spec/ui';
import { compileDataset } from '../dataset-compiler.js';
import { DatasetExecutor, type ComparisonReadRequest } from '../dataset-executor.js';

const visits = DatasetSchema.parse({
  name: 'visits', label: 'Visits', object: 'visit',
  dimensions: [{ name: 'at', field: 'at', type: 'date', dateGranularity: 'day' }],
  measures: [{ name: 'count', aggregate: 'count' }],
});

type Granularity = 'day' | 'week' | 'month' | 'quarter';
type Kind = 'previousPeriod' | 'previousYear';
type Bounds = [string, string];

/** The comparison pass's window, and its rows after `groups` (day → count) came back from that pass. */
async function compare(
  dateRange: Bounds, kind: Kind, timezone: string,
  opts: { groups?: Record<string, number>; isDateColumn?: boolean; granularity?: Granularity | null } = {},
): Promise<{ window: Bounds; rows: Record<string, unknown>[] }> {
  const seen: AnalyticsQuery[] = [];
  const service: IAnalyticsService = {
    query: vi.fn(async (q: AnalyticsQuery) => {
      seen.push(q);
      const rows = seen.length === 2 ? Object.entries(opts.groups ?? {}).map(([at, count]) => ({ at, count })) : [];
      return { rows, fields: [] };
    }),
    getMeta: async () => [],
  };
  const comparison: ComparisonReadRequest = { isDateColumn: () => opts.isDateColumn ?? false };
  const { rows } = await new DatasetExecutor(service).execute(compileDataset(visits), {
    dimensions: opts.granularity === null ? [] : ['at'], measures: ['count'],
    timeDimensions: [{ dimension: 'at', dateRange, ...(opts.granularity ? { granularity: opts.granularity } : {}) }],
    compareTo: { kind }, timezone,
  }, undefined, { comparison });
  expect(seen).toHaveLength(2);
  return { window: seen[1].timeDimensions![0].dateRange as Bounds, rows };
}

const window = async (...args: Parameters<typeof compare>) => (await compare(...args)).window;

describe('compareTo — a window of whole days in the workspace zone steps back by those days', () => {
  it.each<[string, string, Bounds, Kind, Bounds]>([
    ['March in Shanghai', 'Asia/Shanghai', ['2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z'], 'previousPeriod', ['2026-02-01', '2026-02-28']],
    ['the same, a year before', 'Asia/Shanghai', ['2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z'], 'previousYear', ['2025-03-01', '2025-03-31']],
    // New York's clock goes forward on 8 March 2026 and back on 1 November.
    ['March in New York, over the change of the clock', 'America/New_York', ['2026-03-01T05:00:00.000Z', '2026-04-01T03:59:59.999Z'], 'previousPeriod', ['2026-02-01', '2026-02-28']],
    ['a week in New York, over the change', 'America/New_York', ['2026-03-05T05:00:00.000Z', '2026-03-12T03:59:59.999Z'], 'previousPeriod', ['2026-02-26', '2026-03-04']],
    ['November in New York, over the change back', 'America/New_York', ['2026-11-01T04:00:00.000Z', '2026-12-01T04:59:59.999Z'], 'previousPeriod', ['2026-10-01', '2026-10-31']],
    ['bare days', 'Asia/Shanghai', ['2026-03-01', '2026-03-31'], 'previousPeriod', ['2026-02-01', '2026-02-28']],
  ])('%s', async (_name, timezone, range, kind, expected) => {
    expect(await window(range, kind, timezone)).toEqual(expected);
  });
});

describe('compareTo — a window of whole days in UTC only is compared with instants', () => {
  const MARCH_UTC: Bounds = ['2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z'];

  it.each(['Asia/Shanghai', 'America/New_York'])('no zone moves it (%s)', async (timezone) => {
    expect(await window(MARCH_UTC, 'previousPeriod', timezone)).toEqual(['2026-02-01T00:00:00.000Z', '2026-02-28T23:59:59.999Z']);
    expect(await window(MARCH_UTC, 'previousYear', timezone)).toEqual(['2025-03-01T00:00:00.000Z', '2025-03-31T23:59:59.999Z']);
  });

  // March of UTC opens a day in London too, and closes an hour before London's April (#46033).
  it.each(['Europe/London', 'Europe/Lisbon'])('February, where the midnight of winter is UTC\'s (%s)', async (timezone) => {
    expect(await window(MARCH_UTC, 'previousPeriod', timezone)).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('counts the buckets from the days of UTC, not from the hours before them', async () => {
    // April of UTC opens in New York on 31 March, in the first quarter.
    const { rows } = await compare(['2026-04-01T00:00:00.000Z', '2026-04-30T23:59:59.999Z'], 'previousPeriod', 'America/New_York',
      { granularity: 'quarter', groups: { '2026-Q1': 744 } });
    expect(rows).toContainEqual(expect.objectContaining({ at: '2026-Q2', count__compare: 744 }));
  });

  it('a workspace in UTC has one answer, the bare days', async () => {
    expect(await window(MARCH_UTC, 'previousPeriod', 'UTC')).toEqual(['2026-02-01', '2026-02-28']);
  });

  it('lines the buckets up by the days they fall on in the workspace', async () => {
    // In New York the window opens on the evening of 28 February, its earlier one on that of 31 January.
    const { rows } = await compare(MARCH_UTC, 'previousPeriod', 'America/New_York', { groups: { '2026-01-31': 3, '2026-02-01': 5 } });
    const beside = Object.fromEntries(rows.map((row) => [row.at, row.count__compare]));
    expect(beside['2026-02-28']).toBe(3);
    expect(beside['2026-03-01']).toBe(5);
    expect(Object.keys(beside)).not.toContain('2026-01-31');
  });
});

describe('compareTo — a window that opens partway through a day', () => {
  it('is compared with the same length of time just before it', async () => {
    expect(await window(['2026-03-10T10:00:00.000Z', '2026-03-11T09:59:59.999Z'], 'previousPeriod', 'Asia/Shanghai', { granularity: null }))
      .toEqual(['2026-03-09T10:00:00.000Z', '2026-03-10T09:59:59.999Z']);
  });

  it('is compared by its whole days when the answer is cut into days or longer, so that the buckets add up to the total', async () => {
    // 08:00 of 1 March to the end of the month.
    const range: Bounds = ['2026-03-01T08:00:00.000Z', '2026-03-31'];
    const { window: compared, rows } = await compare(range, 'previousPeriod', 'UTC', { granularity: 'month', groups: { '2026-02': 672 } });
    expect(compared).toEqual(['2026-02-01', '2026-02-28']);
    expect(rows).toEqual([expect.objectContaining({ at: '2026-03', count__compare: 672 })]);
  });

  it('is compared with the same times of day a year before, on the clock of the workspace', async () => {
    // 09:00 to 17:00 in New York: winter time on 10 March 2027, summer time on 10 March 2026.
    expect(await window(['2027-03-10T14:00:00.000Z', '2027-03-10T22:00:00.000Z'], 'previousYear', 'America/New_York'))
      .toEqual(['2026-03-10T13:00:00.000Z', '2026-03-10T21:00:00.000Z']);
  });
});

it('compareTo — a `date` column is moved by the days its bounds are written on', async () => {
  expect(await window(['2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z'], 'previousPeriod', 'Asia/Shanghai', { isDateColumn: true }))
    .toEqual(['2026-02-01', '2026-02-28']);
  // The query reads the days as written, 28 February to 31 March, whatever the workspace.
  expect(await window(['2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z'], 'previousPeriod', 'Asia/Shanghai', { isDateColumn: true }))
    .toEqual(['2026-01-27', '2026-02-27']);
});

it('compareTo — a bound that is no date is still refused by name', async () => {
  await expect(window(['2026-03-01T00:00:00Z', 'never'], 'previousPeriod', 'Asia/Shanghai')).rejects.toThrow('invalid date in dateRange: "never"');
  for (const isDateColumn of [false, true]) {
    await expect(window(['03/01/2026', '03/31/2026'], 'previousPeriod', 'Asia/Shanghai', { isDateColumn })).rejects.toThrow('invalid date in dateRange: "03/01/2026"');
  }
});
