// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * `requiredParts` on an address: a write that carries an address with a listed
 * part missing is refused under `required`, on a required and on an optional
 * field alike, and the message names the part in the caller's language.
 */

import { describe, it, expect } from 'vitest';
import { validateRecord } from './record-validator.js';

const PARTS = ['street', 'city'];
const optional = { fields: { addr: { type: 'address', label: 'Ship to', requiredParts: PARTS } } };
const required = { fields: { addr: { type: 'address', label: 'Ship to', required: true, requiredParts: PARTS } } };
const FULL = { street: '1 Main St', city: 'Oslo' };

type Refusal = { field: string; code: string; message: string; constraint?: unknown };
function refusals(object: unknown, data: Record<string, unknown>, mode: 'insert' | 'update', options?: Record<string, unknown>): Refusal[] {
  try {
    validateRecord(object as any, data, mode, options as any);
  } catch (error) {
    return (error as { fields?: Refusal[] }).fields ?? [];
  }
  return [];
}

describe.each([['required', required], ['optional', optional]])('a listed part missing on a %s address', (_label, object) => {
  it.each(['insert', 'update'] as const)('is refused on %s, and the message names the part', (mode) => {
    expect(refusals(object, { addr: { street: '1 Main St', city: ' ' } }, mode)).toEqual([
      expect.objectContaining({ field: 'addr', code: 'required', message: 'Ship to must include City', constraint: { missingParts: ['city'] } }),
    ]);
    expect(refusals(object, { addr: { country: 'NO' } }, mode)).toEqual([
      expect.objectContaining({ message: 'Ship to must include Street Address, City', constraint: { missingParts: PARTS } }),
    ]);
    expect(refusals(object, { addr: FULL }, mode)).toEqual([]);
  });

  it('is not judged on an update that leaves the address out', () => {
    expect(refusals(object, { note: 'x' }, 'update')).toEqual([]);
  });
});

describe('an address with no filled part', () => {
  it.each([['null', null], ['{}', {}], ['blank parts', { street: '', city: '' }]])('%s is refused only where the field is required', (_label, addr) => {
    expect(refusals(optional, { addr }, 'insert')).toEqual([]);
    expect(refusals(required, { addr }, 'insert')).toEqual([expect.objectContaining({ field: 'addr', code: 'required', message: 'Ship to is required' })]);
  });
});

describe('the message', () => {
  it.each([
    ['zh-CN', 'Ship to必须填写街道地址, 城市'],
    ['ja-JP', 'Ship toには番地・建物名, 市区町村の入力が必要です'],
    ['es-ES', 'Ship to debe incluir Dirección (calle), Ciudad'],
  ])('is in the language of the caller: %s', (locale, message) => {
    expect(refusals(optional, { addr: { country: 'NO' } }, 'insert', { messages: { locale } })[0]?.message).toBe(message);
  });

  it('leaves a misspelt part to the value-shape check, which names the key', () => {
    const [refusal] = refusals(optional, { addr: { street: '1 Main St', town: 'Oslo' } }, 'insert', { valueShapeStrict: true });
    expect(refusal?.message).toContain('town');
  });
});
