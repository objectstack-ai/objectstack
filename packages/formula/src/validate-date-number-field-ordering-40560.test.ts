// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40560] A date ordered against a number FIELD takes, in a flow condition,
 * the finding the number literal takes in its place.
 *
 * `record.due_date > record.amount` (`amount` a number field) validated clean
 * at every site: the type check leaves a number field `dyn`, so the
 * date-number verdict (#39099) saw only a number literal. The run holds the
 * date as its text and the number as a number, and no overload orders the one
 * against the other, so it faults on every row. The flow-condition pass now
 * asks again with the number fields (`NUMERIC_VALUE_TYPES`) typed `double`
 * and keeps a date-number ordering alone from that answer
 * (`dateNumberFieldOrdering`, `validate.ts`).
 *
 * [#40542] Record-scoped sites (formula field, fail-closed rule, advisory
 * rule) ask for it too, under the arm their date arithmetic takes.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint, type ExprValidationError } from './validate';

const fieldTypes = {
  title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime', done: 'boolean',
  amount: 'number', qty: 'number', price: 'currency', rate: 'percent', score: 'rating', level: 'slider',
  progress_pct: 'progress', total: 'summary', status: 'select',
};
const fields = Object.keys(fieldTypes);

/** The seven predicate sites, as `validate-date-text-equality.test.ts` names them. */
const SITES: ReadonlyArray<readonly [string, ExprSchemaHint]> = [
  ['a formula field', { scope: 'record', fields, fieldTypes }],
  ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }],
  ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }],
  ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }],
  ['a sweep of the object', { fields, fieldTypes, faultOutcome: 'run-fails', timeRelativeSweep: true }],
  ['a flow with no declared outcome', { fields, fieldTypes }],
  ['a flow whose bare names are unproven', { fields, fieldTypes, faultOutcome: 'run-fails', bareNamesUnproven: true }],
];
const FLOW_SITES = SITES.filter(([, hint]) => hint.scope !== 'record');
const RECORD_SITES = SITES.filter(([, hint]) => hint.scope === 'record');

/** A row on which every prefix below is true, so a conjunction reaches its tail; every number a JS number, as read. */
const ROW = {
  title: '2025-12-01', notes: 'n', due_date: '2025-12-01', borrow_date: '2025-11-16',
  picked_up_at: '2025-11-16T09:30:00.000Z', done: true, amount: 5, qty: 3, price: 250000, rate: 0.5, score: 4,
  level: 40, progress_pct: 60, total: 12, status: '1',
};
const run = (source: string) =>
  celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

const all = (source: string, hint: ExprSchemaHint): ExprValidationError[] => {
  const r = validateExpression('predicate', source, hint);
  return [...r.errors, ...r.warnings];
};
const strip = (e: ExprValidationError) => ({ code: e.code, params: e.params, message: e.message.split(' — source:')[0] });
const findings = (source: string, hint: ExprSchemaHint) => {
  const r = validateExpression('predicate', source, hint);
  return { errors: r.errors.map(strip), warnings: r.warnings.map(strip) };
};
/**
 * The verdict as the literal form shares it: code, grade, operator and
 * reference. `operands` (`google.protobuf.Timestamp > double` against `… >
 * int`) and the sentence quoting them are the counterpart's own.
 */
const verdict = (source: string, hint: ExprSchemaHint) => {
  const r = validateExpression('predicate', source, hint);
  const shape = (grade: string) => (e: ExprValidationError) => {
    const params = (e.params ?? {}) as { readonly operator?: string; readonly reference?: string };
    return { grade, code: e.code, operator: params.operator, reference: params.reference };
  };
  return [...r.errors.map(shape('error')), ...r.warnings.map(shape('warning'))];
};

/** A number field as the counterpart, and the literal in its place: each side, `>` `>=` `<`, date and datetime. */
const TAILS = [
  ['record.due_date > record.amount', 'record.due_date > 5', '>', 'record.due_date'],
  ['record.due_date >= record.price', 'record.due_date >= 5', '>=', 'record.due_date'],
  ['record.amount < record.due_date', '5 < record.due_date', '<', 'record.due_date'],
  ['record.picked_up_at > record.score', 'record.picked_up_at > 5', '>', 'record.picked_up_at'],
  ["record['due_date'] > record['amount']", "record['due_date'] > 5", '>', 'record.due_date'],
  ['due_date > amount', 'due_date > 5', '>', 'due_date'],
  ['amount <= picked_up_at', '5 <= picked_up_at', '<=', 'picked_up_at'],
] as const;

/** The run-answered shapes of #40520, written ahead of the ordering. */
const PREFIXES = [
  "due_date < '2026-01-01' && ",
  "record.due_date < '2026-01-01' && ",
  "due_date == title && due_date < '2026-01-01' && ",
  "record.due_date == record.title && record.due_date < '2026-01-01' && ",
  "'Due: ' + record.due_date == 'Due: 2025-12-01' && ",
  "[record.due_date].exists(d, d < '2026-01-01') && ",
];

describe('a date ordered against a number field in a flow condition (#40560)', () => {
  it.each(FLOW_SITES)('at %s each spelling takes the finding the number literal takes in its place', (_site, hint) => {
    for (const [source, literal, operator, reference] of TAILS) {
      const got = verdict(source, hint);
      expect(got, source).toEqual([expect.objectContaining({
        grade: 'error', code: expect.stringMatching(/^date-number-ordering-run-(fails|may-fail)$/), operator, reference,
      })]);
      expect(got, source).toEqual(verdict(literal, hint));
      expect(run(source).ok, source).toBe(false);
    }
  });

  it.each(FLOW_SITES)('at %s every number field type is a number counterpart, and so is an expression over one', (_site, hint) => {
    const alone = findings('record.due_date > 5', hint).errors[0];
    for (const counterpart of [
      'record.amount', 'record.price', 'record.rate', 'record.score', 'record.level', 'record.progress_pct',
      'record.total', 'record.amount * 2', 'record.amount + record.qty', 'double(record.qty)',
    ]) {
      const source = `record.due_date > ${counterpart}`;
      const got = verdict(source, hint);
      expect(got, source).toEqual([expect.objectContaining({ grade: 'error', code: alone.code, operator: '>', reference: 'record.due_date' })]);
      expect(run(source).ok, source).toBe(false);
    }
  });

  for (const prefix of PREFIXES) {
    it.each(FLOW_SITES)(`\`${prefix}…\` at %s: each tail takes the finding it takes alone`, (_site, hint) => {
      for (const [tail] of TAILS) {
        const source = prefix + tail;
        const alone = findings(tail, hint);
        expect(alone.errors.map((e) => e.code), tail).toEqual([expect.stringMatching(/^date-number-ordering-run-/)]);
        expect(findings(source, hint), source).toEqual(alone);
        expect(run(source).ok, source).toBe(false);
      }
    });
  }

  it.each(FLOW_SITES)('next to any other shape at %s the finding is the literal form\'s', (_site, hint) => {
    for (const [ahead, behind] of [
      // A text field ordered against a number: graded by the site, ahead and behind.
      ['record.title > 5 && ', ''],
      ['', ' && record.title > 5'],
      // A date ordered against a text field, which the run answers (#40520 serves the date-number finding over it).
      ['record.due_date < record.notes && ', ''],
      ['', ' || record.due_date < record.notes'],
      // A null guard on the number field.
      ['record.amount != null && ', ''],
      // A macro variable over the date field.
      ['', ' && [record.due_date].exists(d, d < \'2026-01-01\')'],
    ]) {
      const source = `${ahead}record.due_date > record.amount${behind}`;
      const literal = `${ahead}record.due_date > 5${behind}`;
      expect(verdict(source, hint), source).toEqual(verdict(literal, hint));
    }
    // A text field ordered against a number FIELD is no fault the default typing sees, and does not mask the date.
    expect(verdict('record.title > record.amount && record.due_date > record.amount', hint))
      .toEqual(verdict('record.due_date > record.amount', hint));
    // Inside a macro, over the date field.
    expect(verdict('[record.due_date].exists(d, d > record.amount)', hint))
      .toEqual(verdict('[record.due_date].exists(d, d > 5)', hint));
  });

  it.each(FLOW_SITES)('at %s a date-text fault behind the ordering keeps the literal form\'s precedence', (_site, hint) => {
    // The date-text family is asked under the typing that found the ordering, as the literal's is, so a
    // date-text fault after it does not answer where the literal's ordering does.
    for (const behind of [' && record.due_date + 1 > 0', " && record.due_date - record.borrow_date > duration('1h')"]) {
      const source = `record.due_date > record.amount${behind}`;
      const got = verdict(source, hint);
      expect(got, source).toEqual([expect.objectContaining({
        grade: 'error', code: expect.stringMatching(/^date-number-ordering-run-(fails|may-fail)$/), operator: '>',
      })]);
      expect(got, source).toEqual(verdict(`record.due_date > 5${behind}`, hint));
      expect(run(source).ok, source).toBe(false);
    }
  });

  it.each(FLOW_SITES)('at %s a number field paired with an int literal in a ternary is a number counterpart', (_site, hint) => {
    for (const [source, literal] of [
      ['record.due_date > (record.done ? record.amount : 0)', 'record.due_date > (record.done ? 5 : 0)'],
      ['due_date > (done ? amount : 0)', 'due_date > (done ? 5 : 0)'],
      ['record.amount != null && record.due_date > (record.done ? record.amount : 0)', 'record.amount != null && record.due_date > (record.done ? 5 : 0)'],
      ['record.title > 5 && record.due_date > (record.done ? record.amount : 0)', 'record.title > 5 && record.due_date > (record.done ? 5 : 0)'],
    ]) {
      const got = verdict(source, hint);
      expect(got.length, source).toBe(1);
      expect(got, source).toEqual(verdict(literal, hint));
      expect(run(source).ok, source).toBe(false);
    }
    expect(verdict('record.due_date > (record.done ? record.amount : 0)', hint)).toEqual([expect.objectContaining({
      grade: 'error', code: expect.stringMatching(/^date-number-ordering-run-(fails|may-fail)$/), operator: '>',
    })]);
    // A null branch leaves the pair `dyn`, for the literal and the field alike.
    expect(all('record.due_date > (record.done ? record.amount : null)', hint)).toEqual([]);
    expect(all('record.due_date > (record.done ? 5 : null)', hint)).toEqual([]);
  });

  it.each(FLOW_SITES)('at %s a duration literal ordered against a number field is refused, and the run faults', (_site, hint) => {
    // Newly refused here (clean before #40560); the literal `duration('1h') > 5` is the checker's `invalid-cel`.
    const source = "duration('1h') > record.amount";
    expect(verdict(source, hint)).toEqual([expect.objectContaining({
      grade: 'error', code: expect.stringMatching(/^date-number-ordering-run-(fails|may-fail)$/), operator: '>',
    })]);
    expect(run(source).ok).toBe(false);
  });

  it.each(FLOW_SITES)('at %s the date-text family still answers first where the date side is computed from text', (_site, hint) => {
    const got = all('due_date - borrow_date > amount', hint);
    expect(got.map((e) => e.code)).toEqual([expect.stringMatching(/^date-text-arithmetic-/)]);
  });

  it('a bare name a flow variable holds is not the number field, and stays unjudged', () => {
    const hint: ExprSchemaHint = { fields, fieldTypes, faultOutcome: 'run-fails', flowVariables: ['amount'] };
    expect(all('due_date > amount', hint)).toEqual([]);
    // `record.amount` still reads the field.
    expect(all('due_date > record.amount', hint).map((e) => e.code)).toEqual(['date-number-ordering-run-fails']);
  });
});

describe('controls (#40560)', () => {
  it.each(RECORD_SITES)('[#40542] at %s a number field is the number too: an error under the site\'s arm', (_site, hint) => {
    const code = hint.faultOutcome === undefined ? 'date-number-ordering' : `date-number-ordering-${hint.faultOutcome}`;
    for (const source of [
      'record.due_date > record.amount',
      'record.amount < record.due_date',
      "record.due_date < '2026-01-01' && record.due_date > record.amount",
      'record.due_date > record.amount * 2',
    ]) {
      expect(run(source).ok, source).toBe(false);
      expect(verdict(source, hint), source).toEqual([
        { grade: 'error', code, operator: expect.any(String), reference: 'record.due_date' },
      ]);
    }
  });

  it.each(SITES)('CONTROL: at %s comparisons the run answers stay clean', (_site, hint) => {
    for (const source of [
      'record.amount > 5',
      'record.amount > record.qty',
      'record.price >= record.amount * 2',
      'daysBetween(record.borrow_date, record.due_date) > record.amount',
      'record.due_date > record.borrow_date',
      'record.due_date == record.amount',
      'record.due_date != record.amount',
      // A ternary over a number field ordered against a number: a number ordering, never a date's.
      '(record.done ? record.amount : 0) > 1',
      // A select's option value may be text: never a number counterpart.
      'record.due_date > record.status',
    ]) {
      expect(all(source, hint), source).toEqual([]);
      expect(run(source).ok, source).toBe(true);
    }
  });

  it.each(SITES)('CONTROL: at %s a text field against a number field gains no verdict', (_site, hint) => {
    expect(all('record.title > record.amount', hint)).toEqual([]);
  });
});
