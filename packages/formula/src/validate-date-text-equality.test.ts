// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38959 remainder (b), ruling 7382070606 option A] A date or datetime field
 * EQUATED (`==` / `!=`) with a text field or a computed text validates
 * wherever it is written, alone or beside any other shape.
 *
 * The #32595 walk (`comparesDateTextAgainstUndeclared`, `cel-engine.ts`) kept
 * `==` and `!=` beside the four orderings. Alone, such an equality was never
 * reached (the Timestamp typing does not report an equality), so it validated
 * clean; beside another shape the Timestamp typing faults on and the run
 * answers (`record.due_date < '2026-01-01'`, a concatenation), the walk kept
 * the equality and served it `date-text-ordering`, whose sentence says the
 * comparison "orders" the date. The run answers an equality (a heterogeneous
 * equality evaluates), so the walk now keeps orderings only, and
 * `date-text-ordering` always names an ordering. The #32595 verdict on
 * orderings is unchanged.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint, type ExprValidationError } from './validate';

const fieldTypes = { title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime' };
const fields = Object.keys(fieldTypes);
/** A served row whose `title` spells the due date, so an equality can answer `true`. */
const ROW = { title: '2026-11-30', notes: 'n', due_date: '2026-11-30', borrow_date: '2026-11-16', picked_up_at: '2026-11-16T09:30:00.000Z' };
const run = (source: string) => celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, record: ROW, previous: ROW } });

/** The seven predicate sites the verdict is given at. */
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

/** Every finding, with its code, params and sentence. */
const findings = (source: string, hint: ExprSchemaHint) => {
  const r = validateExpression('predicate', source, hint);
  const strip = (e: ExprValidationError) => ({ code: e.code, params: e.params, message: e.message.split(' — source:')[0] });
  return { errors: r.errors.map(strip), warnings: r.warnings.map(strip) };
};
const all = (source: string, hint: ExprSchemaHint) => {
  const f = findings(source, hint);
  return [...f.errors, ...f.warnings];
};

describe('a date equated with text validates beside any other shape (#38959 remainder (b))', () => {
  /** Refused `date-text-ordering` with operator `==` / `!=` before this change (measured at all seven sites). */
  const EQUALITIES = [
    "record.due_date < '2026-01-01' && record.due_date == record.title",
    "record.due_date < '2026-01-01' || record.due_date != record.title",
    "record.due_date < '2026-01-01' && record.due_date == 5",
    "record.due_date < '2026-01-01' && [record.title].exists(x, record.due_date == x)",
    "'Due: ' + record.due_date == 'x' && record.due_date == record.title",
    "record.picked_up_at < '2026-01-01' && record.picked_up_at == upper(record.title)",
  ];

  for (const source of EQUALITIES) {
    it.each(SITES)(`\`${source}\` at %s: clean`, (_site, hint) => {
      expect(findings(source, hint)).toEqual({ errors: [], warnings: [] });
    });
  }

  it.each(FLOW_SITES)('the bare spelling at %s: clean', (_site, hint) => {
    for (const s of ["due_date < '2026-01-01' && due_date == title", "due_date < '2026-01-01' || due_date != upper(title)"]) {
      expect(findings(s, hint), s).toEqual({ errors: [], warnings: [] });
    }
  });

  it('every equality source evaluates, and the equality answers by the text', () => {
    for (const s of EQUALITIES) expect(run(s), s).toEqual({ ok: true, value: expect.any(Boolean) });
    expect(run("due_date < '2026-01-01' && due_date == title")).toEqual({ ok: true, value: false });
    // The equality itself: `true` where the text spells the date, `false` elsewhere.
    expect(run('record.due_date == record.title')).toEqual({ ok: true, value: true });
    expect(run('[record.title].exists(x, record.due_date == x)')).toEqual({ ok: true, value: true });
    expect(run('record.due_date != record.notes')).toEqual({ ok: true, value: true });
  });

  it.each(SITES)('at %s an ordering against text in the same source is still refused, naming the ordering', (_site, hint) => {
    for (const [source, alone, operator, reference] of [
      ['record.due_date < record.notes && record.due_date == record.title', 'record.due_date < record.notes', '<', 'record.notes'],
      ["record.due_date < '2026-01-01' && record.due_date == record.title && record.due_date >= record.notes", 'record.due_date >= record.notes', '>=', 'record.notes'],
      ["'Due: ' + record.due_date == 'x' && record.due_date != record.title && record.title > record.picked_up_at", 'record.title > record.picked_up_at', '>', 'record.title'],
    ] as const) {
      const got = all(source, hint);
      expect(got, source).toHaveLength(1);
      expect(got[0], source).toMatchObject({ code: 'date-text-ordering', params: { operator, reference } });
      // The finding the ordering takes alone, at the grade the site gives it.
      expect(findings(source, hint), source).toEqual(findings(alone, hint));
      expect(run(source).ok, source).toBe(true);
    }
  });

  it.each(SITES)('at %s the first kept ordering is the one reported (nit N4)', (_site, hint) => {
    const first = all('record.due_date < record.notes && record.due_date > record.title', hint);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ code: 'date-text-ordering', params: { operator: '<', reference: 'record.notes' } });
    const swapped = all('record.due_date > record.title && record.due_date < record.notes', hint);
    expect(swapped).toHaveLength(1);
    expect(swapped[0]).toMatchObject({ code: 'date-text-ordering', params: { operator: '>', reference: 'record.title' } });
  });

  it.each(FLOW_SITES)(
    'at %s the mixed-spelling condition takes the finding `record.title > 5` takes alone (L2 N1 on PR #40407)',
    (_site, hint) => {
      const source = "due_date == title && due_date < '2026-01-01' && record.title > 5";
      const expected = findings('record.title > 5', hint);
      expect([...expected.errors, ...expected.warnings].map((e) => e.code)).toEqual([expect.stringMatching(/^type-mismatch/)]);
      expect(findings(source, hint)).toEqual(expected);
      // With the equality last it was served `date-text-ordering` naming `==`; it takes the same finding now.
      expect(findings("due_date < '2026-01-01' && record.title > 5 && due_date == title", hint)).toEqual(expected);
      // The run: `record.title > 5` faults wherever the conjunction reaches it.
      expect(celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...ROW, due_date: '2025-12-01', title: '2025-12-01', record: ROW } }).ok).toBe(false);
    },
  );

  /**
   * L2 S1 on PR #40483: a bare equality written first in a mixed-spelling flow
   * condition no longer ends the check, so the record-root pass judges the
   * tail as it judges it alone. The prefix is clean on its own.
   */
  const PREFIX = "due_date == title && due_date < '2026-01-01' && ";

  it.each(
    FLOW_SITES.map(([site, hint], i) => [site, hint, (['error', 'error', 'warning', 'error'] as const)[i]] as const),
  )('at %s row 1 (a record-root date ordered against a text field) takes the finding the tail takes alone (L2 S1)', (_site, hint, grade) => {
    const tail = 'record.due_date < record.notes';
    const got = findings(PREFIX + tail, hint);
    expect(got).toEqual(findings(tail, hint));
    const graded = grade === 'error' ? got.errors : got.warnings;
    expect([...got.errors, ...got.warnings]).toHaveLength(1);
    expect(graded).toHaveLength(1);
    expect(graded[0]).toMatchObject({ code: 'date-text-ordering', params: { operator: '<', reference: 'record.notes' } });
    // The run answers it: the ordering compares the text.
    expect(run(PREFIX + tail).ok).toBe(true);
  });

  it.each(FLOW_SITES)('at %s row 3 (text arithmetic, a boolean ordered against a number) takes the finding the tail takes alone (L2 S1)', (_site, hint) => {
    const withBool: ExprSchemaHint = { ...hint, fields: [...fields, 'done'], fieldTypes: { ...fieldTypes, done: 'boolean' } };
    for (const tail of ['record.title - 5 > 0', 'record.done > 5']) {
      const alone = findings(tail, withBool);
      expect([...alone.errors, ...alone.warnings].map((e) => e.code), tail).toEqual([expect.stringMatching(/^type-mismatch/)]);
      expect(findings(PREFIX + tail, withBool), tail).toEqual(alone);
      // The run faults on the tail once the conjunction reaches it.
      const reach = { ...ROW, due_date: '2025-12-01', title: '2025-12-01', done: true };
      const out = celEngine.evaluate({ dialect: 'cel', source: PREFIX + tail }, { extra: { ...reach, record: reach } });
      expect(out.ok, tail).toBe(false);
    }
  });

  it('CONTROL: a flow value envelope keeps its stand-down answer, unchanged by this change', () => {
    // The envelope stands down where its earlier typing finds a mismatch; an
    // equality kept there still counts as one, so a value that registers and
    // publishes today keeps doing so (no refusal is added anywhere).
    const masked = "record.due_date < '2026-01-01' && record.due_date == record.title ? isoDate(record.picked_up_at) : 'x'";
    const plain = "record.due_date < '2026-01-01' ? isoDate(record.picked_up_at) : 'x'";
    for (const writeDoor of [false, true]) {
      const hint: ExprSchemaHint = { fieldTypes, flowValueEnvelope: true, flowValueEnvelopeWriteDoor: writeDoor };
      const codes = (s: string) => {
        const r = validateExpression('value', s, hint);
        return [...r.errors, ...r.warnings].map((e) => e.code);
      };
      expect(codes(masked), `writeDoor ${writeDoor}`).toEqual([]);
      expect(codes(plain), `writeDoor ${writeDoor}`).toEqual(['date-text-call-value-run-may-fail']);
    }
  });
});
