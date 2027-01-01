// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Date subtraction the runtime cannot answer is refused at author time (#28944).
 *
 * The type-soundness gate declared a `date` / `datetime` field a Timestamp, so
 * `record.end_date - record.start_date` checked as a legal `Duration` and
 * built. The runtime never holds a Timestamp there: every read door hands a
 * date field out as its text (`YYYY-MM-DD`, or the ISO-8601 instant for a
 * date-time), so the evaluator faults on the subtraction (the formula reads
 * null), and `today() - record.start_date` (the text coerced against a
 * Timestamp) computes a `Duration`, which a field serialises as `{}`.
 * `firstDateTextVerdict` re-checks what the Timestamp typing passes with the
 * field declared as that text, so the gate's verdict falls out of the same
 * typing the evaluator applies.
 *
 * Every row is judged twice — by the gate and by the evaluator over the row a
 * read door serves — so the table pins that the gate refuses exactly the
 * shapes that cannot produce a value, and nothing the evaluator answers.
 * Message pins live with the other code pins in
 * `expression-refusal-codes.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint, type ExprValidationError } from './validate';

const RECORD_SCOPE: ExprSchemaHint = {
  scope: 'record',
  objectName: 'qa_doctor_time_off',
  fields: ['title', 'start_date', 'end_date', 'start_at', 'end_at', 'amount', 'cost'],
  fieldTypes: {
    title: 'text',
    start_date: 'date',
    end_date: 'date',
    start_at: 'datetime',
    end_at: 'datetime',
    amount: 'number',
    cost: 'currency',
  },
};

/** The row a read door serves for those fields: dates as their text. */
const SERVED_ROW = {
  title: 't1',
  start_date: '2026-11-01',
  end_date: '2026-11-05',
  start_at: '2026-11-01T10:00:00.000Z',
  end_at: '2026-11-05T12:00:00.000Z',
  amount: 10,
  cost: 4,
};

/** What the evaluator gives a field computed from `source` over the served row. */
function runtimeReading(source: string): 'null' | '{}' | 'value' {
  const r = celEngine.evaluate({ dialect: 'cel', source }, { record: SERVED_ROW });
  if (!r.ok) return 'null';
  return JSON.stringify(r.value) === '{}' ? '{}' : 'value';
}

function codesOf(role: 'value' | 'predicate', source: string): string[] {
  const r = validateExpression(role, source, RECORD_SCOPE);
  return r.errors.map((e) => e.code);
}

describe('date subtraction the runtime cannot answer (#28944)', () => {
  // [role, source, the code the gate answers (null = clean), what the evaluator reads]
  const ROWS: ReadonlyArray<readonly ['value' | 'predicate', string, string | null, 'null' | '{}' | 'value']> = [
    // The card's shapes, refused.
    ['value', 'record.end_date - record.start_date', 'date-text-arithmetic', 'null'],
    ['value', 'today() - record.start_date', 'date-duration-value', '{}'],
    // Datetime, measured: its text faults the same way, and a Timestamp minus it is a Duration.
    ['value', 'record.end_at - record.start_at', 'date-text-arithmetic', 'null'],
    ['value', 'now() - record.start_at', 'date-duration-value', '{}'],
    ['value', 'record.start_date - today()', 'date-duration-value', '{}'],
    // The subtraction feeding a comparison still cannot produce a value.
    ['predicate', 'record.end_date - record.start_date > duration("72h")', 'date-text-arithmetic', 'null'],
    ['value', 'record.start_date - duration("24h")', 'date-text-arithmetic', 'null'],
    // The `+ 1` shape keeps its own refusal (asserted word for word below).
    ['value', '(record.end_date - record.start_date) + 1', 'date-arithmetic', 'null'],
    ['value', '(today() - record.start_date) + 1', 'date-arithmetic', 'null'],
    // Controls: every shape the evaluator answers stays clean.
    ['value', 'daysBetween(record.start_date, record.end_date)', null, 'value'],
    ['value', 'daysBetween(record.start_date, today())', null, 'value'],
    ['predicate', 'today() - record.start_date > duration("72h")', null, 'value'],
    ['value', '(today() - record.start_date).getHours()', null, 'value'],
    // The sub-day form the refusals prescribe: each side parsed, the Duration read.
    ['value', 'double((datetime(record.end_at) - datetime(record.start_at)).getMinutes()) / 60.0', null, 'value'],
    ['value', '(now() - datetime(record.start_at)).getHours()', null, 'value'],
    ['predicate', 'record.end_date < record.start_date', null, 'value'],
    ['predicate', 'record.start_date < today()', null, 'value'],
    ['predicate', 'record.start_at > now()', null, 'value'],
    ['predicate', 'record.start_date >= "2026-01-01"', null, 'value'],
    ['predicate', 'record.start_date == "2026-11-01"', null, 'value'],
    ['predicate', 'record.start_date != null && record.end_date != null', null, 'value'],
    ['value', '"Due: " + record.end_date', null, 'value'],
    ['value', 'addDays(record.start_date, 3)', null, 'value'],
    ['value', 'record.amount - record.cost', null, 'value'],
  ];

  for (const [role, source, code, reads] of ROWS) {
    it(`${role} \`${source}\` → ${code ?? 'clean'} (the evaluator reads ${reads})`, () => {
      expect(runtimeReading(source)).toBe(reads);
      expect(codesOf(role, source)).toEqual(code === null ? [] : [code]);
    });
  }

  it('the `+ 1` shape keeps its words: the Timestamp typing still answers first', () => {
    const r = validateExpression('value', '(record.end_date - record.start_date) + 1', RECORD_SCOPE);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].code).toBe('date-arithmetic');
    expect(r.errors[0].params).toEqual({ operands: 'google.protobuf.Duration + int', reference: 'record.start_date' });
  });

  it('names the field and prescribes daysBetween', () => {
    const [span] = validateExpression('value', 'record.end_date - record.start_date', RECORD_SCOPE).errors;
    expect(span.params).toEqual({ operands: 'DateText - DateText', reference: 'record.start_date' });
    expect(span.message).toMatch(/evaluates to null/);
    expect(span.message).toMatch(/daysBetween\(a, b\)/);
    const [since] = validateExpression('value', 'today() - record.start_date', RECORD_SCOPE).errors;
    expect(since.params).toEqual({ reference: 'record.start_date' });
    expect(since.message).toMatch(/reads `\{\}`/);
    expect(since.message).toMatch(/daysBetween\(a, b\)/);
  });

  it('the sub-day form reads the hours between two date-time fields', () => {
    const source = 'double((datetime(record.end_at) - datetime(record.start_at)).getMinutes()) / 60.0';
    expect(validateExpression('value', source, RECORD_SCOPE).ok).toBe(true);
    const r = celEngine.evaluate({ dialect: 'cel', source }, { record: SERVED_ROW });
    expect(r).toMatchObject({ ok: true, value: 98 });
    const half = { ...SERVED_ROW, start_at: '2026-11-05T08:30:00.000Z' };
    expect(celEngine.evaluate({ dialect: 'cel', source }, { record: half })).toMatchObject({ ok: true, value: 3.5 });
  });

  it('judges a flattened (flow) condition the same way, under the flow codes (#30016)', () => {
    const flattened: ExprSchemaHint = {
      fields: ['start_date', 'end_date'],
      fieldTypes: { start_date: 'date', end_date: 'date' },
    };
    // No declared outcome: the run fails wherever the name holds the date's text.
    const refused = validateExpression('predicate', 'end_date - start_date > duration("72h")', flattened);
    expect(refused.errors.map((e) => e.code)).toEqual(['date-text-arithmetic-run-may-fail']);
    expect(refused.errors[0].params).toEqual({ operands: 'DateText - DateText', reference: 'start_date' });
    expect(refused.errors[0].message).not.toMatch(/evaluates to null/);
    // The run is proven to hold the field: it fails at the condition.
    const proven = validateExpression('predicate', 'end_date - start_date > duration("72h")', { ...flattened, faultOutcome: 'run-fails' });
    expect(proven.errors.map((e) => e.code)).toEqual(['date-text-arithmetic-run-fails']);
    expect(proven.errors[0].message).toMatch(/this faults at runtime, and a flow condition that cannot be evaluated fails the run/);
    // A node can rebind the bare names: not proven, whatever the outcome.
    const unproven = validateExpression('predicate', 'end_date - start_date > duration("72h")', {
      ...flattened, faultOutcome: 'run-fails', bareNamesUnproven: true,
    });
    expect(unproven.errors.map((e) => e.code)).toEqual(['date-text-arithmetic-run-may-fail']);
    expect(validateExpression('predicate', 'today() - start_date > duration("72h")', flattened).errors).toEqual([]);
  });

  it('a predicate that computes a duration is not a formula value, so only `value` refuses it', () => {
    // A predicate's computed type is another check's question; the `{}` reading is a field's.
    expect(codesOf('predicate', 'today() - record.start_date')).toEqual([]);
    expect(codesOf('value', 'today() - record.start_date')).toEqual(['date-duration-value']);
  });

  it('without field types the check does not run, as before', () => {
    const r = validateExpression('value', 'record.end_date - record.start_date', { scope: 'record' });
    expect(r.errors).toEqual([]);
  });
});

/**
 * #47562 — the same two shapes where the formula computes one of the dates. The
 * check has no type for what `coalesce` answers, so they were accepted as a
 * formula field and never gave a value.
 */
describe('a computed date in a subtraction that is the whole formula (#47562)', () => {
  const DUE = 'coalesce(record.end_date, record.start_date)';
  const START = 'coalesce(record.start_date, record.end_date)';
  // The dates as their text (a read door), as a `Date` (a server-side writer), and with one empty.
  const ROWS = [
    SERVED_ROW,
    { ...SERVED_ROW, start_date: new Date('2026-11-01'), end_date: new Date('2026-11-05'), start_at: new Date('2026-11-01'), end_at: new Date('2026-11-05') },
    { ...SERVED_ROW, end_date: null },
    { ...SERVED_ROW, title: 'other', start_date: null },
  ];
  /** What each row gives a field: a value, or none (a fault, null, or the `{}` of a duration). */
  const values = (source: string) => ROWS
    .map((record) => celEngine.evaluate({ dialect: 'cel', source }, { record, now: new Date('2026-11-09T08:00:00Z') }))
    .filter((r) => r.ok && r.value !== null && JSON.stringify(r.value) !== '{}');

  const REFUSED: ReadonlyArray<readonly [string, string]> = [
    [`today() - ${DUE}`, 'date-duration-value'],
    [`${DUE} - today()`, 'date-duration-value'],
    [`now() - coalesce(record.start_at, record.start_date)`, 'date-duration-value'],
    [`${DUE} - ${START}`, 'date-text-arithmetic'],
    // Through a ternary, an index, a macro's row, a bound name, in any mix.
    ['today() - (record.title == "t1" ? record.end_date : null)', 'date-duration-value'],
    [`today() - [${DUE}][0]`, 'date-duration-value'],
    [`today() - [${DUE}, ${START}].filter(d, d != null)[0]`, 'date-duration-value'],
    [`[${DUE}].map(d, today() - d)[0]`, 'date-duration-value'],
    [`cel.bind(d, ${DUE}, today() - d)`, 'date-duration-value'],
    [`cel.bind(d, ${DUE}, d - ${START})`, 'date-text-arithmetic'],
    ['today() - coalesce(record.end_date, today())', 'date-duration-value'],
    // Every branch is one, or empty.
    [`record.title == "t1" ? today() - ${DUE} : null`, 'date-duration-value'],
    [`record.title == "t1" ? today() - ${DUE} : today() - record.start_date`, 'date-duration-value'],
    ['record.start_date == null ? null : today() - record.start_date', 'date-duration-value'],
    [`(today() - ${DUE}) + duration("1h")`, 'date-duration-value'],
    [`today() - (${DUE} - duration("1h"))`, 'date-duration-value'],
    // Two computed texts keep their own code beside a `null`, which the engine rewrites with `dyn(…)`.
    [`record.title == "t1" ? ${DUE} - ${START} : null`, 'date-text-arithmetic'],
    [`record.end_date == null ? null : ${DUE} - ${START}`, 'date-text-arithmetic'],
  ];
  for (const [source, code] of REFUSED) {
    it(`refuses \`${source}\` as a formula, and no row gives it a value`, () => {
      expect(codesOf('value', source)).toEqual([code]);
      expect(values(source)).toEqual([]);
    });
  }

  it('keeps every formula some row gives a value', () => {
    for (const source of [
      `daysBetween(${DUE}, today())`,
      `(today() - ${DUE}).getHours()`,
      `record.title == "t1" ? today() - ${DUE} : 5`,
      `record.start_date == null ? "none" : today() - ${DUE}`,
      'record.start_date == null ? "none" : today() - record.start_date',
      'record.start_date == null ? 0 : today() - record.start_date',
      `record.title == "t1" ? 0 : (today() - ${DUE}).getHours()`,
      `today() - ${DUE} > duration("1h")`,
      `coalesce(${DUE}, ${START})`,
      `${DUE} + " to " + ${START}`,
    ]) {
      expect(values(source).length, source).toBeGreaterThan(0);
      expect(codesOf('value', source), source).toEqual([]);
    }
    // Two computed texts under a method answer where a writer hands over both as a `Date`.
    expect(values(`(${DUE} - ${START}).getHours()`)).toHaveLength(1);
    expect(codesOf('value', `(${DUE} - ${START}).getHours()`)).toEqual([]);
  });

  it('accepts an operand that need not be a date', () => {
    for (const source of ['today() - record.amount_or_code', 'today() - coalesce(record.end_date, record.amount_or_code)']) {
      const r = validateExpression('value', source, {
        ...RECORD_SCOPE,
        fields: [...RECORD_SCOPE.fields!, 'amount_or_code'],
        fieldTypes: { ...RECORD_SCOPE.fieldTypes, amount_or_code: 'select' },
      });
      expect(r.errors, source).toEqual([]);
    }
  });

  it('accepts arithmetic that gives a moment on some row, at any depth and beside a `null`', () => {
    const fieldTypes = { ...RECORD_SCOPE.fieldTypes, grace: 'select' } as typeof RECORD_SCOPE.fieldTypes;
    const scope = { ...RECORD_SCOPE, fields: [...RECORD_SCOPE.fields!, 'grace'], fieldTypes };
    for (const source of [
      // The check types the inner subtraction a length of time; it is a moment where `grace` is a length of time.
      'record.start_date == null ? null : (record.start_date - coalesce(record.grace, duration("24h"))) + duration("1h")',
      'record.start_date == null ? null : cel.bind(d, record.start_date - coalesce(record.grace, duration("24h")), d + duration("1h"))',
      // It types a length of time plus a date a length of time too.
      'record.start_date == null ? null : (today() - record.start_date) + today()',
    ]) {
      const rows = ROWS.map((row) => ({ ...row, grace: null }));
      const answers = rows.map((record) => celEngine.evaluate({ dialect: 'cel', source }, { record, now: new Date('2026-11-09T08:00:00Z') }));
      expect(answers.some((r) => r.ok && r.value instanceof Date), source).toBe(true);
      expect(validateExpression('value', source, scope).errors, source).toEqual([]);
    }
  });

  it('a condition that compares the difference stays accepted, of two computed texts too', () => {
    for (const source of [`today() - ${DUE} > duration("72h")`, `${DUE} - ${START} > duration("72h")`]) {
      expect(codesOf('predicate', source), source).toEqual([]);
      expect(codesOf('value', source), source).toEqual([]);
    }
    expect(codesOf('predicate', `today() - ${DUE}`)).toEqual([]);
  });

  it('names a field and daysBetween', () => {
    const [since] = validateExpression('value', `today() - ${DUE}`, RECORD_SCOPE).errors;
    expect(since.params).toEqual({ reference: 'record.start_date' });
    expect(since.message).toMatch(/daysBetween\(a, b\)/);
    const [span] = validateExpression('value', `${DUE} - ${START}`, RECORD_SCOPE).errors;
    expect(span.params).toEqual({ operands: 'DateText - DateText', reference: 'record.start_date' });
    expect(span.message).toMatch(/daysBetween\(a, b\)/);
  });
});

/**
 * #32595 — the same split on two more shapes, judged the same way: by the gate
 * and by the evaluator over the row a read door serves.
 *
 *  - A call handed a date field's text that no overload accepts: the Timestamp
 *    typing hands `isoDate(record.start_at)` the Timestamp it asks for and
 *    passes it; the evaluator faults on every row
 *    (`found no matching overload for 'isoDate(string)'`), so a formula reads
 *    null and an `error` validation rule refuses every write. Refused at the
 *    gate (`date-text-call*`), prescribing the field parsed by `date(…)` first.
 *  - Concatenating a date field with text, or ordering it against a text
 *    literal: the evaluator answers both (string concatenation, string-lex),
 *    which the Timestamp typing read as `string + Timestamp` /
 *    `Timestamp < string` and reported as a type mismatch — a refusal on a
 *    fail-closed site. Accepted, as `firstTypeMismatch`'s docblock and the
 *    `DateText` overload table declare.
 */
describe('a date field\'s text handed to a call, concatenated or ordered against text (#32595)', () => {
  /** The card's object: a date-time read as its ISO text, a year to match it against. */
  const LEAVE: ExprSchemaHint = {
    scope: 'record',
    objectName: 'c982_leave_request',
    fields: ['title', 'other', 'flag', 'amount', 'start_time', 'start_day', 'end_day'],
    fieldTypes: {
      title: 'text', other: 'text', flag: 'boolean', amount: 'number',
      start_time: 'datetime', start_day: 'date', end_day: 'date',
    },
  };
  const ROW_2026 = {
    title: 'Leave', other: 'x', flag: true, amount: 3,
    start_time: '2026-11-16T01:00:00.000Z', start_day: '2026-11-16', end_day: '2026-11-20',
  };
  const ROW_2025 = { ...ROW_2026, start_time: '2025-11-16T01:00:00.000Z', start_day: '2025-11-16' };
  type Outcome = ExprSchemaHint['faultOutcome'];
  /** Every code the gate answers, errors and warnings alike. */
  function gate(role: 'value' | 'predicate', source: string, faultOutcome?: Outcome): string[] {
    const r = validateExpression(role, source, faultOutcome ? { ...LEAVE, faultOutcome } : LEAVE);
    return [...r.errors, ...r.warnings].map((e) => e.code);
  }
  /** What the evaluator answers over `row`: the value, or `fault`. */
  /** A fixed evaluation clock, so a row reading `today()` does not read the wall clock. */
  const NOW = new Date('2026-11-12T09:00:00.000Z');
  function evaluated(source: string, row: Record<string, unknown> = ROW_2026): unknown {
    const r = celEngine.evaluate({ dialect: 'cel', source }, { record: row, now: NOW });
    // Only an overload fault (a call or an operator the bound text cannot
    // take) reads as 'fault'; any other fault (an unbound name, a typo) is
    // returned as itself and fails the row.
    if (r.ok) return r.value;
    return /no (matching|such) overload/.test(r.error.message) ? 'fault' : r.error;
  }

  // [role, source, faultOutcome, the codes the gate answers, what the evaluator reads over ROW_2026]
  const ROWS: ReadonlyArray<readonly ['value' | 'predicate', string, Outcome, readonly string[], unknown]> = [
    // The card's rule and formula: every check passed them, every row faults.
    ['predicate', "!startsWith(isoDate(record.start_time), '2026')", 'fail-closed', ['date-text-call-fail-closed'], 'fault'],
    ['predicate', "!startsWith(isoDate(record.start_time), '2026')", 'fail-open', ['date-text-call-fail-open'], 'fault'],
    ['value', "record.title + ' ' + isoDate(record.start_time)", undefined, ['date-text-call'], 'fault'],
    ['value', 'isoDatetime(record.start_time)', undefined, ['date-text-call'], 'fault'],
    ['value', 'isoDate(record.start_day)', undefined, ['date-text-call'], 'fault'],
    ['predicate', 'record.start_time.getFullYear() == 2026', 'fail-closed', ['date-text-call-fail-closed'], 'fault'],
    // The prescribed rewrites check clean and read the day.
    ['predicate', "!startsWith(isoDate(date(record.start_time)), '2026')", 'fail-closed', [], false],
    ['value', "record.title + ' ' + isoDate(date(record.start_time))", undefined, [], 'Leave 2026-11-16'],
    ['value', 'isoDatetime(date(record.start_time))', undefined, [], '2026-11-16T01:00:00.000Z'],
    ['value', 'isoDate(date(record.start_day))', undefined, [], '2026-11-16'],
    ['predicate', 'date(record.start_time).getFullYear() == 2026', 'fail-closed', [], true],
    // Concatenation and ordering against a literal: the evaluator answers them.
    ['value', "record.title + ' ' + record.start_time", undefined, [], 'Leave 2026-11-16T01:00:00.000Z'],
    ['predicate', "record.title + ' ' + record.start_time != ''", 'fail-closed', [], true],
    ['value', '"Due: " + record.end_day', undefined, [], 'Due: 2026-11-20'],
    ['value', 'record.end_day + " (due)"', undefined, [], '2026-11-20 (due)'],
    ['predicate', 'record.start_day < "2026-12-01"', 'fail-closed', [], true],
    ['predicate', '"2026-01-01" <= record.start_time', 'fail-closed', [], true],
    // Calls the evaluator answers on a string stay clean.
    ['predicate', "startsWith(record.start_time, '2026')", 'fail-closed', [], true],
    ['predicate', "record.start_time.startsWith('2026')", 'fail-closed', [], true],
    ['predicate', 'size(record.start_day) == 10', 'fail-closed', [], true],
    ['value', 'string(record.start_time)', undefined, [], '2026-11-16T01:00:00.000Z'],
    ['value', 'daysBetween(record.start_day, record.end_day)', undefined, [], 4],
    ['value', 'isoDate(today())', undefined, [], evaluated('isoDate(today())')],
    // A real fault keeps its code: text ordered against a Timestamp.
    ['predicate', 'record.title < today()', 'fail-closed', ['type-mismatch-fail-closed'], 'fault'],
    // Kept refused, at the same grade: a date field ordered against a text
    // counterpart that is not a literal, which no declared text names — a text
    // field read directly or through a ternary, or text computed by `+`,
    // `upper`, `string` or `isoDate`. The evaluator compares them string-lex
    // and does not fault, so the verdict is served under its own code
    // (#38959 item 4), never a `type-mismatch*` sentence that says it faults.
    ['predicate', 'record.title < record.start_time', 'fail-closed', ['date-text-ordering'], false],
    ['predicate', 'record.start_day < (record.flag ? record.title : record.other)', 'fail-closed', ['date-text-ordering'], true],
    ['predicate', '(record.flag ? record.start_day : record.end_day) < record.title', 'fail-closed', ['date-text-ordering'], true],
    ['predicate', "record.start_day < record.title + 'x'", 'fail-closed', ['date-text-ordering'], true],
    ['predicate', 'record.start_day < upper(record.title)', 'fail-closed', ['date-text-ordering'], true],
    ['predicate', 'record.start_day < string(record.amount)', 'fail-closed', ['date-text-ordering'], true],
    // '2026-11-16' against today() on the fixed clock, '2026-11-12': string-lex, false.
    ['predicate', 'record.start_day < isoDate(today())', 'fail-closed', ['date-text-ordering'], false],
    // A macro variable is typed as an element of its list (#38959): a text, so the ordering keeps its verdict.
    ['predicate', '[record.title].exists(x, record.start_day < x)', 'fail-closed', ['date-text-ordering'], true],
  ];

  for (const [role, source, outcome, codes, reads] of ROWS) {
    it(`${role}${outcome ? ` (${outcome})` : ''} \`${source}\` → ${codes.join(', ') || 'clean'} (the evaluator reads ${String(reads)})`, () => {
      expect(evaluated(source)).toEqual(reads);
      expect(gate(role, source, outcome)).toEqual(codes);
    });
  }

  it('the card\'s rule, rewritten as prescribed, passes a 2026 write and refuses a 2025 one', () => {
    const rule = "!startsWith(isoDate(date(record.start_time)), '2026')";
    expect(gate('predicate', rule, 'fail-closed')).toEqual([]);
    // A validation condition that is true refuses the write.
    expect(evaluated(rule, ROW_2026)).toBe(false);
    expect(evaluated(rule, ROW_2025)).toBe(true);
  });

  it('a guarded call is refused too: it faults on every row whose value reaches the call', () => {
    const guarded = "record.start_time != null && isoDate(record.start_time) == '2026-11-16'";
    expect(gate('predicate', guarded, 'fail-closed')).toEqual(['date-text-call-fail-closed']);
    // A row the guard stops never reaches the call; a row with a value does, and faults.
    expect(evaluated(guarded, { ...ROW_2026, start_time: null })).toBe(false);
    expect(evaluated(guarded)).toBe('fault');
    // The prescribed rewrite keeps the guard and reads the day.
    const rewritten = "record.start_time != null && isoDate(date(record.start_time)) == '2026-11-16'";
    expect(gate('predicate', rewritten, 'fail-closed')).toEqual([]);
    expect(evaluated(rewritten, { ...ROW_2026, start_time: null })).toBe(false);
    expect(evaluated(rewritten)).toBe(true);
  });

  it('the prescribed rewrite reads the same value where a date-time arrives as a JS Date', () => {
    // A server-side writer handing a `Date`, or a driver that reads a date-time
    // back as one (MongoDB stores it as a BSON Date): the refused call
    // evaluates there, and the rewrite reads the same value as on the text.
    const asDate = { ...ROW_2026, start_time: new Date(ROW_2026.start_time) };
    expect(evaluated('isoDate(record.start_time)', asDate)).toBe('2026-11-16');
    for (const [rewrite, reads] of [
      ['isoDate(date(record.start_time))', '2026-11-16'],
      ['isoDatetime(date(record.start_time))', '2026-11-16T01:00:00.000Z'],
      ['date(record.start_time).getFullYear()', 2026],
      ['date(record.start_time).getHours()', 1],
    ] as const) {
      expect(evaluated(rewrite, asDate)).toBe(reads);
      expect(evaluated(rewrite)).toBe(reads);
    }
  });

  it('names the call and the field, and prescribes the rewrite the check proved clean', () => {
    const [refused] = validateExpression(
      'predicate',
      "!startsWith(isoDate(record.start_time), string(int(record.leave_year)))",
      { ...LEAVE, fields: [...LEAVE.fields!, 'leave_year'], faultOutcome: 'fail-closed' },
    ).errors;
    expect(refused.code).toBe('date-text-call-fail-closed');
    expect(refused.params).toEqual({
      call: 'isoDate(record.start_time)',
      reference: 'record.start_time',
      rewrite: 'isoDate(date(record.start_time))',
    });
    expect(refused.message).toMatch(/fails closed: the write .* is refused/);
    // The prescription is what the evaluator answers.
    expect(evaluated('isoDate(date(record.start_time))')).toBe('2026-11-16');
  });

  it('a fault the check meets first does not mask the call', () => {
    // The check stops at the first call, handed the field through a ternary (no
    // field to name, so not this check's verdict); each call is judged on its own.
    const source =
      "isoDate(record.title == '' ? record.end_day : record.start_day) != '' || isoDate(record.end_day) == '2026-11-20'";
    const [refused] = validateExpression('predicate', source, { ...LEAVE, faultOutcome: 'fail-closed' }).errors;
    expect(refused.code).toBe('date-text-call-fail-closed');
    expect(refused.params).toMatchObject({ call: 'isoDate(record.end_day)', reference: 'record.end_day' });
    expect(evaluated(source)).toBe('fault');
  });

  it('judges a flattened (flow) condition the same way, under the flow codes', () => {
    const flattened: ExprSchemaHint = { fields: ['start_time'], fieldTypes: { start_time: 'datetime' } };
    const source = "isoDate(start_time) == '2026-11-16'";
    expect(validateExpression('predicate', source, flattened).errors.map((e) => e.code)).toEqual(['date-text-call-run-may-fail']);
    expect(validateExpression('predicate', source, { ...flattened, faultOutcome: 'run-fails' }).errors.map((e) => e.code))
      .toEqual(['date-text-call-run-fails']);
    expect(celEngine.evaluate({ dialect: 'cel', source }, { extra: { start_time: ROW_2026.start_time } })).toMatchObject({
      ok: false,
      error: { message: expect.stringContaining("no matching overload for 'isoDate(string)'") },
    });
    expect(validateExpression('predicate', '"Due: " + start_time != ""', flattened).warnings).toEqual([]);
    // A macro variable ranging over a text field is a text: the ordering keeps its verdict and its warning grade.
    const withTitle: ExprSchemaHint = { fields: ['title', 'start_time'], fieldTypes: { title: 'text', start_time: 'datetime' } };
    expect(validateExpression('predicate', '[title].exists(x, start_time < x)', withTitle).warnings.map((e) => e.code))
      .toEqual(['date-text-ordering']);
  });

  it('without field types the check does not run, as before', () => {
    expect(validateExpression('value', 'isoDate(record.start_time)', { scope: 'record' }).errors).toEqual([]);
  });
});

describe('timestamp() handed a date-only field\'s text (#34363)', () => {
  /** A loan's borrow day (date-only) and its pick-up instant (date-time), as a formula site types them. */
  const LOAN: ExprSchemaHint = {
    scope: 'record',
    objectName: 'library_loan',
    fields: ['title', 'borrow_date', 'picked_up_at'],
    fieldTypes: { title: 'text', borrow_date: 'date', picked_up_at: 'datetime' },
  };
  /** The row a read door serves: the date as `YYYY-MM-DD`, the date-time as its ISO instant. */
  const ROW = { title: 'Dune', borrow_date: '2026-11-16', picked_up_at: '2026-11-16T09:30:00.000Z' };
  const evaluate = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { record: ROW });
  /** The expression the card measured on staging: a due date one week after the borrow day. */
  const MEASURED = "isoDate(timestamp(record.borrow_date) + duration('168h'))";

  it('refuses the measured expression, which faults at run time on the date-only text', () => {
    const r = validateExpression('value', MEASURED, LOAN);
    expect(r.ok).toBe(false);
    expect(r.warnings).toEqual([]);
    expect(r.errors.map((e) => ({ code: e.code, params: e.params }))).toEqual([{
      code: 'date-text-call',
      params: {
        call: 'timestamp(record.borrow_date)',
        reference: 'record.borrow_date',
        rewrite: 'date(record.borrow_date)',
        shift: 'isoDate(addDays(record.borrow_date, N))',
      },
    }]);
    expect(r.errors[0].message).toContain('`isoDate(addDays(record.borrow_date, N))`');
    expect(evaluate(MEASURED)).toMatchObject({ ok: false, error: { kind: 'runtime' } });
  });

  it('refuses the bare call too, null included: it faults on every row', () => {
    expect(validateExpression('value', 'timestamp(record.borrow_date)', LOAN).errors.map((e) => e.code)).toEqual(['date-text-call']);
    expect(celEngine.evaluate({ dialect: 'cel', source: 'timestamp(record.borrow_date)' }, { record: { borrow_date: null } }))
      .toMatchObject({ ok: false });
  });

  it('the taught shape is clean, and evaluates to the date plus N days over the date-only text', () => {
    for (const [source, expected] of [
      ['isoDate(addDays(record.borrow_date, 7))', '2026-11-23'],
      ['isoDate(addDays(record.borrow_date, 30))', '2026-12-16'],
      ['isoDate(addDays(record.borrow_date, -16))', '2026-10-31'],
    ] as const) {
      expect(validateExpression('value', source, LOAN), source).toEqual({ ok: true, errors: [], warnings: [] });
      expect(evaluate(source), source).toEqual({ ok: true, value: expected });
    }
    // The prescribed parse, in place of the call, is clean and answers the same day.
    const parsed = "isoDate(date(record.borrow_date) + duration('168h'))";
    expect(validateExpression('value', parsed, LOAN).errors).toEqual([]);
    expect(evaluate(parsed)).toEqual({ ok: true, value: '2026-11-23' });
  });

  it('CONTROL: a date-time field under timestamp() stays clean, and evaluates', () => {
    const source = "isoDate(timestamp(record.picked_up_at) + duration('168h'))";
    expect(validateExpression('value', source, LOAN)).toEqual({ ok: true, errors: [], warnings: [] });
    expect(evaluate(source)).toEqual({ ok: true, value: '2026-11-23' });
    expect(validateExpression('value', "timestamp('2026-11-16T00:00:00Z')", LOAN).errors).toEqual([]);
  });

  it('takes the site\'s outcome codes, like every date-text call', () => {
    const flattened: ExprSchemaHint = { fields: ['borrow_date'], fieldTypes: { borrow_date: 'date' } };
    const source = "timestamp(borrow_date) < now()";
    expect(validateExpression('predicate', source, flattened).errors.map((e) => e.code)).toEqual(['date-text-call-run-may-fail']);
    expect(validateExpression('predicate', source, { ...flattened, faultOutcome: 'run-fails' }).errors.map((e) => e.code))
      .toEqual(['date-text-call-run-fails']);
    expect(validateExpression('predicate', 'timestamp(record.borrow_date) < now()', { ...LOAN, faultOutcome: 'fail-closed' })
      .errors.map((e) => e.code)).toEqual(['date-text-call-fail-closed']);
    // A flow variable that shadows the name is not the field.
    expect(validateExpression('predicate', source, { ...flattened, flowVariables: ['borrow_date'] }).errors).toEqual([]);
  });

  it('without field types the check does not run, as before', () => {
    expect(validateExpression('value', MEASURED, { scope: 'record' }).errors).toEqual([]);
  });
});

describe('a flow value envelope typed for the date-text family alone (#34451)', () => {
  /** The object a record-triggered flow binds as `record`: a loan's borrow day, pick-up instant and title. */
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const ENVELOPE: ExprSchemaHint = { fieldTypes, flowValueEnvelope: true };
  const codes = (source: string, hint: ExprSchemaHint | undefined = ENVELOPE) =>
    validateExpression('value', { dialect: 'cel', source }, hint).errors.map((e) => e.code);
  /** The expression cloud measured in an `update_record` node's `fields.due_date`. */
  const MEASURED = "isoDate(timestamp(record.borrow_date) + duration('168h'))";

  it('refuses the measured expression under the value-run-may-fail arm, with the addDays shift', () => {
    const r = validateExpression('value', { dialect: 'cel', source: MEASURED }, ENVELOPE);
    expect(r.warnings).toEqual([]);
    expect(r.errors.map((e) => ({ code: e.code, params: e.params }))).toEqual([{
      code: 'date-text-call-value-run-may-fail',
      params: {
        call: 'timestamp(record.borrow_date)',
        reference: 'record.borrow_date',
        rewrite: 'date(record.borrow_date)',
        shift: 'isoDate(addDays(record.borrow_date, N))',
      },
    }]);
    expect(r.errors[0].message).toContain('`isoDate(addDays(record.borrow_date, N))`');
  });

  it('refuses the bare call, a previous.<field> read, and date-text arithmetic over record.<field>', () => {
    expect(codes('timestamp(record.borrow_date)')).toEqual(['date-text-call-value-run-may-fail']);
    expect(codes('timestamp(previous.borrow_date)')).toEqual(['date-text-call-value-run-may-fail']);
    expect(codes("record.borrow_date - duration('24h')")).toEqual(['date-text-arithmetic-value-run-may-fail']);
  });

  it('CONTROL: a datetime field under timestamp(), and the taught shift, stay clean', () => {
    expect(codes("isoDate(timestamp(record.picked_up_at) + duration('168h'))")).toEqual([]);
    expect(codes('isoDate(addDays(record.borrow_date, 7))')).toEqual([]);
  });

  it('CONTROL: no verdict outside the date-text family reaches the envelope', () => {
    // type-mismatch, date-arithmetic, date-duration-value, field existence: all stand down.
    expect(codes('record.title * 2')).toEqual([]);
    expect(codes('record.due_date + 1')).toEqual([]);
    expect(codes('today() - record.borrow_date')).toEqual([]);
    expect(codes('record.no_such_field')).toEqual([]);
    // The same sources are refused or warned where a formula site types them.
    const formula: ExprSchemaHint = { scope: 'record', fields: Object.keys(fieldTypes), fieldTypes };
    const r = validateExpression('value', 'record.title * 2', formula);
    expect([...r.errors, ...r.warnings].map((e) => e.code)).toEqual(['type-mismatch']);
  });

  it('a bare name, and a source reading `input`, take no verdict: the envelope cannot prove either is the field', () => {
    expect(codes("isoDate(timestamp(borrow_date) + duration('168h'))")).toEqual([]);
    expect(codes('timestamp(input.borrow_date)')).toEqual([]);
  });

  it('a malformed envelope is refused as before, and without field types nothing new runs', () => {
    expect(codes('{record.borrow_date}')).toEqual(['cel-template-brace']);
    expect(validateExpression('value', { dialect: 'cel', source: MEASURED }).errors).toEqual([]);
    expect(codes(MEASURED, { flowValueEnvelope: true })).toEqual([]);
  });
});

// [#34660] A value slot computes a value; no condition runs there. The
// envelope's date-text verdict names the value being computed and the step,
// under its own codes, while a flow condition over the same source keeps the
// `-run-may-fail` codes and sentence. One entry serves both doors:
// `@objectstack/lint`'s `validateStackExpressions` (`checkDeclaredValue`) and
// `@objectstack/service-automation`'s `registerFlow` (`valueEnvelopeRefusals`)
// each call `validateExpression('value', envelope, { fieldTypes,
// flowValueEnvelope: true })` for every `assignment` value and every
// `create_record` / `update_record` `fields.*` value, and prefix the message
// with the value-envelope sentence; this pins that call, so the two doors keep
// one verdict.
describe('a flow value envelope\'s date-text verdict names the value, not a condition (#34660)', () => {
  /** The object a record-triggered flow binds as `record`: a loan. */
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  /** The hint both doors hand the shared entry, for an `assignment` value and a `fields.*` value alike. */
  const DOOR_HINT: ExprSchemaHint = { fieldTypes, flowValueEnvelope: true };
  /** The same object's flow condition with no declared outcome: the `-run-may-fail` arm. */
  const CONDITION: ExprSchemaHint = { fields: Object.keys(fieldTypes), fieldTypes };
  /** What each slot computes: an `assignment` value `due`, an `update_record` `fields.loan_days`. */
  const SLOTS = [
    ["an assignment value", "isoDate(timestamp(record.borrow_date) + duration('168h'))", 'date-text-call-value-run-may-fail'],
    ['an update_record fields.* value', 'record.due_date - record.borrow_date', 'date-text-arithmetic-value-run-may-fail'],
  ] as const;
  const VALUE_CLAUSE =
    'this faults wherever `record.borrow_date` holds that text when the value is computed, and a flow value that ' +
    'cannot be computed fails the run: the flow stops at this step and the work the flow exists to do is not done ' +
    '(it does not read null).';

  it.each(SLOTS)('%s: the value arm\'s code and sentence, at the same grade, with the fix hint kept', (_slot, source, code) => {
    const r = validateExpression('value', { dialect: 'cel', source }, DOOR_HINT);
    expect(r.ok).toBe(false);
    expect(r.warnings).toEqual([]);
    expect(r.errors.map((e) => e.code)).toEqual([code]);
    const { message } = r.errors[0];
    expect(message).toContain(VALUE_CLAUSE);
    expect(message).not.toMatch(/condition/);
    expect(message).toMatch(code.startsWith('date-text-call-')
      ? /Parse the text into a timestamp first: `date\(record\.borrow_date\)`\./
      : /Use `daysBetween\(a, b\)` for the span in whole days/);
  });

  it('CONTROL: a flow condition reading the same field keeps the run-may-fail codes and their condition sentence', () => {
    for (const [source, code] of [
      ['timestamp(record.borrow_date) < now()', 'date-text-call-run-may-fail'],
      ["record.due_date - record.borrow_date > duration('24h')", 'date-text-arithmetic-run-may-fail'],
    ] as const) {
      const r = validateExpression('predicate', source, CONDITION);
      expect(r.errors.map((e) => e.code), source).toEqual([code]);
      expect(r.errors[0].message, source).toContain(
        'this faults wherever `record.borrow_date` holds that text when the condition runs, and a flow condition that ' +
        'cannot be evaluated fails the run: the flow stops at this condition and the work the flow exists to do is ' +
        'not done (it does not read null).',
      );
    }
  });

  it('CONTROL: what the envelope accepts is unchanged — the taught shift, a datetime field, and no field types', () => {
    for (const source of ['isoDate(addDays(record.borrow_date, 7))', "isoDate(timestamp(record.picked_up_at) + duration('168h'))"]) {
      expect(validateExpression('value', { dialect: 'cel', source }, DOOR_HINT), source).toEqual({ ok: true, errors: [], warnings: [] });
    }
    expect(validateExpression('value', { dialect: 'cel', source: SLOTS[0][1] }).errors).toEqual([]);
  });
});

describe('a flow condition\'s record.<field> / previous.<field> read takes the date-text family as its bare name does (#34662)', () => {
  /** A record-triggered flow's condition over a loan: the hint `@objectstack/lint` hands a start, edge or decision condition. */
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const CONDITION: ExprSchemaHint = { fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const errorsOf = (source: string, hint: ExprSchemaHint = CONDITION) =>
    validateExpression('predicate', source, hint).errors;
  const codes = (source: string, hint: ExprSchemaHint = CONDITION) => errorsOf(source, hint).map((e) => e.code);
  /** What the run binds: the row under `record` (and `previous`), and its fields flattened bare. */
  const ROW = { title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z' };
  // The engine's scope (`celScope`): bare names, `record` and `previous` all under `extra` (#35295).
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

  it('refuses timestamp() over a date field through record. and previous. under the same code as the bare name, naming the read', () => {
    expect(codes('timestamp(borrow_date) < now()')).toEqual(['date-text-call-run-fails']);
    for (const root of ['record', 'previous'] as const) {
      const source = `timestamp(${root}.borrow_date) < now()`;
      const errors = errorsOf(source);
      expect(errors.map((e) => ({ code: e.code, params: e.params })), source).toEqual([{
        code: 'date-text-call-run-fails',
        params: {
          call: `timestamp(${root}.borrow_date)`,
          reference: `${root}.borrow_date`,
          rewrite: `date(${root}.borrow_date)`,
          shift: `isoDate(addDays(${root}.borrow_date, N))`,
        },
      }]);
      expect(errors[0].message).toContain(`\`isoDate(addDays(${root}.borrow_date, N))\``);
      // The run faults on the date-only text, exactly as the bare spelling does.
      expect(run(source), source).toMatchObject({ ok: false });
    }
    expect(run('timestamp(borrow_date) < now()')).toMatchObject({ ok: false, error: { message: expect.stringContaining('ISO 8601') } });
  });

  it('CONTROL: a datetime field under timestamp(), and the prescribed parse, stay clean and evaluate', () => {
    for (const source of [
      'timestamp(record.picked_up_at) < now()',
      'timestamp(previous.picked_up_at) < now()',
      'date(record.borrow_date) < now()',
    ]) {
      expect(validateExpression('predicate', source, CONDITION), source).toEqual({ ok: true, errors: [], warnings: [] });
      expect(run(source), source).toEqual({ ok: true, value: true });
    }
  });

  it('takes the row\'s outcome arm: run-may-fail where none is declared, and run-fails kept when bare names are unproven', () => {
    const undeclared: ExprSchemaHint = { ...CONDITION, faultOutcome: undefined };
    expect(codes('timestamp(record.borrow_date) < now()', undeclared)).toEqual(['date-text-call-run-may-fail']);
    expect(codes('timestamp(borrow_date) < now()', undeclared)).toEqual(['date-text-call-run-may-fail']);
    // A node that can bind a name no reader sees moves a bare name's arm, never a root read's.
    const unproven: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
    expect(codes('timestamp(borrow_date) < now()', unproven)).toEqual(['date-text-call-run-may-fail']);
    expect(codes('timestamp(record.borrow_date) < now()', unproven)).toEqual(['date-text-call-run-fails']);
  });

  it('a flow variable shadowing the bare name leaves the root read the field\'s', () => {
    const shadowed: ExprSchemaHint = { ...CONDITION, flowVariables: ['borrow_date'] };
    expect(codes('timestamp(borrow_date) < now()', shadowed)).toEqual([]);
    expect(codes('timestamp(record.borrow_date) < now()', shadowed)).toEqual(['date-text-call-run-fails']);
  });

  it('refuses the other date-text verdicts over a root read too: a call and arithmetic on the text', () => {
    expect(codes("isoDate(record.picked_up_at) == '2026-11-16'")).toEqual(['date-text-call-run-fails']);
    const arithmetic = errorsOf("record.due_date - record.borrow_date > duration('24h')");
    expect(arithmetic.map((e) => ({ code: e.code, params: e.params }))).toEqual([{
      code: 'date-text-arithmetic-run-fails',
      params: { operands: 'DateText - DateText', reference: 'record.borrow_date' },
    }]);
    expect(run("record.due_date - record.borrow_date > duration('24h')")).toMatchObject({ ok: false });
  });

  it('stands down only on date arithmetic against a number: another Timestamp-typing fault leaves the root read judged, as the bare name is', () => {
    // A Duration ordered against a number faults the Timestamp typing, but it is no date-arith shape.
    expect(codes('due_date - borrow_date > 3')).toEqual(['date-text-arithmetic-run-fails']);
    const span = errorsOf('record.due_date - record.borrow_date > 3');
    expect(span.map((e) => ({ code: e.code, params: e.params }))).toEqual([{
      code: 'date-text-arithmetic-run-fails',
      params: { operands: 'DateText - DateText', reference: 'record.borrow_date' },
    }]);
    // An ordering of the date text against a text literal (which the runtime answers) does not mask a later call, in either order.
    for (const [bare, root] of [
      ['due_date >= "2026-01-01" && timestamp(borrow_date) < now()', 'record.due_date >= "2026-01-01" && timestamp(record.borrow_date) < now()'],
      ['timestamp(borrow_date) < now() && due_date >= "2026-01-01"', 'timestamp(record.borrow_date) < now() && record.due_date >= "2026-01-01"'],
    ]) {
      expect(codes(bare), bare).toEqual(['date-text-call-run-fails']);
      const errors = errorsOf(root);
      expect(errors.map((e) => e.code), root).toEqual(['date-text-call-run-fails']);
      expect(errors[0].params, root).toMatchObject({ call: 'timestamp(record.borrow_date)', reference: 'record.borrow_date' });
    }
  });

  it('CONTROL: what the Timestamp typing of the roots faults on, and an input read, are not this family\'s', () => {
    // `record.due_date + 1` is the date-arithmetic family's shape, not the date-text check's.
    expect(codes('record.due_date + 1 > 5').filter((c) => c.startsWith('date-text-'))).toEqual([]);
    // A flow does not bind `input` to the row the types describe.
    expect(codes('timestamp(input.borrow_date) < now()').filter((c) => c.startsWith('date-text-'))).toEqual([]);
  });
});

// [#35295] Two spellings of the date-text mistake the #34662 pass did not reach.
// (2) Mixed: `due_date - record.borrow_date` subtracts one date text from another
// on every run, as its all-bare and all-root spellings do, but the bare pass left
// the root `dyn` and the root pass left the bare name `dyn`, so neither faulted.
// The bare names and the roots are now typed against the object's field table in
// one pass. (1) Index: `record['borrow_date']` reached neither pass; the root gate
// now admits it. A genuinely unproven operand (a flow variable, a node output, a
// shadowing name) is still `dyn`, and every expression that runs today keeps
// passing (ADR-0032 §1c). Each run here is the engine's scope (`celScope`): bare
// names, `record` and `previous` under `extra`.
describe('a flow condition types bare names and record. / previous. reads in one pass, index reads included (#35295)', () => {
  const fieldTypes = {
    title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime', returned_at: 'datetime', status: 'select',
    active: 'boolean',
  };
  const CONDITION: ExprSchemaHint = { fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const ROW = {
    title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z',
    returned_at: '2026-11-20T09:30:00.000Z', status: 'open', active: true,
  };
  const run = (source: string, extra: Record<string, unknown> = {}) => celEngine.evaluate(
    { dialect: 'cel', source },
    { extra: { ...ROW, record: ROW, previous: { ...ROW, due_date: '2026-11-23' }, ...extra } },
  );
  const check = (source: string, hint: ExprSchemaHint = CONDITION) => validateExpression('predicate', source, hint);
  /** The one refusal `source` takes: an error, so the condition does not publish. */
  const refusalOf = (source: string, hint: ExprSchemaHint = CONDITION) => {
    const r = check(source, hint);
    expect(r.ok, source).toBe(false);
    expect(r.warnings, source).toEqual([]);
    expect(r.errors, source).toHaveLength(1);
    return r.errors[0];
  };
  /** A refusal's param by name. */
  const param = (e: ExprValidationError, key: string): unknown => (e.params as Record<string, unknown> | undefined)?.[key];
  /** The words with the read named as written replaced: the verdict's sentence and prescription. */
  const words = (e: ExprValidationError) => {
    const reference = param(e, 'reference');
    return typeof reference === 'string' ? e.message.split(`\`${reference}\``).join('`READ`') : e.message;
  };
  /** The prescription a verdict closes on. */
  const prescription = (message: string) => message.slice(message.search(/ (?:Use `daysBetween|Parse the text)/));

  // [mixed spelling, the consistent spellings it must agree with, hint]
  const MIXED: ReadonlyArray<readonly [string, readonly string[], ExprSchemaHint?]> = [
    ["due_date - record.borrow_date > duration('24h')",
      ["record.due_date - record.borrow_date > duration('24h')", "due_date - borrow_date > duration('24h')"]],
    ["record.due_date - borrow_date > duration('24h')",
      ["record.due_date - record.borrow_date > duration('24h')", "due_date - borrow_date > duration('24h')"]],
    ["due_date - previous.due_date > duration('24h')", ["record.due_date - previous.due_date > duration('24h')"]],
    ["previous.due_date - due_date > duration('24h')", ["previous.due_date - record.due_date > duration('24h')"]],
    ["returned_at - record.picked_up_at > duration('24h')",
      ["record.returned_at - record.picked_up_at > duration('24h')", "returned_at - picked_up_at > duration('24h')"]],
    ['due_date - record.borrow_date > 3', ['record.due_date - record.borrow_date > 3', 'due_date - borrow_date > 3']],
    ["status == 'open' && due_date - record.borrow_date > duration('24h')",
      ["status == 'open' && record.due_date - record.borrow_date > duration('24h')",
        "status == 'open' && due_date - borrow_date > duration('24h')"]],
    // No declared outcome: run-may-fail, as both consistent spellings take.
    ["due_date - record.borrow_date > duration('24h')",
      ["record.due_date - record.borrow_date > duration('24h')", "due_date - borrow_date > duration('24h')"],
      { ...CONDITION, faultOutcome: undefined }],
    // A node can rebind a bare name: the bare name's weaker run-may-fail arm.
    ["due_date - record.borrow_date > duration('24h')", ["due_date - borrow_date > duration('24h')"],
      { ...CONDITION, bareNamesUnproven: true }],
  ];

  const MIXED_ROWS = MIXED.map(([mixed, consistent, hint]) => ({
    mixed, consistent, hint: hint ?? CONDITION,
    arm: !hint ? 'run proven' : hint.bareNamesUnproven ? 'bare names unproven' : 'no declared outcome',
  }));
  it.each(MIXED_ROWS)('refuses $mixed ($arm) with the verdict, code and prescription of its consistent spellings', ({ mixed, consistent, hint }) => {
    const got = refusalOf(mixed, hint);
    expect(got.code).toMatch(/^date-text-arithmetic-run-(?:fails|may-fail)$/);
    for (const spelling of consistent) {
      const want = refusalOf(spelling, hint);
      expect(got.code, spelling).toBe(want.code);
      expect(param(got, 'operands'), spelling).toBe(param(want, 'operands'));
      expect(words(got), spelling).toBe(words(want));
      expect(prescription(got.message), spelling).toBe(prescription(want.message));
    }
    // The run faults on the two date texts, for that reason and no other.
    const r = run(mixed);
    expect(r.ok, mixed).toBe(false);
    expect(r.ok ? '' : r.error.message, mixed).toMatch(/no such overload: dyn<string> - dyn<string>/);
  });

  it('the arm: run-fails where the run is proven, run-may-fail where a node can rebind the bare name, and the all-root spelling keeps run-fails', () => {
    const mixed = "due_date - record.borrow_date > duration('24h')";
    expect(refusalOf(mixed).code).toBe('date-text-arithmetic-run-fails');
    const unproven: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
    expect(refusalOf(mixed, unproven).code).toBe('date-text-arithmetic-run-may-fail');
    expect(refusalOf("record.due_date - record.borrow_date > duration('24h')", unproven).code).toBe('date-text-arithmetic-run-fails');
  });

  // [index spelling, its member spelling]
  const INDEX: ReadonlyArray<readonly [string, string]> = [
    ["timestamp(record['borrow_date']) < now()", 'timestamp(record.borrow_date) < now()'],
    ["record['due_date'] - record['borrow_date'] > duration('24h')", "record.due_date - record.borrow_date > duration('24h')"],
    ["isoDate(record['picked_up_at']) == '2026-11-16'", "isoDate(record.picked_up_at) == '2026-11-16'"],
    ["record['due_date'] - record.borrow_date > duration('24h')", "record.due_date - record.borrow_date > duration('24h')"],
    ["due_date - record['borrow_date'] > duration('24h')", "due_date - record.borrow_date > duration('24h')"],
    ['timestamp(previous["borrow_date"]) < now()', 'timestamp(previous.borrow_date) < now()'],
  ];

  it.each(INDEX)('refuses the index read %s as its member spelling is refused', (index, member) => {
    const got = refusalOf(index);
    const want = refusalOf(member);
    expect(got.code).toBe(want.code);
    expect(param(got, 'reference')).toBe(param(want, 'reference'));
    if (got.code.startsWith('date-text-arithmetic-')) {
      // Arithmetic names the read by its member spelling: the same verdict, byte for byte.
      expect({ ...got, source: member }).toEqual(want);
    } else {
      // A call is named as written, and its prescribed parse is proven: it checks clean and evaluates.
      expect(words(got).replace(/\[["'](\w+)["']\]/g, '.$1')).toBe(words(want));
      const fixed = index.replace(/\[\s*'(\w+)'\s*\]/g, '["$1"]').replace(String(param(got, 'call')), String(param(got, 'rewrite')));
      expect(fixed).not.toBe(index);
      expect(check(fixed), fixed).toEqual({ ok: true, errors: [], warnings: [] });
      expect(run(fixed), fixed).toEqual({ ok: true, value: true });
    }
    const r = run(index);
    expect(r.ok, index).toBe(false);
    expect(r.ok ? '' : r.error.message, index).toMatch(/no such overload|no matching overload|ISO 8601/);
  });

  it('the index read takes the date-text verdicts: arithmetic against a number is the date-text refusal', () => {
    const got = refusalOf("record['due_date'] + 1 > 5");
    expect(got.code).toBe('date-text-arithmetic-run-fails');
    expect(param(got, 'reference')).toBe('record.due_date');
    const r = run("record['due_date'] + 1 > 5");
    expect(r.ok ? '' : r.error.message).toMatch(/no such overload/);
    // [#38959] The text/boolean mismatch now reaches the index read as well:
    // pinned in the #38959 `describe` below.
  });

  const NO_OUTCOME: ExprSchemaHint = { ...CONDITION, faultOutcome: undefined };

  it('an index read\'s text mismatch never stands a date-text refusal down to a warning: refused as before, on either arm', () => {
    for (const [source, family] of [
      ["due_date - borrow_date > duration('1h') && record['title'] > 5", 'date-text-arithmetic'],
      ["record['active'] > 5 && isoDate(picked_up_at) == 'x'", 'date-text-call'],
    ] as const) {
      for (const [hint, arm] of [[NO_OUTCOME, 'run-may-fail'], [CONDITION, 'run-fails']] as const) {
        const r = check(source, hint);
        expect(r.ok, `${source} (${arm})`).toBe(false);
        expect(r.errors.map((e) => e.code), `${source} (${arm})`).toEqual([`${family}-${arm}`]);
        expect(r.warnings, `${source} (${arm})`).toEqual([]);
      }
      expect(run(source).ok, source).toBe(false);
    }
  });

  it('CONTROL: an ordering of a date read against a text field through the index spelling stays clean, as before, and evaluates', () => {
    for (const source of [
      "record['due_date'] > record['title']",
      "due_date > record['title']",
      "record['due_date'] > title",
      "record['title'] < record['due_date']",
    ]) {
      for (const hint of [CONDITION, NO_OUTCOME]) expect(check(source, hint), source).toEqual({ ok: true, errors: [], warnings: [] });
      expect(run(source), source).toMatchObject({ ok: true });
    }
  });

  it('CONTROL: an index read the runtime answers stays clean and evaluates', () => {
    for (const source of [
      "timestamp(record['picked_up_at']) < now()",
      "record['title'] == 'Dune'",
      "date(record['borrow_date']) < now()",
      "daysBetween(record['borrow_date'], due_date) > 3",
      "record['due_date'] > previous['due_date']",
    ]) {
      expect(check(source), source).toEqual({ ok: true, errors: [], warnings: [] });
      expect(run(source), source).toEqual({ ok: true, value: true });
    }
  });

  // [source, hint, what the run binds beyond the row]: an operand that is genuinely
  // unproven stays `dyn` and passes, as everywhere else in the package.
  const D = (iso: string) => new Date(iso);
  const RUNS_TODAY: ReadonlyArray<readonly [string, ExprSchemaHint, Record<string, unknown>]> = [
    ["cutoff - record.due_date > duration('24h')", { ...CONDITION, flowVariables: ['cutoff'] }, { cutoff: D('2026-12-25T00:00:00Z') }],
    ["cutoff - due_date > duration('24h')", { ...CONDITION, flowVariables: ['cutoff'] }, { cutoff: D('2026-12-25T00:00:00Z') }],
    ["vars.cutoff - record.due_date > duration('24h')", CONDITION, { vars: { cutoff: D('2026-12-25T00:00:00Z') } }],
    ["record.picked_up_at - started > duration('1h')", { ...CONDITION, flowVariables: ['started'] }, { started: D('2026-11-16T00:00:00Z') }],
    ["get_policy.effective_at - record.due_date > duration('24h')", { ...CONDITION, flowVariables: ['get_policy'] },
      { get_policy: { effective_at: D('2026-12-25T00:00:00Z') } }],
    // A flow variable shadowing the bare name holds an instant, not the field.
    ["due_date - record.borrow_date > duration('24h')", { ...CONDITION, flowVariables: ['due_date'] }, { due_date: D('2026-12-25T00:00:00Z') }],
    // Concatenation of a date's text: the runtime answers string + string.
    ["record.due_date + suffix == '2026-11-30Z'", { ...CONDITION, flowVariables: ['suffix'] }, { suffix: 'Z' }],
    ["prefix + record.due_date == 'due 2026-11-30'", { ...CONDITION, flowVariables: ['prefix'] }, { prefix: 'due ' }],
    ["due_date + status == '2026-11-30open'", CONDITION, {}],
    ["record.due_date + record.status == '2026-11-30open'", CONDITION, {}],
  ];

  it.each(RUNS_TODAY)('CONTROL: %s runs today and still passes', (source, hint, extra) => {
    expect(check(source, hint), source).toEqual({ ok: true, errors: [], warnings: [] });
    expect(run(source, extra), source).toEqual({ ok: true, value: true });
  });
});

// [#38959] Three flow-condition verdicts that disagreed with the run:
//  (1) a text/boolean mismatch graded a WARNING (no declared outcome) was asked
//      first and the date-text family never was, so a date-text ERROR in the
//      same source stood down to the warning and the run faulted;
//  (5) the index spelling (`record['title']`) never reached the type-mismatch
//      pass, so `record['title'] > 5` passed and faulted on every run;
//  (2) a macro variable (`.exists(d, …)`) ordered against a text literal was
//      refused as a type mismatch while the run answers it.
// Each run is the engine's scope (`celScope`): bare names, `record` and
// `previous` under `extra`.
describe('flow-condition verdicts agree with the run: severity, the index spelling, macro variables (#38959)', () => {
  const fieldTypes = {
    title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime', status: 'select', active: 'boolean',
  };
  const CONDITION: ExprSchemaHint = { fields: Object.keys(fieldTypes), fieldTypes, faultOutcome: 'run-fails' };
  const NO_OUTCOME: ExprSchemaHint = { fields: Object.keys(fieldTypes), fieldTypes };
  const UNPROVEN: ExprSchemaHint = { ...CONDITION, bareNamesUnproven: true };
  const ROW = {
    title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z',
    status: 'open', active: true,
  };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });
  const check = (source: string, hint: ExprSchemaHint = CONDITION) => validateExpression('predicate', source, hint);
  /** Every code the check answers, errors first, each marked with its grade. */
  const graded = (source: string, hint: ExprSchemaHint = CONDITION) => {
    const r = check(source, hint);
    return [...r.errors.map((e) => `error:${e.code}`), ...r.warnings.map((e) => `warning:${e.code}`)];
  };

  // (1) [source, the date-text code on the no-outcome arm]
  const HIDDEN: ReadonlyArray<readonly [string, string]> = [
    ["due_date - borrow_date > duration('1h') && record.title > 5", 'date-text-arithmetic-run-may-fail'],
    ["due_date - borrow_date > duration('1h') && title > 5", 'date-text-arithmetic-run-may-fail'],
    // The mismatch met FIRST masks the date-text fault behind it in the check.
    ["record.title > 5 && due_date - borrow_date > duration('1h')", 'date-text-arithmetic-run-may-fail'],
    ["record.title > 5 && record.due_date - record.borrow_date > duration('1h')", 'date-text-arithmetic-run-may-fail'],
    ["record.active > 5 && isoDate(picked_up_at) == 'x'", 'date-text-call-run-may-fail'],
  ];

  it.each(HIDDEN)('a text mismatch warning no longer hides the date-text refusal in %s', (source, code) => {
    // No declared outcome: the date-text ERROR wins over the mismatch WARNING.
    expect(graded(source, NO_OUTCOME), source).toEqual([`error:${code}`]);
    // A declared outcome: the mismatch is an error already and keeps its code.
    expect(graded(source, CONDITION), source).toEqual(['error:type-mismatch-run-fails']);
    expect(run(source).ok, source).toBe(false);
  });

  it('CONTROL: a text mismatch with no date-text fault beside it stays the warning it was', () => {
    for (const source of ['record.title > 5', "record.title > 5 && daysBetween(borrow_date, due_date) > 3", 'title > 5 && due_date > borrow_date']) {
      expect(graded(source, NO_OUTCOME), source).toEqual(['warning:type-mismatch-run-may-fail']);
      expect(graded(source, CONDITION), source).toEqual(['error:type-mismatch-run-fails']);
    }
  });

  it('a bare-name mismatch the run may rebind (bareNamesUnproven) stands no date-text refusal down either', () => {
    // A record read faults whatever a node binds: the -run-fails arm; a bare date read takes -run-may-fail.
    expect(graded("record.due_date - record.borrow_date > duration('1h') && title > 5", UNPROVEN)).toEqual(['error:date-text-arithmetic-run-fails']);
    expect(graded("title > 5 && isoDate(record.picked_up_at) == 'x'", UNPROVEN)).toEqual(['error:date-text-call-run-fails']);
    expect(graded("title > 5 && isoDate(picked_up_at) == 'x'", UNPROVEN)).toEqual(['error:date-text-call-run-may-fail']);
    expect(graded('title > 5', UNPROVEN)).toEqual(['warning:type-mismatch-run-may-fail']);
  });

  it('a record-scoped site with no declared outcome takes the date-text refusal over the mismatch warning too', () => {
    const RECORD: ExprSchemaHint = { scope: 'record', fields: Object.keys(fieldTypes), fieldTypes };
    const source = "record.due_date - record.borrow_date > duration('1h') && record.title > 5";
    expect(graded(source, RECORD)).toEqual(['error:date-text-arithmetic']);
    expect(graded("record.title > 5 && isoDate(record.picked_up_at) == 'x'", RECORD)).toEqual(['error:date-text-call']);
    expect(graded('record.title > 5', RECORD)).toEqual(['warning:type-mismatch']);
  });

  // (5) [index spelling, its member spelling]
  const INDEX_MISMATCH: ReadonlyArray<readonly [string, string]> = [
    ["record['title'] > 5", 'record.title > 5'],
    ["record['active'] + 1 > 3", 'record.active + 1 > 3'],
    ["previous['title'] > 5", 'previous.title > 5'],
    ['record["title"] * 2 > 5', 'record.title * 2 > 5'],
    ["record['title'] > record['active']", 'record.title > record.active'],
  ];

  it.each(INDEX_MISMATCH)('%s takes the text/boolean mismatch its member spelling takes, on every arm', (index, member) => {
    for (const hint of [CONDITION, NO_OUTCOME, UNPROVEN]) {
      const [i, m] = [check(index, hint), check(member, hint)];
      expect(graded(index, hint), index).toEqual(graded(member, hint));
      expect(graded(index, hint)[0], index).toMatch(/type-mismatch-run-(?:fails|may-fail)$/);
      // Named by the member spelling, as the date-text verdicts name an index read.
      expect([...i.errors, ...i.warnings].map((e) => e.params), index).toEqual([...m.errors, ...m.warnings].map((e) => e.params));
    }
    expect(run(index).ok, index).toBe(false);
  });

  it('the index read takes the member read\'s verdict whatever that verdict is', () => {
    // An ordering of a date read against a number checks as its member spelling does.
    for (const [index, member] of [["record['due_date'] > 5", 'record.due_date > 5'], ["record['status'] > 5", 'record.status > 5']]) {
      for (const hint of [CONDITION, NO_OUTCOME]) expect(graded(index, hint), index).toEqual(graded(member, hint));
    }
  });

  it('a date-text refusal an index text mismatch masked in the check is refused, on either arm', () => {
    const source = "record['title'] > 5 && record['due_date'] - record['borrow_date'] > duration('1h')";
    expect(graded(source, CONDITION)).toEqual(['error:date-text-arithmetic-run-fails']);
    expect(graded(source, NO_OUTCOME)).toEqual(['error:date-text-arithmetic-run-may-fail']);
    expect(run(source).ok).toBe(false);
  });

  it('a date-text refusal the index spelling took before keeps its code beside an index text mismatch', () => {
    // #35295's codes, unchanged now the mismatch pass reads the index spelling too.
    for (const [source, family] of [
      ["due_date - borrow_date > duration('1h') && record['title'] > 5", 'date-text-arithmetic'],
      ["record['active'] > 5 && isoDate(picked_up_at) == 'x'", 'date-text-call'],
    ] as const) {
      expect(graded(source, CONDITION), source).toEqual([`error:${family}-run-fails`]);
      expect(graded(source, UNPROVEN), source).toEqual([`error:${family}-run-may-fail`]);
      expect(graded(source, NO_OUTCOME), source).toEqual([`error:${family}-run-may-fail`]);
    }
  });

  // (2) Evaluated on every row: the macro variable ranges over date texts.
  const MACRO_RUNS: readonly string[] = [
    "[due_date, record.borrow_date].exists(d, d > '2026-01-01')",
    "[due_date, borrow_date].exists(d, d > '2026-01-01')",
    "[record.due_date].all(d, d < '2027-01-01')",
    "[[due_date]].exists(l, l.exists(d, d > '2026-01-01'))",
    "[due_date].map(d, d > '2026-01-01').exists(b, b)",
  ];

  it.each(MACRO_RUNS)('a macro variable ordered against a text literal is not refused: %s', (source) => {
    for (const hint of [CONDITION, NO_OUTCOME, UNPROVEN]) expect(check(source, hint), source).toEqual({ ok: true, errors: [], warnings: [] });
    expect(run(source), source).toEqual({ ok: true, value: true });
  });

  it('a macro variable takes the verdict its element would take written out', () => {
    // A real mismatch inside a macro is refused, and faults.
    expect(graded('[title].exists(t, t > 5)')).toEqual(['error:type-mismatch-run-fails']);
    expect(run('[title].exists(t, t > 5)').ok).toBe(false);
    // An inner macro rebinding the name reads its own list.
    expect(graded('[due_date].exists(d, [title].exists(d, d > 5))')).toEqual(['error:type-mismatch-run-fails']);
    // A date's text ordered against a text field: the verdict `due_date > title` takes.
    expect(graded('[due_date].exists(d, d > title)')).toEqual(graded('due_date > title'));
    // The inner `map` rebinds `d`: its body reads `[title]`'s element, never the outer date.
    expect(graded('[due_date].exists(d, d > [title].map(d, d)[0])')).toEqual(graded('due_date > title'));
    expect(graded('[due_date].exists(d, d > [title].map(d, d)[0])')).toEqual(['error:date-text-ordering']);
    expect(graded('[due_date].exists(d, d > title)')).toEqual(['error:date-text-ordering']);
  });

  it('an inner macro rebinding the name reads its own list: a date ordered against a date is not refused', () => {
    // The inner `d` is `[record.borrow_date]`'s element, not the outer one: typed
    // through, it is a date's text ordered against a date's text, which the run answers.
    const source = "[due_date].exists(d, d >= [record.borrow_date].filter(d, d > '2026-01-01')[0])";
    for (const hint of [CONDITION, NO_OUTCOME, UNPROVEN]) expect(check(source, hint), source).toEqual({ ok: true, errors: [], warnings: [] });
    expect(run(source)).toEqual({ ok: true, value: true });
  });

  it('over a mismatch warning only the date-text family is taken, never a computed-type verdict', () => {
    // A formula value computing a Duration in both branches: the date-text pass
    // answers `date-duration-value` there, which the masked mismatch could
    // contradict, so the mismatch warning stays the finding.
    const RECORD: ExprSchemaHint = { scope: 'record', fields: Object.keys(fieldTypes), fieldTypes };
    const source = 'record.title > 5 ? today() - record.borrow_date : today() - record.due_date';
    const r = validateExpression('value', source, RECORD);
    expect([...r.errors.map((e) => `error:${e.code}`), ...r.warnings.map((e) => `warning:${e.code}`)]).toEqual(['warning:type-mismatch']);
    // The same Duration with no mismatch beside it is that verdict.
    expect(validateExpression('value', 'today() - record.borrow_date', RECORD).errors.map((e) => e.code)).toEqual(['date-duration-value']);
  });

  it('an index read beside a member read takes the verdict and the name its member spelling takes', () => {
    // `notes` is a second text field the source reads by member, after `title` in the field table.
    const types = { ...fieldTypes, notes: 'text' };
    const arms: readonly ExprSchemaHint[] = [
      { fields: Object.keys(types), fieldTypes: types, faultOutcome: 'run-fails' },
      { fields: Object.keys(types), fieldTypes: types },
      { fields: Object.keys(types), fieldTypes: types, faultOutcome: 'run-fails', bareNamesUnproven: true },
    ];
    for (const [index, member] of [
      ["record['title'] > 5 && record.status == 'open'", "record.title > 5 && record.status == 'open'"],
      ["record['title'] > 5 && record.notes == 'n'", "record.title > 5 && record.notes == 'n'"],
    ]) {
      for (const hint of arms) {
        const [i, m] = [check(index, hint), check(member, hint)];
        expect(graded(index, hint), index).toEqual(graded(member, hint));
        const refOf = (e: ExprValidationError) => (e.params as { reference?: string } | undefined)?.reference;
        expect([...i.errors, ...i.warnings].map(refOf), index).toEqual(['record.title']);
        expect([...m.errors, ...m.warnings].map(refOf), member).toEqual(['record.title']);
      }
      // Record-triggered and unproven alike: an error, as the index read alone takes.
      expect(graded(index, arms[2]), index).toEqual(['error:type-mismatch-run-fails']);
    }
  });

  // [#38959, review S3] The ordering of a date against a text field keeps its
  // verdict (#32595) although the run answers it; under `bareNamesUnproven` a
  // named `record.FIELD` read is what makes that an error (#30025). An index
  // read takes no part in that verdict, so it supplies no name there, and each
  // source keeps the warning grade it had. Item 4 of #38959 was ruled (option
  // A): the verdict stands and is served under its own code,
  // `date-text-ordering`, whose sentence says the run answers it.
  it('an index read does not name a kept date-against-text ordering: the warning stays under bareNamesUnproven', () => {
    const types = { ...fieldTypes, notes: 'text' };
    const unproven: ExprSchemaHint = { fields: Object.keys(types), fieldTypes: types, faultOutcome: 'run-fails', bareNamesUnproven: true };
    const row = { ...ROW, notes: 'n' };
    for (const source of [
      "record.due_date > record['title']",
      "record['due_date'] > record['title'] && record.status == 'open'",
      "record.due_date > title && record['notes'] == 'n'",
    ]) {
      expect(graded(source, unproven), source).toEqual(['warning:date-text-ordering']);
      // The run answers it: a date's text ordered against a text.
      expect(celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...row, record: row, previous: row } }).ok, source).toBe(true);
    }
    // CONTROL: the member spelling names the text read and keeps its standing error.
    expect(graded('record.due_date > record.title', unproven)).toEqual(['error:date-text-ordering']);
  });

  // [#38959, review M1] A flow value envelope's date-text check stands down
  // where the mismatch check finds a mismatch; it asks that check with the
  // macro typing it had before, so typing a macro variable as its element (a
  // condition's widening) refuses no value that registered before. The
  // envelope shape itself (a macro over a date read beside a date-text fault)
  // is carried by #39107.
  it('a flow value envelope keeps its verdict: a macro over a date read beside a date-text fault is not newly refused', () => {
    const ENVELOPE: ExprSchemaHint = { fieldTypes, flowValueEnvelope: true };
    const envelope = (source: string) => validateExpression('value', { dialect: 'cel', source }, ENVELOPE);
    for (const source of [
      "[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'",
      "[record.due_date].exists(d, d > '2026-01-01') && record.due_date - record.borrow_date > duration('1h')",
    ]) {
      expect(envelope(source), source).toEqual({ ok: true, errors: [], warnings: [] });
    }
    // CONTROL: the date-text fault alone is refused in the envelope, as before.
    expect(envelope('isoDate(record.picked_up_at)').errors.map((e) => e.code)).toEqual(['date-text-call-value-run-may-fail']);
    // CONTROL: the macro alone is no longer refused as a flow condition (the widening).
    expect(check("[record.due_date].exists(d, d > '2026-01-01')")).toEqual({ ok: true, errors: [], warnings: [] });
  });
});

// [#39107] A flow value envelope at the WRITE door (`flowValueEnvelopeWriteDoor`:
// `objectstack validate`, the publish gate) asks the stand-down question with a
// macro variable typed as its element, so a macro over a date read no longer
// switches the date-text check off. At the load (`registerFlow`, the key unset)
// the answer is the one it gave before: a stored flow keeps loading (ruling
// 7340768551, option B). Each value faults on every row where the macro
// answers true.
describe('a flow value envelope at the write door: a macro over a date read no longer hides a date-text fault (#39107)', () => {
  const fieldTypes = { title: 'text', borrow_date: 'date', due_date: 'date', picked_up_at: 'datetime' };
  const ROW = { title: 'Dune', borrow_date: '2026-11-16', due_date: '2026-11-30', picked_up_at: '2026-11-16T09:30:00.000Z' };
  const LOAD: ExprSchemaHint = { fieldTypes, flowValueEnvelope: true };
  const WRITE: ExprSchemaHint = { ...LOAD, flowValueEnvelopeWriteDoor: true };
  const codes = (source: string, hint: ExprSchemaHint) =>
    validateExpression('value', { dialect: 'cel', source }, hint).errors.map((e) => e.code);
  const MEASURED = [
    ["[record.due_date].exists(d, d > '2026-01-01') ? isoDate(record.picked_up_at) : 'x'", 'date-text-call-value-run-may-fail'],
    ["[record.due_date].exists(d, d > '2026-01-01') && record.due_date - record.borrow_date > duration('1h')", 'date-text-arithmetic-value-run-may-fail'],
  ] as const;

  it.each(MEASURED)('refuses %s at the write door as %s, and the run faults on it', (source, code) => {
    expect(codes(source, WRITE)).toEqual([code]);
    // The macro answers true on the row, and the value it guards faults there.
    expect(celEngine.evaluate({ dialect: 'cel', source }, { record: ROW }).ok, source).toBe(false);
  });

  it.each(MEASURED)('keeps the load verdict on %s: a stored flow with it loads', (source) => {
    expect(codes(source, LOAD)).toEqual([]);
  });

  it('CONTROL: the macro alone and the taught date() parse stay clean at the write door', () => {
    for (const source of [
      "[record.due_date].exists(d, d > '2026-01-01') ? 'late' : 'x'",
      "[record.due_date].exists(d, d > '2026-01-01') ? isoDate(date(record.picked_up_at)) : 'x'",
    ]) {
      expect(codes(source, WRITE), source).toEqual([]);
      expect(celEngine.evaluate({ dialect: 'cel', source }, { record: ROW }).ok, source).toBe(true);
    }
  });

  it('CONTROL: the write door refuses everything the load refuses, and a real mismatch still stands both down', () => {
    for (const source of ['isoDate(record.picked_up_at)', "record.due_date - record.borrow_date > duration('1h')"]) {
      expect(codes(source, WRITE), source).toEqual(codes(source, LOAD));
      expect(codes(source, LOAD), source).toHaveLength(1);
    }
    // A text field ordered against a number is the type-mismatch family's, which the envelope does not serve.
    const mismatched = "[record.title].exists(t, t > 5) ? isoDate(record.picked_up_at) : 'x'";
    expect(codes(mismatched, WRITE)).toEqual([]);
    expect(codes(mismatched, LOAD)).toEqual([]);
  });
});

/**
 * [#38959 item 4, ruling option A] A date field ordered against a text
 * counterpart no declared text names keeps its verdict (#32595) at the grade
 * every site gave it, under its own code, `date-text-ordering`: the run holds
 * the date field as its text and answers the comparison as a text comparison,
 * so the sentence says that, never the `type-mismatch*` sentence that the
 * expression faults. A real type mismatch keeps its code.
 */
describe('a date ordered against a text field is served under its own code, with a true sentence (#38959 item 4)', () => {
  const fieldTypes = { title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime' };
  const fields = Object.keys(fieldTypes);
  const ROW = { title: 'Dune', notes: 'n', due_date: '2026-11-30', borrow_date: '2026-11-16', picked_up_at: '2026-11-16T09:30:00.000Z' };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });
  /** Every site the verdict is given at, with the grade the `type-mismatch*` code there carried for it. */
  const SITES: ReadonlyArray<readonly [string, ExprSchemaHint, 'error' | 'warning']> = [
    ['a formula field', { scope: 'record', fields, fieldTypes }, 'warning'],
    ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }, 'error'],
    ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }, 'error'],
    ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }, 'error'],
    ['a sweep of the object', { fields, fieldTypes, faultOutcome: 'run-fails', timeRelativeSweep: true }, 'error'],
    ['a flow with no declared outcome', { fields, fieldTypes }, 'warning'],
    ['a flow whose bare names are unproven', { fields, fieldTypes, faultOutcome: 'run-fails', bareNamesUnproven: true }, 'error'],
  ];
  /** Every code the check answers, errors first, each marked with its grade. */
  const graded = (source: string, hint: ExprSchemaHint) => {
    const r = validateExpression('predicate', source, hint);
    return [...r.errors.map((e) => `error:${e.code}`), ...r.warnings.map((e) => `warning:${e.code}`)];
  };
  const only = (source: string, hint: ExprSchemaHint): ExprValidationError => {
    const r = validateExpression('predicate', source, hint);
    const all = [...r.errors, ...r.warnings];
    expect(all, source).toHaveLength(1);
    return all[0];
  };

  for (const [source, reversed] of [
    ['record.due_date > record.title', 'record.title < record.due_date'],
    ['record.picked_up_at >= record.title', 'record.title <= record.picked_up_at'],
  ] as const) {
    it.each(SITES)(`\`${source}\` and \`${reversed}\` at %s: date-text-ordering, at the grade the site gave it`, (_site, hint, grade) => {
      for (const s of [source, reversed]) expect(graded(s, hint), s).toEqual([`${grade}:date-text-ordering`]);
    });

    it(`\`${source}\` and \`${reversed}\`: the sentence says what the run does, and the run does it`, () => {
      for (const s of [source, reversed]) {
        const e = only(s, SITES[3][1]);
        expect(e.code).toBe('date-text-ordering');
        expect(e.params).toMatchObject({ reference: 'record.title' });
        expect(e.message).toMatch(/^date ordered against text `[^`]+` — `[<>]=?` orders a date field against `record\.title`, which holds text\. /);
        expect(e.message).toContain('so this comparison evaluates as a text comparison and does not fault');
        expect(e.message).not.toMatch(/the expression faults|fails the run|evaluates to null/);
        // The run answers it: it does not fault.
        expect(run(s), s).toEqual({ ok: true, value: expect.any(Boolean) });
      }
    });
  }

  it('the text comparison is the answer: a date text sorts against the text by spelling', () => {
    // '2026-11-30' > 'Dune' is false by character ('2' sorts before 'D'), whatever the dates.
    expect(run('record.due_date > record.title')).toEqual({ ok: true, value: false });
    expect(run('record.title < record.due_date')).toEqual({ ok: true, value: false });
    // Only where the text happens to spell a date does that text order agree with the date order.
    expect(run("record.due_date > record.notes")).toEqual({ ok: true, value: false });
    expect(celEngine.evaluate({ dialect: 'cel', source: 'record.due_date > record.notes' }, { extra: { record: { ...ROW, notes: '2026-11-01' } } }))
      .toEqual({ ok: true, value: true });
    // Both prescriptions check clean at every site and evaluate: the parse compares dates, `string(…)` the texts.
    for (const [, hint] of SITES) {
      expect(validateExpression('predicate', 'record.due_date > date(record.title)', hint)).toEqual({ ok: true, errors: [], warnings: [] });
      expect(validateExpression('predicate', 'string(record.due_date) > record.title', hint)).toEqual({ ok: true, errors: [], warnings: [] });
    }
    expect(run('record.due_date > date(record.title)')).toEqual({ ok: true, value: false });
    expect(celEngine.evaluate({ dialect: 'cel', source: 'record.due_date > date(record.notes)' }, { extra: { record: { ...ROW, notes: '2026-11-01' } } }))
      .toEqual({ ok: true, value: true });
    expect(run('string(record.due_date) > record.title')).toEqual({ ok: true, value: false });
  });

  it.each(SITES)('CONTROL at %s: a real type mismatch keeps its type-mismatch code, and faults', (_site, hint) => {
    for (const source of ['record.title > 5', 'record.title < today()']) {
      const [got] = graded(source, hint);
      expect(got, source).toMatch(/^(?:error|warning):type-mismatch(?:-|$)/);
      expect(run(source).ok, source).toBe(false);
    }
  });

  it.each(SITES)('at %s the params and sentence are the ordering\'s own in a mixed source (L2 S1)', (_site, hint, grade) => {
    // The Timestamp typing faults first on the concatenation (`+`); the ordering is the `<`.
    const concat = "'Due: ' + record.due_date == 'x' && record.due_date < record.title";
    expect(graded(concat, hint), concat).toEqual([`${grade}:date-text-ordering`]);
    const a = only(concat, hint);
    expect(a.params).toEqual({ operands: 'google.protobuf.Timestamp < string', operator: '<', reference: 'record.title' });
    expect(a.message).toMatch(/^date ordered against text `google\.protobuf\.Timestamp < string` — `<` orders a date field against `record\.title`, /);
    expect(a.message).toContain('`date(record.title)`');
    // A text field read elsewhere is not the counterpart: `isoDate(today())` is.
    const computed = "record.title == 'a' && record.due_date > isoDate(today())";
    expect(graded(computed, hint), computed).toEqual([`${grade}:date-text-ordering`]);
    const b = only(computed, hint);
    expect(b.params).toEqual({ operands: 'google.protobuf.Timestamp > string', operator: '>' });
    expect(b.message).toContain('`>` orders a date field against a text value.');
    expect(b.message).not.toContain('record.title');
    for (const s of [concat, computed]) expect(run(s), s).toEqual({ ok: true, value: expect.any(Boolean) });
  });

  it.each(SITES)('at %s a date-text fault in the same source is the finding, never the ordering sentence', (_site, hint) => {
    const source = "record.due_date > record.title && record.due_date - record.borrow_date > duration('1h')";
    const [got] = graded(source, hint);
    expect(got, source).toMatch(/^error:date-text-arithmetic(?:-|$)/);
    // The subtraction faults wherever the ordering holds.
    expect(celEngine.evaluate({ dialect: 'cel', source }, { extra: { record: { ...ROW, title: '0' } } }).ok).toBe(false);
  });
});

/**
 * [#38959 remainder (a)] An equality between two different types
 * (`record.due_date == record.title`, `record.title == 5`) was the Timestamp
 * typing's first fault, and the check stopped there, so a date ordered against
 * a text field after it was never reached: `record.due_date == record.title &&
 * record.due_date < record.notes` validated clean at every site while
 * `record.due_date < record.notes` alone is refused. The check now reaches past
 * the equality, and the ordering is judged exactly as it is without it.
 */
describe('an equality ahead of a date ordered against text no longer masks it (#38959 remainder (a))', () => {
  const fieldTypes = { title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime' };
  const fields = Object.keys(fieldTypes);
  const ROW = { title: 'Dune', notes: 'n', due_date: '2026-11-30', borrow_date: '2026-11-16', picked_up_at: '2026-11-16T09:30:00.000Z' };
  const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });
  const SITES: ReadonlyArray<readonly [string, ExprSchemaHint]> = [
    ['a formula field', { scope: 'record', fields, fieldTypes }],
    ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }],
    ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }],
    ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }],
    ['a sweep of the object', { fields, fieldTypes, faultOutcome: 'run-fails', timeRelativeSweep: true }],
    ['a flow with no declared outcome', { fields, fieldTypes }],
    ['a flow whose bare names are unproven', { fields, fieldTypes, faultOutcome: 'run-fails', bareNamesUnproven: true }],
  ];
  /** Every finding, graded, with its code, params and sentence. */
  const findings = (source: string, hint: ExprSchemaHint) => {
    const r = validateExpression('predicate', source, hint);
    const strip = (e: ExprValidationError) => ({ code: e.code, params: e.params, message: e.message.split(' — source:')[0] });
    return { errors: r.errors.map(strip), warnings: r.warnings.map(strip) };
  };
  /** [masked source, the ordering alone] — the finding must be the same. */
  const MASKED: ReadonlyArray<readonly [string, string]> = [
    ['record.due_date == record.title && record.due_date < record.notes', 'record.due_date < record.notes'],
    ['record.due_date != record.title && record.due_date < record.notes', 'record.due_date < record.notes'],
    ['[record.title].exists(x, record.due_date == x) && record.due_date < record.notes', 'record.due_date < record.notes'],
    ['record.title == 5 && record.due_date < record.notes', 'record.due_date < record.notes'],
    ['due_date == title && due_date < notes', 'due_date < notes'],
    ['record.due_date < record.notes && record.due_date == record.title', 'record.due_date < record.notes'],
  ];

  for (const [masked, alone] of MASKED) {
    it.each(SITES)(`\`${masked}\` at %s: the finding \`${alone}\` alone gets`, (_site, hint) => {
      const expected = findings(alone, hint);
      // The ordering alone is refused or warned at every site, never clean (a
      // bare name at a record-scoped site is refused as a bare reference).
      expect([...expected.errors, ...expected.warnings].map((e) => e.code)).toContain(
        hint.scope === 'record' && !alone.startsWith('record.') ? 'bare-reference' : 'date-text-ordering',
      );
      expect(findings(masked, hint)).toEqual(expected);
    });
  }

  it('every masked source evaluates: the verdict is the #32595 ordering, not a fault', () => {
    for (const [masked] of MASKED) expect(run(masked), masked).toEqual({ ok: true, value: expect.any(Boolean) });
  });

  it.each(SITES)('CONTROL at %s: the ordering alone keeps date-text-ordering, naming `<` and record.notes', (_site, hint) => {
    const all = [...findings('record.due_date < record.notes', hint).errors, ...findings('record.due_date < record.notes', hint).warnings];
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ code: 'date-text-ordering', params: { operator: '<', reference: 'record.notes' } });
  });

  it.each(SITES)('CONTROL at %s: the equality alone, and beside a date()-parsed ordering, stay clean', (_site, hint) => {
    for (const s of [
      'record.due_date == record.title',
      'record.due_date != record.title',
      'record.due_date == record.title && date(record.notes) > record.due_date',
      'record.due_date == record.title && record.due_date < date(record.notes)',
    ]) expect(findings(s, hint), s).toEqual({ errors: [], warnings: [] });
  });

  it.each(SITES)('CONTROL at %s: an equality ahead of a shape the run answers stays clean, as before', (_site, hint) => {
    // Past the equality the #32595 walk could keep only the equality itself;
    // whether an equality is judged is not this change's question.
    for (const s of [
      "record.due_date == record.title && record.due_date < '2026-01-01'",
      "record.due_date != record.title || record.due_date < '2026-01-01'",
      "record.due_date == record.title && 'Due: ' + record.due_date == 'x'",
    ]) {
      expect(findings(s, hint), s).toEqual({ errors: [], warnings: [] });
      expect(run(s), s).toEqual({ ok: true, value: expect.any(Boolean) });
    }
  });

  /**
   * Every other member of the class the check now reaches past an equality
   * for: [masked source, the second part alone, the code the part alone
   * takes, the sites it is pinned at]. The masked source takes exactly the
   * findings the part alone takes.
   */
  const FLOW_SITES = SITES.filter(([, hint]) => hint.scope !== 'record');
  const CLASS: ReadonlyArray<readonly [string, string, RegExp, ReadonlyArray<readonly [string, ExprSchemaHint]>]> = [
    ['record.title == 5 && record.title > 5', 'record.title > 5', /^type-mismatch/, SITES],
    ['record.due_date == record.title && record.due_date + 1 > 3', 'record.due_date + 1 > 3', /^date-arithmetic/, SITES],
    ['due_date == 5 && due_date > 5', 'due_date > 5', /^date-number-ordering/, FLOW_SITES],
    [
      "record.title != 5 && record.due_date - record.borrow_date > duration('1h')",
      "record.due_date - record.borrow_date > duration('1h')",
      /^date-text-arithmetic/,
      SITES,
    ],
    [
      "record.title == 5 && record.due_date - duration('24h') > now()",
      "record.due_date - duration('24h') > now()",
      /^date-text-arithmetic/,
      SITES,
    ],
    [
      "title == 5 && due_date - borrow_date > duration('1h')",
      "due_date - borrow_date > duration('1h')",
      /^date-text-arithmetic/,
      FLOW_SITES,
    ],
  ];

  for (const [masked, alone, code, sites] of CLASS) {
    it.each(sites)(`\`${masked}\` at %s: the findings \`${alone}\` alone gets (${code.source})`, (_site, hint) => {
      const expected = findings(alone, hint);
      expect([...expected.errors, ...expected.warnings].some((e) => code.test(e.code)), JSON.stringify(expected)).toBe(true);
      expect(findings(masked, hint)).toEqual(expected);
    });
  }

  it('the run: the `!=` conjunction reaches the subtraction and fails, the `==` one short-circuits to false', () => {
    expect(run("record.title != 5 && record.due_date - record.borrow_date > duration('1h')").ok).toBe(false);
    expect(run("record.title == 5 && record.due_date - duration('24h') > now()")).toEqual({ ok: true, value: false });
  });

  /**
   * The `value` role (a formula field `expression`): an equality as a
   * ternary's condition masked the Duration a branch computes, so the formula
   * published and read `{}` on every row. [masked source, a branch alone],
   * judged in the record scope and with bare names.
   */
  const VALUE_CLASS: ReadonlyArray<readonly [string, string]> = [
    ['record.title == 5 ? today() - record.due_date : today() - record.borrow_date', 'today() - record.due_date'],
    ["record.title != 5 ? today() - record.due_date : duration('0s')", 'today() - record.due_date'],
    ["record.flag == 'x' ? today() - record.due_date : duration('0s')", 'today() - record.due_date'],
  ];
  const valueFindings = (source: string, hint: ExprSchemaHint) => {
    const r = validateExpression('value', source, hint);
    const strip = (e: ExprValidationError) => ({ code: e.code, params: e.params, message: e.message.split(' — source:')[0] });
    return { errors: r.errors.map(strip), warnings: r.warnings.map(strip) };
  };
  const VALUE_SITES: ReadonlyArray<readonly [string, ExprSchemaHint, (s: string) => string]> = [
    ['a formula field', { scope: 'record', fields: [...fields, 'flag'], fieldTypes: { ...fieldTypes, flag: 'boolean' } }, (s) => s],
    ['a value with bare names', { fields: [...fields, 'flag'], fieldTypes: { ...fieldTypes, flag: 'boolean' } }, (s) => s.replace(/record\./g, '')],
  ];
  for (const [masked, alone] of VALUE_CLASS) {
    it.each(VALUE_SITES)(`\`${masked}\` as %s: the date-duration-value \`${alone}\` alone gets`, (_site, hint, spell) => {
      const expected = valueFindings(spell(alone), hint);
      expect(expected.errors.map((e) => e.code)).toEqual(['date-duration-value']);
      expect(valueFindings(spell(masked), hint)).toEqual(expected);
    });
  }

  it('CONTROL: a formula field whose ternary picks no Duration stays clean behind the equality', () => {
    const hint: ExprSchemaHint = { scope: 'record', fields, fieldTypes };
    for (const s of ['record.title == 5 ? 1 : 2', 'record.title == 5 ? record.due_date : record.notes']) {
      expect(valueFindings(s, hint), s).toEqual({ errors: [], warnings: [] });
    }
  });

  it('CONTROL: a flow value envelope keeps its date-text-arithmetic answer behind an equality', () => {
    // The envelope's date-text check still stops at the equality, as before:
    // the subtraction behind it registers and publishes as it did.
    const source = "record.title == 5 ? record.due_date - record.borrow_date : record.due_date";
    for (const writeDoor of [false, true]) {
      const r = validateExpression('value', source, { fieldTypes, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: writeDoor });
      expect([...r.errors, ...r.warnings].map((e) => e.code), `writeDoor ${writeDoor}`).toEqual([]);
    }
    const alone = validateExpression('value', 'record.due_date - record.borrow_date', { fieldTypes, flowValueEnvelope: true });
    expect([...alone.errors, ...alone.warnings].map((e) => e.code)).toEqual(['date-text-arithmetic-value-run-may-fail']);
  });

  it('CONTROL: a flow value envelope keeps its answer, the equality still ends its stand-down check', () => {
    // An equality ahead of a mismatch the value check does not judge, beside a
    // date-text fault: refused before this change, and still refused, at the
    // load and at the write door.
    const source = "record.title == 5 && record.title > 5 ? isoDate(record.picked_up_at) : 'x'";
    for (const writeDoor of [false, true]) {
      const r = validateExpression('value', source, { fieldTypes, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: writeDoor });
      expect([...r.errors, ...r.warnings].map((e) => e.code), `writeDoor ${writeDoor}`).toEqual(['date-text-call-value-run-may-fail']);
    }
  });
});
