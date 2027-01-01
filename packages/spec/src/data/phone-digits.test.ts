// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { PHONE_SIGNS, PhoneDigits, isPhoneDigits, isPhoneText, phoneDigitsOfText, phoneDigitsRegexSource } from './phone-digits';
import { PHONE_FIELD_VALUE_RE } from './phone-value';

describe('PhoneDigits', () => {
  it('is recognised, frozen, and loses its brand in every copy', () => {
    const value = PhoneDigits.of('2025550133');
    expect(isPhoneDigits(value)).toBe(true);
    expect(Object.isFrozen(value)).toBe(true);
    for (const copy of [{ ...value }, JSON.parse(JSON.stringify(value)), structuredClone(value), { digits: '1' }]) {
      expect(isPhoneDigits(copy)).toBe(false);
    }
    for (const other of [null, undefined, '2025550133', 1, [], {}]) expect(isPhoneDigits(other)).toBe(false);
  });

  it.each(['', '+1', '1 2', '1%', '١٢٣'])('refuses %j, which is not digits only', (text) => {
    expect(() => PhoneDigits.of(text)).toThrow(TypeError);
  });

  it('every sign it leaves out is one a phone field may hold', () => {
    for (const sign of PHONE_SIGNS) expect(PHONE_FIELD_VALUE_RE.test(`${sign === '+' ? '+' : ''}20${sign === '+' ? '' : sign}25550133`), sign).toBe(true);
  });
});

describe('phoneDigitsOfText', () => {
  it.each([
    ['202-555-0133', '2025550133'],
    ['(202) 555 0133', '2025550133'],
    ['202.555.0133', '2025550133'],
    ['+12025550133', '12025550133'],
    ['0012025550133', '12025550133'],
    ['00 1 202-555-0133', '12025550133'],
    // Too short to be an international prefix with a number behind it.
    ['00', '00'],
    ['0055', '0055'],
    ['12', '12'],
  ])('%j looks for %j', (text, digits) => {
    expect(phoneDigitsOfText(text)).toBe(digits);
  });

  it.each(['-', '()', '+', '', 'ann', '202-555-0133x12', '202/555', '2025550133%'])('%j is not a telephone number', (text) => {
    expect(phoneDigitsOfText(text)).toBeNull();
  });

  it('isPhoneText takes signs alone, which a run of typed words may hold', () => {
    expect(isPhoneText('-')).toBe(true);
    expect(isPhoneText('x')).toBe(false);
  });
});

describe('phoneDigitsRegexSource', () => {
  const finds = (digits: string, stored: string) => new RegExp(phoneDigitsRegexSource(PhoneDigits.of(digits))).test(stored);
  it('allows signs between the digits and nothing else', () => {
    expect(finds('2025550112', '+1 (202) 555.0112')).toBe(true);
    expect(finds('2025550112', '+1 202x555-0112')).toBe(false);
    expect(finds('2025550112', '+1 202-555-0113')).toBe(false);
  });
});
