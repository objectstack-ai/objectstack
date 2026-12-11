// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40520] A date ordered against a NUMBER beside a shape the run answers
 * takes, in a flow condition, the finding it takes alone.
 *
 * `record.due_date < '2026-01-01' && record.due_date > 5`: the Timestamp
 * typing faults first on the ordering against the text literal, which the run
 * answers, and the re-check with the date field declared as its text met
 * `DateText > int`. The #32595 walk (`comparesDateTextAgainstUndeclared`,
 * `cel-engine.ts`) kept that ordering as a date ordered against text, so the
 * condition was served `date-text-ordering`, whose sentence says the
 * comparison "does not fault", only a warning at a flow condition with no
 * declared outcome. The run faults on it. The walk no longer counts a number
 * as a text counterpart, and a flow condition takes `date-number-ordering-*`
 * there, as the ordering alone does, with or without a leading equality.
 *
 * [#40542] Record-scoped sites ask for it too, under the arm their date
 * arithmetic takes, so the beside-a-shape form no longer reads the
 * `date-text-ordering` sentence that says the comparison does not fault.
 */
import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint, type ExprValidationError } from './validate';

const fieldTypes = {
  title: 'text', notes: 'text', due_date: 'date', borrow_date: 'date', picked_up_at: 'datetime', done: 'boolean',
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

/**
 * A row on which every prefix below is true, so the conjunction reaches its
 * tail: the date sorts before `'2026-01-01'` and `title` spells it.
 */
const REACH = {
  title: '2025-12-01', notes: 'n', due_date: '2025-12-01', borrow_date: '2025-11-16',
  picked_up_at: '2025-11-16T09:30:00.000Z', done: true,
};
const run = (source: string) =>
  celEngine.evaluate({ dialect: 'cel', source }, { extra: { ...REACH, record: REACH, previous: REACH } });

const strip = (e: ExprValidationError) => ({ code: e.code, params: e.params, message: e.message.split(' — source:')[0] });
const findings = (source: string, hint: ExprSchemaHint) => {
  const r = validateExpression('predicate', source, hint);
  return { errors: r.errors.map(strip), warnings: r.warnings.map(strip) };
};

/** The run-answered shapes written ahead of the ordering, with and without the #40483 leading equality. */
const PREFIXES = [
  "due_date < '2026-01-01' && ",
  "record.due_date < '2026-01-01' && ",
  "due_date == title && due_date < '2026-01-01' && ",
  "record.due_date == record.title && record.due_date < '2026-01-01' && ",
  "'Due: ' + record.due_date == 'Due: 2025-12-01' && ",
  "[record.due_date].exists(d, d < '2026-01-01') && ",
];

/** A date ordered against a number: `>` and `>=`, int and double, date and datetime, each side, each spelling. */
const TAILS = [
  ['record.due_date > 5', '>', 'record.due_date'],
  ['record.due_date >= 5.5', '>=', 'record.due_date'],
  ['record.picked_up_at > 5', '>', 'record.picked_up_at'],
  ['5 < record.due_date', '<', 'record.due_date'],
  ["record['due_date'] > 5", '>', 'record.due_date'],
] as const;

describe('a date ordered against a number beside a run-answered shape (#40520)', () => {
  for (const prefix of PREFIXES) {
    it.each(FLOW_SITES)(`\`${prefix}…\` at %s: each tail takes the date-number finding it takes alone`, (_site, hint) => {
      for (const [tail, operator, reference] of TAILS) {
        const source = prefix + tail;
        const alone = findings(tail, hint);
        expect(alone.warnings, tail).toEqual([]);
        expect(alone.errors, tail).toHaveLength(1);
        expect(alone.errors[0], tail).toMatchObject({
          code: expect.stringMatching(/^date-number-ordering-run-(fails|may-fail)$/),
          params: { operator, reference },
        });
        expect(findings(source, hint), source).toEqual(alone);
        // The run faults on the tail once the conjunction reaches it.
        expect(run(source).ok, source).toBe(false);
      }
    });
  }

  it.each(FLOW_SITES)('the bare spelling at %s takes the finding `due_date > 5` / `picked_up_at > 5` takes alone', (_site, hint) => {
    for (const [source, tail] of [
      ["due_date < '2026-01-01' && due_date > 5", 'due_date > 5'],
      ["due_date == title && due_date < '2026-01-01' && due_date >= 5.5", 'due_date >= 5.5'],
      ["due_date < '2026-01-01' && picked_up_at > 5", 'picked_up_at > 5'],
      ["due_date < '2026-01-01' && [due_date].exists(d, d > 5)", '[due_date].exists(d, d > 5)'],
    ]) {
      const alone = findings(tail, hint);
      expect(alone.errors.map((e) => e.code), tail).toEqual([expect.stringMatching(/^date-number-ordering-/)]);
      expect(findings(source, hint), source).toEqual(alone);
      expect(run(source).ok, source).toBe(false);
    }
  });

  it.each(FLOW_SITES)('a macro variable over the field at %s takes the finding the macro takes alone', (_site, hint) => {
    const tail = '[record.due_date].exists(d, d > 5)';
    const alone = findings(tail, hint);
    expect(alone.errors.map((e) => e.code)).toEqual([expect.stringMatching(/^date-number-ordering-/)]);
    expect(findings(`record.due_date < '2026-01-01' && ${tail}`, hint)).toEqual(alone);
  });

  it.each(FLOW_SITES)('at %s the date-number ordering is an error, never the date-text-ordering sentence', (_site, hint) => {
    const got = findings("record.due_date < '2026-01-01' && record.due_date > 5", hint);
    expect(got.warnings).toEqual([]);
    expect(got.errors.map((e) => e.code)).toEqual([expect.stringMatching(/^date-number-ordering-/)]);
    expect(got.errors[0].message).not.toMatch(/does not fault/);
  });

  it.each(RECORD_SITES)('[#40542] at %s the date-number ordering is an error too, alone and beside the shape', (_site, hint) => {
    // A record-scoped site takes the outcome arm its date arithmetic takes (ruling 7592589433).
    const code = hint.faultOutcome === undefined ? 'date-number-ordering' : `date-number-ordering-${hint.faultOutcome}`;
    for (const source of ['record.due_date > 5', "record.due_date < '2026-01-01' && record.due_date > 5"]) {
      const got = findings(source, hint);
      expect(got.warnings, source).toEqual([]);
      expect(got.errors.map((e) => e.code), source).toEqual([code]);
      expect(got.errors[0].params, source).toEqual(expect.objectContaining({ operator: '>', reference: 'record.due_date' }));
      expect(got.errors[0].message, source).not.toMatch(/does not fault/);
    }
  });

  it.each(SITES)('CONTROL: at %s an ordering against a real text counterpart keeps `date-text-ordering`', (_site, hint) => {
    const record = hint.scope === 'record';
    for (const [source, operator, reference] of [
      ['record.due_date < record.notes', '<', 'record.notes'],
      ["record.due_date < '2026-01-01' && record.due_date < record.notes", '<', 'record.notes'],
      ["record.due_date == record.title && record.due_date < '2026-01-01' && record.picked_up_at >= record.title", '>=', 'record.title'],
      ...(record ? [] : [["due_date == title && due_date < '2026-01-01' && record.due_date < record.notes", '<', 'record.notes']]),
    ] as const) {
      const got = findings(source, hint);
      expect([...got.errors, ...got.warnings], source).toHaveLength(1);
      expect([...got.errors, ...got.warnings][0], source).toMatchObject({ code: 'date-text-ordering', params: { operator, reference } });
    }
  });
});

/**
 * The #40483 L2 nits carried here. N3: its row-1 pin ran a row on which the
 * date comparison is false, so the run never reached the tail and `ok` held
 * vacuously; {@link REACH} reaches it. N4: boolean arithmetic and the row-1
 * siblings at every flow site.
 */
describe('the mixed-spelling flow condition, on a row that reaches the tail (#40483 L2 N3, N4)', () => {
  const PREFIX = "due_date == title && due_date < '2026-01-01' && ";

  it('N3: the prefix is true on the row, so the run reaches the tail and answers it', () => {
    expect(run("due_date == title && due_date < '2026-01-01'")).toEqual({ ok: true, value: true });
    // Row 1, a date ordered against text: the run answers it by the text.
    expect(run(`${PREFIX}record.due_date < record.notes`)).toEqual({ ok: true, value: true });
    expect(run(`${PREFIX}record.due_date > record.notes`)).toEqual({ ok: true, value: false });
  });

  it.each(FLOW_SITES)('N4 at %s: boolean arithmetic takes the finding it takes alone, and the run faults', (_site, hint) => {
    const tail = 'record.done + 1 > 0';
    const alone = findings(tail, hint);
    expect([...alone.errors, ...alone.warnings].map((e) => e.code)).toEqual([expect.stringMatching(/^type-mismatch/)]);
    expect(findings(PREFIX + tail, hint)).toEqual(alone);
    expect(run(PREFIX + tail).ok).toBe(false);
  });

  it.each(FLOW_SITES)('N4 at %s: the row-1 siblings take the finding they take alone, and the run answers them', (_site, hint) => {
    for (const tail of ['record.due_date < upper(record.notes)', "record['due_date'] < record.notes", 'record.picked_up_at >= record.title']) {
      const alone = findings(tail, hint);
      expect([...alone.errors, ...alone.warnings].map((e) => e.code), tail).toEqual(['date-text-ordering']);
      expect(findings(PREFIX + tail, hint), tail).toEqual(alone);
      expect(run(PREFIX + tail), tail).toEqual({ ok: true, value: expect.any(Boolean) });
    }
  });
});
