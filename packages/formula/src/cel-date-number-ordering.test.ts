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
 * `null` it always was, so no caller's verdict moves until the caller serves
 * the category. Each row is judged twice: by the check, and by the evaluator
 * over the row a read door serves (dates as their text) — so the check flags
 * exactly the orderings that fault, and nothing the evaluator answers.
 */
import { describe, expect, it } from 'vitest';
import { celEngine, firstTypeMismatch, type FieldCelType } from './cel-engine';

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
