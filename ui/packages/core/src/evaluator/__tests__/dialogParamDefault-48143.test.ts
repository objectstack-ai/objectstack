/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * The value a param's default gives when its dialog opens (objectstack#48143).
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { dialogParamDefault, type DialogParamDefaultScope } from '../dialogParamDefault';

// 23:30 on 24 December in UTC: already the 25th in Shanghai, still the 24th in New York.
const NOW = new Date('2026-12-24T23:30:00.000Z');
const cel = (source: string) => ({ dialect: 'cel', source });
const open = (value: unknown, scope: DialogParamDefaultScope = {}) =>
  dialogParamDefault('p', value, { type: 'date', timeZone: 'UTC', now: NOW, ...scope });

afterEach(() => vi.restoreAllMocks());

describe('dialogParamDefault', () => {
  it.each([
    ['Asia/Shanghai', '2026-12-25'],
    ['America/New_York', '2026-12-24'],
  ])("today, by expression and by token, is the organization's day in %s", (timeZone, day) => {
    for (const value of [cel('today()'), cel(' now() '), 'NOW()']) expect(open(value, { timeZone })).toBe(day);
  });

  it('works out a day from today, and the instant of a datetime', () => {
    expect(open(cel('daysFromNow(7)'))).toBe('2026-12-31');
    expect(open('NOW()', { type: 'datetime' })).toBe(NOW.toISOString());
    expect(open(cel('now()'), { type: 'datetime', timeZone: undefined })).toBe(NOW.toISOString());
  });

  it('uses a literal as written, and a token where it is only text', () => {
    for (const value of ['2026-01-01', '', null, 0, false, ['a']]) expect(open(value)).toBe(value);
    expect(open('NOW()', { type: 'text' })).toBe('NOW()');
    const looksLike = cel('today()');
    expect(open(looksLike, { type: 'json' })).toBe(looksLike);
  });

  it('waits for the zone without a word', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(open(cel('today()'), { timeZone: undefined })).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    ['a record it has not', cel('record.due_date')],
    ['a guarded read of a record', cel("has(record.due_date) ? record.due_date : today()")],
    ['an expression that does not parse', cel('today(')],
    ['another dialect', { dialect: 'template', source: '{{ today }}' }],
  ])('starts empty and says so once for %s', (_what, value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(open(value)).toBeUndefined();
    expect(open(value)).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain('param "p"');
  });

  it('starts a time empty: the token is a clock no zone names', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(open('NOW()', { type: 'time' })).toBeUndefined();
  });
});
