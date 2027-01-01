// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47076] An explicit window whose first bound is after its last is refused at
 * each public door of the service, on the text the caller wrote, and a window
 * no caller wrote the wrong way round is answered (`date-range-order.ts`).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveFilterToken } from '@objectstack/core';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { DatasetSchema } from '@objectstack/spec/ui';
import type { IAnalyticsService } from '@objectstack/spec/contracts';
import { AnalyticsService } from '../analytics-service.js';
import { assertDateRangesInOrder } from '../date-range-order.js';

const CTX = { tenantId: 'org_A' } as ExecutionContext;
const DATASET = DatasetSchema.parse({
  name: 'events', label: 'Events', object: 'events', include: [],
  dimensions: [{ name: 'created_at', field: 'created_at', type: 'date' }, { name: 'probe', field: 'probe', type: 'string' }],
  measures: [{ name: 'count', aggregate: 'count' }],
});

type Refusal = Error & { code?: string; status?: number };
const refusalOf = async (thunk: () => unknown): Promise<Refusal | undefined> => {
  try {
    await thunk();
    return undefined;
  } catch (e) {
    return e as Refusal;
  }
};

describe('assertDateRangesInOrder', () => {
  const judge = (...range: unknown[]) => refusalOf(() => assertDateRangesInOrder([{ dateRange: 'this_year' }, { dateRange: range }]));

  it('answers 400 and names both days as they were asked', async () => {
    expect(await judge('2026-12-31', '2026-12-01')).toMatchObject({
      code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED',
      status: 400,
      message: 'The date range is the wrong way round: it starts on 2026-12-31 and ends on 2026-12-01. '
        + 'Put the earlier date first. For a single day, use that day as both the start and the end.',
    });
  });

  it.each([
    ['two instants', '2026-12-31T00:00:00Z', '2026-12-01T00:00:00Z'],
    ['one millisecond', '2026-12-01T00:00:00.001Z', '2026-12-01T00:00:00.000Z'],
    ['offsets whose texts sort the other way', '2026-12-01T00:00:00-05:00', '2026-12-01T04:00:00Z'],
    ['a day after an instant', '2026-12-31', '2026-12-01T00:00:00Z'],
    ['an instant after a day', '2026-12-31T00:00:00Z', '2026-12-01'],
    // Midnight of 31 December comes first at UTC+14: 10:00Z of the 30th.
    ['a day that has begun in no zone', '2026-12-31', '2026-12-30T09:59:59Z'],
    ['a day that is over in every zone', '2026-12-31T12:00:00Z', '2026-12-30'],
  ])('refuses %s: %s to %s', async (_name, start, end) => {
    expect((await judge(start, end))?.status).toBe(400);
  });

  it.each([
    ['a single day', '2026-12-01', '2026-12-01'],
    ['a single instant, written with two offsets', '2026-12-01T00:00:00-05:00', '2026-12-01T05:00:00Z'],
    ['offsets whose texts sort the wrong way', '2026-12-02T00:00:00+14:00', '2026-12-01T11:00:00Z'],
    ['an instant inside the last day', '2026-12-31T18:00:00Z', '2026-12-31'],
    ['an instant that some zone still reads as the last day', '2026-12-31T11:59:59Z', '2026-12-30'],
    ['a first day that has begun in some zone', '2026-12-31', '2026-12-30T10:00:00Z'],
    ['no upper end', '2026-12-31', '9999-12-31'],
    ['date macros', '{current_month_start}', '{yesterday}'],
    ['a date macro beside a day', '{today}', '2020-01-01'],
    ['a text that is no date', '2026-12-31', 'garbage'],
    ['a day that does not exist', '2026-12-31', '2026-02-30'],
  ])('lets %s pass: %s to %s', async (_name, start, end) => {
    expect(await judge(start, end)).toBeUndefined();
  });

  // [#47272] Two macros, whatever today is.
  it.each([
    ['{today}', '{7_days_ago}'],
    ['{tomorrow}', '{today}'],
    ['{current_month_start}', '{last_month_end}'],
    ['{next_week_start}', '{current_week_end}'],
    ['{now}', '{1_minute_ago}'],
    ['${today}', '{2_years_ago}'],
    ['{today}', '{1_month_ago}'],
    // The bound of a week beside a month, reversed by more than a weekday can move it.
    ['{current_week_start}', '{last_month_start}'],
    ['{next_year_start}', '{last_week_start}'],
    // Under way in no time zone.
    ['{today}', '{39_hours_ago}'],
  ])('refuses macros that are reversed on every day: %s to %s', async (start, end) => {
    const err = await judge(start, end);
    expect(err).toMatchObject({ code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED', status: 400 });
    expect(err?.message).toContain(`starts on ${start} and ends on ${end}`);
  });

  describe('on a day that leaves the period empty', () => {
    afterEach(() => { vi.useRealTimers(); });
    it.each([
      ['the first of a month', '2026-12-01T12:00:00Z', '{current_month_start}', '{yesterday}'],
      ['a Monday', '2026-11-30T12:00:00Z', '{current_week_start}', '{yesterday}'],
      ['the last of a month', '2026-12-31T12:00:00Z', '{tomorrow}', '{current_month_end}'],
      // In order only in March of a common year, whose month before has 28 days.
      ['a month that follows a longer one than February', '2026-12-15T12:00:00Z', '{28_days_ago}', '{1_month_ago}'],
      // In order only while a leap day lies less than a year back: 441 days from this one.
      ['a year with no leap day in it', '2026-12-15T12:00:00Z', '{1_year_ago}', '{366_days_ago}'],
      ['a week that lies in one month', '2026-12-15T12:00:00Z', '{current_week_start}', '{last_month_end}'],
      // In order only when 1 January is a Sunday: 2574 days from this one, on no day of the four years asked.
      ['a year that does not start on a Sunday', '2026-12-15T12:00:00Z', '{current_week_end}', '{current_year_start}'],
      ['the small hours', '2026-12-15T00:30:00Z', '{today}', '{20_hours_ago}'],
      ['the evening', '2026-12-15T23:30:00Z', '{40_hours_from_now}', '{tomorrow}'],
    ])('answers macros in order on other days: %s', async (_name, now, start, end) => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
      expect(await judge(start, end)).toBeUndefined();
    });
  });

  // The walk asks a few days of each month; the calendar repeats after 28 years.
  it('refuses a pair of day macros only when all 10,227 days of 28 years have it reversed', async () => {
    const macros = ['today', '31_days_ago', '366_days_ago', '1_month_ago', '1_year_ago', 'current_week_end', 'last_month_end', 'current_quarter_end', 'current_year_start'];
    const start = Date.parse('2026-12-15T12:00:00Z');
    const days = macros.map((macro) => Array.from({ length: 10_227 }, (_, day) => String(resolveFilterToken(macro, { now: new Date(start + day * 86_400_000) }))));
    // Always reversed, but by less than another weekday could move it: answered.
    const tooClose = ['{current_week_end} {last_month_end}'];
    const wrong: string[] = [];
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(start) });
    try {
      for (const [i, from] of macros.entries()) {
        for (const [j, to] of macros.entries()) {
          const pair = `{${from}} {${to}}`;
          const always = days[i].every((day, k) => day > days[j][k]);
          const refused = (await judge(`{${from}}`, `{${to}}`)) !== undefined;
          if (refused !== (always && !tooClose.includes(pair))) wrong.push(pair);
        }
      }
    } finally {
      vi.useRealTimers();
    }
    expect(wrong).toEqual([]);
  });

  it('judges the first four different pairs of macros in a list, and answers the rest', async () => {
    const ranges = (...pairs: string[][]) => refusalOf(() => assertDateRangesInOrder(pairs.map((dateRange) => ({ dateRange }))));
    const ago = (days: number) => [`{${days}_days_ago}`, '{today}'];
    const always = ['{today}', '{7_days_ago}'];
    expect((await ranges(ago(1), ago(2), ago(1), ago(3), ago(2), always))?.status).toBe(400);
    expect(await ranges(ago(1), ago(2), ago(3), ago(4), always)).toBeUndefined();
    // Two typed days are compared at once, however many there are.
    expect((await ranges(ago(1), ago(2), ago(3), ago(4), ['2026-12-31', '2026-12-01']))?.status).toBe(400);
  });

  it('does not judge a macro whose name is longer than 32 characters', async () => {
    const ago = (length: number) => `${'7'.padStart(length - '_days_ago'.length, '0')}_days_ago`;
    for (const wrap of [(name: string) => `{${name}}`, (name: string) => `\${${name}}`]) {
      expect((await judge('{today}', wrap(ago(32))))?.status).toBe(400);
      expect(await judge('{today}', wrap(ago(33)))).toBeUndefined();
      expect(await judge(wrap(ago(33).replace('ago', 'from_now')), '{today}')).toBeUndefined();
    }
  });

  it('leaves a macro past every date there is to its own refusal', async () => {
    expect(await judge('{300000_years_from_now}', '{today}')).toBeUndefined();
    expect(await judge('{today}', '{current_user_id}')).toBeUndefined();
  });

  it('leaves an array that is no pair of texts to its own refusal', async () => {
    for (const range of [[], ['2026-01-01'], ['2026-03-01', '2026-02-01', '2026-01-01'], [null, null]]) {
      expect(await judge(...range)).toBeUndefined();
    }
  });
});

// ── the doors ────────────────────────────────────────────────────────────────

const objectql = () => new AnalyticsService({
  queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
  executeAggregate: async () => [],
});
const native = () => new AnalyticsService({
  queryCapabilities: () => ({ nativeSql: true, objectqlAggregate: false, inMemory: false }),
  executeRawSql: async () => [],
});
const preview = () => new AnalyticsService({
  queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: true, inMemory: false }),
  executeAggregate: async () => [],
  draftRowsResolver: async () => [{ id: 'a', created_at: '2026-01-01T12:00:00.000Z' }],
});
const delegated = () => new AnalyticsService({
  queryCapabilities: () => ({ nativeSql: false, objectqlAggregate: false, inMemory: true }),
  fallbackService: { query: async () => ({ rows: [], fields: [] }), getMeta: async () => [], generateSql: async () => ({ sql: '', params: [] }) } as IAnalyticsService,
});

const selection = (dateRange: readonly string[], extra = {}) =>
  ({ dimensions: ['probe'], measures: ['count'], timeDimensions: [{ dimension: 'created_at', dateRange }], ...extra }) as never;
const cube = (dateRange: readonly string[]) =>
  ({ cube: 'events', measures: ['count'], timeDimensions: [{ dimension: 'created_at', dateRange }] }) as never;

const DOORS: Array<[string, (r: readonly string[]) => Promise<unknown>]> = [
  ['queryDataset, ObjectQL', (r) => objectql().queryDataset(DATASET, selection(r), CTX)],
  ['queryDataset, native SQL', (r) => native().queryDataset(DATASET, selection(r), CTX)],
  ['queryDataset, draft preview', (r) => preview().queryDataset(DATASET, selection(r), CTX, { previewDrafts: true })],
  ['queryDataset, a delegated service', (r) => delegated().queryDataset(DATASET, selection(r), CTX)],
  ['queryDataset with a comparison', (r) => objectql().queryDataset(DATASET, selection(r, { compareTo: { kind: 'previousPeriod' } }), CTX)],
  ['query', (r) => objectql().query(cube(r), CTX)],
  ['generateSql', (r) => native().generateSql(cube(r), CTX)],
];

describe.each(DOORS)('%s', (_door, ask) => {
  it('refuses two dates the wrong way round and names both', async () => {
    const err = await refusalOf(() => ask(['2026-12-31', '2026-12-01']));
    expect(err).toMatchObject({ code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED', status: 400 });
    expect(err?.message).toContain('starts on 2026-12-31 and ends on 2026-12-01');
  });

  it('refuses date macros that name an empty period every day (#47272)', async () => {
    expect(await refusalOf(() => ask(['{today}', '{7_days_ago}']))).toMatchObject({ code: 'ANALYTICS_DATE_RANGE_UNRECOGNIZED', status: 400 });
  });

  describe('on the 1st of a month', () => {
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T12:00:00Z') }); });
    afterEach(() => { vi.useRealTimers(); });
    it('answers date macros that name an empty period today', async () => {
      expect(await refusalOf(() => ask(['{current_month_start}', '{yesterday}']))).toBeUndefined();
    });
  });

  it('answers a single day', async () => {
    expect(await refusalOf(() => ask(['2026-12-01', '2026-12-01']))).toBeUndefined();
  });
});
