// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46951: under a condition a formula lost brackets before the typed check read
 * it, so these passed `validateExpression` although the same formula without its
 * condition was refused, and although each faulted on a stored record. The check
 * reads the formula as its author wrote it now, and says the same in both places.
 */

import { describe, expect, it } from 'vitest';

import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint } from './validate';

const FORMULA: ExprSchemaHint = {
  objectName: 'invoice',
  fields: ['p', 't', 'flag', 'd', 's'],
  fieldTypes: { p: 'number', t: 'number', flag: 'boolean', d: 'date', s: 'text' },
  scope: 'record',
};
const RULE: ExprSchemaHint = { ...FORMULA, faultOutcome: 'fail-closed' };
const record = { p: 50, t: 100, flag: true, d: '2026-06-20', s: '150' };
const now = new Date('2026-12-29T10:00:00Z');

describe('the typed check reads a conditional formula with its brackets (#46951)', () => {
  // The last column is what the release note tells the author to write instead.
  it.each([
    ['date-number-ordering', FORMULA, 'record.t < (record.t < record.d)',
      'record.p > 1 ? record.t < daysBetween(record.d, today()) : null', true],
    ['date-arithmetic', FORMULA, 'record.d + (record.d - record.t)',
      'record.p > 1 ? addDays(record.d, -record.t) : null', new Date('2026-03-12T00:00:00Z')],
    ['date-text-arithmetic', FORMULA, 'record.flag + (record.flag - record.d)',
      'record.p > 1 && record.flag ? daysBetween(record.d, today()) : null', 192],
    ['type-mismatch-fail-closed', RULE, 'record.s > (record.s > record.t)',
      'record.p > 1 ? double(record.s) > record.t : null', true],
  ])('%s', (code, hint, refused, instead, value) => {
    const conditional = `record.p > 1 ? ${refused} : null`;
    const alone = validateExpression('value', refused, hint).errors;
    const guarded = validateExpression('value', conditional, hint).errors;
    expect(alone.map((e) => e.code)).toEqual([code]);
    expect(guarded.map((e) => e.code)).toEqual([code]);
    // The same finding, not only the same code: every parameter agrees.
    expect(guarded[0]?.params).toEqual(alone[0]?.params);
    expect(celEngine.evaluate({ dialect: 'cel', source: conditional }, { now, record }).ok).toBe(false);

    expect(validateExpression('value', instead, hint).errors).toEqual([]);
    expect(celEngine.evaluate({ dialect: 'cel', source: instead }, { now, record })).toEqual({ ok: true, value });
  });
});

describe('a conditional formula is judged as its author wrote it (#46989)', () => {
  it('no answer as written: the code it gets without the condition', () => {
    const refused = '-(record.p > record.t)';
    const codes = [refused, `record.p > 1 ? ${refused} : null`]
      .map((source) => validateExpression('value', source, FORMULA).errors.map((e) => e.code));
    expect(codes).toEqual([['invalid-cel'], ['invalid-cel']]);
  });

  const nest = (leaf: string, levels: number) => `${'record.t - ('.repeat(levels)}${leaf}${')'.repeat(levels)}`;

  it('nested to the last level its author has: accepted under a condition as alone, and refused past it', () => {
    const codes = (source: string) => validateExpression('value', source, FORMULA).errors.map((e) => e.code);
    for (const source of [nest('record.p - 1', 29), `record.p > 1 ? ${nest('record.p - 1', 29)} : null`]) {
      expect(codes(source)).toEqual([]);
    }
    const [finding, ...more] = validateExpression('value', `record.p > 1 ? ${nest('record.p - 1', 31)} : null`, FORMULA).errors;
    expect(more).toEqual([]);
    expect(finding?.code).toBe('cel-too-large');
    expect(finding?.params).toMatchObject({ limit: 'maxDepth', limitValue: 32 });
  });

  it('a date fault at that level is found by the typed checks, under a condition as alone', () => {
    const deep = nest('record.d + (record.d - record.t)', 28);
    const [alone, guarded] = [deep, `record.p > 1 ? ${deep} : null`]
      .map((source) => validateExpression('value', source, FORMULA).errors.map((e) => e.code));
    expect(alone).toEqual(['date-arithmetic']);
    expect(guarded).toEqual(alone);
  });
});
