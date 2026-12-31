// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it } from 'vitest';

import { celEngine, printCelAst } from './cel-engine';
import { compileCelToFilter, isPushdownableCel } from './cel-to-filter';
import { matchesFilterCondition } from './matches-filter';
import { validateExpression } from './validate';

/**
 * #47111 — a date's text beside a date, where the value is known only when the
 * formula runs: a name a macro binds, and a date the formula computes.
 */
const now = new Date('2026-06-20T10:00:00Z');
const TODAY = '2026-06-20';
const day = new Date('2026-06-20T00:00:00Z');
const base = { n: 0, a: 3, nil: null };
/** `value` at each place the comparison below reads. */
const holding = (value: unknown) => ({ ...base, d: value, rows: [{ d: value }], items: [{ d: value }], groups: [{ rows: [{ d: value }] }] });

function evaluate(source: string, record: Record<string, unknown> = holding(TODAY), ctx: Record<string, unknown> = {}): unknown {
  expect(celEngine.compile(source).ok, `compile ${source}`).toBe(true);
  const result = celEngine.evaluate({ dialect: 'cel', source }, { now, record, previous: { d: day }, ...ctx });
  if (!result.ok) throw new Error(`${source}: ${result.error.message.split('\n')[0]}`);
  return result.value;
}

/** Each reads the value of {@link holding} in a way no rewrite can wrap; the comparison is `cmp`. */
const SHAPES: ReadonlyArray<readonly [name: string, around: (cmp: (operand: string) => string) => string]> = [
  ['a row of a list', (cmp) => `record.rows.exists(r, ${cmp('r.d')})`],
  ['a row, with `all`', (cmp) => `record.rows.all(r, ${cmp('r.d')})`],
  ['a row, with `exists_one`', (cmp) => `record.rows.exists_one(r, ${cmp('r.d')})`],
  ['a row, with `filter`', (cmp) => `record.rows.filter(r, ${cmp('r.d')}).size() == 1`],
  ['a row, with `map`', (cmp) => `record.rows.map(r, ${cmp('r.d')})[0]`],
  ['a macro in a macro', (cmp) => `record.groups.exists(g, g.rows.exists(r, ${cmp('r.d')}))`],
  ['a member of a list', (cmp) => `[record.d].exists(x, ${cmp('x')})`],
  ['`cel.bind`', (cmp) => `cel.bind(x, record.d, ${cmp('x')})`],
  ['`coalesce`', (cmp) => cmp('coalesce(record.nil, record.d)')],
  ['a computed index', (cmp) => cmp('record.items[record.n].d')],
  ['a branch', (cmp) => cmp('(record.a > 1 ? record.d : record.nil)')],
];

describe.each(SHAPES)('a date read through %s', (_name, around) => {
  const equal = around((x) => `${x} == today()`);
  const mirrored = around((x) => `today() == ${x}`);
  const unequal = around((x) => `${x} != today()`);
  const mirroredUnequal = around((x) => `today() != ${x}`);

  it.each([
    ['the day itself', TODAY, true],
    ['midnight of the day, as a date-time', '2026-06-20T00:00:00.000Z', true],
    ['another day', '2026-06-21', false],
    ['a time on the day', '2026-06-20T08:00:00Z', false],
    ['a `Date`', day, true],
    ['another `Date`', new Date('2026-06-21T00:00:00Z'), false],
    ['null', null, false],
    ['blank text', '', false],
    ['text that is no date', 'abc', false],
    ['a day that does not exist', '2026-13-45', false],
    ['a number as text', '5', false],
    ['a number', 5, false],
    ['a list', [TODAY], false],
  ])('%s', (_value, value, isToday) => {
    const record = holding(value);
    expect(evaluate(equal, record)).toBe(isToday);
    expect(evaluate(mirrored, record)).toBe(isToday);
    expect(evaluate(unequal, record)).toBe(!isToday);
    expect(evaluate(mirroredUnequal, record)).toBe(!isToday);
    // The same answer as the same value on the record itself. `date(…)` reads a list
    // of one text as that text there, and a list is no date.
    if (!Array.isArray(value)) expect(evaluate('record.d == today()', record)).toBe(isToday);
  });

  it('against a `Date` value, and against another computed date', () => {
    expect(evaluate(around((x) => `${x} == previous.d`))).toBe(true);
    expect(evaluate(around((x) => `previous.d != ${x}`))).toBe(false);
    expect(evaluate(around((x) => `${x} == addDays(today(), 1)`), holding('2026-06-21'))).toBe(true);
  });

  it('text that `date(…)` guesses a day from is no date', () => {
    expect(evaluate(around((x) => `${x} == date("5")`), holding('5'))).toBe(false);
  });

  it('text against text stays text', () => {
    expect(evaluate(around((x) => `${x} == "2026-06-20"`))).toBe(true);
    expect(evaluate(around((x) => `${x} == "2026-06-20T00:00:00Z"`))).toBe(false);
    expect(evaluate(around((x) => `${x} == record.d`))).toBe(true);
  });

  it('`today()` is the day of the reference time zone', () => {
    const late = { now: new Date('2026-06-20T02:00:00Z') };
    expect(evaluate(equal, holding('2026-06-19'), { ...late, timezone: 'America/New_York' })).toBe(true);
    expect(evaluate(equal, holding(TODAY), { ...late, timezone: 'America/New_York' })).toBe(false);
    expect(evaluate(equal, holding(TODAY), { ...late, timezone: 'Asia/Tokyo' })).toBe(true);
  });

  it('runs in memory only: no filter is made of it', () => {
    for (const source of [equal, unequal]) {
      expect(isPushdownableCel(source)).toMatchObject({ ok: false, reason: 'unsupported' });
    }
  });
});

describe('no answer is lost', () => {
  it('a row keeps its answer where the branch the comparison now takes faults', () => {
    expect(evaluate('record.rows.exists(r, r.d == today()) ? record.nil + 1 : 2')).toBe(2);
    expect(evaluate('coalesce(record.nil, record.d) != today() ? 2 : record.nil + 1')).toBe(2);
    // Beside a rewrite that has such a rule of its own (#46987).
    expect(evaluate('!(record.d == today()) || record.rows.all(r, r.d != today()) ? 2 : record.nil + 1')).toBe(2);
  });

  it('and gets no answer that neither reading of the comparison gives', () => {
    // `date(…)` reads a number as a moment, so `ep` is today, and its last branch faults.
    const source = 'record.rows.exists(r, r.d == today()) ? (!(record.ep == today()) ? 2 : record.nil + 1) : 7';
    expect(evaluate(source, { ...holding(TODAY), ep: day.getTime() })).toBe(7);
  });

  it('a row that faulted keeps its fault', () => {
    expect(() => evaluate('record.rows.exists(r, r.d == today()) ? record.nil + 1 : record.nil + 2')).toThrow('no such overload');
  });

  it('a row that faulted only because of the wrong comparison answers', () => {
    expect(evaluate('record.rows.exists(r, r.d == today()) ? 2 : record.nil + 1')).toBe(2);
  });

  it('the answer of one row says nothing about the next, nor about an evaluation inside it', () => {
    const source = 'record.rows.exists(r, r.d == today()) ? record.a + 1 : 0';
    expect(evaluate(source)).toBe(4);
    expect(evaluate(source, { ...holding(TODAY), a: null })).toBe(0);
    expect(evaluate(source)).toBe(4);
    let inner: unknown;
    const outer = { ...holding(TODAY), a: null, get rows() { inner = evaluate(source); return [{ d: TODAY }]; } };
    expect(evaluate(source, outer)).toBe(0);
    expect(inner).toBe(4);
  });
});

describe('what the checks say stays as it was', () => {
  it('text the author wrote beside a call is refused', () => {
    for (const source of ['"2026-06-20" == today()', 'today() != string(record.d)']) {
      expect(celEngine.compile(source).ok, source).toBe(false);
      expect(celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding(TODAY) }).ok, source).toBe(false);
    }
  });

  it('the formula is run as it is written, so it needs no room for a wrapper', () => {
    // As many nodes as the engine takes: a `date(…)` more is refused.
    const rest = Array.from({ length: 124 }, () => 'true').join(' && ');
    const source = `record.items[record.n].d == today() && ${rest}`;
    expect(evaluate(source)).toBe(true);
    expect(celEngine.compile(`date(record.items[record.n].d) == today() && ${rest}`).ok).toBe(false);
  });

  it('a formula over a row is accepted without a word', () => {
    expect(validateExpression('predicate', 'record.rows.exists(r, r.d == today())', { scope: 'record', fields: ['rows', 'd'] }))
      .toMatchObject({ errors: [], warnings: [] });
    const compiled = celEngine.compile('record.rows.exists(r, r.d == today())');
    expect(compiled.ok && printCelAst(compiled.value)).toBe('record.rows.exists(r, r.d == today())');
  });
});

describe('beside a condition that becomes a filter', () => {
  // A `Date` value beside a text the author wrote: the filter always read the text as a date.
  it.each([
    ['record.d == "2026-06-20"', true], ['"2026-06-20" == record.d', true], ['record.d != "2026-06-20"', false],
    ['record.d == "2026-06-21"', false], ['record.d == "abc"', false],
  ])('%s: the filter and the formula agree', (source, expected) => {
    const compiled = compileCelToFilter(source);
    if (!compiled.ok) throw new Error(compiled.detail);
    expect(matchesFilterCondition({ d: day }, compiled.filter)).toBe(expected);
    expect(evaluate(source, holding(day))).toBe(expected);
  });
});

it('`in` and the equality of two lists are still text beside a date', () => {
  expect(evaluate('record.d in [today()]')).toBe(false);
  expect(evaluate('today() in record.rows.map(r, r.d)')).toBe(false);
  expect(evaluate('[record.d] == [today()]')).toBe(false);
});
