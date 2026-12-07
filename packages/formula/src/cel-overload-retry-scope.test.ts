// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7098 — the ADR-0032 §1c retry rewrites the operands that PROVABLY faulted,
 * and nothing else.
 *
 * The companion to `cel-overload-retry-trigger.test.ts`, which pins *when* the
 * retry arms (#6679). This file pins what it is allowed to REWRITE once armed.
 *
 * Before the fix, `hydrateOverloadStrings` rewrote the entire scope on the
 * strength of a docblock claim that it "can never change a comparison that
 * already evaluated cleanly". The retry knows only that the WHOLE expression
 * faulted, so that claim was false: every other comparison in the expression was
 * re-interpreted against the hydrated values, and the result was a silently
 * wrong answer — `{ ok: true }`, no fault, no log line.
 *
 * Each case below states the answer evaluation 1 gives for the sub-expression
 * that must survive, so a future reader can see what "already evaluated cleanly"
 * means for that row.
 */

import { describe, expect, it } from 'vitest';
import { celEngine } from './cel-engine';
import { validateExpression, type ExprSchemaHint } from './validate';
import type { Expression } from '@objectstack/spec';

const cel = (source: string): Expression => ({ dialect: 'cel', source });

describe('§1c retry — scope of the rewrite (#7098)', () => {
  describe("the filer's two reproductions", () => {
    // `record.s == "5.0"` is string == string: it type-checks and answers TRUE
    // in evaluation 1. Only `record.n >= 4` faults. Scope-wide hydration made
    // `record.s` the number 5, and `5 == "5.0"` is false across types.
    it('keeps a deliberate string equality beside a faulting numeric compare (&&)', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 && record.s == "5.0"'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('keeps it in the ternary form too — the fault is in the condition', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 ? record.s == "5.0" : false'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });
  });

  describe('the same hazard in the other shapes that reach it', () => {
    it('keeps a string membership test (`in` against a string list)', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 && record.s in ["5.0", "x"]'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('keeps a date-string equality (the ISO half of §1c)', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 && record.d == "2026-06-20"'), {
        record: { n: '7', d: '2026-06-20' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('keeps != as well as ==', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 && record.s != "5.0"'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: false });
    });

    it('keeps the SAME field readable as a string in one conjunct and a number in another', () => {
      // Per operand POSITION, not per field: scope-level narrowing would still
      // have had to trade one of these two answers away.
      const r = celEngine.evaluate(cel('record.n >= 4 && record.n == "7"'), {
        record: { n: '7' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('does not retype a numeric string the expression RETURNS', () => {
      // Not a boolean at all — a `Field.formula` of type text. Scope-wide
      // hydration returned the number 5, so the stored value became "5".
      const r = celEngine.evaluate(cel('record.n >= 4 ? record.s : "none"'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: '5.0' });
    });

    it('leaves a string concatenation alone (`+` is coercible, the counterpart is not)', () => {
      const r = celEngine.evaluate(cel('record.n >= 4 && record.s + "!" == "5.0!"'), {
        record: { n: '7', s: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });
  });

  describe('the §1c rescue itself still works (no coverage lost)', () => {
    it('rescues the numeric-literal compare (#1534)', () => {
      expect(celEngine.evaluate(cel('record.rating >= 4'), { record: { rating: '5.0' } }))
        .toEqual({ ok: true, value: true });
    });

    it('rescues the temporal compare (#1530)', () => {
      const r = celEngine.evaluate(cel('record.end_date <= daysFromNow(60)'), {
        now: new Date('2026-06-01T00:00:00Z'),
        record: { end_date: '2026-06-20' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('rescues arithmetic against an int literal', () => {
      expect(celEngine.evaluate(cel('record.amount / 100'), { record: { amount: '250000.00' } }))
        .toEqual({ ok: true, value: 2500 });
    });

    it('rescues a field compared against another field that IS a number', () => {
      // The counterpart is read off the scope, not off the static type — every
      // field is `dyn` under `unlistedVariablesAreDyn`.
      expect(celEngine.evaluate(cel('record.rating >= record.threshold'), {
        record: { rating: '5.0', threshold: 4 },
      })).toEqual({ ok: true, value: true });
    });

    it('rescues the operand on the LEFT of the literal too', () => {
      expect(celEngine.evaluate(cel('100000 < record.amount'), { record: { amount: '250000.00' } }))
        .toEqual({ ok: true, value: true });
    });

    it('still answers false when the rescued compare is simply unmet', () => {
      expect(celEngine.evaluate(cel('record.rating >= 4'), { record: { rating: '2.5' } }))
        .toEqual({ ok: true, value: false });
    });
  });

  describe('the operators that ANSWER instead of faulting are never rewritten', () => {
    // Measured on cel-js 8.0.0: `==`, `!=` and `in` are defined ACROSS types, so
    // they always had an answer and the retry has no licence to revise it. Each
    // row below states that answer, and it is the same whether or not an
    // unrelated conjunct faults — which is the property that was missing.
    it.each([
      ['record.n == 7', false],
      ['record.n != 7', true],
      ['record.n in [1, 7]', false],
    ] as Array<[string, boolean]>)('%s answers %s on its own', (src, expected) => {
      expect(celEngine.evaluate(cel(src), { record: { n: '7' } }))
        .toEqual({ ok: true, value: expected });
    });

    it.each([
      ['record.n >= 4 && record.n == 7', false],
      ['record.n >= 4 && record.n != 7', true],
      ['record.n >= 4 && record.n in [1, 7]', false],
    ] as Array<[string, boolean]>)('%s still answers %s beside a faulting compare', (src, expected) => {
      expect(celEngine.evaluate(cel(src), { record: { n: '7' } }))
        .toEqual({ ok: true, value: expected });
    });
  });

  describe('what stays LOUD', () => {
    it('does not rescue a non-numeric string', () => {
      const r = celEngine.evaluate(cel('record.rating >= 4'), { record: { rating: 'high' } });
      expect(r.ok).toBe(false);
    });

    it('does not rescue a numeric string against a Timestamp (a real mismatch)', () => {
      const r = celEngine.evaluate(cel('record.n <= daysFromNow(60)'), { record: { n: '7' } });
      expect(r.ok).toBe(false);
    });

    it('reports the ORIGINAL fault when no operand provably faulted', () => {
      // The faulting operand is bound by a comprehension, so the walk cannot read
      // its value and declines to guess. Loud beats silently wrong.
      const r = celEngine.evaluate(cel('record.items.exists(i, i.price > 100)'), {
        record: { items: [{ price: '250.00' }] },
      });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.message).toMatch(/no such overload/i);
    });
  });
});

// [#38135] A date field ordered against a call that RETURNS a Timestamp other
// than the four clock functions. The business case: a flow that runs for loans
// due within thirty days (`record.due_date < addDays(today(), 30)`). The field
// reaches the run as its `YYYY-MM-DD` text, and the retry's counterpart test knew
// only `today` / `now` / `daysFromNow` / `daysAgo` / `date` / `datetime`, so the
// comparison faulted on every run while `daysFromNow(30)` evaluated. Every save
// door accepts the condition; the run now evaluates it as the `daysFromNow` one.
describe('§1c retry — a date field ordered against any Timestamp-returning call (#38135)', () => {
  const now = new Date('2026-06-20T08:00:00Z');
  const row = (due: unknown) => ({ now, record: { due, borrowed: '2026-06-01' } });

  it.each([
    ['record.due < addDays(today(), 30)', '2026-07-01', true],
    ['record.due < addDays(today(), 30)', '2026-08-01', false],
    ['addDays(today(), 30) > record.due', '2026-07-01', true],
    ['record.due >= addMonths(today(), 1)', '2026-07-20', true],
    ['record.due <= addDays(record.borrowed, 14)', '2026-06-15', true],
    ['record.due < timestamp("2030-01-01T00:00:00Z")', '2026-07-01', true],
    ['record.due > timestamp("2030-01-01T00:00:00Z")', '2026-07-01', false],
  ] as Array<[string, string, boolean]>)('%s over %s answers %s', (src, due, expected) => {
    expect(celEngine.evaluate(cel(src), row(due))).toEqual({ ok: true, value: expected });
  });

  it('CONTROL: answers exactly what the daysFromNow() spelling of the same bound answers', () => {
    for (const due of ['2026-07-19', '2026-07-20', '2026-07-21']) {
      expect(celEngine.evaluate(cel('record.due < addDays(today(), 30)'), row(due)), due)
        .toEqual(celEngine.evaluate(cel('record.due < daysFromNow(30)'), row(due)));
    }
  });

  it('a datetime field\'s ISO instant meets addDays(now(), N) too', () => {
    expect(celEngine.evaluate(cel('record.at < addDays(now(), 1)'), { now, record: { at: '2026-06-20T09:30:00.000Z' } }))
      .toEqual({ ok: true, value: true });
  });

  it('stays LOUD for text that is no date, against the same counterpart', () => {
    expect(celEngine.evaluate(cel('record.due < addDays(today(), 30)'), row('soon')).ok).toBe(false);
    expect(celEngine.evaluate(cel('record.due < addDays(today(), 30)'), row('7')).ok).toBe(false);
  });
});

/**
 * #39104 — a date field's text meets a Timestamp the AST cannot name.
 *
 * The retry coerced the text only where the counterpart was a call the
 * environment declares a Timestamp, a literal, or a scope path. A ternary, a
 * sum and an index are none of those, so these spellings validated clean and
 * faulted on every row (`no such overload: google.protobuf.Timestamp -
 * dyn<string>`), while `now() - record.picked_up_at` evaluated. The fix lands
 * on the EVALUATOR side: a counterpart the AST cannot read is read off its own
 * value in the scope, so every spelling evaluates and the check, which already
 * types each of them a Timestamp, refuses nothing new.
 */
describe('§1c retry — a date field\'s text against any Timestamp-valued counterpart (#39104)', () => {
  const now = new Date('2026-12-07T12:00:00.000Z');
  const row = { picked_up_at: '2026-12-07T09:00:00.000Z', status: 'open', title: 'printer jam', due: '2026-12-01' };
  const inRecord = { now, record: row };
  /** A flow condition's scope: the record's fields as bare names. */
  const inFlow = { now, record: {}, extra: row };
  const RECORD_HINT: ExprSchemaHint = {
    scope: 'record',
    objectName: 'hd_ticket',
    fields: ['picked_up_at', 'status', 'title', 'due'],
    fieldTypes: { picked_up_at: 'datetime', status: 'text', title: 'text', due: 'date' },
  };
  const FLOW_HINT: ExprSchemaHint = { fields: RECORD_HINT.fields, fieldTypes: RECORD_HINT.fieldTypes };

  // [the spelling, the minutes the Duration holds over `row` at `now`]
  const SPELLINGS: ReadonlyArray<readonly [string, number]> = [
    ['now() - record.picked_up_at', 180],
    ["(record.status == 'open' ? now() : today()) - record.picked_up_at", 180],
    ["(now() + duration('1h')) - record.picked_up_at", 240],
    ['[now()][0] - record.picked_up_at', 180],
  ];

  for (const [spelling, minutes] of SPELLINGS) {
    it(`\`${spelling}\` validates clean and evaluates, the text coerced to its instant`, () => {
      const condition = `${spelling} > duration('1h')`;
      expect(validateExpression('predicate', condition, RECORD_HINT).errors).toEqual([]);
      expect(celEngine.evaluate(cel(condition), inRecord)).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel(`(${spelling}).getMinutes()`), inRecord)).toEqual({ ok: true, value: minutes });
    });
  }

  it('the flow condition spellings (bare names) validate clean and evaluate too', () => {
    for (const [spelling] of SPELLINGS) {
      const condition = `${spelling.replaceAll('record.', '')} > duration('1h')`;
      expect(validateExpression('predicate', condition, FLOW_HINT).errors, condition).toEqual([]);
      expect(celEngine.evaluate(cel(condition), inFlow), condition).toEqual({ ok: true, value: true });
    }
  });

  it('reads the counterpart on either side, and under an ordering as under a subtraction', () => {
    const ternary = "(record.status == 'open' ? now() : today())";
    expect(celEngine.evaluate(cel(`record.picked_up_at - ${ternary} < duration('1h')`), inRecord))
      .toEqual({ ok: true, value: true });
    expect(celEngine.evaluate(cel(`${ternary} > record.picked_up_at`), inRecord)).toEqual({ ok: true, value: true });
    expect(celEngine.evaluate(cel(`record.due < ${ternary}`), inRecord)).toEqual({ ok: true, value: true });
  });

  it('coerces the counterpart\'s own faulted operands first: a date field in the ternary\'s condition', () => {
    expect(celEngine.evaluate(
      cel("(record.due < today() ? now() : today()) - record.picked_up_at > duration('1h')"),
      inRecord,
    )).toEqual({ ok: true, value: true });
  });

  it('the null-guard ternary (`dyn()`) evaluates on the rows its branch is a Timestamp, and faults on the rest', () => {
    const source = "(record.status == 'open' ? now() : null) - record.picked_up_at > duration('1h')";
    expect(celEngine.evaluate(cel(source), inRecord)).toEqual({ ok: true, value: true });
    // `null` minus anything has no answer: the original fault is kept.
    expect(celEngine.evaluate(cel(source), { now, record: { ...row, status: 'closed' } })).toMatchObject({
      ok: false,
      error: { kind: 'runtime' },
    });
  });

  it('stays LOUD where the counterpart is no Timestamp, or the operand no date', () => {
    // A counterpart that evaluates to a number: a date's text never meets it.
    expect(celEngine.evaluate(cel('(1 + 2) - record.picked_up_at'), inRecord).ok).toBe(false);
    // A counterpart that faults by itself.
    expect(celEngine.evaluate(cel("(record.title - 1 == 0 ? now() : today()) - record.picked_up_at"), inRecord).ok)
      .toBe(false);
    // Text that is no date, opposite a Timestamp-valued ternary.
    expect(celEngine.evaluate(cel("(record.status == 'open' ? now() : today()) - record.title"), inRecord).ok)
      .toBe(false);
  });
});
