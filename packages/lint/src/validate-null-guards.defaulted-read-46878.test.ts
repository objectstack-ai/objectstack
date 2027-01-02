// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46878] `record.?a.orValue(<default>)` under an ordering or arithmetic
 * operator. The default stands in only where the key is missing, and a judged
 * record carries every declared key, so a stored null reaches the operator and
 * the engine faults. The gate refuses it as it refuses a plain `record.a`.
 */

import { describe, it, expect } from 'vitest';
import { celEngine } from '@objectstack/formula';

import { findUnguardedNullableOperands, nullGuardMessage, provenNonNullKeys } from './validate-null-guards.js';
import { runRuntimeAuthoringRules } from './runtime-gate.js';
import { validateStackExpressions } from './validate-expressions.js';

type Rec = Record<string, unknown>;

const find = (source: string) => findUnguardedNullableOperands(source, { nullableFields: new Set(['a', 'b']) });
const evaluate = (source: string, a: unknown, previous: Rec | null = { a }) =>
  celEngine.evaluate({ dialect: 'cel', source }, { record: { a, b: 2, n: 3 }, previous } as never);

const FAULTING = [
  ...['<', '<=', '>', '>=', '+', '-', '*', '/', '%'].flatMap((op) => [`record.?a.orValue(0) ${op} 1`, `1 ${op} record.?a.orValue(0)`]),
  '-record.?a.orValue(0)',
  'record.?a.orValue(null) > 1',
  'previous.?a.orValue(0) > 1',
  'previous != null && previous.?a.orValue(0) > 1',
  'has(record.a) && record.?a.orValue(0) > 1',
];
const EVALUATING = [
  'record.?a.orValue(0) == 1',
  'record.?a.orValue(0) != 1',
  'record.?a.orValue(0) in [1, 2]',
  'record.?a.orValue(0) == null',
  // A test of the value the operator gets.
  'record.?a.orValue(0) != null && record.?a.orValue(0) > 1',
  'record.?a.orValue(0) == null || record.?a.orValue(0) > 1',
  '!isBlank(record.?a.orValue(0)) && record.?a.orValue(0) > 1',
  'record.?a.orValue(0) != null && record.a > 1',
  'has(record.a) && record.a != null && record.?a.orValue(0) > 1',
  'previous.?a.orValue(0) != null && previous.?a.orValue(0) > 1',
  'coalesce(record.a, 0) > 1',
];

describe('the verdict is the engine\'s, with the field holding null (#46878)', () => {
  it.each(FAULTING)('refused, and it faults: %s', (source) => {
    expect(evaluate(source, null).ok).toBe(false);
    expect(evaluate(source, 5).ok).toBe(true);
    expect(find(source)).toHaveLength(1);
  });

  it.each(EVALUATING)('silent, and it evaluates: %s', (source) => {
    expect(evaluate(source, null).ok).toBe(true);
    expect(find(source)).toEqual([]);
  });

  it('a field that can never be null stays silent', () => {
    expect(find('record.?n.orValue(0) > 1')).toEqual([]);
  });

  it('reports each of two defaulted operands, and a plain read of the same field beside one', () => {
    expect(find('record.?a.orValue(0) > record.?b.orValue(0)').map((f) => f.operand)).toEqual(['record.a', 'record.b']);
    expect(find('record.?a.orValue(0) > 1 || record.a > 1')).toHaveLength(2);
  });

  it('on `previous`, null on an insert, a default other than null proves the defaulted read alone', () => {
    expect(evaluate('previous.?a.orValue(0) != null && previous.a > 1', 5, null).ok).toBe(false);
    expect(find('previous.?a.orValue(0) != null && previous.a > 1')).toHaveLength(1);
    expect(evaluate('previous.?a.orValue(null) != null && previous.a > 1', 5, null).ok).toBe(true);
    expect(find('previous.?a.orValue(null) != null && previous.a > 1')).toEqual([]);
  });

  it('a flow start condition that tests the defaulted read proves the field', () => {
    expect([...provenNonNullKeys('record.?a.orValue(0) != null', {})]).toEqual(['record.a']);
  });
});

/** The spellings a message gives in backticks, filled in as its words say. */
const repairsIn = (message: string) => {
  const ticked = [...message.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
  return {
    guard: ticked.find((t) => t.endsWith('&& (…)')),
    withDefault: ticked.find((t) => t.includes('coalesce(')),
  };
};

describe('the message names two repairs, and each works word for word (#46878)', () => {
  const message = (source: string) => nullGuardMessage("validation rule 'r'", 'deal', find(source)[0]!);

  it.each([
    ['record.?a.orValue(0) < 1', 'record.a'],
    ['record.?a < 1', 'record.a'],
    ['previous.?a.orValue(0) < 1', 'previous.a'],
  ])('%s', (source, plain) => {
    const { guard, withDefault } = repairsIn(message(source));
    const guarded = guard!.replace('…', `${plain} < 1`);
    const defaulted = `${withDefault!.replaceAll('<default>', '0')} < 1`;
    for (const repaired of [guarded, defaulted]) expect(find(repaired), repaired).toEqual([]);
    // They differ on an empty field, as the message says.
    expect(evaluate(guarded, null)).toMatchObject({ ok: true, value: false });
    expect(evaluate(defaulted, null)).toMatchObject({ ok: true, value: true });
    for (const repaired of [guarded, defaulted]) {
      expect(evaluate(repaired, -5), repaired).toMatchObject({ ok: true, value: true });
      expect(evaluate(repaired, 5), repaired).toMatchObject({ ok: true, value: false });
    }
    if (plain.startsWith('previous.')) {
      expect(evaluate(guarded, null, null)).toMatchObject({ ok: true, value: false });
      expect(evaluate(defaulted, null, null)).toMatchObject({ ok: true, value: true });
    }
  });

  it('quotes the operand as written', () => {
    expect(message('record.?a.orValue(0) > 1')).toContain('applies `>` to `record.?a.orValue(0)`');
  });
});

describe('every site that refuses the plain read refuses the defaulted one (#46878)', () => {
  const account: Rec = { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' }, credit: { type: 'number', label: 'Credit' } } };
  const deal = (overrides: Rec = {}): Rec => ({
    name: 'deal', label: 'Deal', sharingModel: 'private',
    fields: {
      amount: { type: 'number', label: 'Amount' },
      total: { type: 'number', label: 'Total', defaultValue: 0 },
      account: { type: 'lookup', label: 'Account', reference: 'crm_account', required: true },
    },
    ...overrides,
  });
  const ruled = (condition: string) => deal({ validations: [{ name: 'r', type: 'script', message: 'No', condition }] });
  const SITES: Record<string, (condition: string) => { type: string; item: Rec; stack: Rec }> = {
    'a validation rule': (c) => ({ type: 'object', item: ruled(c), stack: { objects: [ruled(c), account] } }),
    'a field\'s requiredWhen': (c) => {
      const object = deal({ fields: { ...(deal().fields as Rec), note: { type: 'text', label: 'Note', requiredWhen: c } } });
      return { type: 'object', item: object, stack: { objects: [object, account] } };
    },
    'a hook condition': (c) => {
      const item = { name: 'h', object: 'deal', events: ['beforeUpdate'], condition: c, body: { language: 'js', source: 'return;' } };
      return { type: 'hook', item, stack: { objects: [deal(), account], hooks: [item] } };
    },
    'a record-triggered flow\'s start condition': (c) => {
      const item = {
        name: 'f', label: 'F', type: 'autolaunched',
        nodes: [{ id: 'start', type: 'start', label: 'Start', config: { objectName: 'deal', triggerType: 'record-after-update', condition: c } }, { id: 'end', type: 'end', label: 'End' }],
        edges: [{ id: 'e1', source: 'start', target: 'end' }],
      };
      return { type: 'flow', item, stack: { objects: [deal(), account], flows: [item] } };
    },
  };
  /** Both doors' errors; the door adds the source to the message, which is cut here. */
  const errorsAt = (site: string, condition: string) => {
    const { type, item, stack } = SITES[site]!(condition);
    const build = validateStackExpressions(stack).filter((i) => i.severity === 'error').map((i) => i.message);
    const door = runRuntimeAuthoringRules({ type, item, context: { objects: type === 'object' ? [item, account] : [deal(), account] } } as never)
      .errors.filter((f) => f.rule === 'expression-invalid').map((f) => f.message.split(' — source: ')[0]!);
    return { build, door };
  };

  it.each(Object.keys(SITES))('%s, at the build and at the publish door', (site) => {
    const { build, door } = errorsAt(site, 'record.?amount.orValue(0) > 1');
    expect(build).toEqual([expect.stringContaining('`record.?amount.orValue(0)`')]);
    expect(door).toEqual(build);
    for (const accepted of [
      'record.?total.orValue(0) > 1',
      "record.?amount.orValue(0) == 1",
      'has(record.amount) && record.amount != null && (record.amount > 1)',
      'coalesce(record.amount, 0) > 1',
    ]) expect(errorsAt(site, accepted), accepted).toEqual({ build: [], door: [] });
  });

  const HOP = 'record.account.?credit.orValue(0) > 1';
  it.each([HOP, 'record.?account.?credit.orValue(0) > 1'])('one hop through a reference, in a validation rule: %s', (condition) => {
    const { build, door } = errorsAt('a validation rule', condition);
    expect(build).toEqual([expect.stringContaining('\'crm_account\' declares as nullable')]);
    expect(door).toEqual(build);
    const { guard, withDefault } = repairsIn(build[0]!);
    for (const repaired of [guard!.replace('…', 'record.account.credit > 1'), `${withDefault!.replace('<default>', '0')} > 1`]) {
      expect(errorsAt('a validation rule', repaired), repaired).toEqual({ build: [], door: [] });
    }
  });

  it('one hop: a test of the defaulted read guards it, and `==` needs none', () => {
    for (const accepted of ['record.account.?credit.orValue(0) != null && record.account.?credit.orValue(0) > 1', 'record.account.?credit.orValue(0) == 1']) {
      expect(errorsAt('a validation rule', accepted), accepted).toEqual({ build: [], door: [] });
    }
  });

  it.each(Object.keys(SITES))('[#47965] a read with its name in brackets, at %s: refused as the dot read, at both doors', (site) => {
    for (const [bracket, dot] of [
      ["record['amount'] > 1", 'record.amount > 1'],
      ["record[?'amount'].orValue(0) > 1", 'record.?amount.orValue(0) > 1'],
    ] as const) {
      const { build, door } = errorsAt(site, bracket);
      expect(build, bracket).toHaveLength(1);
      expect(door, bracket).toEqual(build);
      expect(errorsAt(site, dot).build, dot).toHaveLength(1);
    }
    for (const accepted of ["record['total'] > 1", "record['amount'] == 1", "record['amount'] != null && record.amount > 1", "coalesce(record['amount'], 0) > 1"]) {
      expect(errorsAt(site, accepted), accepted).toEqual({ build: [], door: [] });
    }
  });
});

/**
 * [#47965] `record['a']` is `record.a`: a literal name in brackets is judged as
 * the dot read, as an operand and as the thing a null test proves.
 */
describe('a read with its name in brackets has the verdict of the dot read (#47965)', () => {
  const BRACKETS: Array<[string, string]> = [["record['a']", 'record.a'], ["previous['a']", 'previous.a'], ["record[?'a']", 'record.?a'], ["record[?'a'].orValue(0)", 'record.?a.orValue(0)']];
  const SHAPES = [
    ...['<', '<=', '>', '>=', '+', '-', '*', '/', '%'].flatMap((op) => [`X ${op} 1`, `1 ${op} X`]), '-X',
    'X == 1', 'X in [1, 2]', 'X != null && X > 1', 'X == null || X > 1', '!isBlank(X) && X > 1',
  ];
  it.each(BRACKETS)('%s as %s', (bracket, dot) => {
    for (const shape of SHAPES) {
      const source = shape.replaceAll('X', bracket);
      // All but the operand as its author spelled it, which the message quotes.
      const verdicts = (written: string) => find(written).map((f) => ({ ...f, defaulted: undefined }));
      expect(verdicts(source), source).toEqual(verdicts(shape.replaceAll('X', dot)));
      // The engine reads both alike too, with the field empty and filled.
      for (const value of [null, 5]) expect(evaluate(source, value).ok, source).toBe(evaluate(shape.replaceAll('X', dot), value).ok);
    }
  });

  it('refuses what faults on an empty field', () => {
    for (const source of ["record['a'] > 1", "record[?'a'].orValue(0) > 1", "-record['a']", "record[?'a'] > 1"]) {
      expect(evaluate(source, null).ok, source).toBe(false);
      expect(find(source).map((f) => f.operand), source).toEqual(['record.a']);
    }
  });

  it('a test in one spelling proves the read in the other', () => {
    for (const source of ["record['a'] != null && record.a > 1", "record.a != null && record['a'] > 1", "!isBlank(record['a']) && record.a > 1"]) {
      expect(evaluate(source, null), source).toMatchObject({ ok: true, value: false });
      expect(find(source), source).toEqual([]);
    }
    expect([...provenNonNullKeys("record['a'] != null", {})]).toEqual(['record.a']);
  });

  it('a computed name, an index and a field that is never null stay silent', () => {
    for (const source of ['record[record.b] > 1', "record['a' + 'b'] > 1", 'record.list[0] > 1', "record['n'] > 1", "other['a'] > 1"]) expect(find(source), source).toEqual([]);
  });
});
