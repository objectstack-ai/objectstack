// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #46195 — an operator handed a date, a moment or a length of time beside an
 * operand it has no overload for (`now() - record.start_at < now()`,
 * `record.start_at + record.end_at > 5`) checked clean and faulted on every row.
 *
 * One table holds the check and the engine to the same answers: every pair of
 * the operands below, under every operator, is judged by `validateExpression`
 * and evaluated by `celEngine` over a row that holds its dates as text (every
 * SQL driver), one that holds them as a JS `Date`, and one that holds null.
 */

import { describe, expect, it } from 'vitest';
import type { Expression } from '@objectstack/spec';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprFaultOutcome, type ExprSchemaHint } from './validate';

const now = new Date('2026-12-07T12:00:00.000Z');
const FIELD_TYPES = {
  start_at: 'datetime', end_at: 'datetime', due: 'date', closed: 'date',
  amount: 'number', title: 'text', stage: 'select', done: 'boolean', owner: 'lookup',
};
const RECORD: ExprSchemaHint = { scope: 'record', objectName: 'job', fields: Object.keys(FIELD_TYPES), fieldTypes: FIELD_TYPES };
const FLOW: ExprSchemaHint = { objectName: 'job', fields: RECORD.fields, fieldTypes: FIELD_TYPES, faultOutcome: 'run-fails' };

const TEXT_ROW = {
  start_at: '2026-12-06T09:00:00.000Z', end_at: '2026-12-07T09:00:00.000Z', due: '2026-12-01', closed: '2026-12-20',
  amount: 3, title: '7', stage: 'open', done: true, owner: 'usr_1',
};
const DATE_ROW = {
  ...TEXT_ROW,
  start_at: new Date(TEXT_ROW.start_at), end_at: new Date(TEXT_ROW.end_at), due: new Date(TEXT_ROW.due), closed: new Date(TEXT_ROW.closed),
};
const ROWS = [
  TEXT_ROW, { ...TEXT_ROW, done: false, title: '2026-12-06T09:00:00.000Z', amount: -2.5 }, DATE_ROW,
  { ...TEXT_ROW, start_at: null, end_at: null, due: null, closed: null },
];

const cel = (source: string): Expression => ({ dialect: 'cel', source });
const evaluate = (source: string, row: Record<string, unknown>) => celEngine.evaluate(cel(source), { now, record: row, previous: row });
const inFlow = (source: string, row: Record<string, unknown>) =>
  celEngine.evaluate(cel(source), { now, record: row, previous: row, extra: row });
const codes = (source: string, hint: ExprSchemaHint = RECORD, role: 'predicate' | 'value' = 'predicate'): string[] =>
  validateExpression(role, source, hint).errors.map((e) => e.code);

const ARITHMETIC = ['+', '-', '*', '/', '%'];
const ORDERINGS = ['<', '<=', '>', '>='];
const EQUALITIES = ['==', '!=', 'in'];

/** Operands whose type the check knows. */
const TYPED = [
  'timestamp(record.start_at)',
  'now()', 'datetime(record.start_at)', 'addDays(record.due, 1)',
  "duration('1h')", '(now() - record.start_at)', '(record.start_at - now())', '(today() - record.due)',
  'record.start_at', 'record.due', '(record.start_at + record.end_at)', '(record.due + record.closed)', '1', '1.5', 'record.amount',
];
/** Operands it does not: accepted beside anything, whatever the row makes of them. */
const UNTYPED = ['record.title', 'record.stage', 'record.owner', '(record.done ? now() : null)'];

interface Cell { source: string; operator: string; typed: boolean; evaluates: boolean; found: string[] }
const CELLS: Cell[] = [];
for (const left of [...TYPED, ...UNTYPED]) {
  for (const right of [...TYPED, ...UNTYPED]) {
    for (const operator of [...ARITHMETIC, ...ORDERINGS, ...EQUALITIES]) {
      const source = operator === 'in' ? `${left} in [${right}]` : `${left} ${operator} ${right}`;
      CELLS.push({
        source,
        operator,
        typed: TYPED.includes(left) && TYPED.includes(right),
        evaluates: ROWS.some((row) => evaluate(source, row).ok),
        found: codes(source, RECORD, ARITHMETIC.includes(operator) ? 'value' : 'predicate'),
      });
    }
  }
}
const mismatched = (cell: Cell): boolean => cell.found.includes('date-operand-mismatch');

describe('#46195 the check and the engine, one table', () => {
  it('never refuses what some row evaluates', () => {
    expect(CELLS.filter((c) => mismatched(c) && c.evaluates).map((c) => c.source)).toEqual([]);
    expect(CELLS.filter(mismatched).length).toBeGreaterThan(200);
  });

  it('refuses every arithmetic and ordering that no row evaluates, where both operand types are known', () => {
    // `%` and a number against a number are no date's.
    const dated = (c: Cell): boolean => /now|start_at|due|duration/.test(c.source);
    const passed = CELLS.filter((c) => c.typed && dated(c) && !c.evaluates && !EQUALITIES.includes(c.operator) && c.found.length === 0);
    expect(passed.map((c) => c.source)).toEqual([]);
  });

  it('reads the brackets the engine keeps, under a condition too: a moment plus or minus a length of time stays accepted (#46951)', () => {
    for (const source of [
      'timestamp(record.start_at) + (now() - timestamp(record.start_at))',
      'timestamp(record.start_at) - (timestamp(record.start_at) - now())',
      'now() - (today() - date(record.due))',
    ]) {
      for (const written of [source, `record.done ? ${source} : null`]) {
        expect(evaluate(written, TEXT_ROW), written).toMatchObject({ ok: true });
        expect(codes(written, RECORD, 'value'), written).toEqual([]);
      }
      expect(evaluate(`record.done ? ${source} : null`, TEXT_ROW)).toEqual(evaluate(source, TEXT_ROW));
    }
    // And a mismatch inside such brackets is found under a condition as it is without one.
    const bad = 'now() - (now() + record.start_at)';
    expect(codes(bad, RECORD, 'value')).toEqual(codes(`record.done ? ${bad} : null`, RECORD, 'value'));
    expect(codes(bad, RECORD, 'value')).toHaveLength(1);
  });

  it('a row can hold one date as text and another as a `Date`: what it evaluates is accepted', () => {
    const mixed = { ...TEXT_ROW, closed: new Date(TEXT_ROW.closed) };
    for (const source of ['(timestamp(record.start_at) - now()) + record.closed', 'record.closed - (now() - timestamp(record.start_at))']) {
      expect(evaluate(source, mixed), source).toMatchObject({ ok: true });
      expect(codes(source, RECORD, 'value').filter((c) => c === 'date-operand-mismatch'), source).toEqual([]);
    }
  });

  it('leaves equality and `in` alone', () => {
    expect(CELLS.filter((c) => EQUALITIES.includes(c.operator) && mismatched(c)).map((c) => c.source)).toEqual([]);
  });

  it('asks each branch of a `? :`: accepted where one of them evaluates on a row, refused where neither does', () => {
    for (const operator of ['+', '-']) {
      for (const source of [
        `(record.done ? record.start_at + record.end_at : record.start_at) ${operator} duration('1h')`,
        `(record.done ? record.start_at + record.end_at : record.start_at) - record.end_at`,
      ]) {
        expect(evaluate(source, { ...DATE_ROW, done: false }), source).toMatchObject({ ok: true });
        expect(codes(source, RECORD, 'value').filter((c) => c === 'date-operand-mismatch'), source).toEqual([]);
      }
      const never = `(record.done ? record.start_at + record.end_at : record.due + record.closed) ${operator} duration('1h')`;
      for (const row of ROWS) expect(evaluate(never, row).ok, never).toBe(false);
      expect(codes(never, RECORD, 'value'), never).toEqual(['date-operand-mismatch']);
    }
  });

  it('asks each branch of a `? :` inside an operand too, at any depth', () => {
    const mixed = [TEXT_ROW, DATE_ROW].flatMap((row) => [true, false].flatMap((done) => ['due', 'start_at', 'end_at'].map((field) =>
      ({ ...row, done, [field]: row === TEXT_ROW ? DATE_ROW[field as 'due'] : TEXT_ROW[field as 'due'] }))));
    const rows = [...ROWS, ...ROWS.map((row) => ({ ...row, done: false })), ...mixed];
    for (const source of [
      'record.due + (now() - (record.done ? record.start_at : (record.start_at + record.end_at)))',
      "[record.done ? (record.start_at + record.end_at) : record.start_at][0] + duration('1h')",
    ]) {
      expect(rows.some((row) => evaluate(source, row).ok), source).toBe(true);
      expect(codes(source, RECORD, 'value').filter((c) => c === 'date-operand-mismatch'), source).toEqual([]);
    }
    const never = 'record.due + (now() - (record.done ? (record.start_at + record.end_at) : (record.start_at + record.due)))';
    expect(rows.filter((row) => evaluate(never, row).ok), never).toEqual([]);
    expect(codes(never, RECORD, 'value'), never).toEqual(['date-operand-mismatch']);
  });

  it('answers with one finding', () => {
    expect(CELLS.filter((c) => mismatched(c) && c.found.length !== 1).map((c) => c.source)).toEqual([]);
  });
});

describe('#46195 the operand types named', () => {
  it.each([
    ['now() - record.start_at < now()', 'google.protobuf.Duration < google.protobuf.Timestamp', '<', 'record.start_at'],
    ['now() > today() - record.due', 'google.protobuf.Timestamp > google.protobuf.Duration', '>', 'record.due'],
    ['record.start_at + record.end_at > 5', 'string > int', '>', 'record.start_at'],
    ['record.start_at + record.end_at > record.amount', 'string > double', '>', 'record.start_at'],
    ['record.start_at + record.end_at < now()', 'string < google.protobuf.Timestamp', '<', 'record.start_at'],
    ["record.end_at > duration('1h')", 'string > google.protobuf.Duration', '>', 'record.end_at'],
    ["record['due'] + record['closed'] > 5", 'string > int', '>', 'record.due'],
    ['now() - previous.start_at < now()', 'google.protobuf.Duration < google.protobuf.Timestamp', '<', 'previous.start_at'],
    ['previous.start_at + record.end_at > 5', 'string > int', '>', 'previous.start_at'],
    ['[record.start_at].exists(d, now() - d < now())', 'google.protobuf.Duration < google.protobuf.Timestamp', '<', 'record.start_at'],
  ])('%s', (source, operands, operator, reference) => {
    const { errors } = validateExpression('predicate', source, RECORD);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ code: 'date-operand-mismatch', params: { operands, operator } });
    expect(errors[0].params).toMatchObject({ reference });
    expect(errors[0].message).toContain(`\`${operands}\``);
    for (const row of ROWS) expect(evaluate(source, row).ok, source).toBe(false);
  });
});

describe('#46195 what stays accepted', () => {
  it.each([
    // The valid neighbours of the refused shapes.
    "now() - record.start_at > duration('1h')",
    "datetime(record.end_at) - datetime(record.start_at) > duration('1h')",
    "now() - record.start_at > duration('1h') + duration('30m')",
    "now() - duration('1h') < now()",
    "(now() - record.start_at) == duration('1h')",
    'record.start_at < now()',
    'record.start_at < record.end_at',
    'date(record.due) == today()',
    "record.start_at + ' to ' + record.end_at != 'x'",
    'record.start_at + record.end_at != record.title',
    '(now() - record.start_at).getHours() > 5',
    'daysBetween(record.due, today()) > record.amount',
  ])('%s evaluates and is accepted', (source) => {
    expect(evaluate(source, TEXT_ROW)).toMatchObject({ ok: true });
    expect(codes(source)).toEqual([]);
  });

  it.each([
    // An operand of no known type: `dyn()`, a lookup, a flow variable, a branch that can be null.
    'dyn(now() - record.start_at) < now()',
    'now() - record.owner < now()',
    'record.due - record.owner < now()',
    'now() < (record.done ? now() : null)',
    'record.start_at < record.owner',
  ])('%s is accepted: an operand has no known type', (source) => {
    expect(codes(source)).toEqual([]);
  });

  it('a sum over an operand of no known type is accepted: the checker only guesses its type', () => {
    // It takes `record.owner + duration('1h')` for a length of time, and a row whose `owner` holds a moment evaluates it.
    const source = "record.end_at > record.owner + duration('1h')";
    expect(evaluate(source, { ...TEXT_ROW, owner: new Date('2026-12-01T00:00:00.000Z') })).toEqual({ ok: true, value: true });
    for (const guessed of [
      source, "duration('1h') + record.owner < record.end_at", 'record.end_at < record.owner + now()',
      'now() < record.owner + record.start_at', "[record.owner].exists(d, d + duration('1h') < record.end_at)",
      '[record.owner + now()].exists(d, d < record.end_at)',
    ]) expect(codes(guessed), guessed).toEqual([]);
    // Beside it, a pairing of known types is judged when it comes first.
    expect(codes(`now() - record.start_at < now() && ${source}`)).toEqual(['date-operand-mismatch']);
  });

  it('a bare name a flow variable holds is no date field', () => {
    const source = 'now() - start_at < now()';
    expect(codes(source, FLOW)).toEqual(['date-operand-mismatch-run-fails']);
    expect(codes(source, { ...FLOW, flowVariables: ['start_at'] })).toEqual([]);
    // The record read still is.
    expect(codes('now() - record.start_at < now()', { ...FLOW, flowVariables: ['start_at'] }))
      .toEqual(['date-operand-mismatch-run-fails']);
  });

  it('a mismatch with no date in it is not this finding, beside a date field or not', () => {
    for (const source of ["record.amount + 'x' == '3x' && record.due == today()", "record.due == today() && record.amount > 'x'"]) {
      const { errors, warnings } = validateExpression('predicate', source, RECORD);
      expect([...errors, ...warnings].map((e) => e.code).filter((c) => c.startsWith('date-')), source).toEqual([]);
    }
  });

  it('hours computed with `timestamp()` are two numbers, not a date operand', () => {
    for (const [source, value] of [
      ['(timestamp(record.end_at) - timestamp(record.start_at)).getMinutes() / 60.0', 24],
      ['timestamp(record.start_at).getHours() * 1.5', 13.5],
    ] as const) {
      expect(evaluate(source, TEXT_ROW), source).toEqual({ ok: true, value });
      expect(codes(source, RECORD, 'value'), source).toEqual([]);
    }
  });

  it('a field or a flow variable named like a scope root is not taken for a map', () => {
    const event = { ...FLOW, fields: [...FLOW.fields!, 'event'], fieldTypes: { ...FIELD_TYPES, event: 'datetime' } };
    const row = { ...TEXT_ROW, event: TEXT_ROW.start_at };
    for (const hint of [event, { ...event, bareNamesUnproven: true }]) {
      expect(inFlow("now() - event > duration('24h')", row)).toEqual({ ok: true, value: true });
      expect(codes("now() - event > duration('24h')", hint)).toEqual([]);
    }
    expect(inFlow('record.start_at < result', { ...TEXT_ROW, result: now } as Record<string, unknown>)).toEqual({ ok: true, value: true });
    for (const name of ['result', 'data', 'item', 'step', 'trigger', 'input']) {
      expect(codes(`record.start_at < ${name}`, { ...FLOW, flowVariables: [name] }), name).toEqual([]);
    }
  });

  it('an object with no date field is not judged', () => {
    expect(codes('now() - record.owner < now()', { ...RECORD, fieldTypes: { owner: 'lookup' } })).toEqual([]);
  });
});

describe('#46195 beside other parts of the condition', () => {
  const BAD = 'now() - record.start_at < now()';

  it('a null guard, a short circuit and a branch do not save it: the operator faults on every row that reaches it', () => {
    for (const source of [
      `record.start_at != null && ${BAD}`, `record.done && ${BAD}`, `${BAD} || record.done`, `record.done ? true : ${BAD}`,
    ]) expect(codes(source), source).toEqual(['date-operand-mismatch']);
  });

  it('a warning in the same source does not stand it down, and neither does an equality of two types', () => {
    for (const source of [
      `record.title > 5 && ${BAD}`, `record.end_at > record.title && ${BAD}`, `record.title == 5 && ${BAD}`,
      `record.amount * 2 > 1 && ${BAD}`,
    ]) {
      const { errors, warnings } = validateExpression('predicate', source, RECORD);
      expect([...errors, ...warnings].map((e) => e.code), source).toEqual(['date-operand-mismatch']);
    }
  });

  it('every verdict the other date checks give keeps its code', () => {
    expect(codes('record.due + 1 > 0 && now() - record.start_at < now()')).toEqual(['date-arithmetic']);
    expect(codes("now() - record.start_at < now() && isoDate(record.due) == '2026-12-01'")).toEqual(['date-text-call']);
    expect(codes('record.due > 5')).toEqual(['date-number-ordering']);
    expect(codes('now() - record.start_at > 5')).toEqual(['date-number-ordering']);
    expect(codes('record.due + 1 > 0')).toEqual(['date-arithmetic']);
    expect(codes("record.end_at - record.start_at > duration('1h')")).toEqual(['date-text-arithmetic']);
    expect(codes('now() + now() > now()')).toEqual(['invalid-cel']);
  });
});

describe('#46195 the outcome each site takes', () => {
  const source = 'now() - record.start_at < now()';
  it.each([
    [undefined, 'date-operand-mismatch'],
    ['fail-closed', 'date-operand-mismatch-fail-closed'],
    ['fail-open', 'date-operand-mismatch-fail-open'],
  ] as Array<[ExprFaultOutcome | undefined, string]>)('a record site that declares %s: %s', (faultOutcome, code) => {
    expect(codes(source, { ...RECORD, ...(faultOutcome ? { faultOutcome } : {}) })).toEqual([code]);
  });

  it('a flow condition: the bare name takes the weaker arm where a node can rebind it, the record read does not', () => {
    const bare = 'now() - start_at < now()';
    const mixed = 'start_at + record.end_at > now()';
    for (const s of [source, bare, mixed]) {
      expect(inFlow(s, TEXT_ROW).ok, s).toBe(false);
      expect(codes(s, FLOW), s).toEqual(['date-operand-mismatch-run-fails']);
    }
    expect(codes(source, { ...FLOW, bareNamesUnproven: true })).toEqual(['date-operand-mismatch-run-fails']);
    expect(codes(bare, { ...FLOW, bareNamesUnproven: true })).toEqual(['date-operand-mismatch-run-may-fail']);
    expect(codes(mixed, { ...FLOW, bareNamesUnproven: true })).toEqual(['date-operand-mismatch-run-may-fail']);
    expect(codes(source, { ...FLOW, faultOutcome: undefined })).toEqual(['date-operand-mismatch-run-may-fail']);
  });
});

describe('#46195 every spelling the message names works, taken word for word', () => {
  const spellings = (message: string): string[] => {
    const advice = message.slice(message.indexOf('Compare a length of time'));
    // An author's field alone (`record.start_at`) is named too, and is no spelling.
    return [...advice.matchAll(/`([^`]+)`/g)].map((m) => m[1]).filter((s) => /[<>]/.test(s));
  };

  it.each([
    ['now() - record.start_at < now()', RECORD], ['today() - record.due < today()', RECORD],
    ['now() - start_at < now()', FLOW], ['due + closed > 5', FLOW], ['now() - previous.end_at < now()', FLOW],
  ] as Array<[string, ExprSchemaHint]>)('%s', (source, hint) => {
    const [error] = validateExpression('predicate', source, hint).errors;
    const found = spellings(error.message);
    expect(found).toHaveLength(3);
    for (const spelling of found) {
      expect(validateExpression('predicate', spelling, hint), spelling).toMatchObject({ errors: [], warnings: [] });
      for (const row of [TEXT_ROW, DATE_ROW]) {
        expect(inFlow(spelling, row), spelling).toMatchObject({ ok: true });
        expect(typeof (inFlow(spelling, row) as { value: unknown }).value, spelling).toBe('boolean');
      }
    }
  });

  it('a label joined to a number is told to write the number as text', () => {
    for (const [source, joins] of [
      ["'Due ' + record.due + ' ' + record.amount", 'record.amount'], ["record.amount + (' until ' + record.due)", 'record.amount'],
      ["'Due ' + record.due + ' in ' + record.amount * 2.0", 'record.amount * 2.0'],
      // A bracket at the edge of the number stays with it.
      ["'Due ' + record.due + ' in ' + (record.amount + 1.0) * 2.0", '(record.amount + 1.0) * 2.0'],
      ["'Due ' + record.due + ' in ' + record.amount * (record.amount + 2.0)", 'record.amount * (record.amount + 2.0)'],
      ["(((record.amount + 1.0) * 2.0) / (record.amount + 2.0)) + (' until ' + record.due)", '((record.amount + 1.0) * 2.0) / (record.amount + 2.0)'],
    ]) {
      const { errors } = validateExpression('value', source, RECORD);
      expect(errors.map((e) => e.code), source).toEqual(['date-operand-mismatch']);
      expect(errors[0].message, source).toContain(`Write the number as text: \`string(${joins})\`.`);
      expect(errors[0].message, source).not.toContain('two dates');
      expect(evaluate(source, TEXT_ROW).ok, source).toBe(false);
      const at = source.lastIndexOf(joins);
      const written = `${source.slice(0, at)}string(${joins})${source.slice(at + joins.length)}`;
      expect(codes(written, RECORD, 'value'), written).toEqual([]);
      expect(evaluate(written, TEXT_ROW), written).toMatchObject({ ok: true });
    }
    // `string()` takes no length of time, so that label is not sent there.
    expect(validateExpression('value', "'Due ' + record.due + (now() - record.start_at)", RECORD).errors[0].message).not.toContain('string(');
    // A sum of dates beside a number is no label: it keeps the advice on dates.
    expect(validateExpression('value', 'record.due + record.closed + 5', RECORD).errors[0].message).toContain('daysBetween(record.due, today())');
  });

  it('says what each spelling answers', () => {
    const at = (iso: string) => ({ ...TEXT_ROW, start_at: iso });
    const twoDaysAgo = at('2026-12-05T11:00:00.000Z');
    const anHourAgo = at('2026-12-07T11:00:00.000Z');
    for (const spelling of spellings(validateExpression('predicate', 'now() - record.start_at < now()', RECORD).errors[0].message)) {
      expect(evaluate(spelling, twoDaysAgo), spelling).toEqual({ ok: true, value: true });
      expect(evaluate(spelling, anHourAgo), spelling).toEqual({ ok: true, value: false });
    }
  });
});
