// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#48015] `upper(record.addr.?city)` stored `[OBJECT OPTIONAL]` in every
 * record, and neither the check nor the save said so. No function of the
 * standard library takes an optional value: the check refuses the call and
 * names a spelling that works, and a call stored before faults.
 */

import { describe, expect, it } from 'vitest';
import { Environment } from '@marcbachmann/cel-js';

import { celEngine } from './cel-engine';
import { CEL_STDLIB_FUNCTIONS, validateExpression } from './validate';
import { registerStdLib } from './stdlib';
import { resolveSeed } from './seed-eval';

const FILLED = { a: 'Berlin', b: '2026-01-01', n: 3, l: ['x'], addr: { city: 'Berlin' } };
const evaluate = (source: string, record: Record<string, unknown> = FILLED) => celEngine.evaluate({ dialect: 'cel', source }, { record });
const refusal = (source: string) => validateExpression('value', source).errors;

/** Every registered bare-callable signature, as cel-js lists it: a function added later is judged here without a row. */
const SIGNATURES = registerStdLib(new Environment({ enableOptionalTypes: true, unlistedVariablesAreDyn: true }), () => new Date())
  .getDefinitions()
  .functions.filter((f) => f.receiverType == null && CEL_STDLIB_FUNCTIONS.includes(f.name) && f.params.length > 0);

/** A value of each parameter type, so that the optional is the one thing wrong with a call. */
const PLAIN: Record<string, string> = { string: "'x'", int: '1', double: '1.5', bool: 'true', list: "['x']", 'google.protobuf.Timestamp': 'now()' };

describe('no function of the standard library takes an optional value (#48015)', () => {
  const calls = SIGNATURES.flatMap(({ name, params }) =>
    params.map((_, at) => [name, `${name}(${params.map(({ type }, i) => (i === at ? 'record.?a' : PLAIN[type] ?? "'x'")).join(', ')})`] as const));

  it('the table reaches the functions that answered wrong', () => {
    const names = new Set(calls.map(([name]) => name));
    for (const name of ['upper', 'lower', 'trim', 'isBlank', 'isEmpty', 'len', 'coalesce', 'min', 'max', 'abs', 'round', 'date', 'addDays', 'daysBetween', 'contains', 'startsWith', 'matches', 'rmbUpper', 'addWorkingDays']) {
      expect([...names], name).toContain(name);
    }
  });

  it.each(calls)('%s: `%s` is refused by the check and by the call', (_name, source) => {
    expect(celEngine.compile(source).ok, source).toBe(false);
    const answer = evaluate(source);
    expect(answer.ok, JSON.stringify(answer)).toBe(false);
    expect(evaluate(source, {}).ok, source).toBe(false);
  });

  it.each([
    'upper(record.addr.?city)', 'upper(record.?addr.city)', "upper(record.addr[?'city'])", 'upper(record.l[?0])',
    "upper(optional.of('x'))", 'upper(true ? record.?a : record.?b)', 'has(record.a) ? upper(record.?a) : null', 'cel.bind(v, record.?a, upper(v))',
    'record.l.map(x, upper(record.?a))', "'city: ' + upper(record.?a)", "joinNonEmpty([record.?a, record.?b], ' ')",
    "joinNonEmpty(record.l.map(x, record.?a), ' ')",
  ])('`%s` is refused by the check and by the call, with the way out', (source) => {
    const compiled = celEngine.compile(source);
    const answer = evaluate(source);
    for (const verdict of [compiled, answer]) {
      expect(verdict.ok, source).toBe(false);
      expect((verdict as { error: { message: string } }).error.message).toContain('`.orValue(<default>)`');
    }
  });

  it('CONTROL: a default, a plain read and what is not handed to a function answer as before', () => {
    const answers: Array<[string, unknown]> = [
      ["upper(record.addr.?city.orValue(''))", 'BERLIN'], ['upper(record.addr.city)', 'BERLIN'], ["record.?a.orValue(upper('x'))", 'Berlin'],
      ['record.?a.hasValue()', true], ['record.?a.hasValue() ? upper(record.?a.value()) : \'\'', 'BERLIN'],
      ["joinNonEmpty([record.a, record.b], ' ')", 'Berlin 2026-01-01'], ['isBlank(record.?zz.orValue(null))', true],
    ];
    for (const [source, value] of answers) {
      expect(refusal(source), source).toEqual([]);
      expect(evaluate(source), source).toEqual({ ok: true, value });
    }
    // An optional that reaches no function is not this rule's.
    expect(celEngine.compile('record.?a').ok).toBe(true);
  });

  it('a seed value is refused in place of a text about the optional', () => {
    const seed = resolveSeed({ dialect: 'cel', source: 'upper(os.user.?name)' }, { user: { id: 'u', name: 'ann' } } as never);
    expect(seed).toMatchObject({ ok: false, error: { message: expect.stringContaining('upper() was given an optional value') } });
  });
});

describe('the refusal names the read and a spelling that works (#48015)', () => {
  it('a function that needs a value: the guard on the plain read, or a default', () => {
    const [error] = refusal('upper(record.addr.?city)');
    expect(error).toMatchObject({
      code: 'cel-optional-read',
      params: {
        operator: 'upper()', pos: { start: 0, end: 24 },
        reads: [{ reference: 'record.addr.?city', plain: 'record.addr.city', defaulted: 'coalesce(record.?addr.?city.orValue(null), <default>)' }],
      },
    });
    expect(error!.message).toContain('`record.addr.?city` is an optional read, and `upper()` cannot be applied to one.');
  });

  it.each([
    ['isBlank(record.addr.?city)', 'record.?addr.?city.orValue(null)', 'isBlank(record.?addr.?city.orValue(null))', [true, true, false]],
    ['isEmpty(record.?a)', 'record.?a.orValue(null)', 'isEmpty(record.?a.orValue(null))', [true, true, false]],
    ['coalesce(record.?a, record.?b)', 'record.?a.orValue(null)', 'coalesce(record.?a.orValue(null), record.?b.orValue(null))', [null, null, 'Berlin']],
    ["joinNonEmpty([record.?a, record.?b], ' ')", 'record.?a.orValue(null)', 'joinNonEmpty([record.?a.orValue(null), record.?b.orValue(null)], " ")', ['', '', 'Berlin 2026-01-01']],
  ])('a function that takes null: `%s` is given the null default `%s`, and `%s` answers on every row', (source, named, spelled, answers) => {
    const [error] = refusal(source);
    expect(error!.code).toBe('cel-optional-read');
    expect(error!.message).toContain(`Give it a null default, \`${named}\``);
    expect(refusal(spelled)).toEqual([]);
    expect([{}, { a: null, b: null, addr: null }, FILLED].map((row) => evaluate(spelled, row))).toEqual(answers.map((value) => ({ ok: true, value })));
  });

  it('a second optional read in the call is named with its own default', () => {
    expect(refusal('coalesce(record.?a, record.?b)')[0]).toMatchObject({
      params: { reads: [{ reference: 'record.?a', nullTest: 'record.?a.orValue(null)' }, { reference: 'record.?b', nullTest: 'record.?b.orValue(null)' }] },
    });
  });

  it.each([
    ["current_user.can(record.?a, 'read')", 'can()'], ["current_user.can('task', record.?a)", 'can()'], ['current_user.hasCapability(record.?a)', 'hasCapability()'],
  ])('a method: `%s` is refused by the check, in the same words, and by the call', (source, operator) => {
    expect(validateExpression('predicate', source).errors[0]).toMatchObject({ code: 'cel-optional-read', params: { operator, reads: [{ reference: 'record.?a' }] } });
    const answer = celEngine.evaluate({ dialect: 'cel', source }, { record: FILLED, user: { id: 'u' } } as never);
    expect(answer).toMatchObject({ ok: false, error: { message: expect.stringContaining('optional') } });
  });

  it.each([
    "current_user.can(optional.of('task'), 'read')", "cel.bind(v, record.?a, current_user.can(v, 'read'))",
    'cel.bind(v, record.?a, current_user.hasCapability(v))', "has(record.a) ? current_user.can(record.?a, 'read') : null",
  ])('a method with no read to name: `%s` is not refused as an unknown name', (source) => {
    const [error] = validateExpression('predicate', source).errors;
    expect(error!.code).toBe('invalid-cel');
    expect(error!.message).toContain('an optional value needs a default before a function takes it, `.orValue(<default>)`');
  });

  it('`dyn()` hides the optional from the check, and the call refuses it', () => {
    expect(refusal('upper(dyn(record.?a))')).toEqual([]);
    expect(evaluate('upper(dyn(record.?a))')).toMatchObject({ ok: false, error: { message: expect.stringContaining('upper() was given an optional value') } });
  });

  it('a call that is at fault for more than the optional keeps its own words', () => {
    for (const source of ["coalesce(record.?a, record.?b, 'x')", 'label(record.?a)']) expect(refusal(source)[0]!.code, source).toBe('invalid-cel');
    expect(refusal('uper(record.?a)')[0]!.code).toBe('cel-unknown-function');
  });
});
