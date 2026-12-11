// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40826] `daysFromNow(record.amount)` / `daysAgo(record.amount)` — a
 * calendar-day function declared `(int)` handed a number-valued field — is
 * refused at build under `day-offset-number-field`, with both spellings the
 * run answers: `daysFromNow(int(record.amount))` and
 * `addDays(today(), record.amount)`. Any other declared field (text, date)
 * faults too and is refused under `day-offset-field`.
 *
 * The type check leaves a number field `dyn`, so the call validated clean at
 * every site, while the run hands the field over as a double (a whole value
 * included) and faults on every row with `no matching overload`. Each refused
 * spelling is proven to fault and each prescription to answer, so the
 * sentence is a reading, not a guess.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint } from './validate';

const fieldTypes = {
  title: 'text', due_date: 'date', amount: 'number', price: 'currency', pct: 'percent', score: 'rating',
  net_days: 'formula',
};
const fields = Object.keys(fieldTypes);

/** The sites that judge the read, each with the spelling of the read it binds. */
const JUDGED: ReadonlyArray<readonly [string, ExprSchemaHint]> = [
  ['a formula field', { scope: 'record', fields, fieldTypes }],
  ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }],
  ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }],
  ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }],
];
const FLOW: ExprSchemaHint = { fields, fieldTypes, faultOutcome: 'run-fails' };

// A whole value: the run still hands it over as a double.
const ROW = { title: 't', due_date: '2026-12-01', amount: 3, price: 2.5, pct: 10, score: 4, net_days: 30 };
const evaluated = (source: string) =>
  celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

const codesOf = (source: string, hint: ExprSchemaHint, role: 'predicate' | 'value' = 'value') => {
  const r = validateExpression(role, source, hint);
  return { errors: r.errors.map((e) => e.code), warnings: r.warnings.map((e) => e.code) };
};

describe('a day-offset function handed a number field is refused at build (#40826)', () => {
  const REFUSED = [
    ['daysFromNow(record.amount)', 'daysFromNow(record.amount)', 'daysFromNow', 'record.amount', 'number',
      'daysFromNow(int(record.amount))', 'addDays(today(), record.amount)'],
    ['daysAgo(record.price)', 'daysAgo(record.price)', 'daysAgo', 'record.price', 'currency',
      'daysAgo(int(record.price))', 'addDays(today(), -record.price)'],
    ['record.due_date < daysFromNow(previous.pct)', 'daysFromNow(previous.pct)', 'daysFromNow', 'previous.pct', 'percent',
      'daysFromNow(int(previous.pct))', 'addDays(today(), previous.pct)'],
    ['isoDate(daysAgo(record.score))', 'daysAgo(record.score)', 'daysAgo', 'record.score', 'rating',
      'daysAgo(int(record.score))', 'addDays(today(), -record.score)'],
  ] as const;

  it.each(JUDGED)('at %s, with the two spellings that work in the params and the sentence', (_site, hint) => {
    for (const [source, call, fn, reference, fieldType, rewrite, alternative] of REFUSED) {
      expect(evaluated(source).ok, source).toBe(false);
      const r = validateExpression('value', source, hint);
      expect(r.warnings, source).toEqual([]);
      expect(r.errors.map((e) => ({ code: e.code, params: e.params })), source).toEqual([
        { code: 'day-offset-number-field', params: { call, function: fn, reference, fieldType, rewrite, alternative } },
      ]);
      expect(r.errors[0].message, source).toContain(`Write \`${rewrite}\`, or \`${alternative}\``);
      // The prescriptions answer on the same row.
      expect(evaluated(source.replace(call, rewrite)).ok, rewrite).toBe(true);
      expect(evaluated(source.replace(call, alternative)).ok, alternative).toBe(true);
    }
  });

  it('a flow condition reads the bare field too', () => {
    const r = validateExpression('predicate', 'due_date < daysFromNow(amount)', FLOW);
    expect(evaluated('due_date < daysFromNow(amount)').ok).toBe(false);
    expect(r.errors.map((e) => ({ code: e.code, reference: (e.params as { reference: string }).reference }))).toEqual([
      { code: 'day-offset-number-field', reference: 'amount' },
    ]);
    expect(r.errors[0].message).toContain('`daysFromNow(int(amount))`, or `addDays(today(), amount)`');
  });
});

describe('what the read is not proven to be the number field stays unjudged (#40826)', () => {
  it('a flow variable that holds the name, or a flow whose nodes can bind names, leaves the bare name alone', () => {
    expect(codesOf('daysFromNow(amount) > today()', { ...FLOW, flowVariables: ['amount'] }, 'predicate').errors)
      .not.toContain('day-offset-number-field');
    expect(codesOf('daysFromNow(amount) > today()', { ...FLOW, bareNamesUnproven: true }, 'predicate').errors)
      .not.toContain('day-offset-number-field');
    // The root read is still the field there.
    expect(codesOf('daysFromNow(record.amount) > today()', { ...FLOW, bareNamesUnproven: true }, 'predicate').errors)
      .toEqual(['day-offset-number-field']);
  });

  it('a flow with no declared outcome does not bind a proven row', () => {
    expect(codesOf('daysFromNow(record.amount) > today()', { fields, fieldTypes }, 'predicate').errors)
      .not.toContain('day-offset-number-field');
  });

  it('a sharing rule condition is never evaluated as CEL, so this sentence is not said there', () => {
    const hint: ExprSchemaHint = { scope: 'record', fields, fieldTypes, filterCompiled: true };
    expect(codesOf('record.due_date < daysFromNow(record.amount)', hint, 'predicate').errors)
      .not.toContain('day-offset-number-field');
  });

  it('a name a comprehension macro binds is the macro\'s item inside its body', () => {
    const source = '[1, 2].exists(record, daysFromNow(record.amount) > today())';
    expect(codesOf(source, JUDGED[0][1], 'predicate').errors).not.toContain('day-offset-number-field');
  });

  it('an undeclared name is not judged (no field type says what it holds)', () => {
    expect(codesOf('daysFromNow(record.unknown_thing)', JUDGED[0][1]).errors)
      .not.toEqual(expect.arrayContaining([expect.stringMatching(/^day-offset-/)]));
  });
});

describe('a day-offset function handed a field outside the number-valued class is refused too (#40826)', () => {
  const REFUSED = [
    ['daysFromNow(record.title)', 'daysFromNow', 'record.title', 'text'],
    ['record.due_date > daysAgo(record.due_date)', 'daysAgo', 'record.due_date', 'date'],
    // A formula field: the hint carries its declared type, not its return type,
    // so no rewrite is offered even where it computes a number (the run hands
    // the computed number over as a double, and the call faults all the same).
    ['daysFromNow(record.net_days)', 'daysFromNow', 'record.net_days', 'formula'],
  ] as const;

  it.each(JUDGED)('at %s, with no rewrite in the params, since none reads the field as days', (_site, hint) => {
    for (const [source, fn, reference, fieldType] of REFUSED) {
      expect(evaluated(source).ok, source).toBe(false);
      const r = validateExpression('value', source, hint);
      expect(r.warnings, source).toEqual([]);
      expect(r.errors.map((e) => ({ code: e.code, params: e.params })), source).toEqual([
        { code: 'day-offset-field', params: { call: `${fn}(${reference})`, function: fn, reference, fieldType } },
      ]);
      expect(r.errors[0].message, source).toContain(`an int literal (\`${fn}(30)\`)`);
    }
  });
});

describe('controls (#40826): what the run answers stays clean at every judged site', () => {
  const CLEAN = [
    'daysFromNow(int(record.amount))',
    'daysAgo(int(record.price))',
    'addDays(today(), record.amount)',
    'addDays(today(), -record.amount)',
    'daysFromNow(3)',
    'daysAgo(30)',
    'record.due_date < daysFromNow(30)',
  ];
  it.each(JUDGED)('at %s', (_site, hint) => {
    for (const source of CLEAN) {
      expect(evaluated(source).ok, source).toBe(true);
      const r = validateExpression('value', source, hint);
      expect([...r.errors, ...r.warnings], source).toEqual([]);
    }
  });

  it('the literal fraction stays `invalid-cel`, as before', () => {
    expect(codesOf('daysFromNow(1.5)', JUDGED[0][1]).errors).toEqual(['invalid-cel']);
  });
});
