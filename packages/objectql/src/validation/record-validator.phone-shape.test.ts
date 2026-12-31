// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * What a `phone` field accepts and refuses on a write. The Console's forms read
 * the same pattern (`PHONE_FIELD_VALUE_RE`, `@objectstack/spec/data`), so a row
 * that moves here moves what a form tells the user too.
 */

import { describe, it, expect } from 'vitest';
import { PHONE_FIELD_VALUE_RE } from '@objectstack/spec/data';
import { validateRecord, ValidationError } from './record-validator.js';

const schema = { fields: { tel: { type: 'phone' }, name: { type: 'text' } } } as any;

function codeOf(tel: unknown, mode: 'insert' | 'update' = 'insert'): string | null {
  try {
    validateRecord(schema, { tel }, mode);
    return null;
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return error.fields.map((f) => `${f.field}:${f.code}`).join();
  }
}

const ACCEPTED = ['12345', '+1 (555) 010-0000', '555.010.0000', '+15551234567', '  555 0100  ', '-----', '555\t0100', '1'.repeat(60)];
const REFUSED = ['abc', '1234', '555-0100 ext 4', '555/0100', '１２３４５', '12345x', '12345#'];

describe('a phone field on a write', () => {
  it.each(ACCEPTED)('accepts %j', (tel) => {
    expect(codeOf(tel)).toBeNull();
    expect(codeOf(tel, 'update')).toBeNull();
    expect(PHONE_FIELD_VALUE_RE.test(tel)).toBe(true);
  });

  it.each(REFUSED)('refuses %j with invalid_phone', (tel) => {
    expect(codeOf(tel)).toBe('tel:invalid_phone');
    expect(codeOf(tel, 'update')).toBe('tel:invalid_phone');
    expect(PHONE_FIELD_VALUE_RE.test(tel)).toBe(false);
  });

  it.each(['', '   ', null, undefined])('leaves the blank %j to the required check', (tel) => {
    expect(codeOf(tel)).toBeNull();
  });

  it('does not judge a phone an update leaves out', () => {
    expect(() => validateRecord(schema, { name: 'Ada' }, 'update')).not.toThrow();
  });
});
