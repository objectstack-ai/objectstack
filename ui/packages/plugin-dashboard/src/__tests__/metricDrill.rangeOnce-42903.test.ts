/**
 * objectstack-ai/objectstack#42903 — a drill states one date window once.
 *
 * `withoutRangeWindows` drops a widget-filter window only when the answer's
 * `drillRanges` entry selects the same records, and leaves every other
 * condition where it was.
 */
import { describe, it, expect } from 'vitest';
import { metricDrillFilter, withoutRangeWindows } from '../metricDrill';

const Q4 = { $gte: '2026-10-01', $lte: '2026-12-31' };
const day = { close: { field: 'close_date', gte: '2026-10-01', lt: '2027-01-01' } };
const instant = { opened: { field: 'created_at', gte: '2026-10-01T00:00:00.000Z', lt: '2027-01-01T00:00:00.000Z' } };

describe('withoutRangeWindows (#42903)', () => {
  it('drops the window a date range restates, at the top level and through $and', () => {
    expect(withoutRangeWindows({ stage: 'won', close_date: Q4 }, day)).toEqual({ stage: 'won' });
    expect(withoutRangeWindows({ $and: [{ stage: 'won' }, { close_date: Q4 }] }, day)).toEqual({ $and: [{ stage: 'won' }] });
    expect(withoutRangeWindows({ close_date: Q4 }, day)).toBeUndefined();
  });

  it('drops the window a date-time range restates as UTC instants', () => {
    expect(withoutRangeWindows({ created_at: Q4 }, instant)).toBeUndefined();
  });

  it.each([
    ['a window on another field', { due_date: Q4 }, day],
    ['a different window on the same field', { close_date: { $gte: '2026-12-01', $lte: '2026-12-31' } }, day],
    ['a range cut at another zone\'s midnight', { created_at: Q4 }, {
      opened: { field: 'created_at', gte: '2026-09-30T16:00:00.000Z', lt: '2026-12-31T16:00:00.000Z' },
    }],
    ['an end that is an instant', { created_at: { $gte: '2026-10-01', $lte: '2026-12-31T00:00:00Z' } }, instant],
    ['a one-bound condition', { close_date: { $gte: '2026-10-01' } }, day],
    ['a window under $or', { $or: [{ close_date: Q4 }, { stage: 'won' }] }, day],
    ['a window under $not', { $not: { close_date: Q4 } }, day],
    ['a rule array', [['close_date', '>=', '2026-10-01']], day],
    ['no answered range', { close_date: Q4 }, undefined],
  ])('hands back the same filter for %s', (_name, filter, ranges) => {
    expect(withoutRangeWindows(filter, ranges)).toBe(filter);
  });

  it('a tile keeps both windows when they differ, and one when they do not', () => {
    const drill = (runtimeFilter: unknown) => JSON.stringify(
      metricDrillFilter({ object: 'deal', measureScope: { stage: 'won' }, runtimeFilter, ranges: day }),
    );
    expect(drill({ close_date: Q4 })).not.toContain('$lte');
    expect(drill({ close_date: Q4 })).toContain('2027-01-01');
    expect(drill({ due_date: Q4 })).toContain('$lte');
  });
});
