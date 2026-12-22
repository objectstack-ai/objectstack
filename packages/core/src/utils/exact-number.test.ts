// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { exactNumberOf, isInexactInteger, presentRecordKey } from './exact-number.js';

describe('exactNumberOf: the number a decimal text names, only when no other text names it', () => {
  it.each([
    ['1', 1], ['0', 0], ['-7', -7], ['12.000', 12], ['0.10', 0.1], ['1e3', 1000], ['1E-7', 1e-7],
    ['1.5', 1.5], ['9007199254740991', Number.MAX_SAFE_INTEGER], ['-9007199254740991', Number.MIN_SAFE_INTEGER],
  ])('%s reads as %s', (text, value) => {
    expect(exactNumberOf(text)).toBe(value);
  });

  it.each([
    '9007199254740992', '9007199254740993', '-9007199254740993', '1234567890123456789', '9.007199254740993e15',
    '9007199254740992.5', '1.50000000000000000001', '1e400', '', ' 1', 'abc', '0x10', 'NaN',
  ])('%s has none', (text) => {
    expect(exactNumberOf(text)).toBeUndefined();
  });
});

describe('isInexactInteger', () => {
  it('is an integer outside the safe range, and nothing else', () => {
    expect([2 ** 53, -(2 ** 53), 1e21].map(isInexactInteger)).toEqual([true, true, true]);
    expect([2 ** 53 - 1, 0, 1.5, NaN, Infinity, '9007199254740993', 2n ** 60n, null].some(isInexactInteger)).toBe(false);
  });
});

describe('presentRecordKey', () => {
  it('is a number while one names the key exactly, else the key as stored', () => {
    expect(['7', ' 7 ', '12.000', '9007199254740991'].map(presentRecordKey)).toEqual([7, 7, 12, Number.MAX_SAFE_INTEGER]);
    expect(['9007199254740993', '-9007199254740993', 'abc', ''].map(presentRecordKey))
      .toEqual(['9007199254740993', '-9007199254740993', 'abc', '']);
    expect([7, null, undefined].map(presentRecordKey)).toEqual([7, null, undefined]);
  });
});
