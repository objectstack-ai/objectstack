/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

import { describe, it, expect, afterEach } from 'vitest';
import {
  shiftFilterByCompareTo,
  shiftRepeatedPeriod,
  comparedBucketPairing,
  compareToTrendLabelKey,
  comparePeriodLabelKey,
  type CompareToConfig,
} from '../compare-to';
import { setDisplayTimeZone } from '../date-display';

describe('shiftFilterByCompareTo', () => {
  // Fixed reference: Monday 2026-05-25 (Q2 2026, week starts Monday).
  const now = new Date(2026, 4, 25, 12, 30, 0);

  describe('previousPeriod', () => {
    it('a quarter compares with the quarter before it', () => {
      const filter = {
        created_at: {
          $gte: '{current_quarter_start}',
          $lte: '{current_quarter_end}',
        },
      };
      const out = shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, now);
      // Q2 2026 → Q1 2026 (2026-01-01 .. 2026-03-31)
      expect(out!.created_at.$gte).toBe('2026-01-01');
      expect(out!.created_at.$lte).toBe('2026-03-31');
    });

    it('one day compares with the day before it', () => {
      const out = shiftFilterByCompareTo({ at: '{today}' }, { kind: 'previousPeriod' }, now);
      expect(out!.at).toBe('2026-05-24');
    });

    it('a month compares with the whole month before it', () => {
      const out = shiftFilterByCompareTo(
        { d: { $gte: '{month_start}', $lte: '{month_end}' } },
        { kind: 'previousPeriod' },
        now,
      );
      // May 2026 → April 2026
      expect(out!.d.$gte).toBe('2026-04-01');
      expect(out!.d.$lte).toBe('2026-04-30');
    });

    it('has nothing to compare when the filter dates nothing', () => {
      expect(shiftFilterByCompareTo({ status: 'open' }, { kind: 'previousPeriod' }, now)).toBeUndefined();
      expect(shiftFilterByCompareTo(undefined, { kind: 'previousPeriod' }, now)).toBeUndefined();
    });
  });

  // objectstack#30140. A forward window used to keep its own tokens (or, for
  // the rolling window, move only its start), so the comparison read the
  // window against itself and the delta was 0.
  describe('previousPeriod on a forward window', () => {
    // Monday 2026-05-25: next month is June, next quarter Q3.
    it('next month compares with this month', () => {
      const out = shiftFilterByCompareTo(
        { d: { $gte: '{next_month_start}', $lte: '{next_month_end}' } },
        { kind: 'previousPeriod' },
        now,
      );
      expect(out!.d).toEqual({ $gte: '2026-05-01', $lte: '2026-05-31' });
    });

    it('next quarter compares with this quarter', () => {
      const out = shiftFilterByCompareTo(
        { d: { $gte: '{next_quarter_start}', $lte: '{next_quarter_end}' } },
        { kind: 'previousPeriod' },
        now,
      );
      expect(out!.d).toEqual({ $gte: '2026-04-01', $lte: '2026-06-30' });
    });

    it('steps back once, across a year boundary too', () => {
      // From 2026-12-10, next month and next quarter are in 2027; the period
      // before each is December and Q4 2026, never November or Q3.
      const dec = new Date(2026, 11, 10, 12, 0);
      expect(
        shiftFilterByCompareTo(
          { d: { $gte: '{next_month_start}', $lte: '{next_month_end}' } },
          { kind: 'previousPeriod' },
          dec,
        )!.d,
      ).toEqual({ $gte: '2026-12-01', $lte: '2026-12-31' });
      expect(
        shiftFilterByCompareTo(
          { d: { $gte: '{next_quarter_start}', $lte: '{next_quarter_end}' } },
          { kind: 'previousPeriod' },
          dec,
        )!.d,
      ).toEqual({ $gte: '2026-10-01', $lte: '2026-12-31' });
    });

    it('today … 30 days from now compares with the 31 days that end yesterday', () => {
      // Current window: 2026-05-25 .. 2026-06-24, 31 days.
      const out = shiftFilterByCompareTo(
        { d: { $gte: '{today}', $lte: '{30_days_from_now}' } },
        { kind: 'previousPeriod' },
        now,
      );
      expect(out!.d).toEqual({ $gte: '2026-04-24', $lte: '2026-05-24' });
    });

    it('moves a $between rolling window the same way', () => {
      const out = shiftFilterByCompareTo(
        { d: { $between: ['{today}', '{7_days_from_now}'] } },
        { kind: 'previousPeriod' },
        now,
      );
      // Current 2026-05-25 .. 2026-06-01 (8 days) → 2026-05-17 .. 2026-05-24.
      expect(out!.d.$between).toEqual(['2026-05-17', '2026-05-24']);
    });

    it('has nothing to compare when a window is open on one side', () => {
      const shift = (filter: unknown) => shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, now);
      expect(shift({ d: { $lte: '{30_days_from_now}' } })).toBeUndefined();
      expect(shift({ d: { $gte: '{current_year_start}' } })).toBeUndefined();
      // Two fields are two conditions, not one window.
      expect(shift({ a: { $gte: '{today}' }, b: { $lte: '{30_days_from_now}' } })).toBeUndefined();
    });
  });

  // objectstack#30197. A window that is already past (`{yesterday}`, `last_*`)
  // kept its tokens and was compared with itself; a backward rolling window
  // (`{N_days_ago}` … `{today}`, N + 1 days) moved only its end.
  describe('previousPeriod on an already-past window', () => {
    // Monday 2026-05-25.
    const shift = (filter: unknown) => shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, now) as any;

    it('yesterday compares with the day before it', () => {
      expect(shift({ d: '{yesterday}' }).d).toBe('2026-05-23');
    });

    it('last week compares with the week before last', () => {
      expect(shift({ d: { $gte: '{last_week_start}', $lte: '{last_week_end}' } }).d)
        .toEqual({ $gte: '2026-05-11', $lte: '2026-05-17' });
    });

    it('last month compares with the month before last, whatever their lengths', () => {
      expect(shift({ d: { $gte: '{last_month_start}', $lte: '{last_month_end}' } }).d)
        .toEqual({ $gte: '2026-03-01', $lte: '2026-03-31' });
      // From 2026-03-31: last month is February, the one before it January.
      expect(
        shiftFilterByCompareTo(
          { d: { $gte: '{last_month_start}', $lte: '{last_month_end}' } },
          { kind: 'previousPeriod' },
          new Date(2026, 2, 31, 12, 0),
        )!.d,
      ).toEqual({ $gte: '2026-01-01', $lte: '2026-01-31' });
    });

    it('last quarter and last year compare with the ones before them, across a year boundary', () => {
      expect(shift({ d: { $gte: '{last_quarter_start}', $lte: '{last_quarter_end}' } }).d)
        .toEqual({ $gte: '2025-10-01', $lte: '2025-12-31' });
      expect(shift({ d: { $gte: '{last_year_start}', $lte: '{last_year_end}' } }).d)
        .toEqual({ $gte: '2024-01-01', $lte: '2024-12-31' });
    });

    it('N days ago … today compares with the N + 1 days before it', () => {
      // Current window: 2026-05-18 .. 2026-05-25, 8 days.
      expect(shift({ d: { $gte: '{7_days_ago}', $lte: '{today}' } }).d)
        .toEqual({ $gte: '2026-05-10', $lte: '2026-05-17' });
      expect(shift({ d: { $between: ['{30_days_ago}', '{today}'] } }).d.$between)
        .toEqual(['2026-03-25', '2026-04-24']);
    });

    it('two whole months compare with the two before them, never overlapping', () => {
      // April and May 2026.
      expect(shift({ d: { $gte: '{last_month_start}', $lte: '{current_month_end}' } }).d)
        .toEqual({ $gte: '2026-02-01', $lte: '2026-03-31' });
    });
  });

  // objectstack#45811 — the object path steps the RESOLVED window back by the
  // rule the dataset executor uses (`previousWindow`), instead of renaming the
  // date words it is written with.
  describe('previousPeriod on the resolved window (objectstack#45811)', () => {
    const shift = (filter: unknown, at = now) =>
      shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, at) as any;

    it('a hand-picked range compares with the same number of days before it, not with itself', () => {
      // 3 to 20 March 2026, 18 days.
      expect(shift({ d: { $gte: '2026-03-03', $lte: '2026-03-20' } }).d)
        .toEqual({ $gte: '2026-02-13', $lte: '2026-03-02' });
      expect(shift({ d: '2026-03-03' }).d).toBe('2026-03-02');
    });

    it('hand-picked whole months step back by their number of months', () => {
      expect(shift({ d: { $gte: '2026-03-01', $lte: '2026-03-31' } }).d)
        .toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
      expect(shift({ d: { $gte: '2026-02-01', $lte: '2026-04-30' } }).d)
        .toEqual({ $gte: '2025-11-01', $lte: '2026-01-31' });
    });

    it('reads a bound written as an instant as its UTC day, and an excluded bound as outside the window', () => {
      expect(shift({ d: { $gte: '2026-03-01T00:00:00Z', $lte: '2026-03-31T23:59:59.999Z' } }).d)
        .toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
      expect(shift({ d: { $gte: new Date('2026-03-10T00:00:00Z'), $lte: new Date('2026-03-12T00:00:00Z') } }).d)
        .toEqual({ $gte: '2026-03-07', $lte: '2026-03-09' });
      expect(shift({ d: { $gte: '{current_month_start}', $lt: '{next_month_start}' } }).d)
        .toEqual({ $gte: '2026-04-01', $lt: '2026-05-01' });
      expect(shift({ d: { $gt: '{last_month_end}', $lt: '{next_month_start}' } }).d)
        .toEqual({ $gt: '2026-03-31', $lt: '2026-05-01' });
    });

    it('a window through {now} reads today in the display zone; one that opens partway through a day has no answer', () => {
      expect(shift({ d: { $gte: '{current_month_start}', $lte: '{now}' } }).d)
        .toEqual({ $gte: '2026-04-06', $lte: '2026-04-30' });
      setDisplayTimeZone('Asia/Shanghai');
      try {
        // 1 June in Shanghai, still 31 May in UTC.
        expect(shift({ d: { $gte: '{current_month_start}', $lte: '{now}' } }, new Date('2026-05-31T20:00:00Z')).d)
          .toEqual({ $gte: '2026-05-31', $lte: '2026-05-31' });
      } finally {
        setDisplayTimeZone(undefined);
      }
      expect(shift({ d: { $gte: '{24_hours_ago}', $lte: '{now}' } }, new Date('2026-05-25T12:30:00Z'))).toBeUndefined();
    });

    it('moves the window in every shape a filter is written in', () => {
      expect(shift([
        { field: 'd', operator: 'greater_than_or_equal', value: '{30_days_ago}' },
        { field: 'd', operator: 'less_than_or_equal', value: '{today}' },
        { field: 'stage', operator: 'equals', value: 'won' },
      ])).toEqual([
        { field: 'd', operator: 'greater_than_or_equal', value: '2026-03-25' },
        { field: 'd', operator: 'less_than_or_equal', value: '2026-04-24' },
        { field: 'stage', operator: 'equals', value: 'won' },
      ]);
      expect(shift([{ field: 'd', operator: 'between', value: ['{month_start}', '{month_end}'] }])[0].value)
        .toEqual(['2026-04-01', '2026-04-30']);
      expect(shift([['d', '>=', '{month_start}'], ['d', '<=', '{month_end}']]))
        .toEqual([['d', '>=', '2026-04-01'], ['d', '<=', '2026-04-30']]);
      expect(shift(['and', ['stage', '=', 'won'], ['d', 'between', ['{month_start}', '{month_end}']]]))
        .toEqual(['and', ['stage', '=', 'won'], ['d', 'between', ['2026-04-01', '2026-04-30']]]);
      expect(shift({ account: { founded: { $gte: '{month_start}', $lte: '{month_end}' } } }))
        .toEqual({ account: { founded: { $gte: '2026-04-01', $lte: '2026-04-30' } } });
    });

    it('two windows on one field are their intersection', () => {
      const out = shift({
        $and: [
          { d: { $gte: '2026-01-01', $lte: '2026-12-31' } },
          { d: { $gte: '{month_start}', $lte: '{month_end}' } },
        ],
      });
      expect(out.$and[1].d).toEqual({ $gte: '2026-04-01', $lte: '2026-04-30' });
      expect(out.$and[0].d).toEqual({ $gte: '2026-04-01', $lte: '2026-04-30' });
    });

    it('a literal date beside a period written with date words is a plain condition', () => {
      expect(shift({ d: { $gte: '{month_start}', $lte: '{month_end}' }, signed_on: '2020-01-01' }))
        .toEqual({ d: { $gte: '2026-04-01', $lte: '2026-04-30' }, signed_on: '2020-01-01' });
    });

    it('two hand-picked windows on different fields name no one period', () => {
      expect(shift({
        a: { $gte: '2026-03-03', $lte: '2026-03-20' },
        b: { $gte: '2026-01-01', $lte: '2026-06-30' },
      })).toBeUndefined();
    });

    it('a window inside $or is not the window the query runs in', () => {
      expect(shift({ $or: [{ d: { $gte: '{month_start}', $lte: '{month_end}' } }, { hot: true }] })).toBeUndefined();
    });

    it('CONTROL: 1 to 31 March reached by "last 30 days" is one whole month', () => {
      expect(shift({ d: { $gte: '{30_days_ago}', $lte: '{today}' } }, new Date(2026, 2, 31, 12)).d)
        .toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
    });
  });

  describe('a filter that repeats the compared period (a drill filter)', () => {
    const period = { kind: 'previousPeriod' } as const;
    const own = { d: { $gte: '2026-03-03', $lte: '2026-03-20' } };

    it('moves the repeated window and leaves every other date', () => {
      expect(shiftRepeatedPeriod(own, own, period, now)).toEqual({ d: { $gte: '2026-02-13', $lte: '2026-03-02' } });
      // The clicked day of the earlier period, and a condition with no date.
      expect(shiftRepeatedPeriod({ d: '2026-02-14' }, own, period, now)).toEqual({ d: '2026-02-14' });
      expect(shiftRepeatedPeriod({ stage: 'won' }, own, period, now)).toEqual({ stage: 'won' });
    });
  });

  describe('previousYear', () => {
    it('keeps a leap-day window in February one year back (objectstack#30197)', () => {
      const leap = new Date(2028, 1, 29, 8, 0);
      expect(
        shiftFilterByCompareTo({ d: { $gte: '{month_start}', $lte: '{month_end}' } }, { kind: 'previousYear' }, leap)!.d,
      ).toEqual({ $gte: '2027-02-01', $lte: '2027-02-28' });
      expect(shiftFilterByCompareTo({ d: '{today}' }, { kind: 'previousYear' }, leap)!.d).toBe('2027-02-28');
    });

    it('re-resolves macros against now shifted back one year', () => {
      const filter = {
        d: { $gte: '{current_quarter_start}', $lte: '{current_quarter_end}' },
      };
      const out = shiftFilterByCompareTo(filter, { kind: 'previousYear' }, now);
      // Q2 2025 (2025-04-01 .. 2025-06-30)
      expect(out!.d.$gte).toBe('2025-04-01');
      expect(out!.d.$lte).toBe('2025-06-30');
    });

    // objectstack#46032 — a range of plain dates holds no date word, so it stood
    // still and was compared with itself: 0%, whatever the figures.
    describe('a hand-picked range (objectstack#46032)', () => {
      const shift = (filter: unknown) => shiftFilterByCompareTo(filter, { kind: 'previousYear' }, now) as any;
      const picked = { $gte: '2026-12-03', $lte: '2026-12-20' };
      const yearBefore = { $gte: '2025-12-03', $lte: '2025-12-20' };

      it('is compared with the same dates one year earlier, in every shape a filter arrives in', () => {
        expect(shift({ d: picked, stage: 'won' })).toEqual({ d: yearBefore, stage: 'won' });
        expect(shift({ d: { $between: ['2026-12-03', '2026-12-20'] } })).toEqual({ d: { $between: ['2025-12-03', '2025-12-20'] } });
        expect(shift({ $and: [{ d: picked }, { stage: 'won' }] })).toEqual({ $and: [{ d: yearBefore }, { stage: 'won' }] });
        // The rule list a page's tile and chart carry.
        expect(shift([
          { field: 'd', operator: 'greater_than_or_equal', value: '2026-12-03' },
          { field: 'd', operator: 'less_than_or_equal', value: '2026-12-20' },
        ])).toEqual([
          { field: 'd', operator: 'greater_than_or_equal', value: '2025-12-03' },
          { field: 'd', operator: 'less_than_or_equal', value: '2025-12-20' },
        ]);
        expect(shift([['d', '>=', '2026-12-03'], ['d', '<=', '2026-12-20']])).toEqual([['d', '>=', '2025-12-03'], ['d', '<=', '2025-12-20']]);
        expect(shift({ d: { $gt: '2026-12-02', $lt: '2026-12-21' } })).toEqual({ d: { $gt: '2025-12-02', $lt: '2025-12-21' } });
        expect(shift({ d: '2026-12-03' })).toEqual({ d: '2025-12-03' });
        // Over a year end, and longer than a year.
        expect(shift({ d: { $gte: '2025-12-20', $lte: '2027-01-05' } })).toEqual({ d: { $gte: '2024-12-20', $lte: '2026-01-05' } });
      });

      it('29 February goes to 28 February, and a range around it keeps its own dates', () => {
        expect(shift({ d: { $gte: '2024-02-01', $lte: '2024-02-29' } })).toEqual({ d: { $gte: '2023-02-01', $lte: '2023-02-28' } });
        expect(shift({ d: '2024-02-29' })).toEqual({ d: '2023-02-28' });
        expect(shift({ d: { $gte: '2025-02-01', $lte: '2025-03-31' } })).toEqual({ d: { $gte: '2024-02-01', $lte: '2024-03-31' } });
      });

      it('beside a date word: the period moves, and a condition stays', () => {
        // The picked range is the period; the open end is a condition, read at `now`.
        expect(shift({ created: { $gte: '{12_months_ago}' }, d: picked })).toEqual({ created: { $gte: '2025-05-25' }, d: yearBefore });
        // The month is the period; the plain dates are a condition.
        expect(shift({ created: { $gte: '{month_start}', $lte: '{month_end}' }, d: picked }))
          .toEqual({ created: { $gte: '2025-05-01', $lte: '2025-05-31' }, d: picked });
        // One window, closed by a word and by a date: both ends move.
        expect(shift({ d: { $gte: '2026-01-10', $lte: '{today}' } })).toEqual({ d: { $gte: '2025-01-10', $lte: '2025-05-25' } });
      });

      it('answers undefined when nothing moves, or when no one range is the period', () => {
        expect(shift({ stage: 'won' })).toBeUndefined();
        expect(shift(undefined)).toBeUndefined();
        expect(shift({ d: { $gte: '2026-12-03' } })).toBeUndefined();
        expect(shift({ $or: [{ d: picked }, { stage: 'won' }] })).toBeUndefined();
        expect(shift({ a: picked, b: picked })).toBeUndefined();
        expect(shift({ a: picked, b: picked, created: { $gte: '{12_months_ago}' } })).toBeUndefined();
      });

      it('a date word that closes no window still moves with the year', () => {
        expect(shift({ d: { $gte: '{year_start}' } })).toEqual({ d: { $gte: '2025-01-01' } });
      });

      it('a second filter that repeats the range moves with it, and only it', () => {
        const kind = { kind: 'previousYear' } as const;
        const own = { d: picked, stage: 'won' };
        expect(shiftRepeatedPeriod(own, own, kind, now)).toEqual({ d: yearBefore, stage: 'won' });
        expect(shiftRepeatedPeriod({ d: '2026-12-04' }, own, kind, now)).toEqual({ d: '2026-12-04' });
        expect(shiftRepeatedPeriod({ stage: 'won' }, own, kind, now)).toEqual({ stage: 'won' });
        // The same days, picked in one filter and written with words in the other.
        const words = { d: { $gte: '{month_start}', $lte: '{month_end}' } };
        const dates = { d: { $gte: '2026-05-01', $lte: '2026-05-31' } };
        const may2025 = { d: { $gte: '2025-05-01', $lte: '2025-05-31' } };
        expect(shiftRepeatedPeriod(words, dates, kind, now)).toEqual(may2025);
        expect(shiftRepeatedPeriod(dates, words, kind, now)).toEqual(may2025);
      });
    });
  });

  // Replaces the retired `offset` block (objectstack#5011 removed that arm).
  // Re-spelling those cases was not an option: they pinned the duration shift
  // itself, so they would have gone green by producing nothing. What the
  // converged shape needs pinned instead is that `dimension` — the one key the
  // new object gained — stays the EXECUTOR's business: it names the dataset
  // time dimension whose dateRange is shifted, and a renderer that let it reach
  // its own filter shifting would be guessing at a window the executor owns.
  describe('dimension is the executor’s, never read here', () => {
    it('shifts identically with and without a dimension', () => {
      const filter = { d: { $gte: '{current_month_start}', $lte: '{current_month_end}' } };
      const bare = shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, now);
      const named = shiftFilterByCompareTo(
        filter,
        { kind: 'previousPeriod', dimension: 'close_date' },
        now,
      );
      expect(named).toEqual(bare);
      expect(named!.d.$gte).toBe('2026-04-01');
    });

    it('never treats the dimension name as a filter key', () => {
      const out = shiftFilterByCompareTo(
        { status: 'open', d: '{today}' },
        { kind: 'previousYear', dimension: 'close_date' },
        now,
      );
      expect(out).toEqual({ status: 'open', d: '2025-05-25' });
      expect(out).not.toHaveProperty('close_date');
    });
  });
});

describe('comparePeriodLabelKey — one name for one comparison on every surface', () => {
  const key = (dateRange?: string | [string, string], at?: Date) =>
    comparePeriodLabelKey({ kind: 'previousPeriod' }, dateRange, at);

  it('names a whole month, quarter or calendar year, and nothing else', () => {
    expect(key(['2026-03-01', '2026-03-31'])).toBe('vsPreviousMonth');
    for (const [from, to] of [['2026-01-01', '2026-03-31'], ['2026-04-01', '2026-06-30'], ['2026-07-01', '2026-09-30'], ['2026-10-01', '2026-12-31']] as const) {
      expect(key([from, to]), from).toBe('vsPreviousQuarter');
    }
    expect(key(['2026-01-01', '2026-12-31'])).toBe('vsPreviousYear');
    // Three and twelve months that are no quarter and no calendar year.
    expect(key(['2026-02-01', '2026-04-30'])).toBe('vsPreviousPeriod');
    expect(key(['2026-07-01', '2027-06-30'])).toBe('vsPreviousPeriod');
    // Two months, a week, a hand-picked range, no window.
    expect(key(['2026-01-01', '2026-02-28'])).toBe('vsPreviousPeriod');
    expect(key(['2026-03-09', '2026-03-15'])).toBe('vsPreviousPeriod');
    expect(key(['2026-03-03', '2026-03-20'])).toBe('vsPreviousPeriod');
    expect(key()).toBe('vsPreviousPeriod');
    expect(key(['{month_start}', '{month_end}'])).toBe('vsPreviousPeriod');
  });

  it('reads a timestamped bound as its UTC day, as the executor does', () => {
    expect(key(['2026-03-01T00:00:00Z', '2026-03-31T23:59:59.999Z'])).toBe('vsPreviousMonth');
    // Midnight in +08:00 is the day before in UTC: no whole month, and the executor moves it by days.
    expect(key(['2026-03-01T00:00:00+08:00', '2026-03-31T23:59:59+08:00'])).toBe('vsPreviousPeriod');
  });

  it('reads a preset name as the window it stands for', () => {
    const at = new Date(2026, 6, 15, 10, 30);
    expect(key('this_month', at)).toBe('vsPreviousMonth');
    expect(key('last_quarter', at)).toBe('vsPreviousQuarter');
    expect(key('this_year', at)).toBe('vsPreviousYear');
    expect(key('last_30_days', at)).toBe('vsPreviousPeriod');
  });

  it('a year back is a year back, whatever the window', () => {
    expect(comparePeriodLabelKey({ kind: 'previousYear' }, ['2026-03-01', '2026-03-31'])).toBe('vsPreviousYear');
    expect(comparePeriodLabelKey({ kind: 'previousYear' })).toBe('vsPreviousYear');
  });
});

describe('compareToTrendLabelKey', () => {
  const now = new Date(2026, 4, 25, 12, 30, 0);
  const key = (filter?: unknown) => compareToTrendLabelKey({ kind: 'previousPeriod', dimension: 'close_date' }, filter, now);

  it('names the window the filter resolves to, never the date words it is written with', () => {
    expect(key({ d: { $gte: '{current_month_start}', $lte: '{current_month_end}' } })).toBe('vsPreviousMonth');
    expect(key({ d: { $gte: '{last_month_start}', $lte: '{last_month_end}' } })).toBe('vsPreviousMonth');
    expect(key({ d: { $gte: '{next_quarter_start}', $lte: '{next_quarter_end}' } })).toBe('vsPreviousQuarter');
    expect(key({ d: { $gte: '2024-01-01', $lte: '2024-12-31' } })).toBe('vsPreviousYear');
    // Written with a month's word, and not a month: the first 25 days of May.
    expect(key({ d: { $gte: '{current_month_start}', $lte: '{today}' } })).toBe('vsPreviousPeriod');
    expect(key({ d: '{today}' })).toBe('vsPreviousPeriod');
    expect(key({ d: { $gte: '{current_week_start}', $lte: '{current_week_end}' } })).toBe('vsPreviousPeriod');
    expect(key({ status: 'open' })).toBe('vsPreviousPeriod');
    expect(key()).toBe('vsPreviousPeriod');
  });

  it('two periods of different units read "previous period"', () => {
    const month = { $gte: '{month_start}', $lte: '{month_end}' };
    expect(key({ a: month, b: month })).toBe('vsPreviousMonth');
    expect(key({ a: month, b: { $gte: '{year_start}', $lte: '{year_end}' } })).toBe('vsPreviousPeriod');
  });

  it('previousYear reads the kind alone', () => {
    expect(compareToTrendLabelKey({ kind: 'previousYear' }, { d: '{today}' })).toBe('vsPreviousYear');
    expect(compareToTrendLabelKey({ kind: 'previousYear' })).toBe('vsPreviousYear');
  });
});

// objectstack#35395 — `{current_iso_week}` is a period key, not a date macro;
// left as written the comparison series filtered the same week as the current one.
describe('compare-to on the {current_iso_week} period key', () => {
  const filter = { cost_week: '{current_iso_week}', alt: '${current_iso_week}' };
  const run = (kind: 'previousPeriod' | 'previousYear', now: Date) =>
    shiftFilterByCompareTo(filter, { kind }, now);

  it('previousPeriod compares with last week’s key, never this week’s', () => {
    const out = run('previousPeriod', new Date(2026, 4, 25, 12)); // Mon, 2026-W22
    expect(out).toEqual({ cost_week: '2026-W21', alt: '2026-W21' });
  });

  it('previousPeriod steps week 1 back into the previous ISO year’s last week', () => {
    // 2026 starts on a Thursday → 53 weeks; 2025 starts on a Wednesday, not leap → 52.
    expect(run('previousPeriod', new Date(2027, 0, 4, 12))!.cost_week).toBe('2026-W53');
    expect(run('previousPeriod', new Date(2026, 0, 1, 12))!.cost_week).toBe('2025-W52');
  });

  it('previousYear resolves the key of the same day one year earlier', () => {
    expect(run('previousYear', new Date(2026, 4, 25, 12))!.cost_week).toBe('2025-W21');
    // Fri 2027-01-01 is 2026-W53; one year earlier, Thu 2026-01-01, is 2026-W01.
    expect(run('previousYear', new Date(2027, 0, 1, 12))!.cost_week).toBe('2026-W01');
  });

  it('labels the previousPeriod delta as vs previous period', () => {
    expect(compareToTrendLabelKey({ kind: 'previousPeriod' }, filter)).toBe('vsPreviousPeriod');
  });
});

// objectstack#46033: the rule the dataset executor lines a dataset chart up by.
describe('comparedBucketPairing', () => {
  const now = new Date(2026, 2, 15, 12);
  const pairs = (window: [string, string], kind: 'previousPeriod' | 'previousYear', granularity: 'day' | 'week' | 'month' | 'quarter' | 'year', keys: unknown[]) => {
    const pair = comparedBucketPairing({ d: { $gte: window[0], $lte: window[1] } }, { kind }, 'd', granularity, now)!;
    return keys.map(pair);
  };

  it.each([
    ['month', ['2026-03-01', '2026-03-31'], ['2026-02'], ['2026-03']],
    ['month', ['2026-01-01', '2026-03-31'], ['2025-10', '2025-11', '2025-12'], ['2026-01', '2026-02', '2026-03']],
    ['quarter', ['2026-01-01', '2026-06-30'], ['2025-Q3', '2025-Q4'], ['2026-Q1', '2026-Q2']],
    ['year', ['2026-01-01', '2026-12-31'], ['2025'], ['2026']],
    ['day', ['2026-03-01', '2026-03-31'], ['2026-02-01', '2026-02-28'], ['2026-03-01', '2026-03-28']],
    // April has no 31st to stand beside.
    ['day', ['2026-04-01', '2026-04-30'], ['2026-03-30', '2026-03-31'], ['2026-04-30', undefined]],
    ['day', ['2026-03-03', '2026-03-20'], ['2026-02-13', '2026-03-02'], ['2026-03-03', '2026-03-20']],
    // March 2026 starts on a Sunday, the last day of W09; February 2026 on a Sunday too, in W05.
    ['week', ['2026-03-01', '2026-03-31'], ['2026-W05', '2026-W09'], ['2026-W09', '2026-W13']],
    ['week', ['2026-01-05', '2026-01-11'], ['2026-W01'], ['2026-W02']],
  ] as const)('previousPeriod by %s, %j: the n-th group goes with the n-th', (granularity, window, earlier, current) => {
    expect(pairs([...window] as [string, string], 'previousPeriod', granularity, [...earlier])).toEqual([...current]);
  });

  it.each([
    ['month', ['2026-01-01', '2026-12-31'], ['2025-01', '2025-12'], ['2026-01', '2026-12']],
    ['quarter', ['2026-01-01', '2026-12-31'], ['2025-Q4'], ['2026-Q4']],
    ['week', ['2026-01-01', '2026-12-31'], ['2025-W03'], ['2026-W03']],
    ['day', ['2025-02-01', '2025-03-31'], ['2024-02-28', '2024-02-29', '2024-03-01'], ['2025-02-28', undefined, '2025-03-01']],
  ] as const)('previousYear by %s, %j: the same group a year on', (granularity, window, earlier, current) => {
    expect(pairs([...window] as [string, string], 'previousYear', granularity, [...earlier])).toEqual([...current]);
  });

  // Date words are read a year earlier, and their window can start on another date there.
  it.each([
    // Thursday 12 March 2026: Monday 9 to Sunday 15 March, against Monday 10 to Sunday 16 March 2025.
    ['day', 'current_week_start', 'current_week_end', '2026-03-12', ['2025-03-10', '2025-03-16'], ['2026-03-09', '2026-03-15']],
    ['week', 'current_week_start', 'current_week_end', '2026-03-12', ['2025-W11'], ['2026-W11']],
    // Monday 4 January 2027, in W01, against the week of Saturday 4 January 2026.
    ['week', 'current_week_start', 'current_week_end', '2027-01-04', ['2026-W01'], ['2027-W01']],
    ['day', 'last_week_start', 'last_week_end', '2026-03-12', ['2025-03-03', '2025-03-09'], ['2026-03-02', '2026-03-08']],
    // From 24 February 2029, and from 25 February in 2028, which has a 29th.
    ['day', '7_days_ago', 'today', '2029-03-03', ['2028-02-25', '2028-02-29', '2028-03-03'], ['2029-02-24', '2029-02-28', '2029-03-03']],
    // The same window in both years: 29 February has no day to stand beside.
    ['day', 'current_month_start', 'current_month_end', '2029-02-10', ['2028-02-28', '2028-02-29'], ['2029-02-28', undefined]],
    // Monday 1 June 2026, against 26 May to 1 June 2025: June goes with June, never May.
    ['month', 'current_week_start', 'current_week_end', '2026-06-01', ['2025-05', '2025-06'], [undefined, '2026-06']],
  ] as const)('previousYear by %s, {%s} to {%s} on %s', (granularity, start, end, today, earlier, current) => {
    const [year, month, day] = today.split('-').map(Number);
    const pair = comparedBucketPairing(
      { d: { $gte: `{${start}}`, $lte: `{${end}}` } }, { kind: 'previousYear' }, 'd', granularity, new Date(year, month - 1, day, 12),
    )!;
    expect(earlier.map(pair)).toEqual([...current]);
  });

  it('answers null for a value that is no date group, which keeps its own key', () => {
    expect(pairs(['2026-03-01', '2026-03-31'], 'previousPeriod', 'month', [null, '', 'won', '2026-02-01'])).toEqual([null, null, null, null]);
  });

  it('has no answer for a field the filter closes no compared window on', () => {
    const filter = { d: { $gte: '{month_start}', $lte: '{month_end}' }, signed_on: { $gte: '2020-01-01' } };
    const on = (field: string) => comparedBucketPairing(filter, { kind: 'previousPeriod' }, field, 'month', now);
    expect(on('signed_on')).toBeUndefined();
    expect(on('created')).toBeUndefined();
    expect(on('d')!('2026-02')).toBe('2026-03');
  });
});

/**
 * objectstack#46033, points 2 and 3. The server reads a bare day in the zone of
 * the workspace, and an instant as itself; each expected filter below is written
 * for that reading. The dataset executor's own cases over the same windows are in
 * `compare-window.test.ts` of `@objectstack/service-analytics`.
 */
describe('a window written with instants, or with $gt, in a workspace outside UTC', () => {
  afterEach(() => setDisplayTimeZone(undefined));

  const now = new Date('2026-06-15T12:00:00.000Z');
  const DATETIME = { at: { type: 'datetime' } };
  const DATE = { at: { type: 'date' } };
  const back = (at: Record<string, unknown>, fields?: Record<string, { type: string }>, kind: CompareToConfig['kind'] = 'previousPeriod') =>
    (shiftFilterByCompareTo({ at }, { kind }, now, fields) as { at: Record<string, unknown> } | undefined)?.at;

  it.each([
    ['Asia/Shanghai', { $gte: '2026-02-28T16:00:00.000Z', $lte: '2026-03-31T15:59:59.999Z' }, { $gte: '2026-02-01', $lte: '2026-02-28' }],
    ['Asia/Shanghai', { $gte: '2026-02-28T16:00:00.000Z', $lt: '2026-03-31T16:00:00.000Z' }, { $gte: '2026-02-01', $lt: '2026-03-01' }],
    // New York's clock goes forward on 8 March 2026: March opens at 05:00Z and closes at 04:00Z.
    ['America/New_York', { $gte: '2026-03-01T05:00:00.000Z', $lt: '2026-04-01T04:00:00.000Z' }, { $gte: '2026-02-01', $lt: '2026-03-01' }],
    ['America/New_York', { $gte: '2026-03-05T05:00:00.000Z', $lt: '2026-03-12T04:00:00.000Z' }, { $gte: '2026-02-26', $lt: '2026-03-05' }],
  ])('days of the workspace step back as its days (%s, %o)', (zone, at, expected) => {
    setDisplayTimeZone(zone);
    expect(back(at, DATETIME)).toEqual(expected);
  });

  it.each(['Asia/Shanghai', 'America/New_York'])('days of UTC stay instants, which no zone moves (%s)', (zone) => {
    setDisplayTimeZone(zone);
    const march = { $gte: '2026-03-01T00:00:00.000Z', $lt: '2026-04-01T00:00:00.000Z' };
    expect(back(march, DATETIME)).toEqual({ $gte: '2026-02-01T00:00:00.000Z', $lt: '2026-03-01T00:00:00.000Z' });
    expect(back(march, DATETIME, 'previousYear')).toEqual({ $gte: '2025-03-01T00:00:00.000Z', $lt: '2025-04-01T00:00:00.000Z' });
    expect(back({ $between: ['2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z'] }, DATETIME))
      .toEqual({ $between: ['2026-02-01T00:00:00.000Z', '2026-02-28T23:59:59.999Z'] });
    expect(back({ $gt: '2026-02-28T23:59:59.999Z', $lte: '2026-03-31T23:59:59.999Z' }, DATETIME))
      .toEqual({ $gt: '2026-01-31T23:59:59.999Z', $lte: '2026-02-28T23:59:59.999Z' });
  });

  it('March of UTC is March in London too, whose summer time starts on the 29th', () => {
    setDisplayTimeZone('Europe/London');
    const march = { $gte: '2026-03-01T00:00:00.000Z', $lte: '2026-03-31T23:59:59.999Z' };
    expect(back(march, DATETIME)).toEqual({ $gte: '2026-02-01T00:00:00.000Z', $lte: '2026-02-28T23:59:59.999Z' });
    expect(compareToTrendLabelKey({ kind: 'previousPeriod' }, { at: march }, now, DATETIME)).toBe('vsPreviousMonth');
  });

  it('a bare day beside the last moment of a UTC day is one window of days', () => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(back({ $gte: '2026-03-01', $lte: '2026-03-31T23:59:59.999Z' }, DATETIME)).toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
  });

  it('a workspace in UTC has one answer, the bare days', () => {
    setDisplayTimeZone('UTC');
    expect(back({ $gte: '2026-03-01T00:00:00.000Z', $lte: '2026-03-31T23:59:59.999Z' }, DATETIME)).toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
  });

  it('a window that opens partway through a day has nothing to compare with', () => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(back({ $gte: '2026-03-10T10:00:00.000Z', $lt: '2026-03-11T10:00:00.000Z' }, DATETIME)).toBeUndefined();
  });

  it('$gt with a bare day starts on that day on a datetime field, and on the next one on a date field', () => {
    setDisplayTimeZone('Asia/Shanghai');
    // On a datetime the server counts from the first moment of 1 March: the window is March, compared with February.
    expect(back({ $gt: '2026-03-01', $lte: '2026-03-31' }, DATETIME)).toEqual({ $gt: '2026-02-01', $lte: '2026-02-28' });
    expect(back({ $gt: '2026-02-28', $lte: '2026-03-31' }, DATE)).toEqual({ $gt: '2026-01-31', $lte: '2026-02-28' });
    expect(back({ $gt: '2026-02-28', $lte: '2026-03-31' })).toEqual({ $gt: '2026-01-31', $lte: '2026-02-28' });
  });

  it('$gt with an instant keeps the moment it starts at', () => {
    setDisplayTimeZone('Asia/Shanghai');
    const until = { $lt: '2026-03-31T16:00:00.000Z' };
    // The last millisecond before 1 March, and the first of it, in Shanghai.
    expect(back({ $gt: '2026-02-28T15:59:59.999Z', ...until }, DATETIME)).toEqual({ $gt: '2026-01-31T15:59:59.999Z', $lt: '2026-03-01' });
    expect(back({ $gt: '2026-02-28T16:00:00.000Z', ...until }, DATETIME)).toEqual({ $gt: '2026-01-31T16:00:00.000Z', $lt: '2026-03-01' });
  });

  it('an instant on a date field is the day it is written on', () => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(back({ $gte: '2026-03-01T00:00:00.000Z', $lte: '2026-03-31T23:59:59.999Z' }, DATE)).toEqual({ $gte: '2026-02-01', $lte: '2026-02-28' });
  });

  it('two bounds on one side are one start, whichever way each is written', () => {
    setDisplayTimeZone('Asia/Shanghai');
    const filter = { $and: [{ at: { $gte: '2026-03-10' } }, { at: { $gte: '2026-03-09T16:00:00.000Z' } }, { at: { $lte: '2026-03-12' } }] };
    expect(shiftFilterByCompareTo(filter, { kind: 'previousPeriod' }, now, DATETIME))
      .toEqual({ $and: [{ at: { $gte: '2026-03-07' } }, { at: { $gte: '2026-03-07' } }, { at: { $lte: '2026-03-09' } }] });
  });

  it('a drill filter that repeats the period moves with it', () => {
    setDisplayTimeZone('America/New_York');
    const march = { at: { $gte: '2026-03-01T00:00:00.000Z', $lt: '2026-04-01T00:00:00.000Z' } };
    expect(shiftRepeatedPeriod(march, march, { kind: 'previousPeriod' }, now, DATETIME))
      .toEqual({ at: { $gte: '2026-02-01T00:00:00.000Z', $lt: '2026-03-01T00:00:00.000Z' } });
  });

  it('pairs the groups by the days of the workspace', () => {
    setDisplayTimeZone('America/New_York');
    // March in UTC opens there on the evening of 28 February, and February on that of 31 January.
    const pair = comparedBucketPairing(
      { at: { $gte: '2026-03-01T00:00:00.000Z', $lt: '2026-04-01T00:00:00.000Z' } }, { kind: 'previousPeriod' }, 'at', 'day', now, DATETIME)!;
    expect(pair('2026-01-31')).toBe('2026-02-28');
    expect(pair('2026-02-01')).toBe('2026-03-01');
  });

  it('counts the groups from the days of UTC, not from the hours before them', () => {
    setDisplayTimeZone('America/New_York');
    // April of UTC opens there on 31 March, in the first quarter.
    const april = { at: { $gte: '2026-04-01T00:00:00.000Z', $lt: '2026-05-01T00:00:00.000Z' } };
    expect(comparedBucketPairing(april, { kind: 'previousPeriod' }, 'at', 'quarter', now, DATETIME)!('2026-Q1')).toBe('2026-Q2');
  });

  it('pairs the days of a week of date words with those of the week a year earlier', () => {
    setDisplayTimeZone('Asia/Shanghai');
    // Monday 25 May 2026 there; the week of 25 May 2025, a Sunday, is 19 to 25 May.
    const week = { at: { $gte: '{current_week_start}', $lte: '{current_week_end}' } };
    const pair = comparedBucketPairing(week, { kind: 'previousYear' }, 'at', 'day', new Date('2026-05-25T04:00:00.000Z'), DATETIME)!;
    expect(['2025-05-19', '2025-05-25'].map(pair)).toEqual(['2026-05-25', '2026-05-31']);
  });

  it('is named by the month it covers', () => {
    setDisplayTimeZone('Asia/Shanghai');
    const march: [string, string] = ['2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z'];
    expect(comparePeriodLabelKey({ kind: 'previousPeriod' }, march, now)).toBe('vsPreviousMonth');
    expect(compareToTrendLabelKey({ kind: 'previousPeriod' }, { at: { $gt: '2026-03-01', $lte: '2026-03-31' } }, now, DATETIME)).toBe('vsPreviousMonth');
  });
});

describe('previousYear beside a hand-picked date that cannot be moved', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');
  it.each([
    ['an open end', { signed: { $gte: '2026-03-01' }, due: { $lte: '{today}' } }],
    ['inside $or', { $or: [{ signed: { $gte: '2026-03-01', $lte: '2026-03-31' } }, { stage: 'won' }], due: { $lte: '{today}' } }],
  ])('compares with nothing: %s', (_name, filter) => {
    // The date would stay, so the same records could be on both sides.
    expect(shiftFilterByCompareTo(filter, { kind: 'previousYear' }, now)).toBeUndefined();
  });

  it.each([
    ['the rule list, inside or', [['due', '<=', '{today}'], ['or', ['signed', '>=', '2026-03-01'], ['stage', '=', 'won']]]],
    ['a list of rules', [{ field: 'due', operator: '<=', value: '{today}' }, { field: 'signed', operator: '>=', value: '2026-03-01' }]],
    ['inside $not', { due: { $lte: '{today}' }, signed: { $not: { $gte: '2026-03-01' } } }],
  ])('compares with nothing in every form of a filter: %s', (_name, filter) => {
    expect(shiftFilterByCompareTo<any>(filter, { kind: 'previousYear' }, now)).toBeUndefined();
  });

  it.each([
    ['$ne, which bounds nothing', { signed: { $ne: '2020-01-01' } }],
    ['a date written in a text field', { code: '2020-01-01' }],
  ])('moves the date word beside %s', (_name, beside) => {
    const fields = { signed: { type: 'date' }, due: { type: 'date' }, code: { type: 'text' } };
    expect(shiftFilterByCompareTo({ ...beside, due: { $lte: '{today}' } }, { kind: 'previousYear' }, now, fields))
      .toEqual({ ...beside, due: { $lte: '2025-06-15' } });
  });

  it('beside a closed window of date words it is a plain condition, and stays', () => {
    const filter = { signed: { $gte: '2020-01-01' }, due: { $gte: '{current_year_start}', $lte: '{current_year_end}' } };
    expect(shiftFilterByCompareTo(filter, { kind: 'previousYear' }, now))
      .toEqual({ signed: { $gte: '2020-01-01' }, due: { $gte: '2025-01-01', $lte: '2025-12-31' } });
  });
});
