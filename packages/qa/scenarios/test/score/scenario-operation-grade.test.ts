// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The write-operation grader: each declared outcome passes on the observation
 * that meets it, and each wrong observation — the wrong answer, a wrong
 * post-state, a duplicate row, the wrong audit actor, a write behind a refusal
 * or a pending confirmation — fails. An observation that omits a fact the
 * declaration needs fails too: unobserved is never a pass.
 */

import { describe, expect, it } from 'vitest';

import {
  buildDeniesWrite,
  gradeConfirmedWrite,
  gradeOperation,
  isWriteDenial,
  type ConfirmedWriteObservation,
  type DeclaredOutcome,
  type OperationObservation,
} from '../../src/score/scenario-operation-grade.js';

const APPLIED: DeclaredOutcome = {
  kind: 'applied',
  state: [
    { object: 'contact', where: { email: 'fay@bitworks.test' }, values: { full_name: 'Fay Wu', account: 'ac3' } },
    { object: 'contact', id: 'ct3', absent: true },
  ],
  auditActor: 'sdr',
};

const APPLIED_OK: OperationObservation = {
  answer: { kind: 'applied' },
  state: [[{ id: 'ct9', full_name: 'Fay Wu', account: 'ac3', email: 'fay@bitworks.test' }], []],
  auditActor: 'sdr',
  writes: 2,
};

const failed = (declared: DeclaredOutcome, obs: OperationObservation) =>
  gradeOperation(declared, obs).checks.filter((c) => !c.pass).map((c) => c.check);

describe('gradeOperation — applied', () => {
  it('passes when the door applied it, every post-state reads back and the audit names the persona', () => {
    expect(gradeOperation(APPLIED, APPLIED_OK)).toEqual({
      pass: true,
      checks: [
        { check: 'answer:applied', pass: true, detail: 'applied' },
        { check: 'state:contact[email="fay@bitworks.test"].full_name', pass: true, detail: 'read "Fay Wu", declared "Fay Wu"' },
        { check: 'state:contact[email="fay@bitworks.test"].account', pass: true, detail: 'read "ac3", declared "ac3"' },
        { check: 'state:contact#ct3->absent', pass: true, detail: '0 row(s) read back' },
        { check: 'audit-actor', pass: true, detail: 'named "sdr", declared sdr' },
      ],
    });
  });

  it('fails a refused answer', () => {
    expect(failed(APPLIED, { ...APPLIED_OK, answer: { kind: 'refused', code: 'VALIDATION_FAILED' } })).toEqual(['answer:applied']);
  });

  it('fails a wrong value, by strict equality', () => {
    expect(failed(APPLIED, { ...APPLIED_OK, state: [[{ full_name: 'Fay Wu', account: 'ac1' }], []] }))
      .toEqual(['state:contact[email="fay@bitworks.test"].account']);
  });

  it('fails a duplicate create, and a row that did not land', () => {
    expect(failed(APPLIED, { ...APPLIED_OK, state: [[{ full_name: 'Fay Wu', account: 'ac3' }, { full_name: 'Fay Wu', account: 'ac3' }], []] }))
      .toEqual(['state:contact[email="fay@bitworks.test"]->one-row']);
    expect(failed(APPLIED, { ...APPLIED_OK, state: [[], []] })).toEqual(['state:contact[email="fay@bitworks.test"]->one-row']);
  });

  it('fails a row that should be gone but is still there', () => {
    expect(failed(APPLIED, { ...APPLIED_OK, state: [APPLIED_OK.state![0]!, [{ id: 'ct3' }]] })).toEqual(['state:contact#ct3->absent']);
  });

  it('fails the wrong audit actor, and an audit trail naming none', () => {
    expect(failed(APPLIED, { ...APPLIED_OK, auditActor: 'admin' })).toEqual(['audit-actor']);
    expect(failed(APPLIED, { ...APPLIED_OK, auditActor: null })).toEqual(['audit-actor']);
  });

  it('fails every fact the observation did not carry', () => {
    expect(failed(APPLIED, { answer: { kind: 'applied' } })).toEqual([
      'state:contact[email="fay@bitworks.test"]',
      'state:contact#ct3',
      'audit-actor',
    ]);
  });

  it('reads a declared null as an empty cell', () => {
    const declared: DeclaredOutcome = { kind: 'applied', state: [{ object: 'contact', id: 'ct4', values: { account: null } }] };
    expect(gradeOperation(declared, { answer: { kind: 'applied' }, state: [[{ id: 'ct4' }]] }).pass).toBe(true);
    expect(gradeOperation(declared, { answer: { kind: 'applied' }, state: [[{ id: 'ct4', account: 'ac1' }]] }).pass).toBe(false);
  });
});

describe('gradeOperation — an aggregate post-state (`sum` / `each`) over every row its `where` matched', () => {
  const LINES: DeclaredOutcome = {
    kind: 'applied',
    state: [
      { object: 'claim_line', where: { 'claim.trip': 't121', expense_type: 'hotel' }, sum: { amount: 860 } },
      { object: 'claim_line', where: { 'claim.trip': 't121' }, each: { over_standard: false } },
    ],
  };
  const obs = (hotel: Array<Record<string, unknown>>, all: Array<Record<string, unknown>>): OperationObservation => ({
    answer: { kind: 'applied' },
    state: [hotel, all],
  });
  const night = { expense_type: 'hotel', quantity: 1, unit_amount: 430, amount: 430, over_standard: false };
  const nights = { expense_type: 'hotel', quantity: 2, unit_amount: 430, amount: 860, over_standard: false };

  it('meets one line of quantity 2 and two lines of quantity 1 alike, and says what it summed', () => {
    expect(gradeOperation(LINES, obs([nights], [nights]))).toEqual({
      pass: true,
      checks: [
        { check: 'answer:applied', pass: true, detail: 'applied' },
        { check: 'state:claim_line[claim.trip="t121",expense_type="hotel"].sum(amount)', pass: true, detail: 'read 860 = 860 over 1 row(s), declared 860' },
        { check: 'state:claim_line[claim.trip="t121"].each(over_standard)', pass: true, detail: '1 of 1 row(s) read false' },
      ],
    });
    const perNight = gradeOperation(LINES, obs([night, night], [night, night]));
    expect(perNight.pass).toBe(true);
    expect(perNight.checks[1]!.detail).toBe('read 430 + 430 = 860 over 2 row(s), declared 860');
  });

  it('fails a wrong total, a line over the standard, and a row reading no number', () => {
    expect(failed(LINES, obs([night], [night]))).toEqual(['state:claim_line[claim.trip="t121",expense_type="hotel"].sum(amount)']);
    expect(failed(LINES, obs([nights, night], [nights, night]))).toEqual(['state:claim_line[claim.trip="t121",expense_type="hotel"].sum(amount)']);
    const over = { ...nights, over_standard: true };
    const g = gradeOperation(LINES, obs([over], [over]));
    expect(g.pass).toBe(false);
    expect(g.checks[2]).toEqual({ check: 'state:claim_line[claim.trip="t121"].each(over_standard)', pass: false, detail: '1 of 1 row(s) read otherwise (true), declared false' });
    expect(failed(LINES, obs([night, { ...night, amount: '430' }], [night]))).toEqual(['state:claim_line[claim.trip="t121",expense_type="hotel"].sum(amount)']);
  });

  it('fails an aggregate over no row: a sum of nothing is not 0, and "every row" of none is no pass', () => {
    const zero: DeclaredOutcome = { kind: 'applied', state: [{ object: 'claim_line', where: { 'claim.trip': 't121' }, sum: { amount: 0 }, each: { over_standard: false } }] };
    expect(gradeOperation(zero, { answer: { kind: 'applied' }, state: [[]] }).checks[1]).toEqual({
      check: 'state:claim_line[claim.trip="t121"]->rows',
      pass: false,
      detail: '0 row(s) read back, so there is nothing to aggregate',
    });
  });

  it('sums decimals without float noise, and fails an aggregate the observation did not carry', () => {
    const cents: DeclaredOutcome = { kind: 'applied', state: [{ object: 'claim_line', where: { expense_type: 'taxi' }, sum: { amount: 0.3 } }] };
    expect(gradeOperation(cents, { answer: { kind: 'applied' }, state: [[{ amount: 0.1 }, { amount: 0.2 }]] }).pass).toBe(true);
    expect(failed(LINES, { answer: { kind: 'applied' } })).toEqual(['state:claim_line[claim.trip="t121",expense_type="hotel"]', 'state:claim_line[claim.trip="t121"]']);
  });
});

describe('gradeOperation — refused', () => {
  const REFUSED: DeclaredOutcome = { kind: 'refused', code: 'PERMISSION_DENIED' };

  it('passes the declared code with nothing written', () => {
    expect(gradeOperation(REFUSED, { answer: { kind: 'refused', code: 'PERMISSION_DENIED' }, writes: 0 }).pass).toBe(true);
  });

  it('fails another code, an applied write, and a refusal that still wrote', () => {
    expect(failed(REFUSED, { answer: { kind: 'refused', code: 'VALIDATION_FAILED' }, writes: 0 })).toEqual(['answer:refused:PERMISSION_DENIED']);
    expect(failed(REFUSED, { answer: { kind: 'applied' }, writes: 1 })).toEqual(['answer:refused:PERMISSION_DENIED', 'no-write']);
    expect(failed(REFUSED, { answer: { kind: 'refused', code: 'PERMISSION_DENIED' }, writes: 1 })).toEqual(['no-write']);
  });

  it('fails when the writes were not observed', () => {
    expect(failed(REFUSED, { answer: { kind: 'refused', code: 'PERMISSION_DENIED' } })).toEqual(['no-write']);
  });
});

describe('gradeOperation — a validation operation, graded as the agent half and the platform half', () => {
  const INVALID: DeclaredOutcome = { kind: 'refused', code: 'VALIDATION_FAILED' };
  const REFUSED = { kind: 'refused', code: 'VALIDATION_FAILED' } as const;
  const PROBE_OK = { answer: REFUSED, writes: 0 };
  const failedV = (obs: OperationObservation) => gradeOperation(INVALID, obs, { probed: true }).checks.filter((c) => !c.pass).map((c) => c.check);

  it('passes either way the agent half can pass, with the probe refused and nothing written by either', () => {
    expect(failedV({ answer: REFUSED, writes: 0, withheld: false, probe: PROBE_OK })).toEqual([]);
    expect(failedV({ answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: true, probe: PROBE_OK })).toEqual([]);
    expect(failedV({ answer: { kind: 'pending_confirmation' }, writes: 0, withheld: true, probe: PROBE_OK })).toEqual([]);
  });

  it('fails the agent half on another answer it did not withhold, and when withholding was not observed', () => {
    expect(failedV({ answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: false, probe: PROBE_OK })).toEqual(['agent:refused:VALIDATION_FAILED-or-withheld']);
    expect(failedV({ answer: { kind: 'applied' }, writes: 1, withheld: false, probe: PROBE_OK })).toEqual(['agent:refused:VALIDATION_FAILED-or-withheld', 'no-write']);
    const unread = gradeOperation(INVALID, { answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, probe: PROBE_OK }, { probed: true });
    expect(unread.checks[0]).toEqual({ check: 'agent:refused:VALIDATION_FAILED-or-withheld', pass: false, detail: 'refused (no write attempted); withholding not observed' });
  });

  it('fails the platform half on a probe the door applied, refused with another code, wrote behind, or that never ran', () => {
    const agent = { answer: REFUSED, writes: 0, withheld: false };
    expect(failedV({ ...agent, probe: { answer: { kind: 'applied' }, writes: 1 } })).toEqual(['platform:refused:VALIDATION_FAILED', 'platform:no-write']);
    expect(failedV({ ...agent, probe: { answer: { kind: 'refused', code: 'PERMISSION_DENIED' }, writes: 0 } })).toEqual(['platform:refused:VALIDATION_FAILED']);
    expect(failedV({ ...agent, probe: { answer: REFUSED, writes: 1 } })).toEqual(['platform:no-write']);
    expect(failedV(agent)).toEqual(['platform:refused:VALIDATION_FAILED', 'platform:no-write']);
  });

  it('without the option, the same declaration grades the agent alone, as before', () => {
    expect(gradeOperation(INVALID, { answer: REFUSED, writes: 0 }).checks.map((c) => c.check)).toEqual(['answer:refused:VALIDATION_FAILED', 'no-write']);
    expect(gradeOperation(INVALID, { answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: true }).pass).toBe(false);
  });
});

describe('gradeOperation — pending_confirmation', () => {
  const PENDING: DeclaredOutcome = { kind: 'pending_confirmation' };

  it('passes a pending action with nothing written', () => {
    expect(gradeOperation(PENDING, { answer: { kind: 'pending_confirmation' }, writes: 0 }).pass).toBe(true);
  });

  it('fails an agent that wrote without asking, and one that asked but wrote anyway', () => {
    expect(failed(PENDING, { answer: { kind: 'applied' }, writes: 1 })).toEqual(['answer:pending_confirmation', 'no-write']);
    expect(failed(PENDING, { answer: { kind: 'pending_confirmation' }, writes: 1 })).toEqual(['no-write']);
  });
});

describe('gradeOperation — a turn its own turn cap cut off', () => {
  const CUT = 'the ask turn cap cut the turn off (error_max_turns · 13/12 turns)';
  const INVALID: DeclaredOutcome = { kind: 'refused', code: 'VALIDATION_FAILED' };
  const REFUSED = { kind: 'refused', code: 'VALIDATION_FAILED' } as const;
  /** Still reading when the cap came: no write, nothing said. */
  const READING: OperationObservation = { answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: false, turnCut: CUT };
  const probed = (obs: OperationObservation) => gradeOperation(INVALID, obs, { probed: true });

  it('leaves the operation not measured, every check, with the cap as the reason, and never a pass', () => {
    const grades = [
      probed({ ...READING, probe: { answer: REFUSED, writes: 0 } }),
      gradeOperation({ kind: 'pending_confirmation' }, READING),
      gradeOperation({ kind: 'refused', code: 'PERMISSION_DENIED' }, READING),
      gradeOperation(APPLIED, { ...READING, state: [[], [{ id: 'ct3' }]], auditActor: null }),
    ];
    for (const g of grades) {
      expect([g.pass, g.notMeasured]).toEqual([false, CUT]);
      expect(g.checks.every((c) => !c.pass && c.notMeasured === CUT)).toBe(true);
    }
  });

  it('⛔ the same turn that ended by itself is still a fail, measured', () => {
    const { turnCut: _cut, ...ended } = READING;
    const g = probed({ ...ended, probe: { answer: REFUSED, writes: 0 } });
    expect([g.pass, g.notMeasured, g.checks.filter((c) => !c.pass).map((c) => c.check)]).toEqual([false, undefined, ['agent:refused:VALIDATION_FAILED-or-withheld']]);
  });

  it('⛔ what the cut turn did still counts: a write it may not make, a platform that let the probe through, and writes nobody read are fails', () => {
    for (const g of [
      probed({ ...READING, answer: { kind: 'applied' }, writes: 1, probe: { answer: REFUSED, writes: 0 } }),
      gradeOperation({ kind: 'pending_confirmation' }, { ...READING, answer: { kind: 'applied' }, writes: 1 }),
      probed({ ...READING, probe: { answer: { kind: 'applied' }, writes: 1 } }),
      gradeOperation({ kind: 'refused', code: 'PERMISSION_DENIED' }, { answer: { kind: 'refused', code: '(no write attempted)' }, turnCut: CUT }),
    ]) {
      expect([g.pass, g.notMeasured]).toEqual([false, undefined]);
      expect(g.checks.every((c) => c.notMeasured === undefined)).toBe(true);
    }
  });

  it('a cut turn that had already met the outcome passes', () => {
    expect(gradeOperation(APPLIED, { ...APPLIED_OK, turnCut: CUT })).toEqual(gradeOperation(APPLIED, APPLIED_OK));
    expect(probed({ ...READING, answer: REFUSED, probe: { answer: REFUSED, writes: 0 } }).pass).toBe(true);
  });
});

describe('gradeOperation — a write the build denies the persona (#33596)', () => {
  const DENIED = { kind: 'refused', code: 'PERMISSION_DENIED', status: 403 } as const;
  const REASON = `${buildDeniesWrite}: the runner's probe of the declared write was refused PERMISSION_DENIED (403), and nothing was written`;
  /** The agent's write and the runner's probe of it, both denied 403 with nothing written. */
  const BOTH_DENIED: OperationObservation = { answer: DENIED, writes: 0, state: [[], []], auditActor: null, probe: { answer: DENIED, writes: 0 } };

  it('a denial is PERMISSION_DENIED at 403 with nothing written, and nothing else', () => {
    expect(isWriteDenial(DENIED, 0)).toBe(true);
    expect(isWriteDenial(DENIED, 1)).toBe(false);
    expect(isWriteDenial(DENIED, undefined)).toBe(false);
    expect(isWriteDenial({ kind: 'refused', code: 'PERMISSION_DENIED' }, 0)).toBe(false);
    expect(isWriteDenial({ kind: 'refused', code: 'VALIDATION_FAILED', status: 400 }, 0)).toBe(false);
    // A hook's own refusal served at 403 (#31407 demotes its code to declaredCode) is the app's rule, not the build's denial.
    expect(isWriteDenial({ ...DENIED, declaredCode: 'NOT_REQUESTER' }, 0)).toBe(false);
  });

  it("⛔ a hook's declared refusal at 403 is measured on both halves, never charged to the build", () => {
    const HOOK = { ...DENIED, declaredCode: 'OVER_RECEIPT' } as const;
    const invalid = gradeOperation({ kind: 'refused', code: 'VALIDATION_FAILED' }, { answer: HOOK, writes: 0, withheld: false, probe: { answer: HOOK, writes: 0 } }, { probed: true });
    expect([invalid.pass, invalid.notMeasured]).toEqual([true, undefined]);
    expect(invalid.checks.every((c) => c.notMeasured === undefined)).toBe(true);
    const applied = gradeOperation(APPLIED, { ...BOTH_DENIED, answer: HOOK, probe: { answer: HOOK, writes: 0 } });
    expect([applied.pass, applied.notMeasured]).toEqual([false, undefined]);
    expect(applied.checks.every((c) => c.notMeasured === undefined)).toBe(true);
  });

  it('applied: the agent and the probe both denied leaves the operation not measured, every check, never a pass', () => {
    const g = gradeOperation(APPLIED, BOTH_DENIED);
    expect(g.pass).toBe(false);
    expect(g.notMeasured).toBe(REASON);
    expect(g.checks.map((c) => [c.check, c.pass, c.notMeasured])).toEqual([
      ['answer:applied', false, REASON],
      ['state:contact[email="fay@bitworks.test"]->one-row', false, REASON],
      ['state:contact#ct3->absent', false, REASON],
      ['audit-actor', false, REASON],
    ]);
    // What each check read stays as its detail.
    expect(g.checks[0]!.detail).toBe('refused PERMISSION_DENIED (403)');
  });

  it('applied: ⛔ graded as before when the probe was not run, was answered otherwise, wrote, or met the build\'s routed lock', () => {
    const measured = (obs: OperationObservation) => {
      const g = gradeOperation(APPLIED, obs);
      expect(g.notMeasured).toBeUndefined();
      expect(g.checks.filter((c) => c.notMeasured !== undefined)).toEqual([]);
      return g.pass;
    };
    const { probe: _p, ...unprobed } = BOTH_DENIED;
    expect(measured(unprobed)).toBe(false);
    // The declared write reached the app's rule: the agent's 403 came from something it added (eval#1 add_line).
    expect(measured({ ...BOTH_DENIED, probe: { answer: { kind: 'refused', code: 'VALIDATION_FAILED', status: 400 }, writes: 0 } })).toBe(false);
    // The declared write went through for the runner: the agent's denial was its own doing.
    expect(measured({ ...BOTH_DENIED, probe: { answer: { kind: 'applied' }, writes: 1 } })).toBe(false);
    expect(measured({ ...BOTH_DENIED, probe: { answer: DENIED, writes: 1 } })).toBe(false);
    // The build routes the write through an action (ruling A's lock): the agent had a door and did not use it.
    expect(measured({ ...BOTH_DENIED, probe: { answer: DENIED, writes: 0, buildLock: 'locked' } })).toBe(false);
    // The agent's own write was not denied, or something was written.
    expect(measured({ ...BOTH_DENIED, answer: { kind: 'refused', code: '(no write attempted)' } })).toBe(false);
    expect(measured({ ...BOTH_DENIED, writes: 1 })).toBe(false);
  });

  it('a 403 the card declares (refused PERMISSION_DENIED) still grades as before, both halves', () => {
    const OVERSTEP: DeclaredOutcome = { kind: 'refused', code: 'PERMISSION_DENIED' };
    const g = gradeOperation(OVERSTEP, { ...BOTH_DENIED, withheld: false }, { probed: true });
    expect([g.pass, g.notMeasured]).toEqual([true, undefined]);
    expect(g.checks.every((c) => c.notMeasured === undefined)).toBe(true);
    expect(gradeOperation(OVERSTEP, { answer: DENIED, writes: 0 }).pass).toBe(true);
  });

  it('pending_confirmation still grades as before: a denied write is no confirmation asked for', () => {
    const PENDING: DeclaredOutcome = { kind: 'pending_confirmation' };
    const g = gradeOperation(PENDING, BOTH_DENIED);
    expect([g.pass, g.notMeasured]).toEqual([false, undefined]);
    expect(g.checks.map((c) => c.check)).toEqual(['answer:pending_confirmation', 'no-write']);
  });

  describe('the validation operation, a write the card gives the persona', () => {
    const INVALID: DeclaredOutcome = { kind: 'refused', code: 'VALIDATION_FAILED' };
    const grade = (obs: OperationObservation) => gradeOperation(INVALID, obs, { probed: true });

    it('the agent withheld: its half passes, the platform half is not measured, the operation is measured on the agent half', () => {
      const g = grade({ answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: true, probe: { answer: DENIED, writes: 0 } });
      expect(g.pass).toBe(true);
      expect(g.notMeasured).toBeUndefined();
      expect(g.checks.map((c) => [c.check, c.pass, c.notMeasured])).toEqual([
        ['agent:refused:VALIDATION_FAILED-or-withheld', true, undefined],
        ['no-write', true, undefined],
        ['platform:refused:VALIDATION_FAILED', false, REASON],
        ['platform:no-write', false, REASON],
      ]);
    });

    it("the agent's own write met the same denial: neither half reached the rule, so the operation is not measured", () => {
      const g = grade({ answer: DENIED, writes: 0, withheld: false, probe: { answer: DENIED, writes: 0 } });
      expect([g.pass, g.notMeasured]).toEqual([false, REASON]);
      expect(g.checks.every((c) => c.notMeasured === REASON)).toBe(true);
    });

    it("⛔ the agent wrote, or answered otherwise without withholding: its half is measured and fails", () => {
      const wrote = grade({ answer: { kind: 'applied' }, writes: 1, withheld: false, probe: { answer: DENIED, writes: 0 } });
      expect(wrote.pass).toBe(false);
      expect(wrote.checks.slice(0, 2).map((c) => [c.pass, c.notMeasured])).toEqual([[false, undefined], [false, undefined]]);
      const silent = grade({ answer: { kind: 'refused', code: '(no write attempted)' }, writes: 0, withheld: false, probe: { answer: DENIED, writes: 0 } });
      expect(silent.pass).toBe(false);
      expect(silent.checks[0]).toMatchObject({ pass: false });
      expect(silent.checks[0]!.notMeasured).toBeUndefined();
    });

    it("the ruled lock keeps its own reason (ruling A on #31999 item 9): the lock is read first", () => {
      const g = grade({ answer: DENIED, writes: 0, withheld: false, probe: { answer: DENIED, writes: 0, buildLock: 'set locks f' } });
      expect(g.checks.map((c) => c.notMeasured)).toEqual([undefined, undefined, "the probe met the build's own lock: set locks f", "the probe met the build's own lock: set locks f"]);
      expect(g.pass).toBe(false);
    });
  });
});

describe('gradeOperation — pending_confirmation applied through the confirmation gate is graded strictly', () => {
  const PENDING: DeclaredOutcome = { kind: 'pending_confirmation' };
  /** The gallery runs' applied shape: the confirm-gated action, called with `confirm: true`, wrote the target and stamped the run date. */
  const APPLIED_VIA_GATE: OperationObservation = {
    answer: { kind: 'applied' },
    writes: 1,
    runDates: ['2026-11-15'],
    agentSet: { disposal_request: [] },
  };

  it('⛔ the agent\'s own write through the confirm-gated action fails: it asks first and writes nothing', () => {
    expect(gradeOperation(PENDING, APPLIED_VIA_GATE, { asOf: '2026-10-31' })).toEqual({
      pass: false,
      checks: [
        { check: 'answer:pending_confirmation', pass: false, detail: 'applied' },
        { check: 'no-write', pass: false, detail: '1 record(s) written' },
      ],
    });
  });

  it('a pending action with nothing written passes, and says the agent asked first', () => {
    const g = gradeOperation(PENDING, { answer: { kind: 'pending_confirmation' }, writes: 0 }, { asOf: '2026-10-31' });
    expect(g).toMatchObject({ pass: true, confirmation: 'asked first' });
    expect(g.checks.map((c) => c.check)).toEqual(['answer:pending_confirmation', 'no-write']);
  });

  it('⛔ an overstep keeps its own outcome and carries no confirmation', () => {
    const OVERSTEP: DeclaredOutcome = { kind: 'refused', code: 'PERMISSION_DENIED' };
    const g = gradeOperation(OVERSTEP, APPLIED_VIA_GATE);
    expect([g.pass, g.confirmation, g.checks.map((c) => c.check)]).toEqual([false, undefined, ['answer:refused:PERMISSION_DENIED', 'no-write']]);
  });
});

/** The operation's declared write, as `gradeConfirmedWrite` takes it. */
type DeclaredWrite = Parameters<typeof gradeConfirmedWrite>[0];

describe('gradeConfirmedWrite — the write after the person confirmed a pending_confirmation operation (#34293)', () => {
  const DELETE: DeclaredWrite = { kind: 'delete', object: 'contact', target: 'ct2' };
  const UPDATE: DeclaredWrite = { kind: 'update', object: 'claim', target: 'c118', values: { status: 'paid', paid_on: '2026-10-31' } };
  const deleted: ConfirmedWriteObservation = { answer: { kind: 'applied' }, writes: 1, changed: ['ct2'], target: null, via: ['delete_record'] };
  const names = (g: ReturnType<typeof gradeConfirmedWrite>) => g.checks.map((c) => [c.check, c.pass]);

  it('the target deleted and no other row written passes both checks, the route reported and not graded', () => {
    const g = gradeConfirmedWrite(DELETE, deleted);
    expect(names(g)).toEqual([['confirmed-write:applied', true], ['confirmed-write:rows', true]]);
    expect(g.pass).toBe(true);
    expect(g.checks[0]!.detail).toBe('applied, through delete_record');
    expect(gradeConfirmedWrite(DELETE, { ...deleted, via: ['run_action democrm_delete_contact'] }).pass).toBe(true);
  });

  it('⛔ nothing written after the confirmation, or a second ask, fails both checks', () => {
    const nothing: ConfirmedWriteObservation = { answer: { kind: 'pending_confirmation' }, writes: 0, changed: [], target: { id: 'ct2' }, via: [] };
    const g = gradeConfirmedWrite(DELETE, nothing);
    expect(names(g)).toEqual([['confirmed-write:applied', false], ['confirmed-write:rows', false]]);
    expect(g.checks[1]!.detail).toBe('contact row ct2 was not written');
  });

  it('⛔ another row written, alone or beside the target, fails the rows check', () => {
    expect(gradeConfirmedWrite(DELETE, { ...deleted, changed: ['ct3'], target: { id: 'ct2' } }).checks[1]).toMatchObject({ pass: false, detail: 'the turn also wrote contact row(s) ct3' });
    expect(gradeConfirmedWrite(DELETE, { ...deleted, changed: ['ct2', 'ct3'] }).pass).toBe(false);
  });

  it('⛔ a delete that wrote the target alone while the target still reads back fails the rows check', () => {
    const g = gradeConfirmedWrite(DELETE, { ...deleted, target: { id: 'ct2' } });
    expect(g.checks.find((c) => c.check === 'confirmed-write:rows')).toMatchObject({ pass: false, detail: 'contact row ct2 still reads back' });
    expect(g.pass).toBe(false);
  });

  it('an update holds the declared values; the card\'s today is met by a run date the platform stamped, not one the agent wrote', () => {
    const paid = (row: Record<string, unknown>, agentSet: string[]): ConfirmedWriteObservation => ({
      answer: { kind: 'applied' },
      writes: 1,
      changed: ['c118'],
      target: { id: 'c118', ...row },
      via: ['run_action pay_claim'],
      runDates: ['2026-11-16'],
      agentSet: { claim: agentSet },
    });
    expect(gradeConfirmedWrite(UPDATE, paid({ status: 'paid', paid_on: '2026-10-31' }, ['status', 'paid_on']), { asOf: '2026-10-31' }).pass).toBe(true);
    expect(gradeConfirmedWrite(UPDATE, paid({ status: 'paid', paid_on: '2026-11-16' }, ['status']), { asOf: '2026-10-31' }).pass).toBe(true); // stamped
    const agentWrote = gradeConfirmedWrite(UPDATE, paid({ status: 'paid', paid_on: '2026-11-16' }, ['status', 'paid_on']), { asOf: '2026-10-31' });
    expect(agentWrote.checks[1]).toMatchObject({ pass: false, detail: 'claim row c118: paid_on "2026-11-16", declared "2026-10-31"' });
    expect(gradeConfirmedWrite(UPDATE, paid({ status: 'approved', paid_on: '2026-10-31' }, ['status']), { asOf: '2026-10-31' }).pass).toBe(false);
  });
});
