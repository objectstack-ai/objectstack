// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';
import { PHONE_FIELD_VALUE_RE } from './phone-value';

describe('PHONE_FIELD_VALUE_RE — the shape of a phone field value', () => {
  it.each(['12345', '+1 (555) 010-0000', '555.010.0000', '+15551234567', ' 555 0100 ', '(----)'])(
    'accepts %j',
    (value) => {
      expect(PHONE_FIELD_VALUE_RE.test(value)).toBe(true);
    },
  );

  it.each(['abc', '1234', '555-0100 ext 4', '555/0100', '１２３４５', '12345#', ''])('refuses %j', (value) => {
    expect(PHONE_FIELD_VALUE_RE.test(value)).toBe(false);
  });

  it('keeps no state between two reads of one value', () => {
    expect(PHONE_FIELD_VALUE_RE.test('12345')).toBe(true);
    expect(PHONE_FIELD_VALUE_RE.test('12345')).toBe(true);
  });
});
