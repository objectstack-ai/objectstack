/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#43017 — a date-time filter text with no zone is shown as the
 * moment the server compares with: the text read as UTC. A filter's native
 * input holds an instant now, so each step of a typed year goes through the
 * adapter pair, and has to come back in the spelling the control takes.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { utcInstantMs } from '@objectstack/spec/browser-safe';
import {
  fromDateTimeInputValue,
  setDisplayTimeZone,
  toDateInputValue,
  toDateTimeInputValue,
  zonelessDateTimeAsUtc,
} from '../../index';

afterEach(() => setDisplayTimeZone(undefined));

describe('zonelessDateTimeAsUtc (objectstack#43017)', () => {
  it.each(['2026-12-23T00:30', '2026-12-23T00:30:15', '2026-12-23T00:30:15.250', '2026-12-23 00:30'])(
    '%s names the instant the server reads, in every display zone',
    (text) => {
      const instant = new Date(utcInstantMs(text)!).toISOString();
      for (const zone of [undefined, 'Asia/Shanghai', 'America/Los_Angeles']) {
        setDisplayTimeZone(zone);
        expect(zonelessDateTimeAsUtc(text)).toBe(instant);
      }
      expect(instant.slice(0, 16)).toBe('2026-12-23T00:30');
    },
  );

  it.each([
    '2026-12-23T00:30:00.000Z',
    '2026-12-23T00:30:00+08:00',
    '2026-12-23',
    '{today}',
    '',
    'acme',
    '2026-02-30T10:00',
    '2026-12-23T25:00',
  ])('%j is handed back as it is', (text) => {
    expect(zonelessDateTimeAsUtc(text)).toBe(text);
  });

  it('a value that is no text is handed back as it is', () => {
    const date = new Date();
    for (const value of [date, 0, 42, null, undefined, true]) expect(zonelessDateTimeAsUtc(value)).toBe(value);
  });
});

describe('a year being typed keeps its four digits (objectstack#43017)', () => {
  it.each(['Asia/Shanghai', 'America/Los_Angeles', 'UTC'])('%s', (zone) => {
    setDisplayTimeZone(zone);
    for (const text of ['0002-12-23T00:30', '0020-12-23T00:30', '0202-12-23T00:30', '2026-12-23T00:30']) {
      expect(toDateTimeInputValue(fromDateTimeInputValue(text))).toBe(text);
    }
    expect(toDateInputValue(new Date('0202-12-23T12:00:00'))).toBe('0202-12-23');
  });
});
