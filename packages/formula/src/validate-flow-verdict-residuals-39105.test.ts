// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { validateExpression } from './validate';
import type { ExprSchemaHint } from './validate';

// [#39105, #40734, #39598] The flow-condition and record-site verdict
// residuals: each case reads the codes and the reference the validator names,
// under the hints a flow condition and a record site hand it.
const fieldTypes = {
  title: 'text', notes: 'text', due_date: 'date', copies: 'number',
} as const;
const fields = Object.keys(fieldTypes);
const runFails: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes, faultOutcome: 'run-fails' };
const unproven: ExprSchemaHint = { ...runFails, bareNamesUnproven: true };
const undeclared: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes };
const recordNoOutcome: ExprSchemaHint = { scope: 'record', fields, fieldTypes };
const recordFilter: ExprSchemaHint = { ...recordNoOutcome, filterCompiled: true };

type Reading = { errors: Array<[string, unknown]>; warnings: Array<[string, unknown]> };
function read(source: string, hint: ExprSchemaHint): Reading {
  const v = validateExpression('predicate', source, hint);
  const pick = (list: typeof v.errors) =>
    list.map((e) => [e.code, (e.params as { reference?: string } | undefined)?.reference] as [string, unknown]);
  return { errors: pick(v.errors), warnings: pick(v.warnings) };
}

describe('#39105 item 1: a date ordered against a list of text literals is a date written as text', () => {
  it('reads `[\'2026-01-01\'].exists(x, due_date > x)` as sound under every flow hint', () => {
    for (const hint of [runFails, unproven, undeclared]) {
      expect(read("['2026-01-01'].exists(x, due_date > x)", hint)).toEqual({ errors: [], warnings: [] });
    }
  });

  it('keeps the verdict when the list holds a text field or a number', () => {
    expect(read('[title].exists(x, due_date > x)', runFails).errors.map(([c]) => c)).toEqual(['date-text-ordering']);
    expect(read('[5].exists(x, due_date > x)', runFails).errors).toEqual([['date-number-ordering-run-fails', 'due_date']]);
  });
});

describe('#39105 item 2: an optional record read names its field', () => {
  for (const source of ["record[?'title'].orValue('') > 5", "record.?title.orValue('') > 5"]) {
    it(`names record.title for \`${source}\``, () => {
      expect(read(source, runFails).errors).toEqual([['type-mismatch-run-fails', 'record.title']]);
      expect(read(source, unproven).errors).toEqual([['type-mismatch-run-fails', 'record.title']]);
      expect(read(source, { ...recordNoOutcome, faultOutcome: 'fail-closed' }).errors)
        .toEqual([['type-mismatch-fail-closed', 'record.title']]);
      // The plain read's grade where the site declares no outcome.
      expect(read(source, recordNoOutcome)).toEqual(read('record.title > 5', recordNoOutcome));
    });
  }
});

describe('#39105 item 3: a date verdict beside a masked text ordering keeps its own code', () => {
  it('gives `title > 5 && due_date + copies > 5` the standalone date-arithmetic verdict where bare names are unproven', () => {
    for (const hint of [unproven, undeclared]) {
      expect(read('title > 5 && due_date + copies > 5', hint).errors)
        .toEqual(read('due_date + copies > 5', hint).errors);
      expect(read('title > 5 && due_date + copies > 5', hint).errors).toEqual([['date-arithmetic-run-may-fail', 'due_date']]);
    }
  });
});

describe('#39105 N6: the reference named is the one the checker faulted on', () => {
  it('names previous.notes, not record.title, in `previous.notes > 5 && record[\'title\'] == \'x\'`', () => {
    expect(read("previous.notes > 5 && record['title'] == 'x'", runFails).errors)
      .toEqual([['type-mismatch-run-fails', 'previous.notes']]);
  });

  it('names notes, not title, in `notes > 5 && title == \'x\'`', () => {
    expect(read("notes > 5 && title == 'x'", runFails).errors).toEqual([['type-mismatch-run-fails', 'notes']]);
  });
});

describe('#40734: a record-site date verdict says what its site does with the fault', () => {
  it('tells a formula field and a display condition apart from a refused write (N1)', () => {
    const v = validateExpression('predicate', 'record.due_date + record.copies > 5', recordNoOutcome);
    expect(v.errors.map((e) => e.code)).toEqual(['date-arithmetic']);
    expect(v.errors[0]!.message).toContain('nothing refuses a write over it: a formula field silently evaluates to null');
    expect(v.errors[0]!.message).toContain('falls back to its default, so it never takes effect');
  });

  it('tells a filter-compiled condition that the filter cannot lower date arithmetic (N3)', () => {
    const v = validateExpression('predicate', 'record.due_date + record.copies > 5', recordFilter);
    expect(v.errors.map((e) => e.code)).toEqual(['date-arithmetic']);
    expect(v.errors[0]!.message).toContain('compiled to a query filter, which cannot lower this one');
    expect(v.errors[0]!.message).not.toMatch(/evaluates to null|falls back to its default/);
  });
});

describe('pins for items that no longer reproduce on main', () => {
  it('#39105 item 4: a number literal beside a masked text ordering reads as standalone date arithmetic', () => {
    expect(read('title > 5 && due_date + 1 > 5', unproven).errors).toEqual([['date-arithmetic-run-may-fail', 'due_date']]);
    expect(read('due_date + 1 > 5', unproven).errors).toEqual([['date-arithmetic-run-may-fail', 'due_date']]);
  });

  it('#39598 N2: a date-as-text conjunct does not hide the date ordered against a number', () => {
    expect(read("due_date > '2026-01-01' && due_date > 5", runFails).errors)
      .toEqual([['date-number-ordering-run-fails', 'due_date']]);
  });
});
