/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#42999 — a bare day that bounds a date-time field is the whole day
 * in the organization's time zone, so the chip names the day. It used to read
 * "12:00 AM", which an upper bound never was.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setDisplayTimeZone } from '@object-ui/core';
import { formatConditionDate } from '../conditionDates';
import { describeConditionValue } from '../ListConditionControls';

const OPENED = { value: 'opened_at', label: 'Opened', type: 'datetime' };
const t = ((key: string) => key) as never;

describe.each(['Asia/Shanghai', 'America/New_York'])('a bare day on a date-time field, shown in %s', (zone) => {
  const shown = (value: unknown, operator?: string) => {
    setDisplayTimeZone(zone);
    return formatConditionDate(value, 'datetime', 'en-US', operator);
  };
  afterEach(() => setDisplayTimeZone(undefined));

  it.each(['greater_than_or_equal', 'less_than_or_equal', 'before', 'after', 'between', undefined])('names the day under %s', (operator) => {
    expect(shown('2026-12-31', operator)).toBe('Dec 31, 2026');
  });

  it.each(['equals', 'not_equals', 'in', 'not_in'])('names the UTC midnight the server compares under %s', (operator) => {
    expect(shown('2026-12-31', operator)).toBe(shown('2026-12-31T00:00:00.000Z'));
    expect(shown('2026-12-31', operator)).toMatch(zone === 'Asia/Shanghai' ? /Dec 31, 2026.*08:00 AM/ : /Dec 30, 2026.*07:00 PM/);
  });

  it('an instant keeps its time, and an impossible day is shown as written', () => {
    expect(shown('2026-12-31T16:00:00.000Z', 'before')).toMatch(zone === 'Asia/Shanghai' ? /Jan 1, 2027.*12:00 AM/ : /Dec 31, 2026.*11:00 AM/);
    expect(shown('2026-02-30', 'before')).toBe('2026-02-30');
    expect(shown('2026-02-30', 'equals')).toBe('2026-02-30');
  });

  it('the chip hands its operator on', () => {
    setDisplayTimeZone(zone);
    const chip = (operator: string, value: unknown) => describeConditionValue(OPENED as never, operator, value, t, undefined, 'en-US');
    expect(chip('between', ['2026-10-01', '2026-12-31'])).toContain('Oct 1, 2026 – Dec 31, 2026');
    expect(chip('equals', '2026-12-31')).toMatch(/\d{2}:00 [AP]M/);
  });
});
