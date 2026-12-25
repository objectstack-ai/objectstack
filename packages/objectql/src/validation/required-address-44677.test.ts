// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44677] An address with no filled part does not satisfy `required`,
 * `requiredWhen`, or `required` on a field that is shown. Each refused value
 * sits beside an address with one filled part, which every rule accepts.
 */

import { describe, it, expect } from 'vitest';
import { validateRecord } from './record-validator.js';
import { evaluateValidationRules } from './rule-validator.js';

const cel = (source: string) => ({ dialect: 'cel' as const, source });

const NO_FILLED_PART: Array<[string, Record<string, unknown>]> = [
  ['{}', {}],
  ['one blank part', { street: '' }],
  ['five blank parts', { street: '', city: '', state: '', postalCode: '', country: '' }],
  ['parts of spaces', { street: '  ', city: '\t' }],
  ['null parts', { street: null }],
];

/** The `fields[]` entries a refusal carries, or `[]` when the write passes. */
function refusals(run: () => unknown): Array<{ field: string; code: string }> {
  try {
    run();
  } catch (error) {
    const refusal = error as { code?: string; fields?: Array<{ field: string; code: string }> };
    expect(refusal.code).toBe('VALIDATION_FAILED');
    return (refusal.fields ?? []).map(({ field, code }) => ({ field, code }));
  }
  return [];
}

const REFUSED = [{ field: 'addr', code: 'required' }];

describe('[#44677] required on an address', () => {
  const object = { fields: { addr: { type: 'address', label: 'Address', required: true } } };
  const optional = { fields: { addr: { type: 'address', label: 'Address' } } };

  it.each(NO_FILLED_PART)('%s is refused on insert and on an update that sends it', (_label, addr) => {
    expect(refusals(() => validateRecord(object as any, { addr }, 'insert'))).toEqual(REFUSED);
    expect(refusals(() => validateRecord(object as any, { addr }, 'update'))).toEqual(REFUSED);
  });

  it('accepts one filled part, and an update that leaves the address out', () => {
    expect(refusals(() => validateRecord(object as any, { addr: { street: '', city: 'Oslo' } }, 'insert'))).toEqual([]);
    expect(refusals(() => validateRecord(object as any, { note: 'x' }, 'update'))).toEqual([]);
  });

  it.each(NO_FILLED_PART.slice(0, 4))('%s stays acceptable on an optional address', (_label, addr) => {
    expect(refusals(() => validateRecord(optional as any, { addr }, 'insert'))).toEqual([]);
  });
});

describe('[#44677] requiredWhen on an address', () => {
  const object = {
    fields: {
      kind: { type: 'text' },
      addr: { type: 'address', label: 'Address', requiredWhen: cel("record.kind == 'delivery'") },
      tags: { type: 'json' },
    },
  };
  const judge = (data: Record<string, unknown>, mode: 'insert' | 'update', previous?: Record<string, unknown>) =>
    refusals(() => evaluateValidationRules(object as any, data, mode, previous ? { previous } : {}));

  it.each(NO_FILLED_PART)('%s is refused while the condition holds', (_label, addr) => {
    expect(judge({ kind: 'delivery', addr }, 'insert')).toEqual(REFUSED);
    expect(judge({ addr }, 'update', { kind: 'delivery', addr: { city: 'Oslo' } })).toEqual(REFUSED);
  });

  it('accepts a filled part, and any address while the condition does not hold', () => {
    expect(judge({ kind: 'delivery', addr: { city: 'Oslo' } }, 'insert')).toEqual([]);
    expect(judge({ kind: 'pickup', addr: {} }, 'insert')).toEqual([]);
  });

  it('a row stored with an empty address before this rule still takes other updates', () => {
    expect(judge({ note: 'x' }, 'update', { kind: 'delivery', addr: { street: '' } })).toEqual([]);
  });

  it('a json field is not read part by part', () => {
    const json = { fields: { doc: { type: 'json', requiredWhen: cel('true') } } };
    expect(refusals(() => evaluateValidationRules(json as any, { doc: {} }, 'insert', {}))).toEqual([]);
  });
});

describe('[#44677] required on an address that is shown', () => {
  const object = {
    fields: {
      kind: { type: 'text' },
      addr: { type: 'address', label: 'Address', required: true, visibleWhen: cel("record.kind == 'delivery'") },
    },
  };
  const judge = (data: Record<string, unknown>) => refusals(() => evaluateValidationRules(object as any, data, 'insert', {}));

  it('refuses an empty address when shown and accepts it when hidden', () => {
    expect(judge({ kind: 'delivery', addr: {} })).toEqual(REFUSED);
    expect(judge({ kind: 'delivery', addr: { city: 'Oslo' } })).toEqual([]);
    expect(judge({ kind: 'pickup', addr: {} })).toEqual([]);
  });
});
