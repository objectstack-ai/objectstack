// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40705] `timestamp(record.x) > record.amount` takes the date-number finding
 * at every site where #40542 refuses a date ordered against a number.
 *
 * The Timestamp typing declares `record.x` a Timestamp, and `timestamp()` has
 * no Timestamp overload, so the type check stopped at that call before the
 * ordering, and the source validated clean at every site. The run hands
 * `timestamp()` the field's text and faults on the ordering on every row
 * (`no such overload: google.protobuf.Timestamp > dyn<double>`). The literal
 * spelling, `timestamp(record.x) > 5`, was already `invalid-cel`.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint } from './validate';

const fieldTypes = {
  title: 'text', due_date: 'date', start_at: 'datetime', picked_up_at: 'datetime',
  amount: 'number', price: 'currency',
};
const fields = Object.keys(fieldTypes);

const SITES: ReadonlyArray<readonly [string, ExprSchemaHint, string]> = [
  ['a formula field', { scope: 'record', fields, fieldTypes }, 'date-number-ordering'],
  ['a fail-closed rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-closed' }, 'date-number-ordering-fail-closed'],
  ['an advisory rule', { scope: 'record', fields, fieldTypes, faultOutcome: 'fail-open' }, 'date-number-ordering-fail-open'],
  ['a sharing rule condition', { scope: 'record', fields, fieldTypes, filterCompiled: true }, 'date-number-ordering'],
  ['a record-triggered flow', { fields, fieldTypes, faultOutcome: 'run-fails' }, 'date-number-ordering-run-fails'],
  ['a flow with no declared outcome', { fields, fieldTypes }, 'date-number-ordering-run-may-fail'],
];

const ROW = {
  title: 't', due_date: '2025-12-01', start_at: '2025-11-16T08:00:00.000Z', picked_up_at: '2025-11-16T09:30:00.000Z',
  amount: 5, price: 250000,
};
const evaluated = (source: string) =>
  celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

const REFUSED = [
  ['timestamp(record.picked_up_at) > record.amount', '>', 'google.protobuf.Timestamp > double'],
  ['record.amount < timestamp(record.picked_up_at)', '<', 'double < google.protobuf.Timestamp'],
  ['timestamp(record.picked_up_at) >= record.price', '>=', 'google.protobuf.Timestamp >= double'],
  ['timestamp(string(record.picked_up_at)) > record.amount', '>', 'google.protobuf.Timestamp > double'],
] as const;

describe('timestamp(field) ordered against a number field (#40705)', () => {
  it.each(SITES)('at %s it takes the site\'s date-number arm', (_site, hint, code) => {
    for (const [source, operator, operands] of REFUSED) {
      expect(evaluated(source).ok, source).toBe(false);
      const r = validateExpression('predicate', source, hint);
      expect(r.warnings, source).toEqual([]);
      expect(r.errors.map((e) => ({ code: e.code, params: e.params })), source).toEqual([
        { code, params: { operands, operator } },
      ]);
      // No date field is typed where the ordering is found, so the sentence names "a date".
      expect(r.errors[0].message, source).toContain(`orders a date against a number`);
    }
  });

  it('the literal spelling stays `invalid-cel`, as before', () => {
    for (const [, hint] of SITES) {
      const r = validateExpression('predicate', 'timestamp(record.picked_up_at) > 5', hint);
      expect(r.errors.map((e) => e.code)).toEqual(['invalid-cel']);
    }
  });

  it('at a sharing rule the sentence says the condition does not lower to a filter, never what a filter does', () => {
    const r = validateExpression('predicate', 'timestamp(record.picked_up_at) > record.amount', SITES[3][1]);
    expect(r.errors[0].message).toContain('cannot lower this one');
    expect(r.errors[0].message).not.toMatch(/epoch|1970|faults at runtime|evaluates to null/);
  });

  it('a date-only field inside `timestamp()` keeps its date-text-call verdict (the run faults on the parse first)', () => {
    for (const [, hint] of SITES) {
      const r = validateExpression('predicate', 'timestamp(record.due_date) > record.amount', hint);
      expect(r.errors.map((e) => e.code)).toEqual([expect.stringMatching(/^date-text-call/)]);
    }
  });
});

describe('controls (#40705): what the run answers stays clean at every site', () => {
  const CLEAN = [
    'timestamp(record.picked_up_at) > timestamp(record.start_at)',
    "timestamp(record.picked_up_at) > timestamp('2026-01-01T00:00:00Z')",
    'timestamp(record.picked_up_at) == record.amount',
    'timestamp(record.picked_up_at) < now()',
    'record.amount > 5',
  ];
  it.each(SITES)('at %s', (_site, hint) => {
    for (const source of CLEAN) {
      expect(evaluated(source).ok, source).toBe(true);
      const r = validateExpression('predicate', source, hint);
      expect([...r.errors, ...r.warnings], source).toEqual([]);
    }
  });
});

describe('behind a maskable mismatch, timestamp() ordered against a number field answers the ordering as the field read does (#40820 N1)', () => {
  const FORMULA: ExprSchemaHint = { scope: 'record', fields, fieldTypes };
  const SHARING: ExprSchemaHint = { scope: 'record', fields, fieldTypes, filterCompiled: true };
  const FLOW: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes };
  const UNPROVEN: ExprSchemaHint = { scope: 'flattened', fields, fieldTypes, faultOutcome: 'run-fails', bareNamesUnproven: true };
  const codes = (source: string, hint: ExprSchemaHint) => {
    const r = validateExpression('predicate', source, hint);
    return { errors: r.errors.map((e) => e.code), warnings: r.warnings.map((w) => w.code) };
  };
  const CALL = 'record.title > 5 && timestamp(record.picked_up_at) > record.amount';

  it('behind a text field ordered against a number, the call\'s ordering is the error, as the field read\'s is', () => {
    expect(codes(CALL, FORMULA)).toEqual({ errors: ['date-number-ordering'], warnings: [] });
    expect(codes(CALL, SHARING)).toEqual({ errors: ['date-number-ordering'], warnings: [] });
    expect(codes(CALL, FLOW)).toEqual({ errors: ['date-number-ordering-run-may-fail'], warnings: [] });
    expect(evaluated(CALL)).toMatchObject({ ok: false });
  });

  it('at every site, each spelling answers what the field read answers', () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      [CALL, 'record.title > 5 && record.due_date > record.amount'],
      ['record.title > 5 && record.amount < timestamp(record.picked_up_at)', 'record.title > 5 && record.amount < record.due_date'],
    ];
    for (const [, hint] of [...SITES.map(([name, h]) => [name, h] as const), ['unproven bare names', UNPROVEN] as const]) {
      for (const [call, field] of pairs) expect(codes(call, hint), call).toEqual(codes(field, hint));
    }
    for (const hint of [FLOW, UNPROVEN]) {
      expect(codes('title > 5 && timestamp(picked_up_at) > amount', hint)).toEqual(codes('title > 5 && due_date > amount', hint));
      expect(codes('title > 5 && timestamp(record.picked_up_at) > record.amount', hint))
        .toEqual(codes('title > 5 && record.due_date > record.amount', hint));
    }
    expect(codes('title > 5 && timestamp(record.picked_up_at) > record.amount', UNPROVEN))
      .toEqual({ errors: ['date-number-ordering-run-fails'], warnings: [] });
  });

  it('behind a date ordered against a text field, the call\'s ordering is the error at every site, as the field read\'s is', () => {
    const source = 'record.due_date > record.title && timestamp(record.picked_up_at) > record.amount';
    for (const [name, hint, code] of SITES) {
      expect(codes(source, hint), name).toEqual(codes('record.due_date > record.title && record.picked_up_at > record.amount', hint));
      expect(codes(source, hint).errors, name).toEqual([code]);
    }
    expect(codes(source, UNPROVEN)).toEqual({ errors: ['date-number-ordering-run-fails'], warnings: [] });
  });

  it('behind a date ordered against a number, the first ordering answers, as the field read\'s does', () => {
    for (const [name, hint] of SITES) {
      expect(codes('record.due_date > 5 && timestamp(record.picked_up_at) > record.amount', hint), name)
        .toEqual(codes('record.due_date > 5 && record.picked_up_at > record.amount', hint));
    }
  });

  it('CONTROL: a text field ordered against a number beside a sound timestamp ordering keeps its warning', () => {
    expect(codes('record.title > 5 && timestamp(record.picked_up_at) > now()', FORMULA))
      .toEqual({ errors: [], warnings: ['type-mismatch'] });
  });
});
