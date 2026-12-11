// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40542] A date ordered against a number, and date arithmetic against a
 * number field, are refused at every record-scoped site (ruling 7592589433).
 *
 * `record.due_date > 5`, `record.due_date > record.amount` and
 * `record.due_date + record.amount > 0` validated clean at a formula field, a
 * fail-closed rule and an advisory rule, while the evaluator faults on each on
 * every row: it holds `record.due_date` as its `YYYY-MM-DD` text. They now take
 * an error under the outcome arm the site's date arithmetic takes:
 * `date-number-ordering` / `-fail-closed` / `-fail-open` for the ordering, and
 * `date-arithmetic` / `-fail-closed` / `-fail-open` for the arithmetic.
 *
 * Folded with it: at a flow condition, `record.due_date + record.amount > 0`
 * names the `+` the run faults on (it named the `>`), and the #40662 contract
 * review's N1 (no date field written: the subject is "a date") and N2 (a bare
 * date beside a `record.` number field names the bare date).
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { compileCelToFilter } from './cel-to-filter';
import { validateExpression, type ExprSchemaHint, type ExprValidationError } from './validate';

const fieldTypes = {
  title: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime', done: 'boolean',
  amount: 'number', price: 'currency', rate: 'percent', status: 'select',
};
const fields = Object.keys(fieldTypes);

const RECORD_SITES: ReadonlyArray<readonly [string, ExprSchemaHint, string]> = [
  ['a formula field', { scope: 'record', fields, fieldTypes }, ''],
  ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }, '-fail-closed'],
  ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }, '-fail-open'],
];
const FLOW_SITES: ReadonlyArray<readonly [string, ExprSchemaHint, string]> = [
  ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }, '-run-fails'],
  ['a flow with no declared outcome', { fields, fieldTypes }, '-run-may-fail'],
];
const SITES = [...RECORD_SITES, ...FLOW_SITES];

const ROW = {
  title: 't', due_date: '2025-12-01', borrow_date: '2025-11-16', picked_up_at: '2025-11-16T09:30:00.000Z',
  done: true, amount: 5, price: 250000, rate: 0.5, status: 'open',
};
const runFaults = (source: string): boolean =>
  !celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } }).ok;

const found = (source: string, hint: ExprSchemaHint) => {
  const r = validateExpression('predicate', source, hint);
  const shape = (grade: string) => (e: ExprValidationError) => {
    const params = (e.params ?? {}) as { readonly operator?: string; readonly operands?: string; readonly reference?: string };
    return { grade, code: e.code, operator: params.operator, operands: params.operands, reference: params.reference };
  };
  return [...r.errors.map(shape('error')), ...r.warnings.map(shape('warning'))];
};

describe('a date ordered against a number at a record-scoped site (#40542)', () => {
  const ORDERINGS = [
    ['record.due_date > 5', '>'],
    ['5 <= record.due_date', '<='],
    ['record.picked_up_at < 3', '<'],
    ['record.due_date > record.amount', '>'],
    ['record.amount < record.due_date', '<'],
    ['record.due_date >= record.price', '>='],
    ['record.due_date > record.amount * 2', '>'],
    ["record['due_date'] > 5", '>'],
    // Beside a run-answered shape (#40520): the ordering, never the date-text sentence.
    ["record.due_date < '2026-01-01' && record.due_date > 5", '>'],
    // Behind a text mismatch graded a warning: the error is not masked.
    ['record.title > 5 && record.due_date > record.amount', '>'],
  ] as const;

  it.each(RECORD_SITES)('at %s each spelling is an error under the site\'s arm', (_site, hint, arm) => {
    for (const [source, operator] of ORDERINGS) {
      expect(runFaults(source), source).toBe(true);
      const got = found(source, hint);
      // A text mismatch the site grades an error answers first, as at a flow condition.
      if (source.startsWith('record.title') && hint.faultOutcome !== undefined) {
        expect(got.map((f) => f.code), source).toEqual([`type-mismatch${arm}`]);
        continue;
      }
      expect(got, source).toEqual([
        expect.objectContaining({ grade: 'error', code: `date-number-ordering${arm}`, operator }),
      ]);
    }
  });

  it.each(RECORD_SITES)('at %s the message states the site\'s outcome and never that it does not fault', (_site, hint, arm) => {
    const r = validateExpression('predicate', "record.due_date < '2026-01-01' && record.due_date > 5", hint);
    expect(r.errors).toHaveLength(1);
    const message = r.errors[0].message;
    expect(message).not.toMatch(/does not fault/);
    expect(message).toMatch(
      arm === '' ? /silently evaluates to null/ : arm === '-fail-closed' ? /fails closed/ : /the rule is advisory/,
    );
  });

  it('[#40662 L2 N1] no date field written: the subject is a date, not a date field', () => {
    for (const [, hint] of SITES) {
      const r = validateExpression('predicate', 'today() > record.amount', hint);
      expect(r.errors.map((e) => e.code)).toEqual([expect.stringMatching(/^date-number-ordering/)]);
      expect(r.errors[0].message).toContain('orders a date against a number');
    }
  });
});

describe('[#40542 L1 F1] a sharing rule condition, which compiles to a query filter', () => {
  const hint: ExprSchemaHint = { scope: 'record', fields, fieldTypes, filterCompiled: true };

  it('is refused, and the message names the storage-order comparison, never a fault or a null', () => {
    for (const source of ['record.due_date > 5', 'record.due_date < record.amount']) {
      const compiled = compileCelToFilter(source);
      expect(compiled.ok, source).toBe(true);
      const r = validateExpression('predicate', source, hint);
      expect(r.errors.map((e) => e.code), source).toEqual(['date-number-ordering']);
      expect(r.errors[0].message, source).toContain('compiles to a query filter');
      expect(r.errors[0].message, source).not.toMatch(/faults at runtime|evaluates to null/);
    }
  });

  it('prescribes a rewrite that compiles there: a date written as text', () => {
    const rewrite = "record.due_date > '2026-01-01'";
    expect(compileCelToFilter(rewrite).ok).toBe(true);
    expect(validateExpression('predicate', rewrite, hint).errors).toEqual([]);
    expect(validateExpression('predicate', 'record.due_date > 5', hint).errors[0].message).toContain(rewrite);
  });
});

describe('date arithmetic against a number field, at every site (#40542)', () => {
  const ARITHMETIC = [
    ['record.due_date + record.amount > 0', '+'],
    ['record.due_date - record.amount < 0', '-'],
    ['record.amount + record.picked_up_at > 0', '+'],
    ['record.due_date - record.price', '-'],
  ] as const;

  it.each(SITES)('at %s it is `date-arithmetic` under the site\'s arm, naming the operator written', (_site, hint, arm) => {
    for (const [source, operator] of ARITHMETIC) {
      expect(runFaults(source), source).toBe(true);
      const got = found(source, hint);
      expect(got, source).toEqual([
        expect.objectContaining({ grade: 'error', code: `date-arithmetic${arm}`, operands: expect.stringContaining(` ${operator} `) }),
      ]);
    }
  });

  it.each(FLOW_SITES)('at %s the bare spelling beside a record read names the `+`, not the `>`', (_site, hint, arm) => {
    expect(runFaults('due_date + record.amount > 0')).toBe(true);
    expect(found('due_date + record.amount > 0', hint)).toEqual([
      expect.objectContaining({ grade: 'error', code: `date-arithmetic${arm}`, operands: 'google.protobuf.Timestamp + double', reference: 'due_date' }),
    ]);
  });
});

describe('[#40662 L2 N2] a bare date against a record number field names the bare date', () => {
  it.each(FLOW_SITES)('at %s', (_site, hint, arm) => {
    for (const source of ['due_date > record.amount', 'record.amount > due_date']) {
      expect(found(source, hint), source).toEqual([
        expect.objectContaining({ grade: 'error', code: `date-number-ordering${arm}`, operator: '>', reference: 'due_date' }),
      ]);
    }
  });
});

describe('controls (#40542): what the run answers stays clean at every site', () => {
  const CLEAN = [
    'record.due_date > today()',
    "record.due_date > '2026-01-01'",
    'record.due_date > record.borrow_date',
    'record.amount > 5',
    'record.amount > record.price',
    'record.due_date == record.amount',
    'daysBetween(record.due_date, today()) > record.amount',
    'record.due_date < addDays(today(), int(record.amount))',
    'record.due_date < daysFromNow(5)',
    'record.due_date + duration("24h") > today()',
    "record.status == 'open' && record.amount > 3",
  ];

  it.each(SITES)('at %s', (_site, hint) => {
    for (const source of CLEAN) {
      if (source.startsWith('record.due_date + duration')) {
        // The date-text family's verdict (#28944), unchanged by this card.
        expect(found(source, hint).map((f) => f.code), source).toEqual([expect.stringMatching(/^date-text-arithmetic/)]);
        continue;
      }
      expect(runFaults(source), source).toBe(false);
      expect(found(source, hint), source).toEqual([]);
    }
    // `dyn(…)` is the author's way out of the type check: unjudged, as before.
    expect(found('dyn(record.due_date) > dyn(5)', hint)).toEqual([]);
  });
});
