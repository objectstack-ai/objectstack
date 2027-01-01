// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';

import { buildEnv, celEngine, printCelAst } from './cel-engine';
import { compileCelToFilter, isPushdownableCel } from './cel-to-filter';
import { registerDateTextEquality, registerDateTextOrdering, registerDateTextSubtraction } from './date-text-equality';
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

/** #47316 — the same reading inside a list and a map, where cel-js compares the members itself. */
describe('a date among the members of a list or a map', () => {
  const other = new Date('2026-06-21T00:00:00Z');

  it.each([
    ['the day itself', TODAY, true],
    ['midnight of the day, as a date-time', '2026-06-20T00:00:00.000Z', true],
    ['another day', '2026-06-21', false],
    ['a time on the day', '2026-06-20T08:00:00Z', false],
    ['a `Date`', day, true],
    ['another `Date`', other, false],
    ['null', null, false],
    ['blank text', '', false],
    ['text that is no date', 'abc', false],
    ['a day that does not exist', '2026-13-45', false],
    ['a number as text', '5', false],
    ['a number', 5, false],
    ['a list', [TODAY], false],
    ['a map', { d: TODAY }, false],
  ])('%s', (_value, value, isToday) => {
    const record = { ...holding(value), ds: ['x', null, 7, value] };
    for (const source of [
      'today() in record.ds', 'record.d in [today()]', 'record.d in [addDays(today(), 5), today()]',
      'record.d in record.rows.map(r, today())', '[record.d] == [today()]', '[today()] == [record.d]',
      '[[record.d]] == [[today()]]', '[record.d] in [[today()]]', '{"d": record.d} == {"d": today()}',
      '{"d": [record.d]} == {"d": [today()]}', 'record.rows == [{"d": today()}]',
      'record.rows.exists(r, r.d in [today()])', 'record.rows.exists(r, today() in [r.d])',
      'cel.bind(x, record.d, x in [today()])', 'today() in [coalesce(record.nil, record.d)]',
    ]) {
      expect(evaluate(source, record), source).toBe(isToday);
      expect(evaluate(`!(${source})`, record), `!(${source})`).toBe(!isToday);
      if (source.includes(' == ')) expect(evaluate(source.replace(' == ', ' != '), record), `!= ${source}`).toBe(!isToday);
    }
  });

  it('two lists, and two maps, are equal only when every member is', () => {
    const record = { ...holding(TODAY), ds: [TODAY, 'x', null], m: { d: TODAY, n: 1 } };
    const previous = { ds: [day, 'x', null], short: [day], swapped: ['x', day, null], m: { d: day, n: 1 }, n: { d: day, n: 2 }, k: { d: day, x: 1 } };
    for (const [source, equal] of [
      ['record.ds == previous.ds', true], ['record.ds == previous.short', false], ['record.ds == previous.swapped', false],
      ['record.m == previous.m', true], ['record.m == previous.n', false], ['record.m == previous.k', false],
    ] as const) expect(evaluate(source, record, { previous }), source).toBe(equal);
    // A `Map`, and a map without a prototype, are maps too.
    expect(evaluate('record.m == previous.m', { m: new Map([['d', TODAY]]) }, { previous: { m: Object.assign(Object.create(null), { d: day }) } })).toBe(true);
  });

  it('text against text, and a number, stay as they were', () => {
    const record = { ...holding(TODAY), ds: ['2026-06-20T00:00:00Z', '5', 'abc'], ns: ['5.0', 5] };
    for (const [source, answer] of [
      ['record.d in ["2026-06-20"]', true], ['record.d in record.ds', false], ['"abc" in record.ds', true],
      ['record.ds == ["2026-06-20", "5", "abc"]', false], ['date("5") in record.ds', false], ['5 in record.ns', true],
      ['record.ns == [5, 5]', false], ['today() in []', false], ['[] == record.ds', false],
    ] as const) expect(evaluate(source, record), source).toBe(answer);
  });

  it('`in` a map asks its keys, and a key is not read as a date', () => {
    expect(evaluate('today() in record.m', { m: { [TODAY]: 1 } })).toBe(false);
    expect(evaluate('record.d in record.m', { d: TODAY, m: { [TODAY]: 1 } })).toBe(true);
    expect(evaluate('record.d in {today(): 1}')).toBe(false);
  });

  it('`today()` is the day of the reference time zone', () => {
    const late = { now: new Date('2026-06-20T02:00:00Z') };
    const yesterday = { ds: ['2026-06-19'] };
    expect(evaluate('today() in record.ds', yesterday, { ...late, timezone: 'America/New_York' })).toBe(true);
    expect(evaluate('today() in record.ds', yesterday, { ...late, timezone: 'Asia/Tokyo' })).toBe(false);
  });

  it('what faulted still faults, and what a check refuses it still refuses', () => {
    for (const source of ['today() in record.nil', 'record.d in record.nil', 'today() in record.n']) {
      expect(() => evaluate(source), source).toThrow('no such overload');
    }
    for (const source of ['"2026-06-20" in [today()]', '["2026-06-20"] == [today()]', 'record.d in [today(), null]']) {
      expect(celEngine.compile(source).ok, source).toBe(false);
      expect(celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding(TODAY) }).ok, source).toBe(false);
    }
  });

  it('a member that cannot be read faults no row that answered', () => {
    class Handle {}
    // The first look stops at the first two members, the second one goes on to the third.
    expect(evaluate('record.a == record.b', { a: [TODAY, new Handle()], b: [day, new Handle()] })).toBe(false);
    const ring: unknown[] = [TODAY];
    ring.push(ring);
    const other: unknown[] = [day];
    other.push(other);
    expect(evaluate('record.a == record.b', { a: ring, b: other })).toBe(false);
  });

  it('a row keeps its answer where the branch it now takes faults', () => {
    expect(evaluate('record.d in [today()] ? record.nil + 1 : 2')).toBe(2);
    expect(evaluate('[record.d] != [today()] ? 2 : record.nil + 1')).toBe(2);
    expect(() => evaluate('record.d in [today()] ? record.nil + 1 : record.nil + 2')).toThrow('no such overload');
    expect(evaluate('record.d in [today()] ? 2 : record.nil + 1')).toBe(2);
    // Only the member is asked as before: the row was read rightly already, and that stays.
    expect(evaluate('record.rows.exists(r, r.d == today()) ? (today() in [record.d] ? record.nil + 1 : 3) : 4')).toBe(3);
  });

  it('an evaluation inside a comparison has a reading of its own', () => {
    let inner: unknown;
    const row = { get d() { inner = evaluate('record.d in [today()]'); return TODAY; } };
    expect(evaluate('record.rows == [{"d": today()}]', { rows: [row] })).toBe(true);
    expect(inner).toBe(true);
  });

  it('an environment built for an author is not changed by it', () => {
    evaluate('record.d in [today()]');
    expect(buildEnv(() => now).evaluate('record.d in [today()]', { record: { d: TODAY } })).toBe(false);
  });

  it('a cel-js that keeps its overloads otherwise is named, and the formulas still run', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const env = {
        registerOperator() { return this; },
        parse: () => ({ check: () => ({ valid: true }), ast: { op: 'in' } }),
      } as unknown as Parameters<typeof registerDateTextEquality>[0];
      expect(registerDateTextEquality(env, () => undefined, () => false)).toBe(env);
      expect(warn).toHaveBeenCalledTimes(3);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('a list beside a condition that becomes a filter', () => {
  const current_user = { id: 'u', dates: [day], texts: [TODAY, '2026-06-22'] };

  it.each([
    ['record.d in ["2026-06-20", "2026-06-22"]', TODAY, true], ['record.d in ["2026-06-20"]', day, true],
    ['record.d in ["2026-06-21"]', day, false], ['!(record.d in ["2026-06-20"])', day, false],
    ['record.d in current_user.dates', TODAY, true], ['record.d in current_user.dates', '2026-06-21', false],
    ['record.d in current_user.texts', day, true], ['record.d in current_user.texts', new Date('2026-06-21T00:00:00Z'), false],
  ])('%s, over %s: the filter is made as before, and the formula agrees with it', (source, value, expected) => {
    const compiled = compileCelToFilter(source, { variables: { current_user } });
    if (!compiled.ok) throw new Error(compiled.detail);
    expect(matchesFilterCondition({ d: value }, compiled.filter)).toBe(expected);
    expect(evaluate(source, holding(value), { extra: { current_user } })).toBe(expected);
  });

  it.each([
    'today() in record.ds', 'record.d in [today()]', 'record.d in record.ds', '[record.d] == [today()]',
    '[record.d] != [today()]', 'record.ds == [today()]', '{"d": record.d} == {"d": today()}',
  ])('%s runs in memory only', (source) => {
    expect(isPushdownableCel(source)).toMatchObject({ ok: false, reason: 'unsupported' });
  });
});

/** #47410 — `<`, `<=`, `>` and `>=` read a date's text beside a date as `==` does. */
const ORDERINGS = ['<', '<=', '>', '>='] as const;
const MIRROR = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' } as const;
/** What each operator answers for a value before, at or after the other. */
const answersFor = { before: [true, true, false, false], at: [false, true, false, true], after: [false, false, true, true] } as const;

const ALL_SHAPES: typeof SHAPES = [
  ...SHAPES,
  ['a field of the record', (cmp) => cmp('record.d')],
  ['a field of a related record', (cmp) => cmp('record.rel.d')],
  ['`coalesce` over a related record', (cmp) => cmp('coalesce(record.rel.d, record.nil)')],
  ['`dyn`', (cmp) => cmp('dyn(record.d)')],
];
const related = (value: unknown) => ({ ...holding(value), rel: { d: value } });

describe.each(ALL_SHAPES)('a date ordered through %s', (_name, around) => {
  it.each([
    ['the day itself', TODAY, 'at'],
    ['midnight of the day, as a date-time', '2026-06-20T00:00:00.000Z', 'at'],
    ['the day before', '2026-06-19', 'before'],
    ['the day after', '2026-06-21', 'after'],
    ['a time on the day', '2026-06-20T08:00:00Z', 'after'],
    ['a time on the day, in a zone ahead', '2026-06-20T01:00:00+02:00', 'before'],
    ['a `Date`', day, 'at'],
  ] as const)('%s', (_value, value, place) => {
    ORDERINGS.forEach((op, i) => {
      const expected = answersFor[place][i];
      const record = related(value);
      for (const other of ['today()', 'previous.d', 'date("2026-06-20")', 'coalesce(record.nil, today())']) {
        const source = around((x) => `${x} ${op} ${other}`);
        const mirrored = around((x) => `${other} ${MIRROR[op]} ${x}`);
        expect(evaluate(source, record), source).toBe(expected);
        expect(evaluate(mirrored, record), mirrored).toBe(expected);
        expect(evaluate(`!(${source})`, record), `!(${source})`).toBe(!expected);
      }
    });
  });

  it.each([
    ['null', null], ['blank text', ''], ['text that is no date', 'abc'], ['a day that does not exist', '2026-13-45'],
    ['a number as text', '5'], ['a number', 5], ['a list', [TODAY]],
  ])('%s still faults, and `!` makes no answer of it', (_value, value) => {
    for (const op of ORDERINGS) {
      for (const source of [around((x) => `${x} ${op} today()`), around((x) => `today() ${op} ${x}`)]) {
        expect(() => evaluate(source, related(value)), source).toThrow('no such overload');
        expect(() => evaluate(`!(${source})`, related(value)), `!(${source})`).toThrow('no such overload');
      }
    }
  });

  it('text beside text is ordered as text, and a number beside a number as a number', () => {
    // As dates the two would be equal; as text the longer one is greater.
    const long = '2026-06-20T00:00:00Z';
    expect(evaluate(around((x) => `${x} < "${long}"`), related(TODAY))).toBe(true);
    expect(evaluate(around((x) => `${x} >= "${long}"`), related(TODAY))).toBe(false);
    expect(evaluate(around((x) => `${x} < record.t`), { ...related(TODAY), t: 'abc' })).toBe(true);
    expect(evaluate(around((x) => `${x} < 10`), related(9))).toBe(true);
    expect(evaluate(around((x) => `10.5 <= ${x}`), related(9))).toBe(false);
  });

  it('`today()` is the day of the reference time zone', () => {
    const late = { now: new Date('2026-06-20T02:00:00Z') };
    const overdue = around((x) => `${x} < today()`);
    expect(evaluate(overdue, related('2026-06-19'), { ...late, timezone: 'America/New_York' })).toBe(false);
    expect(evaluate(overdue, related('2026-06-19'), { ...late, timezone: 'Asia/Tokyo' })).toBe(true);
  });
});

describe('an ordering, and what is around it', () => {
  it('counts, filters and picks the rows of a list', () => {
    const record = { ...base, rows: [{ d: '2026-06-19' }, { d: TODAY }, { d: '2026-06-22' }] };
    for (const [source, answer] of [
      ['record.rows.exists(r, r.d < today())', true], ['record.rows.all(r, r.d <= today())', false],
      ['record.rows.exists_one(r, r.d > today())', true], ['record.rows.filter(r, r.d <= today()).size()', 2],
      ['record.rows.filter(r, coalesce(record.nil, r.d) >= today()).map(r, r.d)[0]', TODAY],
      ['record.rows.exists(r, record.rows.exists(q, date(q.d) < addDays(r.d, -2)))', true],
    ] as const) expect(evaluate(source, record), source).toBe(answer);
  });

  it('a row without a date faults, unless another row already decides', () => {
    const rows = [{ d: null }, { d: '2026-06-19' }];
    expect(evaluate('record.rows.exists(r, r.d < today())', { ...base, rows })).toBe(true);
    expect(() => evaluate('record.rows.exists(r, r.d > today())', { ...base, rows })).toThrow('no such overload');
    expect(evaluate('record.rows.filter(r, r.d != null && r.d < today()).size()', { ...base, rows })).toBe(1);
  });

  it('an invalid date answers as it did: false beside a field, a fault beside a computed date', () => {
    expect(evaluate('record.d <= date(record.nil)')).toBe(false);
    expect(() => evaluate('coalesce(record.nil, record.d) <= date(record.nil)')).toThrow('no such overload');
  });

  it('a number stored as text beside it is still read as a number', () => {
    expect(evaluate('coalesce(record.nil, record.d) <= today() && record.score >= 4', { ...holding(TODAY), score: '5.0' })).toBe(true);
  });

  it('a row keeps its answer where the right comparison leads to a fault', () => {
    // Only the wrong `!=` came to the answer: the ordering before it did not fault then either.
    expect(evaluate('record.d <= today() && record.rows.exists(r, r.d == today()) ? record.nil + 1 : 2')).toBe(2);
  });

  it('and gets no answer from a wrong comparison that led to an ordering', () => {
    const source = 'record.rows.exists(r, r.d == today()) ? record.nil + 1 : (coalesce(record.nil, record.d) <= today() ? 2 : 3)';
    expect(() => evaluate(source)).toThrow('no such overload');
  });

  it('a row that fails behind a right ordering is told that fault, and not the ordering', () => {
    for (const date of ['record.d', 'coalesce(record.nil, record.d)']) {
      expect(() => evaluate(`${date} <= today() ? record.nil + 1 : 2`)).toThrow('no such overload: dyn<null> + int');
      expect(() => evaluate(`${date} <= today() ? record.gone : 2`)).toThrow('No such key: gone');
    }
  });

  it('text that is no date is named as cel-js names it, at its place', () => {
    const fault = (source: string) => {
      const result = celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding('abc') });
      return result.ok ? undefined : result.error;
    };
    expect(fault('dyn(record.d) < today()')).toMatchObject({ kind: 'runtime', pos: { start: 0, end: 23 } });
    expect(fault('dyn(record.d) < today()')?.message).toContain('no such overload: dyn<string> < google.protobuf.Timestamp');
    expect(fault('dyn(now()) < string(record.d)')?.message).toContain('no such overload: dyn<google.protobuf.Timestamp> < string');
  });

  it('text the author wrote beside a call is refused as before', () => {
    for (const op of ORDERINGS) {
      for (const source of [`"2026-06-20" ${op} today()`, `today() ${op} string(record.d)`, `["2026-06-20"].exists(x, x ${op} today())`]) {
        expect(celEngine.compile(source).ok, source).toBe(false);
        expect(celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding(TODAY) }).ok, source).toBe(false);
      }
    }
  });

  it('a cel-js that keeps its overloads otherwise is named, and the formulas still run', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const env = { parse: () => ({ check: () => ({ valid: true }), ast: { op: '<' } }) } as unknown as Parameters<typeof registerDateTextOrdering>[0];
      expect(registerDateTextOrdering(env, () => undefined, () => false)).toBe(env);
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      warn.mockRestore();
    }
  });
});

describe('an ordering beside a condition that becomes a filter', () => {
  const current_user = { id: 'u', since: day, sinceText: TODAY };

  it.each(['"2026-06-20"', 'current_user.since', 'current_user.sinceText'])('beside %s the filter and the formula agree', (bound) => {
    for (const op of ORDERINGS) {
      for (const source of [`record.d ${op} ${bound}`, `${bound} ${op} record.d`]) {
        const compiled = compileCelToFilter(source, { variables: { current_user } });
        if (!compiled.ok) throw new Error(`${source}: ${compiled.detail}`);
        for (const value of ['2026-06-19', TODAY, '2026-06-21', new Date('2026-06-19T00:00:00Z'), day, new Date('2026-06-21T00:00:00Z')]) {
          expect(evaluate(source, holding(value), { extra: { current_user } }), `${source} over ${String(value)}`)
            .toBe(matchesFilterCondition({ d: value }, compiled.filter));
        }
      }
    }
  });

  it.each(ALL_SHAPES)('beside `today()`, through %s, it runs in memory only', (_name, around) => {
    expect(isPushdownableCel(around((x) => `${x} <= today()`))).toMatchObject({ ok: false, reason: 'unsupported' });
  });
});

/** #47500 — `-` between a date's text and a date, wherever the ordering reads the text. */
describe.each(ALL_SHAPES)('a date subtracted through %s', (_name, around) => {
  /** `x - other` and `other - x`, held against a length of time: the shapes above take a condition. */
  const minus = (other: string, hours: number) => around((x) => `${x} - ${other} == duration("${hours}h")`);
  const from = (other: string, hours: number) => around((x) => `${other} - ${x} == duration("${hours}h")`);

  it.each([
    ['the day itself', TODAY, 0],
    ['the day before', '2026-06-19', -24],
    ['ten days later', '2026-06-30', 240],
    ['a time on the day', '2026-06-20T08:00:00Z', 8],
    ['a time on the day, in a zone ahead', '2026-06-20T01:00:00+02:00', -1],
    ['a `Date`', new Date('2026-06-21T00:00:00Z'), 24],
  ] as const)('%s', (_value, value, hours) => {
    const record = related(value);
    for (const other of ['today()', 'previous.d', 'date("2026-06-20")', 'coalesce(record.nil, today())']) {
      for (const [source, wrong] of [[minus(other, hours), minus(other, hours + 1)], [from(other, -hours), from(other, 1 - hours)]]) {
        expect(evaluate(source, record), source).toBe(true);
        expect(evaluate(wrong, record), wrong).toBe(false);
      }
    }
    expect(evaluate(minus('now()', hours - 10), record)).toBe(true);
    // As the field itself answers.
    expect(evaluate(`record.d - today() == duration("${hours}h")`, record)).toBe(true);
  });

  it.each([
    ['null', null], ['blank text', ''], ['text that is no date', 'abc'], ['a day that does not exist', '2026-13-45'],
    ['a number as text', '5'], ['a number', 5], ['a list', [TODAY]],
  ])('%s still faults', (_value, value) => {
    for (const source of [minus('today()', 0), from('today()', 0), minus('previous.d', 0), from('coalesce(record.nil, now())', 0)]) {
      expect(() => evaluate(source, related(value)), source).toThrow('no such overload');
      expect(() => evaluate(`!(${source})`, related(value)), `!(${source})`).toThrow('no such overload');
    }
  });

  it('text minus text, text beside a length of time, and a sum of two dates fault, as for the field', () => {
    for (const operation of [
      (x: string) => `${x} - record.e == duration("24h")`, (x: string) => `record.e - ${x} == duration("24h")`,
      (x: string) => `${x} - duration("24h") == today()`, (x: string) => `${x} + duration("24h") == today()`,
      (x: string) => `dyn(duration("24h") + ${x}) == today()`, (x: string) => `dyn(${x} + today()) == today()`, (x: string) => `today() + ${x} == today()`,
    ]) {
      const record = { ...related(TODAY), e: '2026-06-19' };
      expect(() => evaluate(around(operation), record), around(operation)).toThrow('no such overload');
      expect(() => evaluate(operation('record.d'), record), operation('record.d')).toThrow('no such overload');
    }
  });

  it('text plus text is joined, and a number is subtracted from a number', () => {
    expect(evaluate(around((x) => `${x} + " x" == "2026-06-20 x"`), related(TODAY))).toBe(true);
    expect(evaluate(around((x) => `${x} + record.e == "2026-06-202026-06-19"`), { ...related(TODAY), e: '2026-06-19' })).toBe(true);
    expect(evaluate(around((x) => `${x} - 4 == 5`), related(9))).toBe(true);
  });

  it('`today()` is the day of the reference time zone', () => {
    const late = { now: new Date('2026-06-20T02:00:00Z') };
    expect(evaluate(minus('today()', 24), related(TODAY), { ...late, timezone: 'America/New_York' })).toBe(true);
    expect(evaluate(minus('today()', 0), related(TODAY), { ...late, timezone: 'Asia/Tokyo' })).toBe(true);
  });

  it('runs in memory only: no filter is made of it', () => {
    expect(isPushdownableCel(minus('today()', 0))).toMatchObject({ ok: false, reason: 'unsupported' });
  });
});

describe('a subtraction, and what is around it', () => {
  const COMPUTED = 'coalesce(record.nil, record.d)';

  it('gives a number through the length of time', () => {
    expect(evaluate(`(${COMPUTED} - today()).getHours()`, holding('2026-06-30'))).toBe(240);
    expect(evaluate(`double((now() - ${COMPUTED}).getMinutes()) / 60.0`)).toBe(10);
    expect(evaluate(`today() - ${COMPUTED} > duration("72h")`, holding('2026-06-10'))).toBe(true);
    expect(evaluate('record.rows.map(r, (r.d - today()).getHours())', { ...base, rows: [{ d: '2026-06-19' }, { d: '2026-06-22' }] })).toEqual([-24, 48]);
  });

  it('an invalid date faults, and does not pass for a length of time', () => {
    for (const source of [`${COMPUTED} - date(record.nil)`, `date(record.nil) - ${COMPUTED}`]) {
      expect(() => evaluate(`${source} > duration("0h")`), source).toThrow('no such overload');
    }
  });

  it('a row keeps its answer where the right comparison leads to a fault', () => {
    const source = `record.rows.exists(r, r.d == today()) ? record.nil + 1 : (record.d - today()).getHours()`;
    expect(evaluate(source)).toBe(0);
    // Without a comparison that was wrong before, there is no answer to keep.
    expect(() => evaluate(source.replace('record.d - today()', `${COMPUTED} - today()`))).toThrow('no such overload: dyn<null> + int');
  });

  it('a row that fails behind a right subtraction is told that fault', () => {
    for (const date of ['record.d', COMPUTED]) {
      expect(() => evaluate(`${date} - today() == duration("0h") ? record.nil + 1 : 2`)).toThrow('no such overload: dyn<null> + int');
    }
  });

  const SPAN = `today() - ${COMPUTED}`;

  it.each([
    ['the length itself', SPAN], ['the other order', `${COMPUTED} - today()`], ['in an arm', `record.a > 1 ? ${SPAN} : duration("0h")`],
    ['two of them added', `(${SPAN}) + (${SPAN})`], ['bound to a name', `cel.bind(x, ${SPAN}, x)`],
    ['a list', `[duration("1h"), ${SPAN}]`], ['a list a macro makes', 'record.rows.map(r, r.d - today())'], ['a map', `{"spans": [${SPAN}]}`],
  ])('no length of time comes out as the whole value of a formula: %s', (_name, source) => {
    for (const ahead of ['', 'coalesce(record.nil, record.d) <= today() ? ', 'record.rows.exists(r, r.d == today()) ? ']) {
      const whole = ahead ? `${ahead}dyn(${source}) : dyn(${source})` : source;
      const result = celEngine.evaluate({ dialect: 'cel', source: whole }, { now, record: holding(TODAY) });
      expect(result, whole).toMatchObject({ ok: false, error: { kind: 'runtime' } });
      const [line] = result.ok ? [''] : result.error.message.split('\n');
      expect(line, whole).toMatch(/^no such overload: .*google\.protobuf\.Timestamp.*daysBetween\(a, b\)/);
    }
  });

  it('a formula that is a length of time without that reading answers as it did', () => {
    const SPANS: ReadonlyArray<readonly [string, unknown]> = [
      ['today() - record.d', TODAY], ['duration("1h")', TODAY], [SPAN, day], ['record.rows.map(r, r.d - today())', day],
      [`${COMPUTED} <= today() ? duration("1h") : duration("2h")`, TODAY],
    ];
    for (const [source, value] of SPANS) {
      expect(celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding(value) }).ok, source).toBe(true);
    }
  });

  it('a length of time inside the formula is no whole value', () => {
    expect(evaluate(`${SPAN} == duration("0h") ? 1 : 2`)).toBe(1);
    expect(evaluate(`{"hours": (${SPAN}).getHours()}`)).toEqual({ hours: 0 });
    expect(evaluate(`[${SPAN}].size()`)).toBe(1);
    expect(evaluate(`record.a > 5 ? dyn(${SPAN}) : dyn(7)`)).toBe(7);
    expect(evaluate('record.rows.filter(r, r.d - today() == duration("0h"))')).toEqual([{ d: TODAY }]);
  });

  it('what the save says does not move', () => {
    for (const source of ['"2026-06-20" - today()', 'today() - string(record.d)', `${COMPUTED} - "2026-06-20"`]) {
      expect(celEngine.compile(source).ok, source).toBe(false);
      expect(celEngine.evaluate({ dialect: 'cel', source }, { now, record: holding(TODAY) }).ok, source).toBe(false);
    }
    // A field holds no length of time, so a formula that is one is refused; a condition that compares it is not.
    const hint = { scope: 'record', fields: ['d', 'nil'], fieldTypes: { d: 'date', nil: 'date' } } as const;
    expect(validateExpression('value', `${COMPUTED} - today()`, hint).errors.map((e) => e.code)).toEqual(['date-duration-value']);
    expect(validateExpression('predicate', `${COMPUTED} - today() > duration("72h")`, hint)).toMatchObject({ errors: [], warnings: [] });
  });

  it('a cel-js that keeps its overloads otherwise is named, and the formulas still run', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const env = { parse: () => ({ check: () => ({ valid: true }), ast: { op: '-' } }) } as unknown as Parameters<typeof registerDateTextSubtraction>[0];
      expect(registerDateTextSubtraction(env, () => undefined, () => false)).toBe(env);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
