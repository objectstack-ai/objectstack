// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { previousWindow, windowBoundMs, windowDays } from './previous-window';

describe('previousWindow — whole calendar months step back by that many months', () => {
  it.each([
    ['March: February, 28 days', '2026-03-01', '2026-03-31', '2026-02-01', '2026-02-28', 1],
    ['March of a leap year: February, 29 days', '2024-03-01', '2024-03-31', '2024-02-01', '2024-02-29', 1],
    ['February: January, 31 days', '2026-02-01', '2026-02-28', '2026-01-01', '2026-01-31', 1],
    ['January: December of the year before', '2026-01-01', '2026-01-31', '2025-12-01', '2025-12-31', 1],
    ['Q1: Q4 of the year before', '2026-01-01', '2026-03-31', '2025-10-01', '2025-12-31', 3],
    ['Q2: Q1', '2026-04-01', '2026-06-30', '2026-01-01', '2026-03-31', 3],
    ['a year', '2026-01-01', '2026-12-31', '2025-01-01', '2025-12-31', 12],
    ['the year after a leap year: the whole leap year', '2025-01-01', '2025-12-31', '2024-01-01', '2024-12-31', 12],
    ['a leap year', '2024-01-01', '2024-12-31', '2023-01-01', '2023-12-31', 12],
    ['February to April, not a quarter: three months', '2026-02-01', '2026-04-30', '2025-11-01', '2026-01-31', 3],
    ['two years', '2025-01-01', '2026-12-31', '2023-01-01', '2024-12-31', 24],
  ])('%s', (_name, start, end, previousStart, previousEnd, months) => {
    expect(previousWindow(start, end)).toEqual({ start: previousStart, end: previousEnd, months });
  });

  it('reads the days only: a rolling window that is exactly 1 to 31 March is one whole month', () => {
    // `last_30_days` resolves to 31 days, today included; on 31 March it is this window.
    expect(previousWindow('2026-03-01', '2026-03-31')?.months).toBe(1);
    // A day earlier or later it is not.
    expect(previousWindow('2026-02-28', '2026-03-30')).toEqual({ start: '2026-01-28', end: '2026-02-27' });
    expect(previousWindow('2026-03-02', '2026-04-01')).toEqual({ start: '2026-01-30', end: '2026-03-01' });
  });
});

describe('previousWindow — any other window steps back by its number of days', () => {
  it.each([
    ['one day', '2026-03-15', '2026-03-15', '2026-03-14', '2026-03-14'],
    ['the first day of a month', '2026-03-01', '2026-03-01', '2026-02-28', '2026-02-28'],
    ['the last day of a month', '2026-03-31', '2026-03-31', '2026-03-30', '2026-03-30'],
    ['a week', '2026-03-09', '2026-03-15', '2026-03-02', '2026-03-08'],
    ['a rolling 30 days, today included', '2026-02-13', '2026-03-15', '2026-01-13', '2026-02-12'],
    ['a hand-picked range', '2026-03-03', '2026-03-20', '2026-02-13', '2026-03-02'],
    ['a month to date', '2026-03-01', '2026-03-15', '2026-02-14', '2026-02-28'],
    ['28 days of a leap February', '2024-02-01', '2024-02-28', '2024-01-04', '2024-01-31'],
    ['a month and one day of the next', '2026-03-01', '2026-04-01', '2026-01-28', '2026-02-28'],
    ['over a daylight-saving change', '2026-03-05', '2026-03-11', '2026-02-26', '2026-03-04'],
  ])('%s', (_name, start, end, previousStart, previousEnd) => {
    const previous = previousWindow(start, end);
    expect(previous).toEqual({ start: previousStart, end: previousEnd });
    expect(previous).not.toHaveProperty('months');
  });

  it('a window whose end is before its start is not a month window', () => {
    // The end is the last day of a month and the start the first of one, but no month lies between.
    expect(previousWindow('2026-03-01', '2026-02-28')?.months).toBeUndefined();
    expect(previousWindow('2026-03-01', '2026-01-31')?.months).toBeUndefined();
  });

  it('a year below 100 is the year as written', () => {
    expect(previousWindow('0050-03-01', '0050-03-31')).toEqual({ start: '0050-02-01', end: '0050-02-28', months: 1 });
    expect(previousWindow('0050-03-02', '0050-03-02')).toEqual({ start: '0050-03-01', end: '0050-03-01' });
  });
});

describe('previousWindow — a bound that is not a calendar day answers undefined', () => {
  it.each(['', '2026-02-30', '2026-13-01', '2026-03-01T00:00:00.000Z', '{current_month_start}', 'this_month'])('%j', (bound) => {
    expect(previousWindow(bound, '2026-03-31')).toBeUndefined();
    expect(previousWindow('2026-03-01', bound)).toBeUndefined();
  });
});

describe('windowDays — the days a window covers, on the calendar of the workspace', () => {
  it.each([undefined, 'UTC', 'Asia/Shanghai', 'America/New_York'])('bare days are those days (%s)', (zone) => {
    expect(windowDays('2026-03-01', '2026-03-31', zone)).toEqual({ start: '2026-03-01', end: '2026-03-31' });
  });

  it.each([
    ['Shanghai, March', 'Asia/Shanghai', '2026-02-28T16:00:00.000Z', '2026-03-31T15:59:59.999Z', '2026-03-01', '2026-03-31'],
    ['the same with the offset written', 'Asia/Shanghai', '2026-03-01T00:00:00+08:00', '2026-03-31T23:59:59+08:00', '2026-03-01', '2026-03-31'],
    // The clock goes forward on 8 March: the month opens at 05:00Z and closes at 04:00Z.
    ['New York, March, over the change of its clock', 'America/New_York', '2026-03-01T05:00:00.000Z', '2026-04-01T03:59:59.999Z', '2026-03-01', '2026-03-31'],
    ['New York, the day of the change', 'America/New_York', '2026-03-08T05:00:00.000Z', '2026-03-09T03:59:59.999Z', '2026-03-08', '2026-03-08'],
    // Cairo's clock skips the midnight of 24 April 2026: the day opens at 01:00 of its own clock.
    ['Cairo, a day without a midnight', 'Africa/Cairo', '2026-04-23T22:00:00.000Z', '2026-04-24T20:59:59.999Z', '2026-04-24', '2026-04-24'],
    ['a bare start and an end written as an instant', 'Asia/Shanghai', '2026-03-01', '2026-03-31T15:59:59.999Z', '2026-03-01', '2026-03-31'],
  ])('instants that open a day of the workspace: %s', (_name, zone, start, end, first, last) => {
    expect(windowDays(start, end, zone)).toEqual({ start: first, end: last });
  });

  it.each(['Asia/Shanghai', 'America/New_York'])('instants that open a day in UTC only are UTC days, and say so (%s)', (zone) => {
    expect(windowDays('2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z', zone))
      .toEqual({ start: '2026-03-01', end: '2026-03-31', utc: true });
  });

  it.each([undefined, 'UTC', 'Not/AZone'])('a workspace in UTC has one answer, not two (%s)', (zone) => {
    expect(windowDays('2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z', zone)).toEqual({ start: '2026-03-01', end: '2026-03-31' });
  });

  // In winter their midnight is UTC's too, so March of UTC opens a day in both and closes one in UTC only.
  it.each(['Europe/London', 'Europe/Lisbon', 'Europe/Dublin', 'Africa/Casablanca'])('the calendar on which both ends are ends of a day goes first (%s)', (zone) => {
    expect(windowDays('2026-03-01T00:00:00.000Z', '2026-03-31T23:59:59.999Z', zone)).toMatchObject({ start: '2026-03-01', end: '2026-03-31' });
  });

  it('London: February is the same days in both, March its own when it closes at 22:59Z', () => {
    expect(windowDays('2026-02-01T00:00:00Z', '2026-02-28T23:59:59Z', 'Europe/London')).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(windowDays('2026-03-01T00:00:00Z', '2026-03-31T22:59:59Z', 'Europe/London')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
    expect(windowDays('2026-03-01T00:00:00Z', '2026-03-31T23:59:59Z', 'Europe/London')).toEqual({ start: '2026-03-01', end: '2026-03-31', utc: true });
    // An end partway through a day on both calendars: the start decides.
    expect(windowDays('2026-03-01T00:00:00Z', '2026-03-31T23:30:00Z', 'Europe/London')).toEqual({ start: '2026-03-01', end: '2026-04-01' });
  });

  it('a bare bound names its day on either calendar, beside an instant that closes or opens one', () => {
    expect(windowDays('2026-03-01', '2026-03-31T23:59:59Z', 'Asia/Shanghai')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
    expect(windowDays('2026-03-01T00:00:00Z', '2026-03-31', 'America/New_York')).toEqual({ start: '2026-03-01', end: '2026-03-31', utc: true });
    expect(windowDays('2026-02-28T16:00:00Z', '2026-03-31', 'Asia/Shanghai')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
  });

  it('reads a date and time without a zone as UTC', () => {
    expect(windowDays('2026-03-01T00:00:00', '2026-03-31 23:59:59', 'UTC')).toEqual({ start: '2026-03-01', end: '2026-03-31' });
  });

  it('counts the day an end falls in, and has no answer for a start partway through a day', () => {
    expect(windowDays('2026-03-01T00:00:00Z', '2026-03-10T09:00:00Z', 'UTC')).toEqual({ start: '2026-03-01', end: '2026-03-10' });
    expect(windowDays('2026-03-01T09:00:00Z', '2026-03-10T09:00:00Z', 'UTC')).toBeUndefined();
    expect(windowDays('2026-03-01T09:00:00Z', '2026-03-10T09:00:00Z', 'Asia/Shanghai')).toBeUndefined();
  });

  it.each([['2026-02-30', '2026-03-01'], ['2026-03-01', 'never'], ['', '2026-03-01'], ['03/01/2026', '03/31/2026'], ['1 March 2026', '2026-03-31']])('has no answer for what is no date: %s to %s', (start, end) => {
    expect(windowDays(start, end, 'UTC')).toBeUndefined();
  });

  it('a bare bound is the whole day in the workspace, and an instant is itself', () => {
    const at = (bound: string, side: 'start' | 'end', zone?: string) => new Date(windowBoundMs(bound, side, zone)).toISOString();
    // The day New York's clock goes forward is 23 hours long.
    expect(at('2026-03-08', 'start', 'America/New_York')).toBe('2026-03-08T05:00:00.000Z');
    expect(at('2026-03-08', 'end', 'America/New_York')).toBe('2026-03-09T03:59:59.999Z');
    expect(at('2026-03-08T12:00:00+08:00', 'end', 'America/New_York')).toBe('2026-03-08T04:00:00.000Z');
    expect(windowBoundMs('2026-02-30', 'start')).toBeNaN();
  });
});
