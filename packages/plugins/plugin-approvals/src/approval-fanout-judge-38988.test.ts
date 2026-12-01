// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38988 item 3, maintainer ruling 7329430078] The fan-out-aware judge, on
 * fixtures: which branch a run that ended left open, from which a step can
 * still follow. The real-engine pins live in
 * `approval-fanout-late-steps-38988.test.ts` (the last describe).
 */

import { describe, it, expect } from 'vitest';
import { openBranchAtEnd, runFlowBody, type FanOutEdge, type FanOutStep } from './approval-fanout-judge.js';

const e = (source: string, target: string, extra: Partial<Record<keyof FanOutEdge, unknown>> = {}): FanOutEdge => ({ source, target, ...extra });
const ok = (nodeId: string, extra: Record<string, unknown> = {}): FanOutStep => ({ nodeId, status: 'success', ...extra });
const failed = (nodeId: string, extra: Record<string, unknown> = {}): FanOutStep => ({ nodeId, status: 'failure', ...extra });
const LATE = Symbol('late');
const late = (step: FanOutStep): FanOutStep => ({ ...step, [LATE]: true }) as FanOutStep;
const isLate = (s: FanOutStep) => (s as any)[LATE] === true;
const between = (...nodes: string[]) => (n: string) => nodes.includes(n);

/** first (a step) then `fork`, which fans out to `note` (to the end) and `late` (to the second step). */
const FORK = { edges: [e('start', 'first'), e('first', 'fork', { label: 'approve' }), e('first', 'end', { label: 'reject' }), e('fork', 'note'), e('fork', 'late'), e('note', 'end'), e('late', 'second')] };
const LOG = [ok('start'), ok('first'), ok('fork'), failed('note')];

describe('[#38988] openBranchAtEnd: a branch of a fan-out open at the run\'s end', () => {
  it('a fan-out taken, one branch logged and another not, a step can follow the other: that branch is open', () => {
    expect(openBranchAtEnd({ steps: LOG, late: isLate, body: FORK, standsBetween: between('first', 'fork', 'late') })).toBe('late');
  });

  it('no step can follow the branch that had not finished: nothing is open', () => {
    expect(openBranchAtEnd({ steps: LOG, late: isLate, body: FORK, standsBetween: between('first', 'fork') })).toBeUndefined();
  });

  it('every branch of the fan-out was logged by the end: nothing is open', () => {
    const steps = [...LOG, failed('late')];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('first', 'fork', 'late') })).toBeUndefined();
  });

  it('a branch logged only after the run ended was open at it', () => {
    const steps = [...LOG, late(failed('late'))];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('first', 'fork', 'late') })).toBe('late');
  });

  it('read off the log alone where the body cannot be read: a step logged after the end, where a step can follow it', () => {
    const steps = [...LOG, late(failed('late'))];
    expect(openBranchAtEnd({ steps, late: isLate, body: null, standsBetween: between('late') })).toBe('late');
    expect(openBranchAtEnd({ steps: LOG, late: isLate, body: null, standsBetween: between('late') })).toBeUndefined();
  });

  it('a node that routes by its decision takes one label: the label it did not take is no open branch', () => {
    const body = { edges: [e('first', 'note', { label: 'approve' }), e('first', 'late', { label: 'reject' }), e('late', 'second')] };
    const steps = [ok('start'), ok('first'), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'late') })).toBeUndefined();
  });

  it('two out-edges of the one label it took run together: the other is open', () => {
    const body = { edges: [e('first', 'note', { label: 'approve' }), e('first', 'late', { label: 'approve' }), e('first', 'end', { label: 'reject' })] };
    const steps = [ok('start'), ok('first'), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'late') })).toBe('late');
  });

  it('a group of which no target was logged was not taken', () => {
    const body = { edges: [e('first', 'a', { label: 'reject' }), e('first', 'b', { label: 'reject' }), e('first', 'note', { label: 'approve' })] };
    const steps = [ok('start'), ok('first'), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('a', 'b') })).toBeUndefined();
  });

  it('conditional, default and fault edges are not run together', () => {
    for (const extra of [{ condition: 'x > 1' }, { isDefault: true }, { type: 'fault' }]) {
      const body = { edges: [e('fork', 'note'), e('fork', 'late', extra)] };
      const steps = [ok('fork'), failed('note')];
      expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('late') }), JSON.stringify(extra)).toBeUndefined();
    }
  });

  it('a node that failed fanned out nothing', () => {
    const steps = [ok('start'), ok('first'), failed('fork'), ok('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('late') })).toBeUndefined();
  });

  it('a region\'s steps are the region\'s: the top level is read', () => {
    const steps = [ok('start'), ok('first'), ok('fork', { parentNodeId: 'region' }), failed('note', { parentNodeId: 'region' })];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('late') })).toBeUndefined();
    const lateInRegion = [...LOG, late(failed('late', { parentNodeId: 'region' }))];
    expect(openBranchAtEnd({ steps: lateInRegion, late: isLate, body: null, standsBetween: between('late') })).toBeUndefined();
  });

  it('a branch logged before the node fanned out again is not logged after it', () => {
    const body = { edges: [e('fork', 'note'), e('fork', 'late'), e('late', 'fork')] };
    const steps = [ok('fork'), ok('late'), ok('fork'), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('late') })).toBe('late');
  });
});

describe('[#38988] runFlowBody: the body filed under the run\'s key', () => {
  const body = { edges: [] };
  it('the body under the key first, the body served under the name otherwise, `null` where none', async () => {
    expect(await runFlowBody({ getRunFlow: () => body, getFlow: async () => ({ other: true }) }, 'f')).toBe(body);
    expect(await runFlowBody({ getRunFlow: () => null, getFlow: async () => body }, 'f')).toBe(body);
    expect(await runFlowBody({ getFlow: async () => body }, 'f')).toBe(body);
    expect(await runFlowBody({ getRunFlow: () => null, getFlow: async () => null }, 'f')).toBeNull();
    expect(await runFlowBody({ getFlow: async () => body }, undefined)).toBeNull();
    expect(await runFlowBody(undefined, 'f')).toBeNull();
  });

  it('a reader that throws reads as no body', async () => {
    expect(await runFlowBody({ getRunFlow: () => { throw new Error('refused'); } }, 'f')).toBeNull();
    expect(await runFlowBody({ getFlow: async () => { throw new Error('refused'); } }, 'f')).toBeNull();
  });
});
