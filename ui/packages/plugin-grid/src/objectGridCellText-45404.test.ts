/**
 * ObjectUI
 * Copyright (c) 2024-present ObjectStack Inc.
 *
 * This source code is licensed under the Apache License 2.0 found in the
 * LICENSE file in the root directory of this source tree.
 */

/**
 * objectstack#45404 — a list cell as clipboard text. Pasted text is read by
 * the import's rules, so an amount copied from a spreadsheet lands as that
 * amount, a copied cell is read back as the value it came from, and what cannot be read is refused, never written as something else.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setDisplayTimeZone } from '@object-ui/core';
import type { FieldReadPolicy } from '@object-ui/fields';
import { cellTextReader, cellTextWriter, pastesFromText } from './objectGridCellText';

afterEach(() => setDisplayTimeZone(undefined));

const read = (field: Record<string, unknown>, text: string) => cellTextReader(field)!(text);
const readsAll: FieldReadPolicy = { isLoaded: true, checkField: () => true };
const write = (field: Record<string, unknown>, value: unknown, policy = readsAll) => cellTextWriter(field, null, policy)!(value);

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
    expect(read({ type: 'datetime' }, '2027-01-07T09:30+99:99')).toBeUndefined();
    expect(read({ type: 'datetime' }, '2027-01-0709:00')).toBeUndefined();
  });

  it('a time of day', () => {
    expect(read({ type: 'time' }, '9:05')).toBe('09:05');
    expect(read({ type: 'time' }, '09:05:30')).toBe('09:05:30');
    expect(read({ type: 'time' }, '10:00:00.250')).toBe('10:00:00.250');
    expect(read({ type: 'time' }, '2027-01-07 10:00')).toBe('10:00:00');
    expect(read({ type: 'time' }, '24:00')).toBeUndefined();
    expect(read({ type: 'time' }, '2027-01-07')).toBeUndefined();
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

  it('in the import\'s order: the exact value, a label, a value in another case', () => {
    const renamed = [{ label: 'In progress', value: 'open' }, { label: 'Open', value: 'new' }];
    expect(read({ type: 'select', options: renamed }, 'open')).toBe('open');
    expect(read({ type: 'select', options: renamed }, 'Open')).toBe('new');
    expect(read({ type: 'select', options: renamed }, 'NEW')).toBe('new');
    const crossed = [{ label: 'B', value: 'a' }, { label: 'C', value: 'b' }];
    expect(read({ type: 'select', options: crossed }, 'b')).toBe('b');
    expect(read({ type: 'select', options: [{ label: 'One', value: 'x' }, { label: 'Two', value: 'X' }] }, ' x ')).toBe('x');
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
    expect(cellTextWriter({ type: 'text' }, null, readsAll)).toBeNull();
    expect(read({ type: 'email' }, ' a@b.test\n')).toBe('a@b.test');
  });
});

describe('copied text is read back as the value it came from', () => {
  const options = [{ label: 'High', value: 'high' }, { label: 'Low', value: 'low' }];
  it.each([
    [{ type: 'percent' }, 0.07, '7%'],
    [{ type: 'percent' }, 0.3333, '33.33%'],
    [{ type: 'percent' }, 0.2875, '28.75%'],
    [{ type: 'percent', max: 100 }, 60, '60%'],
    [{ type: 'date' }, '2027-01-07', '2027-01-07'],
    [{ type: 'datetime' }, '2027-01-07T01:30:00.000Z', '2027-01-07 09:30:00'],
    [{ type: 'select', options }, 'high', 'High'],
    [{ type: 'multiselect', options }, ['high', 'low'], 'High, Low'],
    [{ type: 'percent' }, 1 / 3, '33.33333333333333%'],
    [{ type: 'time' }, '10:00:00.250', '10:00:00.250'],
    [{ type: 'datetime' }, '2027-01-07T01:30:00.250Z', '2027-01-07 09:30:00.250'],
    // A label that would be read back as another option gives way to the value.
    [{ type: 'select', options: [{ label: 'In progress', value: 'open' }, { label: 'open', value: 'new' }] }, 'new', 'new'],
    [{ type: 'select', options: [{ label: 'Same', value: 'one' }, { label: 'Same', value: 'two' }] }, 'two', 'two'],
    [{ type: 'multiselect', options: [{ label: 'High', value: 'high' }, { label: 'Low, for now', value: 'low' }] }, ['low', 'high'], 'low, High'],
    [{ type: 'multiselect', options: [{ label: 'A', value: '1' }, { label: 'B', value: '2' }, { label: 'A, B', value: '3' }] }, ['1', '2'], '1, 2'],
    [{ type: 'tags' }, ['Berlin, Mitte', 'Paris'], '"Berlin, Mitte", Paris'],
    [{ type: 'tags' }, ['3" pipe', 'a'], '3" pipe, a'],
    [{ type: 'tags' }, ['"x", y'], '"""x"", y"'],
  ])('%j %j', (field, value, text) => {
    setDisplayTimeZone('Asia/Shanghai');
    const writer = cellTextWriter(field, null, readsAll);
    expect(writer ? writer(value) : value).toBe(text);
    expect(read(field, text)).toEqual(value);
  });

  it('an hour a clock change repeats is copied as the instant it is', () => {
    setDisplayTimeZone('America/New_York');
    expect(write({ type: 'datetime' }, '2026-11-01T05:30:00.000Z')).toBe('2026-11-01 01:30:00');
    expect(write({ type: 'datetime' }, '2026-11-01T06:30:00.000Z')).toBe('2026-11-01T06:30:00.000Z');
    expect(read({ type: 'datetime' }, '2026-11-01T06:30:00.000Z')).toBe('2026-11-01T06:30:00.000Z');
  });

  it('a date that holds an instant is copied as the day its cell shows', () => {
    setDisplayTimeZone('Asia/Shanghai');
    expect(write({ type: 'date' }, '2027-01-06T16:00:00Z')).toBe('2027-01-07');
    expect(write({ type: 'percent' }, '0.25')).toBe('25%');
  });

  it('a reference is copied by the name its cell shows this reader', () => {
    const record = { id: 'a1', name: 'Acme', code: 'C-1' };
    expect(write({ type: 'lookup', reference: 'account', displayField: 'code' }, record)).toBe('C-1');
    const deniesName: FieldReadPolicy = { isLoaded: true, checkField: (_object: string, field: string) => field !== 'name' };
    expect(write({ type: 'lookup', reference: 'account' }, { id: 'a1', name: 'Acme' }, deniesName)).toBe('a1');
    expect(write({ type: 'user' }, { id: 'u1', name: 'Ada' }, deniesName)).toBe('u1');
    expect(write({ type: 'user' }, 'u1')).toBe('u1');
  });

  it('a reference is copied by name, and nothing at all as no text', () => {
    expect(write({ type: 'lookup' }, { id: 'a1', name: 'Acme' })).toBe('Acme');
    expect(write({ type: 'user' }, [{ id: 'u1', name: 'Ada' }, { id: 'u2', name: 'Grace' }])).toBe('Ada, Grace');
    expect(write({ type: 'percent' }, null)).toBe('');
  });
});
