// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A date or date-time ordered against a number (`due_date > 5`) faults on
 * every row: the runtime holds the field as its text, and no overload orders
 * text, a Timestamp or a Duration against a number. The type-soundness check
 * matched that fault and then dropped it (`isDateArith` takes arithmetic only,
 * `textOrBool` takes text/boolean operands only), so it went unflagged in
 * every spelling a flow condition reads the field by.
 *
 * `firstTypeMismatch(…, { dateOrdering: true })` answers it as
 * `category: 'date-ordering'`, one pin per spelling; off, the answer is the
 * `null` it always was. Each row is judged twice: by the check, and by the
 * evaluator over the row a read door serves (dates as their text) — so the
 * check flags exactly the orderings that fault, and nothing the evaluator
 * answers.
 *
 * `validateExpression` asks for the category in a flow condition (a flattened
 * scope) and serves it under `date-number-ordering-run-fails` /
 * `-run-may-fail`: an error at every flow condition, as date arithmetic is,
 * so `os validate` reports it and the flow publish door refuses it. One pin
 * per spelling at that door, below.
 */
import { describe, expect, it } from 'vitest';
import { celEngine, firstTypeMismatch, type FieldCelType } from './cel-engine';
import { validateExpression, type ExprSchemaHint } from './validate';

const TYPES: Readonly<Record<string, FieldCelType>> = {
  title: 'string',
  due_date: 'timestamp',
  due_at: 'timestamp',
  amount: 'dyn',
};

/** The row a read door serves: a date as `YYYY-MM-DD`, a date-time as its ISO-8601 instant. */
const SERVED_ROW = { title: 't1', due_date: '2026-12-01', due_at: '2026-12-01T10:00:00.000Z', amount: 10 };

/** Whether the evaluator answers `source` over `row`, bound as a flow condition binds it (bare names and `record`). */
function evaluates(source: string, row: Record<string, unknown> = SERVED_ROW): boolean {
  return celEngine.evaluate({ dialect: 'cel', source }, { record: row, previous: row, extra: { ...row } }).ok;
}

const on = (source: string, scope: 'record' | 'flattened' = 'flattened') =>
  firstTypeMismatch(source, TYPES, scope, undefined, { dateOrdering: true });

describe('a date ordered against a number is the date-ordering verdict, in every spelling', () => {
  // The four spellings a flow condition reads the field by.
  const SPELLINGS: ReadonlyArray<readonly [string, string, Record<string, unknown>]> = [
    ['bare name', 'due_date > 5', { field: 'due_date' }],
    ['record member read', 'record.due_date > 5', { field: 'due_date', root: 'record' }],
    ['record index read', "record['due_date'] > 5", { field: 'due_date', root: 'record' }],
    ['macro variable over the field', '[due_date].exists(d, d > 5)', { field: 'due_date' }],
  ];

  it.each(SPELLINGS)('%s: `%s`', (_label, source, named) => {
    expect(evaluates(source)).toBe(false);
    expect(evaluates(source, { ...SERVED_ROW, due_date: null })).toBe(false);
    expect(on(source)).toEqual({
      operator: '>',
      operands: 'google.protobuf.Timestamp > int',
      celType: 'timestamp',
      category: 'date-ordering',
      ...named,
    });
  });

  it.each(SPELLINGS)('%s: `%s` answers null with the option off, as before', (_label, source) => {
    expect(firstTypeMismatch(source, TYPES, 'flattened')).toBeNull();
  });

  it('the number on the left, a double, `<=` / `>=`, a date-time and a `previous` read', () => {
    for (const [source, operator, operands] of [
      ['5 < due_at', '<', 'int < google.protobuf.Timestamp'],
      ['due_at <= 5.5', '<=', 'google.protobuf.Timestamp <= double'],
      ['previous.due_date >= 1', '>=', 'google.protobuf.Timestamp >= int'],
    ] as const) {
      expect(evaluates(source), source).toBe(false);
      expect(on(source), source).toMatchObject({ operator, operands, category: 'date-ordering' });
    }
  });

  it('a record-scoped site: `record.due_date > 5` and its index spelling', () => {
    expect(on('record.due_date > 5', 'record')).toMatchObject({ category: 'date-ordering', field: 'due_date' });
    expect(on("record['due_date'] > 5", 'record')).toMatchObject({ category: 'date-ordering' });
  });

  it('a Duration computed from a date field and ordered against a number', () => {
    expect(evaluates('today() - date(record.due_date) > 3')).toBe(false);
    expect(on('(today() - record.due_date) > 5', 'record')).toMatchObject({
      operands: 'google.protobuf.Duration > int',
      category: 'date-ordering',
    });
  });

  it('ahead of a text mismatch, the ordering is no longer masked to a clean answer', () => {
    expect(firstTypeMismatch('due_date > 5 && title > 5', TYPES, 'flattened')).toBeNull();
    expect(on('due_date > 5 && title > 5')).toMatchObject({ category: 'date-ordering', field: 'due_date' });
    // The text mismatch met first keeps its own verdict.
    expect(on('title > 5 && due_date > 5')).toMatchObject({ category: 'type-mismatch', field: 'title' });
  });

  it('date arithmetic against a number keeps its own category', () => {
    expect(on('due_date + 1 > 5')).toMatchObject({ category: 'date-arith' });
  });
});

describe('a comparison the evaluator answers stays clean', () => {
  it.each([
    ['against today()', 'due_date > today()'],
    ['against a date text literal', "due_date > '2026-01-01'"],
    ['a whole-day span against a number', 'daysBetween(due_date, today()) > 5'],
    ['equality against a number', 'due_date == 5'],
    ['a number field against a number', 'amount > 5'],
    ['a parsed date against a Duration', "today() - date(record.due_date) > duration('24h')"],
  ])('%s: `%s`', (_label, source) => {
    expect(evaluates(source)).toBe(true);
    expect(on(source)).toBeNull();
  });
});

describe('a flow condition refuses a date ordered against a number, one pin per spelling', () => {
  const FLOW: ExprSchemaHint = {
    fields: ['title', 'due_date', 'due_at', 'amount'],
    fieldTypes: { title: 'text', due_date: 'date', due_at: 'datetime', amount: 'number' },
  };
  /** The codes and params a flow condition is refused with, and the first sentence of each message. */
  const refused = (source: string, hint: ExprSchemaHint = FLOW) => {
    const r = validateExpression('predicate', source, hint);
    expect(r.warnings).toEqual([]);
    return r.errors.map((e) => ({ code: e.code, params: e.params, head: e.message.split('. ')[0] }));
  };

  const SPELLINGS: ReadonlyArray<readonly [string, string, string]> = [
    ['bare name', 'due_date > 5', 'due_date'],
    ['record member read', 'record.due_date > 5', 'record.due_date'],
    ['record index read', "record['due_date'] > 5", 'record.due_date'],
    ['macro variable over the field', '[due_date].exists(d, d > 5)', 'due_date'],
  ];

  it.each(SPELLINGS)('%s: `%s` is refused wherever the flow binds the field', (_label, source, reference) => {
    expect(evaluates(source)).toBe(false);
    const said = (arm: 'run-fails' | 'run-may-fail') => [{
      code: `date-number-ordering-${arm}`,
      params: { operands: 'google.protobuf.Timestamp > int', operator: '>', reference },
      head: `date ordered against a number \`google.protobuf.Timestamp > int\` — \`>\` orders \`${reference}\`, a date ` +
        'field, against a number',
    }];
    // A record-triggered flow (or a sweep) of the typed object proves the field.
    expect(refused(source, { ...FLOW, faultOutcome: 'run-fails' })).toEqual(said('run-fails'));
    // Any other flow: the run fails wherever the name holds the field's date.
    expect(refused(source)).toEqual(said('run-may-fail'));
  });

  it('a date-time, the number on the left and a double', () => {
    expect(refused('5 < due_at')).toMatchObject([{ code: 'date-number-ordering-run-may-fail', params: { operator: '<', reference: 'due_at' } }]);
    expect(refused('due_at >= 2.5', { ...FLOW, faultOutcome: 'run-fails' })).toMatchObject([{
      code: 'date-number-ordering-run-fails',
      params: { operands: 'google.protobuf.Timestamp >= double', operator: '>=' },
    }]);
  });

  it('a record read keeps the row\'s arm where bare names are unproven; a bare name takes -run-may-fail', () => {
    const unproven = { ...FLOW, faultOutcome: 'run-fails' as const, bareNamesUnproven: true };
    expect(refused('record.due_date > 5', unproven)).toMatchObject([{ code: 'date-number-ordering-run-fails' }]);
    expect(refused('due_date > 5', unproven)).toMatchObject([{ code: 'date-number-ordering-run-may-fail' }]);
  });

  it('a bare name a flow variable holds is not the field: no verdict, while its record read keeps one', () => {
    const shadowed = { ...FLOW, flowVariables: ['due_date'] };
    expect(refused('due_date > 5', shadowed)).toEqual([]);
    expect(refused('record.due_date > 5', shadowed)).toMatchObject([{ code: 'date-number-ordering-run-may-fail' }]);
  });

  it('a text mismatch graded a warning does not mask the ordering behind it', () => {
    expect(refused('title > 5 && due_date > 5')).toMatchObject([{
      code: 'date-number-ordering-run-may-fail',
      params: { reference: 'due_date' },
    }]);
    // A text mismatch graded an error keeps its code and words.
    expect(refused('title > 5 && due_date > 5', { ...FLOW, faultOutcome: 'run-fails' }))
      .toMatchObject([{ code: 'type-mismatch-run-fails', params: { reference: 'title' } }]);
  });

  it('a span computed from the field\'s text keeps the date-text verdict: the run faults on the arithmetic first', () => {
    const hint: ExprSchemaHint = {
      fields: [...(FLOW.fields ?? []), 'borrow_date'],
      fieldTypes: { ...FLOW.fieldTypes, borrow_date: 'date' },
    };
    expect(evaluates('due_date - borrow_date > 3', { ...SERVED_ROW, borrow_date: '2026-11-01' })).toBe(false);
    expect(refused('due_date - borrow_date > 3', hint).map((e) => e.code)).toEqual(['date-text-arithmetic-run-may-fail']);
  });

  it.each([
    ['against today()', 'due_date > today()'],
    ['the prescribed span', 'daysBetween(due_date, today()) > 5'],
    ['the prescribed shifted date', 'due_date < daysFromNow(5)'],
    ['the changeset TO: a record read against a shifted date', 'record.due_date < daysFromNow(7)'],
    ['the changeset TO: a macro variable span', '[due_date].exists(d, daysBetween(d, today()) > 5)'],
    ['against a date text literal', "due_date > '2026-01-01'"],
    ['a number field against a number', 'amount > 5'],
  ])('a comparison the evaluator answers stays clean: %s, `%s`', (_label, source) => {
    expect(evaluates(source)).toBe(true);
    const r = validateExpression('predicate', source, { ...FLOW, faultOutcome: 'run-fails' });
    expect([...r.errors, ...r.warnings]).toEqual([]);
  });

  it('[#40542] a record-scoped site is asked too, under its own arm', () => {
    const r = validateExpression('predicate', 'record.due_date > 5', {
      scope: 'record',
      fieldTypes: { due_date: 'date' },
      faultOutcome: 'fail-closed',
    });
    expect([...r.errors, ...r.warnings].map((e) => e.code)).toEqual(['date-number-ordering-fail-closed']);
  });
});
