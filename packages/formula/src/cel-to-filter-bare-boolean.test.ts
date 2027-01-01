// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47507] A yes/no field standing alone in a condition that becomes a query
 * filter (`record.f`, `!record.f`), and the sentences for what stays refused.
 *
 * The filter must take exactly the records the expression answers `true` for.
 * An expression that FAULTS on a record takes it nowhere, so a filter that
 * takes it is a widening. Every source below is therefore judged against the
 * expression engine itself, record by record, over values that include an empty
 * field and an absent key. The filters it lowers to were also run once against
 * SQLite, PostgreSQL, MySQL, MongoDB and the memory driver; the pull request
 * carries that table.
 */

import { describe, expect, it } from 'vitest';
import type { FilterCondition } from '@objectstack/spec/data';

import { compileCelToFilter, isPushdownableCel } from './cel-to-filter';
import type { CelFilterCompileOptions } from './cel-to-filter';
import { ExpressionEngine } from './registry';
import { matchesFilterCondition } from './matches-filter';

const FIELDS = {
  f: { type: 'boolean' },
  g: { type: 'toggle' },
  n: { type: 'number' },
  t: { type: 'text' },
  d: { type: 'date' },
  tags: { type: 'multiselect' },
  calc: { type: 'formula' },
} as const;

const lower = (source: string, opts: CelFilterCompileOptions = { fields: FIELDS }): FilterCondition => {
  const r = compileCelToFilter(source, opts);
  if (!r.ok) throw new Error(`expected "${source}" to lower, got ${r.reason}: ${r.detail}`);
  return r.filter;
};

/** The refusal, held to be the same one from the compile and from the shape check. */
const refusal = (source: string, opts: CelFilterCompileOptions = { fields: FIELDS }): string => {
  const compiled = compileCelToFilter(source, opts);
  const shape = isPushdownableCel(source, opts);
  if (compiled.ok || shape.ok) throw new Error(`expected "${source}" to be refused`);
  expect(compiled.reason).toBe('unsupported');
  expect(shape).toEqual({ ok: false, reason: compiled.reason, detail: compiled.detail });
  return compiled.detail;
};

const expressionTakes = (source: string, record: Record<string, unknown>): boolean => {
  const r = ExpressionEngine.evaluate({ dialect: 'cel', source }, { record });
  return r.ok && r.value === true;
};

/** Every combination of the columns the sources read, an empty value included. */
const RECORDS: Record<string, unknown>[] = [true, false, null].flatMap((f) =>
  [true, false, null].flatMap((g) =>
    [1, 7, null].flatMap((n) =>
      ['abc', '', null].flatMap((t) => ['2026-01-01', '2026-03-03', null].map((d) => ({ f, g, n, t, d })))),
  ),
);

describe('[#47507] a bare yes/no field lowers to a comparison with a stored value', () => {
  it.each([
    ['record.f', { f: true }],
    ['!record.f', { f: false }],
    ['!!record.f', { f: true }],
    ['f', { f: true }],
    ['!record.g', { g: false }],
    ['record.f && record.n == 1', { $and: [{ f: true }, { n: 1 }] }],
    ['!record.f || record.n == 1', { $or: [{ f: false }, { n: 1 }] }],
    ['!(record.f && record.n == 1)', { $or: [{ f: false }, { $not: { n: 1 } }] }],
    ['!(record.f || record.n > 5)', { $and: [{ f: false }, { $not: { n: { $gt: 5 } } }, { n: { $null: false } }] }],
  ])('%s', (source, filter) => {
    expect(lower(source)).toEqual(filter);
    expect(isPushdownableCel(source, { fields: FIELDS })).toEqual({ ok: true });
  });

  it('takes the declared columns as a map too', () => {
    expect(lower('!record.f', { fields: new Map(Object.entries(FIELDS)) })).toEqual({ f: false });
  });

  it('leaves a condition without a bare field as it was, declared columns or none', () => {
    for (const source of ['!(record.f == true)', '!(record.n == 1 && record.t == null)', "!(record.t in ['a'])"]) {
      expect(lower(source)).toEqual(lower(source, {}));
      expect(Object.keys(lower(source))).toEqual(['$not']);
    }
  });
});

describe('[#47507] the filter takes the records the expression takes, and no other', () => {
  // The four values one yes/no field can show, an absent key included.
  it.each([
    ['record.f', [true]],
    ['!record.f', [false]],
    ['record.f != true', [false, null]],
    ['record.f == false', [false]],
    ['record.f == null || !record.f', [false, null]],
  ])('%s, by value', (source, taken) => {
    const filter = lower(source);
    for (const value of [true, false, null]) {
      expect(matchesFilterCondition({ f: value }, filter)).toBe((taken as unknown[]).includes(value));
      expect(expressionTakes(source, { f: value })).toBe((taken as unknown[]).includes(value));
    }
  });

  it('takes no record that lacks the key', () => {
    for (const source of ['record.f', '!record.f']) {
      expect(expressionTakes(source, {})).toBe(false);
      expect(matchesFilterCondition({}, lower(source))).toBe(false);
    }
  });

  const BARE = ['record.f', '!record.f', '!!record.g'];
  const BESIDE = [
    'record.g', '!record.g', 'record.n == 1', 'record.n != 1', 'record.n > 5', '5 >= record.n', 'record.n in [1, 2]',
    'record.n == null', "record.t.startsWith('a')", "record.t != ''", "record.d > '2026-02-01'", '!(record.n > 5)',
    "!record.t.contains('b')", '(record.g && record.n < 5)', '!(record.g || record.n < 5)',
  ];
  const SHAPES = [
    (a: string, b: string) => `${a} && ${b}`,
    (a: string, b: string) => `${b} || ${a}`,
    (a: string, b: string) => `!(${a} && ${b})`,
    (a: string, b: string) => `!(${b} || ${a})`,
    (a: string, b: string) => `!(!(${b}) && ${a})`,
    (a: string, b: string) => `record.n == 7 || !(${a} || !(${b}))`,
  ];

  it.each(BARE)('%s, joined and negated with every other kind of comparison', (bare) => {
    let taken = 0;
    for (const beside of BESIDE) {
      for (const shape of SHAPES) {
        const source = shape(bare, beside);
        const filter = lower(source);
        for (const record of RECORDS) {
          const expected = expressionTakes(source, record);
          if (expected) taken++;
          if (matchesFilterCondition(record, filter) !== expected) {
            throw new Error(`${source} over ${JSON.stringify(record)}: the expression ${expected ? 'takes' : 'does not take'} it`);
          }
        }
      }
    }
    // A corpus no expression answers `true` for would agree with a filter that takes nothing.
    expect(taken).toBeGreaterThan(1000);
  });
});

describe('[#47507] a field that is not declared yes/no does not stand alone', () => {
  it.each([
    ['record.n', '`record.n`', 'number', '`record.n != null`'],
    ['!record.t', '`!record.t`', 'text', '`record.t == null`'],
    ['record.f && !record.n', '`!record.n`', 'number', '`record.n == null`'],
    ['record.calc', '`record.calc`', 'formula', '`record.calc != null`'],
  ])('%s names the part and its type', (source, part, type, rewrite) => {
    const detail = refusal(source);
    expect(detail).toContain(part);
    expect(detail).toContain(`"${type}"`);
    expect(detail).toContain(rewrite);
  });

  it('refuses a field the object does not declare, an inherited name included', () => {
    expect(refusal('record.nope')).toContain('declares no field "nope"');
    expect(refusal('record.constructor')).toContain('declares no field "constructor"');
  });

  it.each([
    ['record.f', '`record.f == true`'],
    ['!record.f', '`record.f == false`'],
    ['record.n == 1 && !record.f', '`record.f == false`'],
    ['!(record.f && record.n == 1)', '`record.f == true`'],
    ['!record.?f', '`record.f == false`'],
  ])('%s without the declared columns is refused with the comparison to write', (source, rewrite) => {
    expect(refusal(source, {})).toContain(rewrite);
  });

  it('the comparisons it names lower: one takes what the bare field would, the other the empty value too', () => {
    expect(lower('record.f == true', {})).toEqual(lower('record.f'));
    expect(lower('record.f == false', {})).toEqual(lower('!record.f'));
    expect(lower('record.f != true', {})).toEqual({ f: { $ne: true } });
  });

  it.each(['!record.f', 'record.n == 1 && !record.f', '!record.?f'])('%s names both readings of "not"', (source) => {
    expect(refusal(source, {})).toContain('`record.f != true` ("not yes, or not answered")');
    expect(refusal(source, {})).toContain('`record.f == false` ("answered no")');
  });

  // `refusal` holds the two modes to one sentence, whatever the variable resolves to.
  it.each([
    ['!(current_user.is_guest == true) && record.f', 'current_user.is_guest == true'],
    ['record.f || !(current_user.is_guest == true || record.n == 1)', 'current_user.is_guest == true'],
    ['!(1 == 2) && record.f', '1 == 2'],
  ])('a negated test of no record field is named as that, never as always true: %s', (source, part) => {
    for (const current_user of [{ is_guest: true }, { is_guest: false }, {}]) {
      for (const fields of [FIELDS, undefined]) {
        const detail = refusal(source, { fields, variables: { current_user } });
        // The bare field is refused first where it is read first and has no declared type.
        if (!fields && source.startsWith('record.f')) expect(detail).toContain('`record.f == true`');
        else expect(detail).toContain(`the negated \`${part}\` reads no field of the record`);
        expect(detail).not.toContain('always true');
      }
    }
  });

  it.each(['!true && record.f', '!(1 == 1) && record.f'])('only a constant is called always true: %s', (source) => {
    expect(refusal(source)).toContain('is always true, so its negation matches nothing');
  });

  it('refuses a caller variable and the whole record standing alone', () => {
    const variables = { current_user: { id: 'u_secret', is_admin: true } };
    for (const source of ['current_user', 'current_user.is_admin', '!current_user.is_admin', 'record']) {
      const detail = refusal(source, { fields: FIELDS, variables });
      expect(detail).toContain(`\`${source.replace('!', '')}\``);
      expect(detail).not.toContain('u_secret');
    }
  });
});

describe('[#47507] the other rows the condition builder writes are refused with what to write', () => {
  it.each([
    ['record.tags == null || size(record.tags) == 0', '`size(record.tags)`', 'record.tags == null'],
    ["record.tags != null && 'a' in record.tags", '`record.tags`', "record.tags != null && record.tags.contains('a')"],
    ["record.d > date('2026-01-01')", "`date('2026-01-01')`", "'2026-01-01'"],
  ])('%s', (source, part, rewrite) => {
    const detail = refusal(source);
    expect(detail).toContain(part);
    expect(detail).toContain(`\`${rewrite}\``);
  });

  it('each rewrite lowers', () => {
    for (const source of ['record.tags == null', "record.tags != null && record.tags.contains('a')", "record.d > '2026-01-01'"]) {
      expect(compileCelToFilter(source).ok).toBe(true);
    }
  });

  it.each(['record.n + 1 > 2', 'upper(record.t) == "A"', 'record.tags.exists(x, x == "a")', 'record["f"]'])(
    'any other shape names its part: %s',
    (source) => {
      expect(refusal(source)).toMatch(/ — `.+` cannot run as a query filter\. /);
    },
  );
});
