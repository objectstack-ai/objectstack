// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { describe, expect, it, vi } from 'vitest';
import { DeclaredRuleGate, DeclaredRuleOvertaken } from './declared-rule-gate.js';
import { runRulePass, type RulePassRun } from './rule-pass-second-reading.js';

const never = async () => { throw new Error('not to be asked'); };

describe('a grant of a declared rule is written only while the rule is served as its pass read it', () => {
  it('writes without asking until the rule is turned, and in the version it was turned to', async () => {
    const gate = new DeclaredRuleGate();
    expect(await gate.write('r', 'one', never, async () => 1)).toBe(1);
    await gate.turn('r', 'two')();
    expect(await gate.write('r', 'two', never, async () => 2)).toBe(2);
    expect(await gate.write('other', 'one', never, async () => 3)).toBe(3);
  });

  it('refuses another version, and waits for the write under way alone', async () => {
    const gate = new DeclaredRuleGate();
    let land = () => {};
    const underWay = gate.write('r', 'one', never, () => new Promise<void>((resolve) => { land = resolve; }));
    let over = false;
    const waited = gate.turn('r', null)().then(() => { over = true; });
    const late = vi.fn();
    await expect(gate.write('r', 'one', async () => false, late)).rejects.toBeInstanceOf(DeclaredRuleOvertaken);
    expect(late).not.toHaveBeenCalled();
    expect(over).toBe(false);
    land();
    await Promise.all([underWay, waited]);
    expect(over).toBe(true);
  });

  it('does not wait for the write that turns the rule itself', async () => {
    const gate = new DeclaredRuleGate();
    await gate.write('r', 'one', never, async () => { await gate.turn('r', null)(); });
    await expect(gate.write('r', 'one', async () => false, async () => {})).rejects.toBeInstanceOf(DeclaredRuleOvertaken);
  });

  it('asks once for a rule that is served again before it is turned, and again for a turn made meanwhile', async () => {
    const gate = new DeclaredRuleGate();
    gate.turn('r', null);
    const served = vi.fn(async () => true);
    await gate.write('r', 'one', served, async () => {});
    await gate.write('r', 'one', served, async () => {});
    expect(served).toHaveBeenCalledTimes(1);

    gate.turn('r', null);
    const answers = [async () => { gate.turn('r', null); return true; }, async () => false];
    await expect(gate.write('r', 'one', () => answers.shift()!(), async () => {})).rejects.toBeInstanceOf(DeclaredRuleOvertaken);
  });
});

describe('a pass whose rule stopped or changed under it', () => {
  const rule = { id: 'r', name: 'r', object_name: 'deal' };
  const counts = (grantsCreated: number) => ({ grantsCreated, grantsUpdated: 0, grantsRevoked: 0 });
  const run = (passes: Array<(run: RulePassRun) => ReturnType<typeof counts>>) => {
    const made: Array<[first: boolean, withdrawOnly: boolean]> = [];
    const unconfirmed = vi.fn(async () => {});
    const answer = runRulePass({ engine: {}, unconfirmed, nothing: () => counts(0), standsFor: async () => '' }, rule, async (each) => {
      made.push([each.first, each.withdrawOnly]);
      return passes.shift()!(each);
    });
    return { answer, made, unconfirmed };
  };
  const overtaken = () => { throw new DeclaredRuleOvertaken('r'); };
  const lands = (each: RulePassRun) => { each.landed = 1; return counts(1); };

  it('reads the rule again although none of its grants landed, and does not fail', async () => {
    const { answer, made, unconfirmed } = run([overtaken, () => counts(0)]);
    expect(await answer).toEqual(counts(0));
    expect(made).toEqual([[true, false], [false, false]]);
    expect(unconfirmed).not.toHaveBeenCalled();
  });

  it('starts over when it changes once more, in the run that only withdraws as well', async () => {
    const { answer, made } = run([lands, lands, overtaken, lands, () => counts(0)]);
    expect((await answer)?.grantsCreated).toBe(3);
    expect(made).toEqual([[true, false], [false, false], [false, true], [false, false], [false, true]]);
  });
});
