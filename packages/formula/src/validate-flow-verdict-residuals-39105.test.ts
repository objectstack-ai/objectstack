// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, it, expect } from 'vitest';

import { validateExpression } from './validate';
import type { ExprSchemaHint } from './validate';

// [#39105, #40734, #39598] The flow-condition and record-site verdict
// residuals: each case reads the codes and the reference the validator names,
// under the hints a flow condition and a record site hand it.
const fieldTypes = {
  title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', copies: 'number', amount: 'number',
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
    expect(v.errors[0]!.message).toContain('the server refuses no write over it: a formula field silently evaluates to null');
    expect(v.errors[0]!.message).toContain('a uiReadonlyWhen locks the field, an action\'s visible hides the action and its disabled disables it');
  });

  it('tells a filter-compiled condition that the filter cannot lower date arithmetic (N3)', () => {
    const v = validateExpression('predicate', 'record.due_date + record.copies > 5', recordFilter);
    expect(v.errors.map((e) => e.code)).toEqual(['date-arithmetic']);
    expect(v.errors[0]!.message).toContain('compiled to a query filter, which cannot lower this one');
    expect(v.errors[0]!.message).not.toMatch(/evaluates to null|fixed direction/);
  });
});

describe('#40734 N3 at sibling codes: a filter-compiled date-text verdict names the filter, not a formula field', () => {
  for (const source of ["record.due_date - record.borrow_date > duration('1h')", "isoDate(record.due_date) == '2026-01-01'"]) {
    it(`says the filter cannot lower \`${source}\``, () => {
      const atFilter = validateExpression('predicate', source, recordFilter);
      const atRecord = validateExpression('predicate', source, recordNoOutcome);
      expect(atFilter.errors.map((e) => e.code)).toEqual(atRecord.errors.map((e) => e.code));
      expect(atFilter.errors[0]!.code).toMatch(/^date-text-(?:arithmetic|call)$/);
      expect(atFilter.errors[0]!.message).toContain('compiled to a query filter, which cannot lower this one');
      expect(atFilter.errors[0]!.message).not.toMatch(/formula field|fixed direction/);
      expect(atRecord.errors[0]!.message).toContain('a formula field silently evaluates to null');
    });
  }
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

describe('record-site readings the same change moves (L2 N2)', () => {
  it('names record.title for an index read, as for the member read', () => {
    expect(read("record['title'] > 5", recordNoOutcome)).toEqual(read('record.title > 5', recordNoOutcome));
    expect(read("record['title'] > 5", { ...recordNoOutcome, faultOutcome: 'fail-closed' }).errors)
      .toEqual([['type-mismatch-fail-closed', 'record.title']]);
  });

  it('gives date arithmetic behind a text ordering its own finding', () => {
    const source = 'record.title > record.amount && record.due_date + record.copies > 5';
    expect(read(source, recordNoOutcome).errors).toEqual([['date-arithmetic', 'record.due_date']]);
    expect(read(source, { ...recordNoOutcome, faultOutcome: 'fail-closed' }).errors)
      .toEqual([['date-arithmetic-fail-closed', 'record.due_date']]);
  });
});
