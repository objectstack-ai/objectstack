// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { celEngine, firstUndeclaredReference, rewriteTemporalEquality } from './cel-engine';
import { validateExpression } from './validate';

/**
 * #46987, #46988, #47119 — the rewrites that make a stored date or number comparable, and
 * a `null` branch acceptable, reach every position of a formula: the operand of
 * `!` and of unary minus, the arguments of a call and of a method, a list, a map,
 * an index, a macro body and a branch. They used to stop before the first four. A
 * date behind a relation or in a list row counts as a date of the record itself.
 */
const now = new Date('2026-06-20T10:00:00Z');
/** As a record stores them: dates and a decimal as text. */
const record = {
  a: 3,
  s: '5.0',
  t: '2.5',
  d: '2026-06-20',
  day: '2027-03-01',
  due: '2027-03-01T10:00:00.000Z',
  empty: null,
  list: [1, 2],
  rows: [{ q: 1 }],
  acc: { d: '2026-06-20', owner: { d: '2026-06-20' } },
  items: [{ d: '2026-06-20' }, { d: '2026-06-21' }],
};
/** The same day, as a driver hands it out. */
const previous = { d: new Date('2026-06-20T00:00:00Z') };

function evaluate(source: string, over: Record<string, unknown> = {}, extra?: Record<string, unknown>): unknown {
  const result = celEngine.evaluate({ dialect: 'cel', source }, { now, record: { ...record, ...over }, previous, extra });
  if (!result.ok) throw new Error(`${source}: ${result.error.message.split('\n')[0]}`);
  return result.value;
}
/** Publish accepts it, and this is what the record gets. */
function answer(source: string, over?: Record<string, unknown>): unknown {
  expect(celEngine.compile(source).ok, `compile ${source}`).toBe(true);
  return evaluate(source, over);
}

/** Each position around a condition `X`, with its answer for a true and for a false `X`. */
const POSITIONS: ReadonlyArray<readonly [name: string, around: (x: string) => string, whenTrue: unknown, whenFalse: unknown]> = [
  ['the operand of `!`', (x) => `!(${x})`, false, true],
  ['the operand of unary minus', (x) => `-((${x}) ? 1 : 2)`, -1, -2],
  ['a call argument', (x) => `string(${x})`, 'true', 'false'],
  ['a method argument', (x) => `"yes".startsWith((${x}) ? "yes" : "no")`, true, false],
  ['a method receiver', (x) => `((${x}) ? "yes" : "no").contains("y")`, true, false],
  ['a list', (x) => `[${x}]`, [true], [false]],
  ['a map', (x) => `{"k": ${x}}`, { k: true }, { k: false }],
  ['an index', (x) => `[10, 20][(${x}) ? 1 : 0]`, 20, 10],
  ['a macro body', (x) => `record.list.all(v, ${x})`, true, false],
  ['the body of `cel.bind`', (x) => `cel.bind(v, 1, ${x})`, true, false],
  ['a branch', (x) => `record.a > 1 ? ${x} : false`, true, false],
  ['a branch beside `null`', (x) => `record.a > 1 ? ${x} : null`, true, false],
];

/** What each rewrite puts right: a condition, its answer, and the same condition with the other answer. */
const REWRITES: ReadonlyArray<readonly [name: string, holds: string, fails: string]> = [
  ['a date against a call', 'record.d == today()', 'record.d != today()'],
  ['a date behind a relation', 'record.acc.d == today()', 'record.acc.d != today()'],
  ['a date in a list row', 'record.items[0].d == today()', 'record.items[1].d == today()'],
  ['a date against a `Date` value', 'record.d == previous.d', 'record.d != previous.d'],
  ['a date ordered with the clock', 'record.due > now()', 'record.day < today()'],
  ['a number stored as text', 'record.s > 4', 'record.s + 1 == 7'],
  ['a condition beside `null`', '(record.a > 2 ? record.a == 3 : null)', '(record.a > 2 ? record.a == 4 : null)'],
  ['`has()` over an index', 'has(record.rows[0].q)', 'has(record.rows[0].zz)'],
];

describe('the rewrites reach every position (#46987, #46988)', () => {
  describe.each(REWRITES)('%s', (_name, holds, fails) => {
    it.each(POSITIONS)('%s', (_position, around, whenTrue, whenFalse) => {
      expect(answer(around(holds))).toEqual(whenTrue);
      expect(answer(around(fails))).toEqual(whenFalse);
    });

    it('two and three levels deep', () => {
      const [not, minus, call, method, , list, , , macro, , , nullBranch] = POSITIONS.map(([, around]) => around);
      expect(answer(not(not(holds)))).toBe(true);
      expect(answer(not(call(holds) + ' == "true"'))).toBe(false);
      expect(answer(nullBranch(nullBranch(nullBranch(holds))))).toBe(true);
      expect(answer(minus(not(macro(holds))))).toBe(-2);
      expect(answer(list(nullBranch(method(fails))))).toEqual([false]);
      expect(answer(macro(not(call(nullBranch(fails)) + ' == "true"')))).toBe(true);
    });
  });

  it('the table of #46987', () => {
    expect(answer('record.d == today()')).toBe(true);
    expect(answer('record.d != today()')).toBe(false);
    expect(answer('!(record.d == today())')).toBe(false);
    expect(answer('string(record.d == today())')).toBe('true');
  });

  it('the table of #46988, and its date rows', () => {
    expect(answer('record.s + 1')).toBe(6);
    expect(answer('record.a > 1 ? record.s + 1 : null')).toBe(6);
    expect(answer('!(record.s > 4)')).toBe(false);
    expect(answer('-(record.s + 1)')).toBe(-6);
    expect(answer('record.a > 1 ? (record.a > 2 ? 5 : null) : null')).toBe(5);
    expect(answer('record.a > 1 ? (record.a > 2 ? (record.a > 9 ? 5 : null) : null) : null')).toBeNull();
    expect(answer('coalesce(record.a > 9 ? 5 : null, 7)')).toBe(7);
    expect(answer('record.a > 1 ? record.due > now() : null')).toBe(true);
    expect(answer('record.a > 1 ? record.day >= today() : null')).toBe(true);
    expect(answer('!has(record.rows[0].q)')).toBe(false);
  });

  it('a number stored as text answers as the number does, in a value under a condition', () => {
    for (const source of ['record.a > 1 ? max(record.s * 2.5, 1) : null', 'record.list.map(v, v + abs(record.s - 1))']) {
      expect(answer(source), source).toEqual(evaluate(source, { s: 5 }));
    }
  });
});

describe('a date behind a relation or in a list row is read as `record.d` is (#47119)', () => {
  const PATHS = ['acc.d', 'acc["d"]', 'acc.owner.d', 'items[0].d'];
  /** The same value at every path of {@link PATHS}, and at `d`. */
  const holding = (d: unknown) => ({ d, acc: { d, owner: { d } }, items: [{ d }] });

  it('the table of #47119', () => {
    expect(answer('record.acc.d == today()')).toBe(true);
    expect(answer('record.acc.d != today()')).toBe(false);
    expect(answer('record.items[0].d == today()')).toBe(true);
    expect(answer('record.acc.d >= today()')).toBe(true);
    expect(answer('date(record.acc.d) == today()')).toBe(true);
    expect(answer('addDays(today(), 1) == record.items[1].d')).toBe(true);
    // The two sides were read in two ways, so a day that is today was not itself.
    expect(answer('(record.acc.d != today()) == (record.d != today())')).toBe(true);
  });

  it.each([
    ['today', '2026-06-20'], ['another day', '2026-06-21'], ['a time today', '2026-06-20T08:00:00Z'],
    ['a `Date`', previous.d], ['empty', null], ['blank', ''], ['no date', 'abc'], ['a number as text', '5.0'], ['a number', 5],
  ])('%s', (_name, value) => {
    for (const op of ['==', '!=']) for (const path of PATHS) {
      expect(evaluate(`record.${path} ${op} today()`, holding(value)), `${path} ${op}`)
        .toBe(evaluate(`record.d ${op} today()`, holding(value)));
    }
  });

  it('a missing key, relation or row still faults', () => {
    for (const path of ['acc.zz', 'zz.d', 'items[5].d', 'items[0].zz']) {
      expect(() => evaluate(`record.${path} == today()`), path).toThrow('No such key');
    }
    expect(() => evaluate('record.acc.d == today()', { acc: null })).toThrow('No such key');
  });

  it('in the flattened scope of a flow, but not under a name a macro binds', () => {
    const extra = { acc: record.acc, items: record.items };
    expect(evaluate('acc.d == today() && items[0].d == today()', {}, extra)).toBe(true);
    for (const source of ['items.exists(acc, acc.d == today())', 'cel.bind(record, items[0], record.acc.d == today())']) {
      expect(rewriteTemporalEquality(source), source).toBe(source);
    }
  });
});

describe('an empty date or number answers as before', () => {
  it('a guard decides, wherever it stands', () => {
    expect(answer('record.empty == null ? "none" : string(record.empty == today())')).toBe('none');
    expect(answer('record.empty != null ? (record.empty > now() ? 1 : null) : null')).toBeNull();
    expect(answer('string(record.empty == null ? 0 : record.empty + 1)')).toBe('0');
    expect(answer('!(record.empty != null && record.empty > now())')).toBe(true);
  });

  it('an empty date is no day, and an empty number has no sum', () => {
    expect(answer('!(record.empty == today())')).toBe(true);
    expect(answer('string(record.empty != previous.d)')).toBe('true');
    expect(() => evaluate('!(record.empty + 1 > 4)')).toThrow('no such overload');
  });
});

describe('a name a macro binds is no field', () => {
  it('is never wrapped, and its body is', () => {
    for (const source of [
      'dates.exists(d, d == today())',
      'dates.map(record, record.d == today())',
      'cel.bind(d, 1, d == today())',
      'dates.exists(d, dates.all(e, d == today()))',
    ]) expect(rewriteTemporalEquality(source), source).toBe(source);
    expect(rewriteTemporalEquality('dates.exists(e, d == today())')).toBe('dates.exists(e, date(d) == today())');
    // The value of `cel.bind` is read outside the binding, and so is the list a macro runs over.
    expect(rewriteTemporalEquality('cel.bind(d, d == today(), d)')).toBe('cel.bind(d, date(d) == today(), d)');
    expect(rewriteTemporalEquality('[d == today()].exists(d, d)')).toBe('[date(d) == today()].exists(d, d)');
  });

  it('is not read as the record entry of the same name', () => {
    // `n + 1` faults on the text, so the operands are looked at again.
    expect(evaluate('texts.exists(s, s > n && n + 1 == 6)', {}, { texts: ['6'], s: 7, n: '5' })).toBe(true);
    expect(evaluate('texts.exists(s, (n == "5" ? s : s) > start && n + 1 == 6)', {}, {
      texts: ['2026-07-01'], s: new Date('2020-01-01T00:00:00Z'), n: '5', start: '2026-06-30',
    })).toBe(true);
  });
});

describe('no formula loses what it had', () => {
  it('a row keeps its answer where the right comparison leads to a fault', () => {
    // `record.d` is today, so the right branch is the one that faults.
    expect(answer('!(record.d == today()) ? 2 : record.a.y')).toBe(2);
    expect(answer('!(record.d == today()) ? 2 : record.a.y', { d: '2026-06-21' })).toBe(2);
    // Behind a relation too, where the comparison stood in reach but was not read (#47119).
    expect(answer('record.acc.d == today() ? record.a.y : 2')).toBe(2);
    expect(answer('record.items[0].d != today() ? 2 : record.a.y')).toBe(2);
    // `double(record.t) * 2.0` is a decimal, and the check refuses that beside a whole number.
    expect(answer('record.s > 4 || string(record.a > 9 ? record.t * 2.0 : 1) == "2"')).toBe(true);
  });

  it('a row that had no answer does not get one from a comparison read wrongly', () => {
    // `2 * record.z == 0` is true, and that branch has no answer on an empty field (#46986).
    const source = 'record.a > 1 ? (2 * record.z == 0 ? 2 * record.empty : null) : null';
    expect(answer(source, { z: 1 })).toBeNull();
    expect(() => evaluate(source, { z: 0 })).toThrow('no such overload');
  });

  it('a formula with no room left for the wrapped operands is still accepted', () => {
    // 256 nodes, the most the engine takes: a `date(…)` more is refused.
    const rest = (count: number) => `!false && ${Array.from({ length: count }, () => 'true').join(' && ')}`;
    for (const [before, count] of [['!(record.d == today())', 124], ['record.acc.d == today()', 124]] as const) {
      expect(answer(`${before} || ${rest(count)}`), before).toBe(true);
      expect(celEngine.compile(`${before.replace(/record\.[.\w]+/, 'date($&)')} || ${rest(count)}`).ok, before).toBe(false);
    }
  });

  it('a formula with no answer as written does not get one from its brackets', () => {
    const source = '!(record.d == today()) || -(record.a > 2)';
    expect(celEngine.compile(source).ok).toBe(false);
    expect(() => evaluate(source)).toThrow('no such overload');
  });
});

describe('the publish check reads what is evaluated', () => {
  const hint = { scope: 'record', fields: Object.keys(record), fieldTypes: { a: 'number', s: 'number', d: 'date', due: 'datetime' } } as const;

  it('accepts a condition with `null` in another one, and still reports what is wrong inside', () => {
    expect(validateExpression('value', 'record.a > 1 ? (record.a > 2 ? 5 : null) : null', hint)).toMatchObject({ errors: [], warnings: [] });
    expect(validateExpression('predicate', '!has(record.rows[0].q)', hint)).toMatchObject({ errors: [], warnings: [] });
    const dateSum = validateExpression('value', 'record.a > 1 ? (record.a > 2 ? record.d + 1 : null) : null', hint);
    expect(dateSum.errors.map((e) => e.code)).toEqual(['date-arithmetic']);
    expect(firstUndeclaredReference('!has(record.rows[0].q) && status == 1')).toBe('status');
  });

  it('judges a formula it accepted before as before', () => {
    // Accepted since the check stops at the inner `null`. It has no other text to be read in.
    const source = 'duration(string((record.a < 11 ? record.a / 3 : null)) + "h")';
    expect(validateExpression('value', source, hint)).toMatchObject({ errors: [], warnings: [] });
  });
});
