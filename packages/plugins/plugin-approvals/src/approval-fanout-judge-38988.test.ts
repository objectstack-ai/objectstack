// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38988 item 3, maintainer ruling 7329430078] The fan-out-aware judge, on
 * fixtures: which branch a run that ended left open, from which a step can
 * still follow. The real-engine pins live in
 * `approval-fanout-late-steps-38988.test.ts` (the last describe).
 */

import { describe, it, expect } from 'vitest';
import { approvalStepLabels, flowBodyReadable, openBranchAtEnd, runFlowBody, type FanOutEdge, type FanOutStep } from './approval-fanout-judge.js';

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

  it('two deep: a branch that logged its first node and had not logged its next is open at the next', () => {
    const body = { edges: [...FORK.edges.filter((x) => x.source !== 'late'), e('late', 'late2'), e('late2', 'second')] };
    const steps = [...LOG, ok('late')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'fork', 'late', 'late2') })).toBe('late2');
    expect(openBranchAtEnd({ steps: [...steps, ok('late2')], late: isLate, body, standsBetween: between('first', 'fork', 'late', 'late2', 'second') }),
      'and on at the step itself once the branch logged that node').toBe('second');
  });

  it('every branch of the fan-out ended by the end: nothing is open', () => {
    const steps = [...LOG, failed('late')];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('first', 'fork', 'late') })).toBeUndefined();
  });

  it('a skipped step is no node that ran: its branch is still open', () => {
    const steps = [...LOG.slice(0, 3), { nodeId: 'late', status: 'skipped' }, failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body: FORK, standsBetween: between('first', 'fork', 'late') })).toBe('late');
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

  it('a node that routes by its decision: the label recorded decides; a decision\'s label is not recorded, so every group is read (toward open)', () => {
    const body = { edges: [e('first', 'note', { label: 'approve' }), e('first', 'late', { label: 'reject' }), e('late', 'second')] };
    const steps = [ok('start'), ok('first', { nodeType: 'decision' }), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'late'), takenLabel: () => 'approve' }), 'recorded').toBeUndefined();
    // [the seat's reading 7334756396] A logged `note` is no knowledge of the label: `late` is read as open.
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'late') }), 'not recorded').toBe('late');
  });

  it('labels on the out-edges of a node that chooses none: the engine runs every group, so the one not logged is open', () => {
    const edges = [e('first', 'note', { label: 'notice' }), e('first', 'late', { label: 'go' }), e('late', 'second')];
    const steps = (nodeType: string) => [ok('start'), ok('first', { nodeType }), failed('note')];
    expect(openBranchAtEnd({ steps: steps('mark'), late: isLate, body: { edges }, standsBetween: between('late') }), 'any other node').toBe('late');
    // A decision that declares no `conditions` answers no label either.
    const bare = { nodes: [{ id: 'first', type: 'decision', config: {} }], edges };
    expect(openBranchAtEnd({ steps: steps('decision'), late: isLate, body: bare, standsBetween: between('late') }), 'a bare decision').toBe('late');
    // With the type not logged, nothing says it chose a label: open.
    expect(openBranchAtEnd({ steps: [ok('start'), ok('first'), failed('note')], late: isLate, body: { edges }, standsBetween: between('late') })).toBe('late');
  });

  it('two out-edges of the one label it took run together: the other is open', () => {
    const body = { edges: [e('first', 'note', { label: 'approve' }), e('first', 'late', { label: 'approve' }), e('first', 'end', { label: 'reject' })] };
    const steps = [ok('start'), ok('first'), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'late') })).toBe('late');
  });

  it('two labels share the only logged target: the label recorded decides, and with none recorded both are read (open)', () => {
    // Rejected, `first` went to `notify` alone; `approve` also names `notify`.
    const body = { edges: [e('first', 'second', { label: 'approve' }), e('first', 'notify', { label: 'approve' }), e('first', 'notify', { label: 'reject' }), e('notify', 'end')] };
    const steps = [ok('start'), ok('first'), failed('notify')];
    const rejected = (s: FanOutStep) => (s.nodeId === 'first' ? 'reject' : undefined);
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'second'), takenLabel: rejected })).toBeUndefined();
    // The same with the reject edge to a refusing end beside it: a refused run reads the same.
    const refused = { edges: [...body.edges, e('first', 'refuse', { label: 'reject' })] };
    expect(openBranchAtEnd({ steps: [ok('start'), ok('first'), ok('notify')], late: isLate, body: refused, standsBetween: between('first', 'second'), takenLabel: rejected })).toBeUndefined();
    // Approved, recorded: the approve group ran, and `second` had not logged.
    const approved = (s: FanOutStep) => (s.nodeId === 'first' ? 'approve' : undefined);
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'second'), takenLabel: approved })).toBe('second');
    // Nothing recorded, and the log cannot tell the two labels apart: open.
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'second') })).toBe('second');
  });

  it('an unlabelled group on a node that claimed a label: the label recorded decides, and a target only the unlabelled group names shows it ran', () => {
    const body = { edges: [e('first', 'second'), e('first', 'notify'), e('first', 'notify', { label: 'reject' })] };
    const steps = [ok('start'), ok('first'), failed('notify')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('first', 'second'), takenLabel: () => 'reject' })).toBeUndefined();
    const ran = { edges: [e('first', 'second'), e('first', 'log'), e('first', 'notify', { label: 'reject' })] };
    expect(openBranchAtEnd({ steps: [ok('start'), ok('first'), failed('log')], late: isLate, body: ran, standsBetween: between('first', 'second') })).toBe('second');
  });

  it('a label recorded as not made reads every edge; a label no edge carries makes the engine walk every edge', () => {
    const body = { edges: [e('first', 'a', { label: 'approve' }), e('first', 'b', { label: 'approve' }), e('first', 'c', { label: 'reject' })] };
    const steps = [ok('first'), failed('a')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('c'), takenLabel: () => null })).toBe('c');
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('c'), takenLabel: () => 'revise' })).toBe('c');
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('c'), takenLabel: () => 'approve' })).toBeUndefined();
  });

  it('a conditional or default edge on the branch: a target with neither a step nor a skipped step after the visit is open', () => {
    for (const extra of [{ condition: 'true' }, { isDefault: true }]) {
      const body = { edges: [e('fork', 'note'), e('fork', 'late1'), e('late1', 'dec'), e('dec', 'late2', extra), e('late2', 'second')] };
      const base = [ok('fork'), ok('late1'), ok('dec'), failed('note')];
      const sb = between('late1', 'dec', 'late2');
      expect(openBranchAtEnd({ steps: base, late: isLate, body, standsBetween: sb }), `${JSON.stringify(extra)}: undecided or running`).toBe('late2');
      expect(openBranchAtEnd({ steps: [...base, { nodeId: 'late2', status: 'skipped' }], late: isLate, body, standsBetween: sb }), `${JSON.stringify(extra)}: passed over`).toBeUndefined();
      expect(openBranchAtEnd({ steps: [...base, failed('late2')], late: isLate, body, standsBetween: sb }), `${JSON.stringify(extra)}: ran and ended`).toBeUndefined();
    }
  });

  it('a target only one label names is no evidence of an unrecorded label: every group is read', () => {
    const conditions = [{ label: 'high', expression: 'true' }, { label: 'low', expression: 'false' }];
    const nodes = [{ id: 'dec', type: 'decision', config: { conditions } }];
    const decEdges = [e('dec', 'prep', { label: 'high' }), e('dec', 'audit', { label: 'low' }), e('prep', 'second')];
    const steps = [ok('fork'), ok('dec', { nodeType: 'decision' }), failed('audit')];
    // `fork` runs `audit` beside `dec`: the logged `audit` may be the sibling's.
    const sibling = { nodes, edges: [e('fork', 'audit'), e('fork', 'dec'), ...decEdges] };
    expect(openBranchAtEnd({ steps, late: isLate, body: sibling, standsBetween: between('prep') })).toBe('prep');
    // A fault edge into it is another route as well.
    const faulted = { nodes, edges: [e('fork', 'dec'), e('fork', 'x'), e('x', 'audit', { type: 'fault' }), ...decEdges] };
    expect(openBranchAtEnd({ steps: [ok('fork'), failed('x'), ok('dec', { nodeType: 'decision' }), failed('audit')], late: isLate, body: faulted, standsBetween: between('prep') })).toBe('prep');
    // Only `dec` leads to `audit`: still no knowledge of the label, since a label no
    // edge carries runs every edge ([the seat's reading 7334756396]); `high` is read too.
    const alone = { nodes, edges: [e('fork', 'note'), e('fork', 'dec'), ...decEdges] };
    expect(openBranchAtEnd({ steps: [ok('fork'), ok('note'), ok('dec', { nodeType: 'decision' }), failed('audit')], late: isLate, body: alone, standsBetween: between('prep') })).toBe('prep');
  });

  it('flowBodyReadable: a body with an edge to follow, and nothing else', () => {
    expect(flowBodyReadable({ edges: [e('a', 'b')] })).toBe(true);
    expect(flowBodyReadable({ edges: [e('a', 'b', { type: 'fault' })] })).toBe(false);
    expect(flowBodyReadable({ edges: [] })).toBe(false);
    expect(flowBodyReadable({})).toBe(false);
    expect(flowBodyReadable(null)).toBe(false);
  });

  it('a group of which no target was logged: not taken where the label is recorded, read where it is not', () => {
    const body = { edges: [e('first', 'a', { label: 'reject' }), e('first', 'b', { label: 'reject' }), e('first', 'note', { label: 'approve' })] };
    const steps = [ok('start'), ok('first', { nodeType: 'approval' }), failed('note')];
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('a', 'b'), takenLabel: () => 'approve' }), 'recorded').toBeUndefined();
    // An approval step with no request row (an empty slate it approved of itself): every group.
    expect(openBranchAtEnd({ steps, late: isLate, body, standsBetween: between('a', 'b') }), 'not recorded').toBe('a');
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

describe('[#38988] approvalStepLabels: an approval step\'s label is its request\'s decision', () => {
  const req = (node: string, status: string, created: string, run = 'r1') => ({ flow_run_id: run, flow_node_id: node, status, created_at: created });
  const visit = (node: string, completedAt: string, nodeType = 'approval'): FanOutStep => ({ nodeId: node, nodeType, status: 'success', completedAt });
  it('the decision on the request the visit opened, the last of its run and node opened by the time the step was logged', () => {
    const labels = approvalStepLabels([
      req('first', 'returned', '2026-01-01T00:00:00Z'), req('first', 'approved', '2026-01-01T00:05:00Z'), req('first', 'rejected', '2026-01-01T00:05:00Z', 'other'),
    ], 'r1');
    expect(labels(visit('first', '2026-01-01T00:00:01Z'))).toBe('revise');
    expect(labels(visit('first', '2026-01-01T00:05:01Z'))).toBe('approve');
  });
  it('not decided, or none opened by then: `null`; no request row, or not an approval step: `undefined`', () => {
    const labels = approvalStepLabels([req('first', 'pending', '2026-01-01T00:00:00Z'), req('second', 'rejected', '2026-01-01T00:09:00Z')], 'r1');
    expect(labels(visit('first', '2026-01-01T00:00:01Z'))).toBeNull();
    expect(labels(visit('second', '2026-01-01T00:00:01Z'))).toBeNull();
    expect(labels(visit('second', '2026-01-01T00:09:01Z'))).toBe('reject');
    expect(labels(visit('third', '2026-01-01T00:00:01Z'))).toBeUndefined();
    expect(labels(visit('first', '2026-01-01T00:00:01Z', 'mark'))).toBeUndefined();
  });
});
