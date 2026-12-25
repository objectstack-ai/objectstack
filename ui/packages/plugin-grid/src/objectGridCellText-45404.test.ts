/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45404 — a list cell as clipboard text. Pasted text is read by
 * the import's rules, so an amount copied from a spreadsheet lands as that
 * amount, and what cannot be read is refused, never written as something else.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setDisplayTimeZone } from '@object-ui/core';
import { cellTextReader, cellTextWriter, pastesFromText } from './objectGridCellText';

afterEach(() => setDisplayTimeZone(undefined));

const read = (field: Record<string, unknown>, text: string) => cellTextReader(field)!(text);
const write = (field: Record<string, unknown>, value: unknown) => cellTextWriter(field)!(value);

describe('figures', () => {
  it.each([
    ['2,300.50', 2300.5], ['4,500', 4500], ['$3,400', 3400], ['¥5,600', 5600], ['(500)', -500], [' 12 \n', 12], ['1e3', 1000],
  ])('%s is read as %d', (text, value) => {
    expect(read({ type: 'currency' }, text)).toBe(value);
    expect(read({ type: 'number' }, text)).toBe(value);
  });

  it.each(['1.234,50', '2,30', 'abc', '', '12 pcs', '9007199254740993'])('%j is no figure', (text) => {
    expect(read({ type: 'number' }, text)).toBeUndefined();
  });

  it('a percent is read in percentage points, and stored the way its field stores it', () => {
    for (const text of ['25%', '25']) {
      expect(read({ type: 'percent' }, text)).toBe(0.25);
      expect(read({ type: 'percent', max: 100 }, text)).toBe(25);
    }
  });
});

describe('days and times', () => {
  it.each(['2027-01-07', '2027/1/7', '2027.1.7', '20270107', '2027年1月7日', '2027-01-07 09:30'])('%s is a day', (text) => {
    expect(read({ type: 'date' }, text)).toBe('2027-01-07');
  });

  it.each(['1/6/2027', '6 Jan 2027', '2027-02-30', '46029', '2027-1/7', '0000-01-01'])('%s names no one day', (text) => {
    expect(read({ type: 'date' }, text)).toBeUndefined();
    expect(read({ type: 'datetime' }, text)).toBeUndefined();
  });

  it('a clock without a zone is the page\'s; one with a zone is the instant it names', () => {
    setDisplayTimeZone('Asia/Shanghai');
    for (const text of ['2027-01-07 09:30', '2027/1/7 9:30', '2027年1月7日 9:30', '2027年1月7日9:30', '2027-01-07T01:30:00Z', '2027-01-07T09:30+08:00']) {
      expect(read({ type: 'datetime' }, text), text).toBe('2027-01-07T01:30:00.000Z');
    }
    expect(read({ type: 'datetime' }, '2027-01-07')).toBe('2027-01-06T16:00:00.000Z');
    // An instant pasted into a date is the day the page shows it on.
    expect(read({ type: 'date' }, '2027-01-06T20:00:00Z')).toBe('2027-01-07');
    expect(read({ type: 'datetime' }, '2027-01-07 25:00')).toBeUndefined();
    expect(read({ type: 'datetime' }, '2027-01-0709:00')).toBeUndefined();
  });

  it('a time of day', () => {
    expect(read({ type: 'time' }, '9:05')).toBe('09:05');
    expect(read({ type: 'time' }, '09:05:30')).toBe('09:05:30');
    expect(read({ type: 'time' }, '24:00')).toBeUndefined();
  });
});

describe('choices', () => {
  const options = [{ label: 'High', value: 'high' }, { label: 'Low, for now', value: 'low' }];

  it('one option by value, by label, or by the label the reader sees', () => {
    expect(read({ type: 'select', options }, 'HIGH')).toBe('high');
    expect(read({ type: 'select', options }, ' low\n')).toBe('low');
    expect(read({ type: 'select', options }, 'Medium')).toBeUndefined();
    const translated = cellTextReader({ type: 'select', options }, [{ label: '高', value: 'high' }])!;
    expect(translated('高')).toBe('high');
    expect(translated('High')).toBe('high');
  });

  it('several options, all of them or none', () => {
    expect(read({ type: 'multiselect', options }, 'high; low')).toEqual(['high', 'low']);
    expect(read({ type: 'multiselect', options }, 'high、high')).toEqual(['high']);
    expect(read({ type: 'multiselect', options }, 'Low, for now')).toEqual(['low']);
    expect(read({ type: 'multiselect', options }, 'high, medium')).toBeUndefined();
    expect(read({ type: 'select', multiple: true, options }, 'high')).toEqual(['high']);
  });

  it('yes and no, in the import\'s words', () => {
    expect(read({ type: 'boolean' }, '是')).toBe(true);
    expect(read({ type: 'boolean' }, 'No')).toBe(false);
    expect(read({ type: 'boolean' }, 'maybe')).toBeUndefined();
  });
});

describe('what no text stands for, and what the table reads itself', () => {
  it.each(['lookup', 'master_detail', 'user', 'owner', 'address', 'file', 'image'])('%s takes no text', (type) => {
    expect(read({ type }, 'Acme')).toBeUndefined();
    expect(pastesFromText(type)).toBe(false);
  });

  it('text is taken as it is', () => {
    expect(cellTextReader({ type: 'text' })).toBeNull();
    expect(cellTextReader(undefined)).toBeNull();
    expect(cellTextWriter({ type: 'text' })).toBeNull();
    expect(read({ type: 'email' }, ' a@b.test\n')).toBe('a@b.test');
  });
});

describe('copied text is read back as the value it came from', () => {
  const options = [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }];
  it.each([
    [{ type: 'percent' }, 0.07, '7%'],
    [{ type: 'percent' }, 0.3333, '33.33%'],
    [{ type: 'percent', max: 100 }, 60, '60%'],
    [{ type: 'date' }, '2027-01-07', '2027-01-07'],
    [{ type: 'datetime' }, '2027-01-07T01:30:00.000Z', '2027-01-07 09:30:00'],
    [{ type: 'select', options }, 'high', 'High'],
    [{ type: 'multiselect', options }, ['high', 'low'], 'High, Low'],
  ])('%j %j', (field, value, text) => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(write(field, value)).toBe(text);
    expect(read(field, text)).toEqual(value);
  });

  it('a reference is copied by name, and nothing at all as no text', () => {
    expect(write({ type: 'lookup' }, { id: 'a1', name: 'Acme' })).toBe('Acme');
    expect(write({ type: 'user' }, [{ id: 'u1', name: 'Ada' }, { id: 'u2', name: 'Grace' }])).toBe('Ada, Grace');
    expect(write({ type: 'percent' }, null)).toBe('');
  });
});
