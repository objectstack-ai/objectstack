// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { inferFormulaReturn } from './formula-return';
import { inferExpressionType, validateExpression } from './validate';

/**
 * #47008: the remainder of two number fields. cel-js ships no `double % double`,
 * so `record.n % record.a` compiled and faulted on every record;
 * `registerNumericCoercions` adds it.
 */
type Row = Record<string, unknown>;
const NOW = new Date('2026-06-15T10:00:00Z');
const ROW: Row = { n: 7, a: 3, x: 4, h: 2.5, z: 0, neg: -7, none: null };

/** The answer, or a fault as an Error, so that a wrong fault shows its words. */
function answer(source: string, record: Row = ROW): unknown {
  const r = celEngine.evaluate({ dialect: 'cel', source }, { record, now: NOW });
  return r.ok ? r.value : new Error(r.error.message.split('\n')[0]);
}

describe('the remainder of two decimals', () => {
  it.each<[string, number]>([
    ['record.n % record.a', 1],
    ['record.n % record.h', 2],
    ['record.n % 3.0', 1],
    ['7.5 % record.a', 1.5],
    ['7.5 % 2.0', 1.5],
    ['record.n % record.a + 1', 2],
    ['(record.n + record.x) % record.a', 2],
    ['(record.n * 2 + 1) % (record.a + 1)', 3],
    ['(100 - record.n) * 2 % record.x', 2],
    ['record.n > 1 ? record.n % record.a : 0', 1],
    ['record.n > 1 ? record.n % record.a : null', 1],
  ])('%s is %d', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toBe(value);
  });

  it.each<[string, string, number]>([
    ['record.neg % record.a', 'record.neg % 3', -1],
    ['record.n % (-record.a)', 'record.n % -3', 1],
    ['record.neg % (-record.a)', 'record.neg % -3', -1],
    ['record.n % record.z', 'record.n % 0', NaN],
    ['record.n % 0.0', '7.5 % 0', NaN],
  ])('%s answers as the mixed pair in %s: %d', (source, mixed, value) => {
    expect(answer(source)).toBe(value);
    expect(answer(mixed)).toBe(value);
  });

  it.each<[string, boolean]>([
    ['record.n % record.a == 1', true],
    ['record.n % record.a != 1', false],
    ['record.n % record.a == 2', false],
    ['record.n % record.a > 0', true],
    ['record.n % record.z == 0', false],
  ])('%s is %s', (source, value) => {
    expect(answer(source)).toBe(value);
  });

  it('answers a number field stored as text, on either side', () => {
    expect(answer('record.n % record.a', { n: '7', a: 3 })).toBe(1);
    expect(answer('record.n % record.a', { n: 7, a: '3.00' })).toBe(1);
    expect(answer('record.n % record.a == 1', { n: '7.00', a: 3 })).toBe(true);
    // Two texts name no number between them: every operator but `+` faults, this one too.
    const both = { n: '7', a: '3' };
    expect(answer('record.n * record.a', both)).toBeInstanceOf(Error);
    expect(answer('record.n % record.a', both)).toBeInstanceOf(Error);
  });

  it('an empty field still faults', () => {
    expect(answer('record.n % record.none')).toBeInstanceOf(Error);
  });

  it('two whole numbers keep their own remainder: by zero it is refused', () => {
    expect(answer('7 % 3')).toBe(1);
    expect(answer('7 % 0')).toEqual(new Error('modulo by zero'));
  });
});

describe('compile and the evaluation type it alike', () => {
  it.each<[string, unknown]>([
    ['double(record.n) % double(record.a)', 1],
    ['7.5 % 2.0 == 1.5', true],
    // Typed by its value it would not fit beside a decimal.
    ['[7.5 % 2.0, 5.0]', [1.5, 5]],
  ])('compile accepts %s, and it answers', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toEqual(value);
  });

  it.each(['daysFromNow(7.5 % 2.0)', '[7.5 % 2.0, 2]'])('compile refuses %s, and no row answers it', (source) => {
    expect(celEngine.compile(source)).toMatchObject({ ok: false, error: { kind: 'type' } });
    expect(answer(source)).toBeInstanceOf(Error);
  });
});

describe('what answered before keeps its answer', () => {
  it.each<[string, unknown]>([
    ['(1 + record.n) % record.a', 2],
    ['(10 - record.x) % record.a', 0],
    ['abs(record.n) % (1 + record.x)', 2],
    // A remainder by a decimal, used as a whole number: only the second reading answers.
    ['daysFromNow(max(7, 3) % 5.0)', new Date('2026-06-17T00:00:00Z')],
    ['[max(7, 3) % 5.0, 2]', [2, 2]],
    ["{'a': min(7, 3) % 2.0, 'b': 6}", { a: 1, b: 6 }],
  ])('%s', (source, value) => {
    expect(celEngine.compile(source).ok).toBe(true);
    expect(answer(source)).toEqual(value);
  });
});

describe('the typed checks', () => {
  const fieldTypes = { n: 'number', a: 'number' };

  it('have no finding, and answer what they answer for a product', () => {
    const schema = { scope: 'record' as const, fields: ['n', 'a'], fieldTypes };
    expect(validateExpression('value', 'record.n % record.a', schema)).toMatchObject({ ok: true, errors: [], warnings: [] });
    // Two undetermined operands: the type is open for every operator of two fields.
    expect(inferExpressionType('record.n % record.a', schema)).toBe(inferExpressionType('record.n * record.a', schema));
    expect(inferExpressionType('record.n % record.a == 1', schema)).toBe('boolean');
    expect(inferFormulaReturn('record.n % record.a', { n: { type: 'number' }, a: { type: 'number' } })).toMatchObject({ returnType: 'number' });
  });
});
