import { describe, expect, it, vi } from 'vitest';

import { buildEnv, celEngine, parseCelToAst, rewriteTemporalEquality, collectCelRootIdentifiers, firstTypeMismatch, timestampReturningFunctions } from './cel-engine';
import { CEL_STDLIB_FUNCTIONS } from './validate';
import { buildWorkCalendar } from './work-calendar';
import type { Expression } from '@objectstack/spec';

const cel = (source: string): Expression => ({ dialect: 'cel', source });

describe('celEngine', () => {
  it('evaluates simple arithmetic, coercing BigInt to number', () => {
    const r = celEngine.evaluate(cel('1 + 2'), {});
    expect(r).toEqual({ ok: true, value: 3 });
  });

  it('evaluates predicates against record context', () => {
    const r = celEngine.evaluate(cel('record.amount > 1000'), {
      record: { amount: 1500 },
    });
    expect(r).toEqual({ ok: true, value: true });
  });

  it('exposes os.* namespace from EvalContext', () => {
    const r = celEngine.evaluate(cel('"manager" in os.user.positions'), {
      user: { id: 'u1', positions: ['manager'] },
    });
    expect(r).toEqual({ ok: true, value: true });
  });

  it('uses pinned now() for determinism', () => {
    const pinned = new Date('2026-01-15T10:00:00Z');
    const r = celEngine.evaluate(cel('now()'), { now: pinned });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.value as Date).toISOString()).toBe(pinned.toISOString());
  });

  it('today() truncates to UTC start-of-day', () => {
    const pinned = new Date('2026-01-15T10:30:45.123Z');
    const r = celEngine.evaluate(cel('today()'), { now: pinned });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.value as Date).toISOString()).toBe('2026-01-15T00:00:00.000Z');
  });

  it('daysFromNow(n) returns the calendar day n days out, at midnight (ADR-0053 D1)', () => {
    // Calendar-day semantics: the wall-clock time of `now` is dropped, so
    // `record.date == daysFromNow(n)` matches in-memory (the defect-3 fix).
    const pinned = new Date('2026-01-15T10:00:00Z');
    const r = celEngine.evaluate(cel('daysFromNow(30)'), { now: pinned });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.value as Date).toISOString()).toBe('2026-02-14T00:00:00.000Z');
  });

  it('addDays(date, n) shifts an arbitrary date — the "next service date" shape', () => {
    // 下次维保日期 = 上次维保 + 周期天数. Operates on record.date, not now().
    const r = celEngine.evaluate(cel('addDays(record.last_service, record.cycle_days)'), {
      record: { last_service: '2026-06-18T00:00:00Z', cycle_days: 90 },
    });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.value as Date).toISOString()).toBe('2026-09-16T00:00:00.000Z');
  });

  it('addDays accepts a negative offset', () => {
    const r = celEngine.evaluate(cel("addDays(date('2026-03-01'), -1)"), {});
    expect(r.ok && (r.value as Date).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });

  it('addMonths clamps to the target month\'s last day (Jan 31 + 1mo → Feb 28)', () => {
    const r = celEngine.evaluate(cel("addMonths(date('2026-01-31'), 1)"), {});
    expect(r.ok && (r.value as Date).toISOString()).toBe('2026-02-28T00:00:00.000Z');
  });

  it('addMonths handles year roll-over and the common 6-month cycle', () => {
    const r = celEngine.evaluate(cel("addMonths(date('2026-09-30'), 6)"), {});
    expect(r.ok && (r.value as Date).toISOString()).toBe('2027-03-30T00:00:00.000Z');
  });

  it('today()/daysFromNow()/daysAgo() resolve the calendar day in the reference timezone', () => {
    // 2026-01-15T02:00Z is still Jan 14 in America/New_York (UTC-5).
    const pinned = new Date('2026-01-15T02:00:00Z');
    const tz = 'America/New_York';
    const today = celEngine.evaluate(cel('today()'), { now: pinned, timezone: tz });
    expect(today.ok && (today.value as Date).toISOString()).toBe('2026-01-14T00:00:00.000Z');
    const tomorrow = celEngine.evaluate(cel('daysFromNow(1)'), { now: pinned, timezone: tz });
    expect(tomorrow.ok && (tomorrow.value as Date).toISOString()).toBe('2026-01-15T00:00:00.000Z');
    const yesterday = celEngine.evaluate(cel('daysAgo(1)'), { now: pinned, timezone: tz });
    expect(yesterday.ok && (yesterday.value as Date).toISOString()).toBe('2026-01-13T00:00:00.000Z');
    // Default (UTC) sees Jan 15.
    const utc = celEngine.evaluate(cel('today()'), { now: pinned });
    expect(utc.ok && (utc.value as Date).toISOString()).toBe('2026-01-15T00:00:00.000Z');
  });

  // ADR-0053 Phase 2 · Slice 3 acceptance criteria (#1980). The three
  // calendar-day functions resolve the reference-tz calendar day expressed as a
  // UTC-midnight Date (decision D1), DST-safe via `Intl.formatToParts` — never
  // hand-rolled offset math. These lock the issue's criteria verbatim plus the
  // DST-boundary and equality behavior the ADR promises.
  describe('ADR-0053 Phase 2 · Slice 3 acceptance criteria (#1980)', () => {
    const isoOf = (r: ReturnType<typeof celEngine.evaluate>): string | false =>
      r.ok ? (r.value as Date).toISOString() : false;

    it('AC1: today() at 2026-06-16T02:00Z in America/Los_Angeles is the UTC-midnight of 2026-06-15', () => {
      // 02:00Z is 2026-06-15 19:00 PDT (UTC-7) — still June 15 in LA.
      const now = new Date('2026-06-16T02:00:00Z');
      const tz = 'America/Los_Angeles';
      expect(isoOf(celEngine.evaluate(cel('today()'), { now, timezone: tz })))
        .toBe('2026-06-15T00:00:00.000Z');
      expect(isoOf(celEngine.evaluate(cel('daysFromNow(1)'), { now, timezone: tz })))
        .toBe('2026-06-16T00:00:00.000Z');
      expect(isoOf(celEngine.evaluate(cel('daysAgo(1)'), { now, timezone: tz })))
        .toBe('2026-06-14T00:00:00.000Z');
    });

    it('AC3: reference tz unset vs "UTC" is byte-for-byte the pre-Phase-2 behavior', () => {
      const now = new Date('2026-06-16T02:00:00Z');
      const unsetToday = celEngine.evaluate(cel('today()'), { now });
      expect(isoOf(unsetToday)).toBe('2026-06-16T00:00:00.000Z');
      // Explicit 'UTC' is identical to unset for all three functions.
      for (const src of ['today()', 'daysFromNow(5)', 'daysAgo(5)']) {
        expect(celEngine.evaluate(cel(src), { now, timezone: 'UTC' }))
          .toEqual(celEngine.evaluate(cel(src), { now }));
      }
    });

    it('AC2: calendar days are correct across the spring-forward boundary (US DST 2026-03-08)', () => {
      // now = 2026-03-07T04:30Z = 2026-03-06 23:30 EST. daysFromNow(3) crosses
      // the Mar 8 spring-forward — a naive offset add would land on the wrong
      // instant; the Intl-based calendar math does not.
      const now = new Date('2026-03-07T04:30:00Z');
      const tz = 'America/New_York';
      expect(isoOf(celEngine.evaluate(cel('today()'), { now, timezone: tz })))
        .toBe('2026-03-06T00:00:00.000Z');
      expect(isoOf(celEngine.evaluate(cel('daysFromNow(3)'), { now, timezone: tz })))
        .toBe('2026-03-09T00:00:00.000Z');
    });

    it('AC2: calendar days are correct across the fall-back boundary (US DST 2026-11-01)', () => {
      // now = 2026-11-02T04:30Z = 2026-11-01 23:30 EST, just after the fall-back.
      const now = new Date('2026-11-02T04:30:00Z');
      const tz = 'America/New_York';
      expect(isoOf(celEngine.evaluate(cel('today()'), { now, timezone: tz })))
        .toBe('2026-11-01T00:00:00.000Z');
      expect(isoOf(celEngine.evaluate(cel('daysAgo(2)'), { now, timezone: tz })))
        .toBe('2026-10-30T00:00:00.000Z');
    });

    it('AC2: a datetime record field == daysFromNow(n) matches the right day across DST', () => {
      // A `Field.datetime` arrives as a Date instant, so equality is
      // Timestamp==Timestamp — the representation D1 makes today()/daysFromNow()
      // produce (UTC-midnight). This is the case D1's rationale targets.
      const now = new Date('2026-03-07T04:30:00Z'); // Mar 6 in NY
      const tz = 'America/New_York';
      const r = celEngine.evaluate(cel('record.due_at == daysFromNow(3)'), {
        now, timezone: tz, record: { due_at: new Date('2026-03-09T00:00:00Z') },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('AC2: a date-string field matches today()/daysAgo() via the hydration-safe idioms', () => {
      // ADR-0053 Phase 1 (#1968) reads a `Field.date` back as a "YYYY-MM-DD"
      // string. The ordering operators fault → hydrate (the string becomes a
      // Date) and compare cleanly; `date(...)` and `daysBetween(...)` coerce
      // explicitly. All resolve on the reference-tz calendar day.
      const now = new Date('2026-11-02T04:30:00Z'); // Nov 1 in NY
      const ctx = { now, timezone: 'America/New_York', record: { due_date: '2026-11-01' } };
      expect(celEngine.evaluate(cel('record.due_date >= today() && record.due_date <= today()'), ctx))
        .toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('date(record.due_date) == today()'), ctx))
        .toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('daysBetween(today(), record.due_date) == 0'), ctx))
        .toEqual({ ok: true, value: true });
    });

    it('bare `date-string == today()` now matches (the #3183 runtime fix)', () => {
      // Previously the KNOWN GAP: cel-js's `isEqual` hard-codes `string == X` to
      // false, so a bare `Field.date` string never equalled the Timestamp from
      // today(). The engine now rewrites the field operand to `date(record.d)`
      // (AST temporal-comparison rewrite, #3183), so it compares two Timestamps
      // and matches on the reference-tz calendar day.
      const now = new Date('2026-11-02T04:30:00Z'); // Nov 1 in NY
      const ny = { now, timezone: 'America/New_York', record: { due_date: '2026-11-01' } };
      expect(celEngine.evaluate(cel('record.due_date == today()'), ny))
        .toEqual({ ok: true, value: true });
      // The `!=` dual is now correctly false for a same-day record.
      expect(celEngine.evaluate(cel('record.due_date != today()'), ny))
        .toEqual({ ok: true, value: false });
      // A different day still compares unequal.
      expect(celEngine.evaluate(cel('record.due_date == today()'), {
        now, timezone: 'America/New_York', record: { due_date: '2026-10-31' },
      })).toEqual({ ok: true, value: false });
    });
  });

  it('classifies parse errors with kind=parse', () => {
    const r = celEngine.evaluate(cel('1 +'), {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(['parse', 'type', 'runtime']).toContain(r.error.kind);
  });

  it('enforces AST size bounds (kind=bounds)', () => {
    const huge = Array.from({ length: 500 }, (_, i) => i.toString()).join(' + ');
    const r = celEngine.evaluate(cel(huge), {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('bounds');
  });

  it('rejects evaluation when dialect mismatches', () => {
    const r = celEngine.evaluate({ dialect: 'cron', source: 'x' }, {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.kind).toBe('dialect');
  });

  it('compile() returns AST on success', () => {
    const r = celEngine.compile('record.amount > 1000');
    expect(r.ok).toBe(true);
  });

  // #1877 — cel-js `check()` returns a `{ valid, error }` object, not an array.
  // compile() must read that shape so an UNKNOWN function (here `PRIOR`) is
  // reported as a type fault at build time instead of slipping through.
  it('compile() rejects an unknown function as a type error (#1877)', () => {
    const r = celEngine.compile('PRIOR(status) != "promoted"');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.kind).toBe('type');
      expect(r.error.message).toMatch(/overload|PRIOR/);
    }
  });

  it('compile() still accepts a registered stdlib function (#1877)', () => {
    expect(celEngine.compile('!isBlank(record.target_channels)').ok).toBe(true);
  });

  it('handles timestamp + duration arithmetic', () => {
    const pinned = new Date('2026-01-01T00:00:00Z');
    const r = celEngine.evaluate(cel('now() + duration("720h")'), { now: pinned });
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.value as Date).toISOString()).toBe('2026-01-31T00:00:00.000Z');
  });

  it('coerces large BigInt to string to avoid silent truncation', () => {
    const r = celEngine.evaluate(cel('9999999999999999999'), {});
    expect(r.ok).toBe(true);
    if (r.ok) expect(typeof r.value === 'string' || typeof r.value === 'number').toBe(true);
  });

  // ADR-0032 §1c — string-serialized numeric fields (#1530, #1534).
  describe('numeric-string field hydration', () => {
    it('compares a rating that serializes as "5.0" against an int literal', () => {
      const r = celEngine.evaluate(cel('record.rating >= 4'), {
        record: { rating: '5.0' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('compares a currency string against an int literal', () => {
      const r = celEngine.evaluate(cel('record.amount > 100000'), {
        record: { amount: '250000.00' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('returns false (not a fault) when the hydrated compare is unmet', () => {
      const r = celEngine.evaluate(cel('record.rating >= 4'), {
        record: { rating: '2.5' },
      });
      expect(r).toEqual({ ok: true, value: false });
    });

    it('compares a percent string against a number literal', () => {
      const r = celEngine.evaluate(cel('record.completion >= 0.8'), {
        record: { completion: '0.95' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('hydrates within a compound predicate (the real flow-condition shape)', () => {
      const r = celEngine.evaluate(
        cel('record.rating >= 4 && record.status == "new"'),
        { record: { rating: '5.0', status: 'new' } },
      );
      expect(r).toEqual({ ok: true, value: true });
    });

    it('hydrates nested numeric strings (e.g. previous.* transition gates)', () => {
      const r = celEngine.evaluate(cel('record.amount > previous.amount'), {
        record: { amount: '600000.00' },
        previous: { amount: '500000.00' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('leaves genuine string equality untouched (no spurious coercion)', () => {
      // string == string already type-checks, so the retry path never runs
      // and a numeric-looking string stays a string.
      const r = celEngine.evaluate(cel('record.zip == "02134"'), {
        record: { zip: '02134' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('does not coerce non-numeric strings', () => {
      // "high" is not a number literal, so the compare still faults loudly
      // rather than being silently rescued.
      const r = celEngine.evaluate(cel('record.rating >= 4'), {
        record: { rating: 'high' },
      });
      expect(r.ok).toBe(false);
    });
  });

  // #1928 — cel-js ships no `double <op> int` arithmetic overload, so a field
  // number (double) combined with a bare integer literal faulted `no such
  // overload` and the formula silently evaluated to null. registerNumericCoercions
  // closes the gap; these are the everyday formula shapes that were broken.
  describe('mixed double/int arithmetic overloads (#1928)', () => {
    it('divides a currency field by an int literal (expected_revenue shape)', () => {
      const r = celEngine.evaluate(
        cel('record.amount * record.probability / 100'),
        { record: { amount: 120000, probability: 70 } },
      );
      expect(r).toEqual({ ok: true, value: 84000 });
    });

    it('divides a field by an int literal', () => {
      const r = celEngine.evaluate(cel('record.amount / 100'), {
        record: { amount: 120000 },
      });
      expect(r).toEqual({ ok: true, value: 1200 });
    });

    it('handles *, +, -, % between a field and an int literal', () => {
      expect(celEngine.evaluate(cel('record.x * 2'), { record: { x: 5.5 } }))
        .toEqual({ ok: true, value: 11 });
      expect(celEngine.evaluate(cel('record.x + 1'), { record: { x: 2.5 } }))
        .toEqual({ ok: true, value: 3.5 });
      expect(celEngine.evaluate(cel('record.x - 100'), { record: { x: 250 } }))
        .toEqual({ ok: true, value: 150 });
      expect(celEngine.evaluate(cel('record.x % 7'), { record: { x: 20 } }))
        .toEqual({ ok: true, value: 6 });
    });

    it('handles the int-literal on the left (int op double)', () => {
      const r = celEngine.evaluate(cel('100 - record.x'), {
        record: { x: 40 },
      });
      expect(r).toEqual({ ok: true, value: 60 });
    });

    it('leaves pure int/int arithmetic as integer division (7 / 2 == 3)', () => {
      const r = celEngine.evaluate(cel('7 / 2'), {});
      expect(r).toEqual({ ok: true, value: 3 });
    });

    it('still evaluates double/double field arithmetic', () => {
      const r = celEngine.evaluate(cel('record.a / record.b'), {
        record: { a: 10, b: 4 },
      });
      expect(r).toEqual({ ok: true, value: 2.5 });
    });

    it('composes with string-field hydration (currency string + int literal)', () => {
      const r = celEngine.evaluate(cel('record.amount + 1'), {
        record: { amount: '120000.00' },
      });
      expect(r).toEqual({ ok: true, value: 120001 });
    });
  });

  // ADR-0032 §1c — string-serialized date/datetime fields (#1530). Field.date
  // serializes to "YYYY-MM-DD" and Field.datetime to a full ISO string; cel-js
  // compares those raw strings against the google.protobuf.Timestamp returned by
  // today()/now()/daysFromNow() and faults `no such overload`, which previously
  // surfaced as a silent `null`.
  describe('date/datetime-string field hydration (#1530)', () => {
    const now = new Date('2026-06-02T08:00:00Z');

    it('compares a date-only field against today()/daysFromNow() (is_expiring_soon)', () => {
      const r = celEngine.evaluate(
        cel('record.end_date >= today() && record.end_date <= daysFromNow(60)'),
        { now, record: { end_date: '2026-06-20' } },
      );
      expect(r).toEqual({ ok: true, value: true });
    });

    it('returns false (not a fault) when the date compare is unmet', () => {
      const r = celEngine.evaluate(cel('record.end_date <= daysFromNow(60)'), {
        now,
        record: { end_date: '2027-01-01' },
      });
      expect(r).toEqual({ ok: true, value: false });
    });

    it('handles is_overdue: a past date-only field < today()', () => {
      const r = celEngine.evaluate(cel('record.due_date < today()'), {
        now,
        record: { due_date: '2026-05-31' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('hydrates a full ISO datetime field against now()', () => {
      const r = celEngine.evaluate(cel('record.resolution_due_at < now()'), {
        now,
        record: { resolution_due_at: '2026-06-01T08:15:35.244Z' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });

    it('supports timestamp arithmetic on hydrated date fields (today() - hire_date)', () => {
      // hire_date ~2.4y before `now` → tenure exceeds 2 years (17520h).
      const r = celEngine.evaluate(
        cel('(today() - record.hire_date) > duration("17520h")'),
        { now, record: { hire_date: '2024-01-01' } },
      );
      expect(r).toEqual({ ok: true, value: true });
    });

    it('hydrates date + numeric strings together in one record', () => {
      const r = celEngine.evaluate(
        cel('record.amount >= 1000 && record.end_date >= today()'),
        { now, record: { amount: '2500.00', end_date: '2026-06-20' } },
      );
      expect(r).toEqual({ ok: true, value: true });
    });

    it('does not coerce non-temporal strings (still faults loudly)', () => {
      const r = celEngine.evaluate(cel('record.end_date <= today()'), {
        now,
        record: { end_date: 'soon' },
      });
      expect(r.ok).toBe(false);
    });

    it('leaves genuine date-string equality untouched (no spurious coercion)', () => {
      // string == string type-checks, so the retry never runs and the value
      // stays a string.
      const r = celEngine.evaluate(cel('record.end_date == "2026-06-20"'), {
        record: { end_date: '2026-06-20' },
      });
      expect(r).toEqual({ ok: true, value: true });
    });
  });

  // #1928 follow-up — the authoring catalog (`introspectScope`) advertised 25
  // functions but only 8 were registered; 14 faulted at runtime. These cover the
  // newly-registered stdlib, plus a drift-guard that every advertised function resolves.
  describe('stdlib catalog (registered functions)', () => {
    const now = new Date('2026-06-16T00:00:00Z');

    it('daysBetween counts whole days (negative when reversed)', () => {
      expect(celEngine.evaluate(cel('daysBetween(today(), daysFromNow(7))'), { now }))
        .toEqual({ ok: true, value: 7 });
      expect(celEngine.evaluate(cel('daysBetween(today(), daysAgo(3))'), { now }))
        .toEqual({ ok: true, value: -3 });
    });

    it('daysBetween coerces a date-string field arg (no manual hydration)', () => {
      const r = celEngine.evaluate(cel('daysBetween(today(), record.due)'), {
        now, record: { due: '2026-06-26' },
      });
      expect(r).toEqual({ ok: true, value: 10 });
    });

    it('date / datetime parse ISO strings to a timestamp', () => {
      const r = celEngine.evaluate(cel('date("2026-03-15") < datetime("2026-03-16T08:00:00Z")'), {});
      expect(r).toEqual({ ok: true, value: true });
    });

    it('abs / round / floor / ceil / min / max', () => {
      expect(celEngine.evaluate(cel('abs(record.x)'), { record: { x: -3.5 } })).toEqual({ ok: true, value: 3.5 });
      expect(celEngine.evaluate(cel('round(2.6)'), {})).toEqual({ ok: true, value: 3 });
      expect(celEngine.evaluate(cel('floor(6.7)'), {})).toEqual({ ok: true, value: 6 });
      expect(celEngine.evaluate(cel('ceil(6.1)'), {})).toEqual({ ok: true, value: 7 });
      // floor/ceil round toward −∞/+∞, NOT toward zero — the whole reason they are
      // not interchangeable with integer division (#3306).
      expect(celEngine.evaluate(cel('floor(-1.2)'), {})).toEqual({ ok: true, value: -2 });
      expect(celEngine.evaluate(cel('ceil(-1.2)'), {})).toEqual({ ok: true, value: -1 });
      // A record number field arrives as a cel-js `double`; `floor` must accept it.
      expect(celEngine.evaluate(cel('floor(record.x / 365.0)'), { record: { x: 2318 } })).toEqual({ ok: true, value: 6 });
      expect(celEngine.evaluate(cel('min(record.a, record.b)'), { record: { a: 3, b: 7 } })).toEqual({ ok: true, value: 3 });
      expect(celEngine.evaluate(cel('max(record.a, record.b)'), { record: { a: 3, b: 7 } })).toEqual({ ok: true, value: 7 });
    });

    it('string ops: upper / lower / contains / startsWith / endsWith / matches', () => {
      expect(celEngine.evaluate(cel('upper(record.s)'), { record: { s: 'hi' } })).toEqual({ ok: true, value: 'HI' });
      expect(celEngine.evaluate(cel('lower("HI")'), {})).toEqual({ ok: true, value: 'hi' });
      expect(celEngine.evaluate(cel('contains(record.s, "ell")'), { record: { s: 'hello' } })).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('startsWith("hello", "he")'), {})).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('endsWith("hello", "lo")'), {})).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('matches("a1", "a.")'), {})).toEqual({ ok: true, value: true });
    });

    it('len / isEmpty over strings and lists', () => {
      expect(celEngine.evaluate(cel('len(record.items)'), { record: { items: [1, 2, 3] } })).toEqual({ ok: true, value: 3 });
      expect(celEngine.evaluate(cel('isEmpty("")'), {})).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('isEmpty(record.items)'), { record: { items: [] } })).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('isEmpty(record.items)'), { record: { items: [1] } })).toEqual({ ok: true, value: false });
    });

    // Drift guard: introspectScope promises these to authors; every one must resolve.
    it('every advertised CEL_STDLIB_FUNCTIONS entry resolves at runtime', () => {
      const call: Record<string, string> = {
        now: 'now()', today: 'today()', daysFromNow: 'daysFromNow(30)', daysAgo: 'daysAgo(7)',
        daysBetween: 'daysBetween(today(), daysFromNow(7))', date: 'date("2026-03-15")',
        addDays: 'addDays(today(), 7)', addMonths: 'addMonths(today(), 3)',
        datetime: 'datetime("2026-03-15T08:00:00Z")', isoDate: 'isoDate(today())',
        isoDatetime: 'isoDatetime(now())', abs: 'abs(-3.5)', round: 'round(2.6)',
        floor: 'floor(6.7)', ceil: 'ceil(6.1)',
        min: 'min(1, 2)', max: 'max(1, 2)', rmbUpper: 'rmbUpper(10500.5)', upper: 'upper("hi")', lower: 'lower("HI")',
        trim: 'trim(" x ")', contains: 'contains("hello", "ell")', startsWith: 'startsWith("hi", "h")',
        endsWith: 'endsWith("hi", "i")', matches: 'matches("a1", "a.")', joinNonEmpty: 'joinNonEmpty(["a", "b"], "-")',
        isBlank: 'isBlank("")', isEmpty: 'isEmpty([])', coalesce: 'coalesce(null, "x")', len: 'len("ab")',
        size: 'size([1, 2])', has: 'has(record.a)', int: 'int("3")', string: 'string(3)',
        bool: 'bool("true")', double: 'double("3.5")', timestamp: 'timestamp("2026-01-01T00:00:00Z")',
        duration: 'duration("3600s")', label: 'label(record.a)',
        addWorkingDays: 'addWorkingDays(today(), 2)', workingDaysBetween: 'workingDaysBetween(today(), daysFromNow(7))',
        addWorkingHours: 'addWorkingHours(now(), 4)',
      };
      // ADR-0157 D4: the calendar the three working-day probes count with,
      // Monday to Friday, maintained over the probe's whole window.
      const weekday = '09:00-18:00';
      const workCalendars = { default: buildWorkCalendar({
        code: 'probe', timezone: 'UTC', maintained_from: '2025-01-01', maintained_through: '2027-12-31',
        monday_periods: weekday, tuesday_periods: weekday, wednesday_periods: weekday,
        thursday_periods: weekday, friday_periods: weekday,
      }, []) };
      const unresolved: string[] = [];
      for (const fn of CEL_STDLIB_FUNCTIONS) {
        const src = call[fn];
        expect(src, `no probe call defined for advertised function \`${fn}\``).toBeTruthy();
        // `optionLabels` is the data `label()` answers from (#26608); the other
        // probes read nothing from it.
        const r = celEngine.evaluate(cel(src), { now, record: { a: 1 }, optionLabels: { a: { 1: 'One' } }, workCalendars });
        if (!r.ok) unresolved.push(`${fn}: ${r.error.message.split('\n')[0]}`);
      }
      expect(unresolved, `advertised functions that fault at runtime:\n${unresolved.join('\n')}`).toEqual([]);
    });
  });

  // #3183 — AST rewrite backing the runtime date-equality fix: wrap a field
  // operand compared with `==`/`!=` against a temporal function in `date(...)`.
  describe('rewriteTemporalEquality (#3183)', () => {
    it('wraps the field operand on either side, for all four temporal functions', () => {
      expect(rewriteTemporalEquality('record.due == today()')).toBe('date(record.due) == today()');
      expect(rewriteTemporalEquality('today() != record.due')).toBe('today() != date(record.due)');
      expect(rewriteTemporalEquality('record.due == daysFromNow(3)')).toBe('date(record.due) == daysFromNow(3)');
      expect(rewriteTemporalEquality('record.due != daysAgo(7)')).toBe('date(record.due) != daysAgo(7)');
      expect(rewriteTemporalEquality('previous.due == now()')).toBe('date(previous.due) == now()');
      expect(rewriteTemporalEquality('due == today()')).toBe('date(due) == today()'); // bare (flattened)
    });

    it('leaves the working idioms, ordering comparisons, and non-temporal equality untouched', () => {
      for (const src of [
        'date(record.due) == today()',                    // already coerced — idempotent
        'record.due >= today()',                          // ordering (already works)
        'daysBetween(today(), record.due) == 0',          // integer compare
        'record.a == record.b',                           // no temporal
        'record.due == "2026-06-20"',                     // string literal, no temporal
      ]) {
        expect(rewriteTemporalEquality(src)).toBe(src);
      }
    });

    it('rewrites per-occurrence — a mixed literal+temporal expression keeps the literal intact', () => {
      expect(rewriteTemporalEquality('record.d == "2026-06-20" || record.d == today()'))
        .toBe('record.d == "2026-06-20" || date(record.d) == today()');
    });

    it('returns the source unchanged (no throw) on adversarial input — no ReDoS', () => {
      // AST-based + a plain-`includes` gate; the parse either bails or is linear.
      expect(rewriteTemporalEquality('$'.repeat(5000))).toBe('$'.repeat(5000));
      expect(rewriteTemporalEquality('now('.repeat(2000))).toBe('now('.repeat(2000));
    });

    // #7168 — the Date-valued BINDING arm. The counterpart is not a temporal
    // call but a binding that HOLDS a Date at evaluation time, which the AST
    // cannot see — so this arm only fires when a scope is supplied.
    describe('Date-valued binding counterpart (#7168)', () => {
      const day = new Date('2026-06-20T00:00:00Z');
      const mixed = { record: { due: '2026-06-20' }, previous: { due: day } };

      it('wraps the ISO-string operand when its counterpart is a Date-valued binding', () => {
        expect(rewriteTemporalEquality('record.due == previous.due', mixed))
          .toBe('date(record.due) == previous.due');
        expect(rewriteTemporalEquality('previous.due == record.due', mixed))
          .toBe('previous.due == date(record.due)');
        expect(rewriteTemporalEquality('record.due != previous.due', mixed))
          .toBe('date(record.due) != previous.due');
      });

      it('never fires without a scope — the runtime type of a binding is not in the AST', () => {
        expect(rewriteTemporalEquality('record.due == previous.due'))
          .toBe('record.due == previous.due');
      });

      it('is idempotent — an already-coerced operand is not re-wrapped', () => {
        // [#38135] `date(…)` returns a Timestamp, so the call arm now wraps the
        // field opposite it, whatever that field holds; the coerced side is never
        // wrapped twice. A Date-valued `previous.due` passes through `date()`.
        expect(rewriteTemporalEquality('date(record.due) == previous.due', mixed))
          .toBe('date(record.due) == date(previous.due)');
        expect(rewriteTemporalEquality('date(record.due) == date(previous.due)', mixed))
          .toBe('date(record.due) == date(previous.due)');
        expect(celEngine.evaluate(cel('date(record.due) == previous.due'), mixed)).toEqual({ ok: true, value: true });
        // Both ISO texts: the coerced side used to meet the other's text and answer a silent false.
        expect(celEngine.evaluate(cel('date(record.due) == previous.due'),
          { record: { due: '2026-06-20' }, previous: { due: '2026-06-20' } })).toEqual({ ok: true, value: true });
      });

      it('composes with the temporal-call arm on one expression', () => {
        expect(rewriteTemporalEquality('record.due == today() && record.due == previous.due', mixed))
          .toBe('date(record.due) == today() && date(record.due) == previous.due');
      });

      // ── The fence: nothing else may start being coerced ──────────────────
      it('leaves every comparison that is NOT string-vs-Date untouched', () => {
        // two ISO strings — the author's string equality, still string equality
        expect(rewriteTemporalEquality('record.due == previous.due',
          { record: { due: '2026-06-20' }, previous: { due: '2026-06-20' } }))
          .toBe('record.due == previous.due');
        // two Dates — already compares as instants, nothing to coerce
        expect(rewriteTemporalEquality('record.due == previous.due',
          { record: { due: day }, previous: { due: day } }))
          .toBe('record.due == previous.due');
        // a non-date string opposite a Date — a genuine mismatch, not a
        // serialization artifact. `date("hello")` is an Invalid Date.
        expect(rewriteTemporalEquality('record.a == previous.b',
          { record: { a: 'hello' }, previous: { b: day } }))
          .toBe('record.a == previous.b');
        // a NUMERIC string opposite a Date. Load-bearing: `new Date("5")` and
        // `new Date("05")` both parse to 2001-05-01, so coercing here would
        // invent an equality between two different strings.
        expect(rewriteTemporalEquality('record.a == previous.b',
          { record: { a: '5' }, previous: { b: day } }))
          .toBe('record.a == previous.b');
        // a number opposite a Date — not a string, nothing to coerce
        expect(rewriteTemporalEquality('record.a == previous.b',
          { record: { a: 5 }, previous: { b: day } }))
          .toBe('record.a == previous.b');
        // null / absent operands
        expect(rewriteTemporalEquality('record.a == previous.b',
          { record: { a: null }, previous: { b: day } }))
          .toBe('record.a == previous.b');
        expect(rewriteTemporalEquality('record.a == previous.b', { previous: { b: day } }))
          .toBe('record.a == previous.b');
        // ORDERING against a Date binding is untouched — this arm is `==`/`!=`
        // only; `<`/`>` against a string-serialized field is ADR-0032 §1c's
        // retry path (#7098), which fires on a fault and is not clean-path.
        expect(rewriteTemporalEquality('record.due >= previous.due', mixed))
          .toBe('record.due >= previous.due');
        // a string LITERAL counterpart is not a binding
        expect(rewriteTemporalEquality('record.due == "2026-06-20"', mixed))
          .toBe('record.due == "2026-06-20"');
      });
    });
  });

  // #3183 — the end-to-end runtime behavior the rewrite delivers: a `Field.date`
  // string operand now matches a temporal function under `==`/`!=`, while string
  // literals and already-typed operands are unaffected.
  describe('date-string == temporal runtime fix (#3183)', () => {
    const now = new Date('2026-06-20T08:00:00Z');
    const rec = (due: unknown) => ({ now, record: { due } });

    it('a date-only string field == today() matches on the same day', () => {
      expect(celEngine.evaluate(cel('record.due == today()'), rec('2026-06-20')))
        .toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('record.due == today()'), rec('2026-06-19')))
        .toEqual({ ok: true, value: false });
      // same-day record → `!=` is correctly false (previously silently true)
      expect(celEngine.evaluate(cel('record.due != today()'), rec('2026-06-20')))
        .toEqual({ ok: true, value: false });
    });

    it('a string literal comparison is unchanged, even mixed with a temporal one', () => {
      // Pre-existing behavior: string == string literal works.
      expect(celEngine.evaluate(cel('record.due == "2026-06-20"'), rec('2026-06-20')))
        .toEqual({ ok: true, value: true });
      // Mixed: literal clause AND temporal clause both correct for a same-day record.
      expect(celEngine.evaluate(cel('record.due == "2026-06-20" || record.due == today()'), rec('2026-06-20')))
        .toEqual({ ok: true, value: true });
      // Mixed, record on neither day: both clauses false.
      expect(celEngine.evaluate(cel('record.due == "2026-06-20" || record.due == today()'), rec('2026-06-18')))
        .toEqual({ ok: true, value: false });
    });

    it('an already-Date operand and non-date/null operands are unaffected (graceful date() coercion)', () => {
      expect(celEngine.evaluate(cel('record.due == today()'), rec(new Date('2026-06-20T00:00:00Z'))))
        .toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(cel('record.due == today()'), rec('not-a-date')))
        .toEqual({ ok: true, value: false });
      expect(celEngine.evaluate(cel('record.due == today()'), rec(null)))
        .toEqual({ ok: true, value: false });
    });
  });

  // #7168 — the end-to-end behavior of the Date-valued-binding arm. The
  // reachable shape is a MIXED-PROVENANCE comparison: `previous` hydrated by the
  // driver as a `Date`, `record` parsed from a JSON payload as a `YYYY-MM-DD`
  // string. Same logical field, same instant, and the predicate answered a
  // silent `false` — `{ ok: true, value: false }`, no fault, no log line.
  describe('date-string == Date-valued binding runtime fix (#7168)', () => {
    const now = new Date('2026-06-20T08:00:00Z');
    const midnight = new Date('2026-06-20T00:00:00Z');
    const row = (due: unknown, prev: unknown) => ({ now, record: { due }, previous: { due: prev } });

    it('a same-day mixed-provenance comparison answers true instead of a silent false', () => {
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('2026-06-20', midnight)))
        .toEqual({ ok: true, value: true });
      // operand order does not matter
      expect(celEngine.evaluate(cel('previous.due == record.due'), row('2026-06-20', midnight)))
        .toEqual({ ok: true, value: true });
      // `!=` was the same defect inverted — it answered a silent `true`
      expect(celEngine.evaluate(cel('record.due != previous.due'), row('2026-06-20', midnight)))
        .toEqual({ ok: true, value: false });
    });

    it('a datetime string matches the same INSTANT (date() parses, it does not truncate)', () => {
      const afternoon = new Date('2026-06-20T14:33:00Z');
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('2026-06-20T14:33:00Z', afternoon)))
        .toEqual({ ok: true, value: true });
    });

    // ── The fence: what SHOULD stay false still does ──────────────────────
    it('a different calendar day stays false', () => {
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('2026-06-19', midnight)))
        .toEqual({ ok: true, value: false });
      expect(celEngine.evaluate(cel('record.due != previous.due'), row('2026-06-19', midnight)))
        .toEqual({ ok: true, value: true });
    });

    it('a date-ONLY string against a Date carrying wall-clock time stays false', () => {
      // Deliberately not "fixed": these are genuinely different instants, and
      // truncating both sides to a calendar day would flip a correct `false`
      // into a wrong `true` for real datetime comparisons.
      expect(celEngine.evaluate(cel('record.due == previous.due'),
        row('2026-06-20', new Date('2026-06-20T14:33:00Z'))))
        .toEqual({ ok: true, value: false });
    });

    it('non-date and numeric strings against a Date stay false — no invented equality', () => {
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('hello', midnight)))
        .toEqual({ ok: true, value: false });
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('5', midnight)))
        .toEqual({ ok: true, value: false });
      expect(celEngine.evaluate(cel('record.due == previous.due'), row(null, midnight)))
        .toEqual({ ok: true, value: false });
    });

    it('a string-vs-string comparison keeps STRING equality, including the lenient-parse pairs', () => {
      // "5" and "05" are different strings; both parse to 2001-05-01 as dates.
      // Neither side is a Date binding, so no coercion happens and they differ.
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('5', '05')))
        .toEqual({ ok: true, value: false });
      expect(celEngine.evaluate(cel('record.due == previous.due'), row('2026-06-20', '2026-06-20')))
        .toEqual({ ok: true, value: true });
    });

    it('the verdict is per ROW, not cached against the source', () => {
      // The binding arm depends on values, not on the expression — so the same
      // source must be re-decided for every scope. If its result were memoized
      // under the source (as the temporal-CALL arm safely is), row 2 would
      // evaluate `date(record.due) == previous.due`, comparing a Timestamp
      // against a string, and answer a wrong `false`.
      const src = cel('record.due == previous.due');
      expect(celEngine.evaluate(src, row('2026-06-20', midnight))).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(src, row('2026-06-20', '2026-06-20'))).toEqual({ ok: true, value: true });
      // …and in the other order, to catch poisoning either way.
      const src2 = cel('previous.due == record.due');
      expect(celEngine.evaluate(src2, row('2026-06-20', '2026-06-20'))).toEqual({ ok: true, value: true });
      expect(celEngine.evaluate(src2, row('2026-06-20', midnight))).toEqual({ ok: true, value: true });
    });
  });

  // #3306 — the blessed null-guard idiom `cond ? <value> : null`. cel-js's ternary
  // unifier rejects a concrete branch against `null`; the engine's AST rewrite
  // wraps the non-null branch in `dyn(...)` so it compiles AND evaluates, and the
  // null branch still yields null.
  describe('null-guarded formula idiom (#3306)', () => {
    const now = new Date('2026-07-20T00:00:00Z');

    it('`cond ? <number> : null` evaluates instead of silently nulling', () => {
      expect(celEngine.evaluate(cel('true ? 5 : null'), {})).toEqual({ ok: true, value: 5 });
      expect(celEngine.evaluate(cel('false ? 5 : null'), {})).toEqual({ ok: true, value: null });
      // null-first order (either branch may be the null literal).
      expect(celEngine.evaluate(cel('true ? null : 5'), {})).toEqual({ ok: true, value: null });
    });

    it('compiles the idiom that used to fault type-checking', () => {
      // Was: ERR[type] "Ternary branches must have the same type, got 'int' and 'null'".
      expect(celEngine.compile('true ? 5 : null').ok).toBe(true);
      expect(celEngine.compile('cond ? daysBetween(a, b) + 1 : null').ok).toBe(true);
    });

    it('the shipped hr templates now compute (tenure_years, time_off.days)', () => {
      // tenure_years — daysBetween/365 integer division, null when hire_date unset.
      const tenure = cel('record.hire_date != null ? daysBetween(record.hire_date, today()) / 365 : null');
      expect(celEngine.evaluate(tenure, { now, record: { hire_date: '2020-03-15' } }))
        .toEqual({ ok: true, value: 6 });
      expect(celEngine.evaluate(tenure, { now, record: { hire_date: null } }))
        .toEqual({ ok: true, value: null });
      // time_off.days — inclusive calendar-day span.
      const days = cel('record.start_date != null && record.end_date != null ? daysBetween(record.start_date, record.end_date) + 1 : null');
      expect(celEngine.evaluate(days, { now, record: { start_date: '2026-06-20', end_date: '2026-06-24' } }))
        .toEqual({ ok: true, value: 5 });
    });

    it('leaves a genuine type mismatch and same-typed / non-null ternaries alone', () => {
      // Not a null-guard → still an honest type error (we only relax `… : null`).
      expect(celEngine.compile('true ? "a" : 5').ok).toBe(false);
      // Same-typed branches never needed the rewrite and are unchanged.
      expect(celEngine.evaluate(cel('true ? "a" : "b"'), {})).toEqual({ ok: true, value: 'a' });
      expect(celEngine.evaluate(cel('false ? 1 : 2'), {})).toEqual({ ok: true, value: 2 });
    });
  });
});

// ── collectCelRootIdentifiers (#3447 P2) ────────────────────────────────────
//
// Root extraction for closed-root evaluation sites (approval `expression`
// approvers). Lint and the runtime pre-check both consume this helper, so its
// contract IS the contract of what those sites accept.

describe('collectCelRootIdentifiers', () => {
  const roots = (src: string) => {
    const r = collectCelRootIdentifiers(src);
    if (!r.ok) throw new Error(`expected parse ok: ${r.error}`);
    return r.roots.sort();
  };

  it('collects distinct namespace roots from member chains', () => {
    expect(roots('current.approvers_dynamic')).toEqual(['current']);
    expect(roots('current.a.b.c == trigger.a && vars.step.result')).toEqual(['current', 'trigger', 'vars']);
  });

  it('reports a bare identifier as a root (the closed-site smoking gun)', () => {
    expect(roots('approvers_dynamic')).toEqual(['approvers_dynamic']);
    expect(roots('record.x')).toEqual(['record']);
  });

  it('never reports member names or function names', () => {
    expect(roots('size(vars.picked) > 0 ? vars.picked : trigger.fallback')).toEqual(['trigger', 'vars']);
    expect(roots('current.owner_id.startsWith("u")')).toEqual(['current']);
  });

  it('walks indexes, lists and nested calls', () => {
    expect(roots('vars.picked[0] == current.ids[trigger.idx]')).toEqual(['current', 'trigger', 'vars']);
    expect(roots('[current.a, vars.b]')).toEqual(['current', 'vars']);
  });

  it('accepts the #3306 null-guard ternary the same way compile does', () => {
    expect(roots('current.n > 0 ? current.who : null')).toEqual(['current']);
  });

  it('reports a parse failure instead of an empty root set', () => {
    const bad = collectCelRootIdentifiers('current..');
    expect(bad.ok).toBe(false);
    const empty = collectCelRootIdentifiers('   ');
    expect(empty.ok).toBe(false);
  });
});

// [#38135] A date field compared with a call that RETURNS a Timestamp other than
// the four clock functions. The business case: a flow that runs on the day a loan
// falls due tomorrow (`record.due_date == addDays(today(), 1)`). The field reaches
// the run as its `YYYY-MM-DD` text; the #3183 equality rewrite paired it only with
// `today` / `now` / `daysFromNow` / `daysAgo`, so the comparison answered a silent
// `false` (and `!=` a silent `true`) on the very day it should match, and the flow
// was skipped as "condition not met". `daysFromNow(1)` matched. Both rewrites now
// ask one set read off the environment's declarations.
describe('a date field compared with any Timestamp-returning call (#38135)', () => {
  const now = new Date('2026-06-20T08:00:00Z');
  const rec = (due: unknown) => ({ now, record: { due } });

  it('the rewrite wraps the field opposite addDays / addMonths / date / datetime / timestamp', () => {
    expect(rewriteTemporalEquality('record.due == addDays(today(), 1)')).toBe('date(record.due) == addDays(today(), 1)');
    expect(rewriteTemporalEquality('addMonths(today(), 1) != previous.due')).toBe('addMonths(today(), 1) != date(previous.due)');
    expect(rewriteTemporalEquality('due == date("2026-06-21")')).toBe('date(due) == date("2026-06-21")');
    expect(rewriteTemporalEquality('record.due == datetime("2026-06-21T00:00:00Z")')).toBe('date(record.due) == datetime("2026-06-21T00:00:00Z")');
    expect(rewriteTemporalEquality('record.due == timestamp("2026-06-21T00:00:00Z")')).toBe('date(record.due) == timestamp("2026-06-21T00:00:00Z")');
    // A call that returns no Timestamp, and an already-coerced operand, are left alone.
    for (const src of ['daysBetween(today(), record.due) == 0', 'record.n == round(record.m)', 'date(record.due) == addDays(today(), 1)']) {
      expect(rewriteTemporalEquality(src), src).toBe(src);
    }
  });

  it('matches on the day it names, as daysFromNow() does, and misses the day before', () => {
    for (const [src, control] of [
      ['record.due == addDays(today(), 1)', 'record.due == daysFromNow(1)'],
      ['record.due != addDays(today(), 1)', 'record.due != daysFromNow(1)'],
      ['record.due == date("2026-06-21")', 'record.due == daysFromNow(1)'],
      ['record.due == timestamp("2026-06-21T00:00:00Z")', 'record.due == daysFromNow(1)'],
    ]) {
      for (const due of ['2026-06-21', '2026-06-20']) {
        expect(celEngine.evaluate(cel(src), rec(due)), `${src} over ${due}`).toEqual(celEngine.evaluate(cel(control), rec(due)));
      }
    }
    expect(celEngine.evaluate(cel('record.due == addDays(today(), 1)'), rec('2026-06-21'))).toEqual({ ok: true, value: true });
    expect(celEngine.evaluate(cel('record.due != addDays(today(), 1)'), rec('2026-06-21'))).toEqual({ ok: true, value: false });
  });

  it('a string literal comparison beside it keeps its own answer', () => {
    expect(celEngine.evaluate(cel('record.due == "2026-06-19" || record.due == addDays(today(), 1)'), rec('2026-06-21')))
      .toEqual({ ok: true, value: true });
    expect(celEngine.evaluate(cel('record.due == "2026-06-19" || record.due == addDays(today(), 1)'), rec('2026-06-18')))
      .toEqual({ ok: true, value: false });
  });

  // Drift pin: the set is read off `getDefinitions()`, so this enumerates every
  // global Timestamp signature the environment declares and needs a probe row for
  // each NAME. A function added with a Timestamp return fails here until it has
  // one, and every row must meet a date field's text under both rewrites.
  it('every Timestamp-returning function the environment declares meets a date field\'s text under ==, != and ordering', () => {
    const declared = [...new Set(buildEnv(() => now).getDefinitions().functions
      .filter((f) => f.receiverType === null && f.returnType === 'google.protobuf.Timestamp')
      .map((f) => f.name))].sort();
    const probe: Record<string, string> = {
      now: 'now()', today: 'today()', daysFromNow: 'daysFromNow(3)', daysAgo: 'daysAgo(3)',
      addDays: 'addDays(today(), 3)', addMonths: 'addMonths(today(), 1)',
      date: 'date("2026-06-23")', datetime: 'datetime("2026-06-23T10:00:00Z")',
      timestamp: 'timestamp("2026-06-23T10:00:00Z")',
      addWorkingDays: 'addWorkingDays(today(), 2)', addWorkingHours: 'addWorkingHours(now(), 4)',
    };
    expect(Object.keys(probe).sort(), 'a probe row per declared Timestamp-returning function').toEqual(declared);
    expect([...timestampReturningFunctions()].sort(), 'the set both rewrites ask').toEqual(declared);
    const weekday = '09:00-18:00';
    const workCalendars = { default: buildWorkCalendar({
      code: 'probe', timezone: 'UTC', maintained_from: '2025-01-01', maintained_through: '2027-12-31',
      monday_periods: weekday, tuesday_periods: weekday, wednesday_periods: weekday,
      thursday_periods: weekday, friday_periods: weekday,
    }, []) };
    const missed: string[] = [];
    for (const name of declared) {
      const call = probe[name];
      // The field holds the call's own instant as text, the way a datetime field reaches the run.
      const text = celEngine.evaluate(cel(`isoDatetime(${call})`), { now, workCalendars });
      expect(text.ok, `isoDatetime(${call})`).toBe(true);
      if (!text.ok) continue;
      const ctx = { now, workCalendars, record: { at: text.value } };
      for (const [op, expected] of [['==', true], ['!=', false], ['<', false], ['<=', true]] as const) {
        const r = celEngine.evaluate(cel(`record.at ${op} ${call}`), ctx);
        if (!(r.ok && r.value === expected)) missed.push(`record.at ${op} ${call}: ${JSON.stringify(r)}`);
      }
    }
    expect(missed).toEqual([]);
  });
});

// #46951: a rewrite prints the parsed expression and the engine evaluates that
// text. cel-js's own printer lost brackets, digits and characters on the way, so
// a rewritten formula answered another value than the author's, with no error.
describe('celEngine: a rewritten formula answers what its author wrote (#46951)', () => {
  const record = {
    a: 3, t: 100, p: 50, r: 20, x: 7.5, no: false, name: 'ab',
    text: '100', d: '2026-06-20', tags: ['x'], rows: [{ n: 1 }],
  };
  const ctx = { now: new Date('2026-06-20T10:00:00Z'), record, previous: { d: new Date('2026-06-20T00:00:00Z') } };
  const answer = (source: string): unknown => {
    const r = celEngine.evaluate(cel(source), ctx);
    return r.ok ? r.value : `${r.error.kind}: ${r.error.message.split('\n')[0]}`;
  };

  it.each([
    ['record.a > 1 ? record.t - (record.p - record.r) : null', 70],
    ['record.a > 1 ? record.t - (record.p + record.r) : null', 30],
    ['record.t - (record.p - record.r)', 70],
    ['record.a > 1 ? int(record.t) % (int(record.a) * 2) : null', 4],
    ['record.a > 1 ? record.no == (record.a == 1) : null', true],
    ['record.a > 1 ? record.no == (record.a == record.r) : null', true],
  ])('%s is %s', (source, value) => {
    expect(answer(source)).toBe(value);
    expect(celEngine.compile(source).ok).toBe(true);
  });

  it.each([
    ['0.12345678901234', 0.12345678901234],
    ['0.0000000001 * 1.0', 1e-10],
    ['1e30', 1e30],
    ['1.5e-7', 1.5e-7],
    ['"paid \u{1f600}"', 'paid \u{1f600}'],
    ['record.name + "\u{1f600}"', 'ab\u{1f600}'],
  ])('under a condition, %s is the value as written', (written, value) => {
    expect(answer(`record.a > 1 ? ${written} : null`)).toBe(value);
    expect(celEngine.compile(`record.a > 1 ? ${written} : null`).ok).toBe(true);
  });

  // The plain formula is evaluated as it was typed, so it is the oracle.
  it.each([
    'record.t - (record.p - (record.r - record.a))',
    'record.t - (record.p - record.r) - (record.a - (1 - record.r))',
    '-(record.t - (record.p - record.r))',
    'record.t * double(int(record.p) % (int(record.r) - 13))',
    'record.t / (record.p / (record.r / record.a))',
    'record.t - (record.a > 1 ? record.p - (record.r - 1) : 0)',
    'record.x - (record.t - (record.p + 0.5))',
    'record.t - (record.x - (1.25 - record.a))',
    'double(record.text) - (record.x - (record.p - record.r))',
    'record.name + ("-" + (record.name + "!"))',
    'size(record.name + (record.name + "!")) - (record.a - size(record.tags))',
    'now() - (duration("3h") - duration("1h"))',
    'now() - (now() - duration("1h"))',
    '(now() - (now() - duration("90m"))) > duration("1h")',
    'record.no == (record.t < record.p)',
    '(record.t < record.p) == (record.no != (record.a in [1, 2]))',
    '(record.a > 1) != (record.no || (record.t < record.p && record.no))',
    'record.tags.map(i, record.t - (record.p - size(i)))[0]',
    'record.rows.exists(i, record.a - (i.n - 1) == 3)',
    '{"v": record.t - (record.p - record.r)}["v"]',
  ])('%s answers the same with a condition around it and without', (formula) => {
    const plain = celEngine.evaluate(cel(formula), ctx);
    expect(plain.ok, JSON.stringify(plain)).toBe(true);
    const conditional = celEngine.evaluate(cel(`record.a > 1 ? ${formula} : null`), ctx);
    expect(conditional).toEqual(plain);
    expect(celEngine.evaluate(cel(`record.a < 1 ? null : ${formula}`), ctx)).toEqual(plain);
  });

  // Generated from a fixed seed, so a failure names the same formula on each run.
  // A formula with no answer as written is skipped: it has no answer to compare,
  // and the `Cannot mix BigInt` fault of #46986 is one of those.
  it('600 generated formulas answer the same with a condition around them', () => {
    let seed = 46951;
    const random = (): number => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(from: readonly T[]): T => from[Math.floor(random() * from.length)];
    const number = (depth: number): string => {
      if (depth === 0 || random() < 0.15) return pick(['2', '1.5', 'record.a', 'record.t', 'record.p', 'record.x']);
      const shape = random();
      if (shape < 0.08) return `-(${number(depth - 1)})`;
      if (shape < 0.18) return `(${truth(depth - 1)} ? ${number(depth - 1)} : ${number(depth - 1)})`;
      return `(${number(depth - 1)}) ${pick(['+', '-', '*', '/', '%'])} (${number(depth - 1)})`;
    };
    const truth = (depth: number): string => {
      if (depth === 0 || random() < 0.15) return pick(['true', 'record.no']);
      const operand = random() < 0.5 ? number : truth;
      const ops = operand === number ? ['==', '!=', '<', '>='] : ['==', '!=', '&&', '||'];
      return `(${operand(depth - 1)}) ${pick(ops)} (${operand(depth - 1)})`;
    };
    const differ: unknown[] = [];
    let compared = 0;
    for (let i = 0; i < 600; i++) {
      const formula = (i % 2 ? number : truth)(3);
      const plain = celEngine.evaluate(cel(formula), ctx);
      if (!plain.ok) continue;
      compared++;
      const conditional = celEngine.evaluate(cel(`record.a > 1 ? ${formula} : null`), ctx);
      if (!conditional.ok || !Object.is(conditional.value, plain.value)) differ.push({ formula, plain, conditional });
    }
    expect(differ).toEqual([]);
    expect(compared).toBeGreaterThan(300);
  });

  // The other rewrites print too: each formula takes one, or two of them.
  it.each([
    ['a date field against today()', 'record.d == today() && record.t - (record.p - record.r) == 70', true],
    ['a date field against a Date the driver bound', 'record.d == previous.d && record.t - (record.p - record.r) == 70', true],
    ['has() over an indexed receiver', 'has(record.rows[0].n) && record.t - (record.p - record.r) == 70', true],
    ['a number stored as text', 'record.t - (record.text - record.r)', 20],
    ['a date text against a computed Timestamp', '(record.a > 1 ? now() : today()) - record.d > duration("9h") && record.t - (record.p - record.r) == 70', true],
    ['two at once', 'record.d == today() ? record.t - (record.p - record.r) : null', 70],
  ])('%s keeps the brackets', (_label, source, value) => {
    expect(answer(source)).toBe(value);
  });
});

// #46951: the rewrites run one after another, and a text the first one printed was
// judged while its branch still stood typed beside `null`: refused, although the
// last rewrite makes it valid. The text without brackets ran instead, with a warning.
describe('celEngine: a formula that needs two rewrites keeps its brackets (#46951)', () => {
  const now = new Date('2026-06-20T10:00:00Z');
  // A Duration as the engine holds one; `evaluate` hands out plain values only.
  const threeQuarters = buildEnv(() => now).parse('duration("45m")')({});
  const ctx = {
    now,
    record: {
      d: '2026-06-20', due: '2026-06-20', list: [{ k: 1 }], none: null, x: threeQuarters,
      start_at: new Date('2026-06-20T08:00:00Z'), end_at: new Date('2026-06-20T09:30:00Z'),
    },
    previous: { due: new Date('2026-06-20T00:00:00Z') },
  };
  const FORMULAS = [
    ['now() + (record.end_at - record.start_at)', '2026-06-20T11:30:00.000Z'],
    ['now() - (duration("3h") - record.x)', '2026-06-20T07:45:00.000Z'],
  ] as const;
  const WRAPS = [
    ['a date condition', 'record.d == today() ? @ : null'],
    ['a date condition the driver bound', 'record.due == previous.due ? @ : null'],
    ['has() over an indexed receiver', 'has(record.list[0].k) ? @ : null'],
    ['has() with null first', 'has(record.list[0].k) == false ? null : @'],
    ['three rewrites', 'has(record.list[0].k) && record.d == today() ? @ : null'],
    ['four rewrites', 'has(record.list[0].k) && record.d == today() && record.due == previous.due ? @ : null'],
    ['two rewrites and no null branch', 'has(record.list[0].k) && record.d == today() ? @ : record.none'],
  ] as const;

  it.each(FORMULAS.flatMap(([formula, value]) => WRAPS.map(([label, wrap]) => [formula, label, wrap, value] as const)))(
    '%s under %s', (formula, _label, wrap, value) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const plain = celEngine.evaluate(cel(formula), ctx);
        expect(JSON.stringify(plain)).toContain(value);
        const source = wrap.replace('@', () => formula);
        expect(celEngine.compile(source).ok).toBe(true);
        expect(celEngine.evaluate(cel(source), ctx)).toEqual(plain);
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    },
  );
});

// #46989: a formula had an answer only because the old printer dropped its brackets.
// It is read as its author wrote it: refused where it has no answer, and answering its
// own value where the engine's wrappers alone took it past the depth limit.
describe('celEngine: a rewritten formula with no answer as written is refused (#46989)', () => {
  const record = {
    a: 3, t: 100, p: 50, r: 20, d: '2026-06-20', due: '2026-06-20', none: null, rows: [{ n: 1 }],
    at: new Date('2026-06-20T08:00:00Z'),
  };
  const ctx = {
    now: new Date('2026-06-20T10:00:00Z'), record, previous: { due: new Date('2026-06-20T00:00:00Z') },
  };
  const evaluate = (source: string) => celEngine.evaluate(cel(source), ctx);
  const when = (formula: string): string => `record.a > 1 ? ${formula} : null`;
  /** The kind and the first line: the lines below it draw the text that was read. */
  const refusal = (r: ReturnType<typeof celEngine.compile>) => {
    if (r.ok) throw new Error('accepted');
    return { kind: r.error.kind, says: r.error.message.split('\n')[0] };
  };
  const WRAPS = [
    ['a condition', when('@')],
    ['a condition with null first', 'record.a < 1 ? null : @'],
    ['a date condition', 'record.d == today() ? @ : null'],
    ['a date condition the driver bound', 'record.due == previous.due ? @ : null'],
    ['has() over an indexed receiver', 'has(record.rows[0].n) ? @ : null'],
    ['has() and no null branch', 'has(record.rows[0].n) ? @ : record.none'],
  ] as const;
  const NO_ANSWER = [
    '-(record.p > record.r)',
    '-(record.p == record.r)',
    'now() - (duration("1h") - now())',
    'record.t - (record.p - record.r) > 60 || -(record.p > record.r)',
  ] as const;

  it.each(NO_ANSWER.flatMap((formula) => WRAPS.map(([label, wrap]) => [formula, label, wrap] as const)))(
    '%s under %s: the words it gets alone', (formula, _label, wrap) => {
      const source = wrap.replace('@', () => formula);
      const published = refusal(celEngine.compile(formula));
      expect(published.kind).toBe('type');
      expect(refusal(celEngine.compile(source))).toEqual(published);
      expect(refusal(evaluate(source))).toEqual(refusal(evaluate(formula)));
    },
  );

  describe('nested to the depth limit', () => {
    const nest = (open: string, leaf: string, levels: number): string =>
      open.repeat(levels) + leaf + ')'.repeat(levels);
    const nested = (levels: number): string => nest('record.t - (', 'record.p - 1', levels);
    const TOO_DEEP = { kind: 'bounds', message: expect.stringMatching(/^Exceeded maxDepth \(32\)\n/) };

    it.each(WRAPS)('%s: the value it has alone, to the last level its author has', (_label, wrap) => {
      for (const [levels, value] of [[28, 49], [29, 51]] as const) {
        expect(evaluate(nested(levels))).toEqual({ ok: true, value });
        const source = wrap.replace('@', () => nested(levels));
        expect(celEngine.compile(source).ok).toBe(true);
        expect(evaluate(source)).toEqual({ ok: true, value });
      }
    });

    it.each([
      // Every author's level gains a wrapper of the engine's.
      ['30 conditions, one inside another', `${'record.a > 1 ? '.repeat(30)}record.p${' : null'.repeat(30)}`, 50],
      ['the same with null first', `${'record.a < 1 ? null : '.repeat(30)}record.p`, 50],
      // These passed publish and faulted on every row.
      ['a date against today()', nest('true == (', 'record.d == today()', 30), true],
      ['two date bindings', nest('true == (', 'record.due == previous.due', 30), true],
      ['a number the row holds as text', nest('1 - (', 'record.txt - 5', 30), 2],
    ])('%s: fits as written, so it answers', (_label, source, value) => {
      expect(celEngine.compile(source).ok).toBe(true);
      const answer = celEngine.evaluate(cel(source), { ...ctx, record: { ...record, txt: '7' } });
      expect(answer).toEqual({ ok: true, value });
    });

    it('a formula its author nested past the limit is refused as it was, position included', () => {
      const past = nested(31);
      const alone = celEngine.compile(past);
      expect(alone).toMatchObject({ ok: false, error: { ...TOO_DEEP, pos: { start: 'record.t - ('.length * 31 + 'record'.length } } });
      expect(evaluate(past)).toEqual(alone);
      for (const [label, wrap] of WRAPS) {
        const source = wrap.replace('@', () => past);
        const refused = celEngine.compile(source);
        // The author's own text is the one pointed at, so nothing was rewritten.
        expect(refused, label).toMatchObject({ ok: false, error: { ...TOO_DEEP, pos: { start: expect.any(Number) } } });
        expect(evaluate(source), label).toEqual(refused);
      }
    });

    it.each([
      ['beside null', 'record.a > 1 ? @ : null', 'record.p'],
      ['a lowered has()', '@', 'has(record.rows[0].n)'],
      ['a date', '@', 'record.d == today()'],
      ['a compared whole number', '@', '1 + 4.0 == 5'],
    ])('%s: a rewrite that would print fewer brackets gives an over-deep text no way in', (_label, wrap, leaf) => {
      const source = wrap.replace('@', nest('(', leaf, 40));
      expect(celEngine.compile(source)).toMatchObject({ ok: false, error: TOO_DEEP });
      expect(evaluate(source)).toMatchObject({ ok: false, error: TOO_DEEP });
    });

    it('the text the engine writes is refused when an author writes it, before and after its twin ran', () => {
      const twin = when(nested(29));
      const written = when(`dyn(${nested(29)})`);
      const refused = evaluate(written);
      expect(refused).toMatchObject({ ok: false, error: TOO_DEEP });
      expect(evaluate(twin)).toEqual({ ok: true, value: 51 });
      expect(evaluate(written)).toEqual(refused);
      expect(celEngine.compile(written)).toEqual(refused);
      const deepDate = nest('true == (', 'date(record.d) == today()', 30);
      expect(evaluate(nest('true == (', 'record.d == today()', 30))).toEqual({ ok: true, value: true });
      expect(evaluate(deepDate)).toMatchObject({ ok: false, error: TOO_DEEP });
    });

    it('the other bounds get no room: one node too many with the wrapper is still refused', () => {
      const long = Array.from({ length: 127 }, () => 'record.p').join(' + ');
      expect(refusal(celEngine.compile(when(long)))).toEqual({ kind: 'bounds', says: 'Exceeded maxAstNodes (256)' });
    });

    it('the other readers of a formula follow: the parse for a filter, and the root names', () => {
      expect(parseCelToAst(when(nested(29)))).not.toBeNull();
      expect(collectCelRootIdentifiers(when(nested(29)))).toEqual({ ok: true, roots: ['record'] });
      expect(parseCelToAst(when(nested(31)))).toBeNull();
      expect(collectCelRootIdentifiers(when(nested(31))).ok).toBe(false);
    });

    it('the typed checks read a deep formula only where its author stays in the limit', () => {
      const fields = { s: 'string' } as const;
      const fault = 'record.s > 5';
      const alone = firstTypeMismatch(nest('true == (', fault, 5), fields);
      expect(alone).not.toBeNull();
      expect(firstTypeMismatch(nest('true == (', fault, 30), fields)).toEqual(alone);
      expect(firstTypeMismatch(nest('true == (', fault, 31), fields)).toBeNull();
    });
  });

  it.each([
    ['record.t - (record.p - record.r)', 70],
    ['-(record.p - record.r)', -30],
    ['-(record.p > record.r ? record.p : record.r)', -50],
    ['record.r > 1 == (record.p > record.r)', true],
    ['(2.5 - 1) % (1e-10 + 5)', 1.5],
  ])('%s keeps its value under every condition, and nothing is logged', (formula, value) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const [label, wrap] of WRAPS) {
        const source = wrap.replace('@', () => formula);
        expect(celEngine.compile(source).ok, label).toBe(true);
        expect(evaluate(source), label).toEqual({ ok: true, value });
      }
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it('a fault only a row raises is still no refusal at publish', () => {
    const written = 'now() - (duration("1h") - record.at)';
    for (const source of [written, when(written)]) {
      expect(celEngine.compile(source).ok).toBe(true);
      expect(evaluate(source)).toMatchObject({ ok: false, error: { kind: 'runtime' } });
    }
  });
});
