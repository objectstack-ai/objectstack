// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#26668] The rule behind `flow_route`, case by case. The served path, over
 * the real engine and a real run, is pinned in `flow-route.integration.test.ts`;
 * these are the cases a real run reaches rarely or slowly: rounds, other runs,
 * outcomes that are not a pass, and each kind of branch the walk refuses to
 * decide. [#35863] Then where a decided request's approval stands now
 * (`routeOutcome`): what the run's later rows and its end say, and the cases
 * where they say nothing; and which flows can start a child run, whose
 * requests those rows never hold (`flowHostsChildRuns`).
 */

import { describe, it, expect } from 'vitest';
import { flowHostsChildRuns, flowRoute, passedSteps, routeOutcome, stepsAhead, type RouteFlowGraph } from './approval-route.js';

const label = (id: string) => id.toUpperCase();
const row = (flow_node_id: string, status: string, created_at: string, id = `${flow_node_id}@${created_at}`) =>
  ({ id, flow_node_id, status, created_at });
const at = (n: number) => `2026-10-27T09:00:${String(n).padStart(2, '0')}.000Z`;

/** start → a → b → end, each approval with an `approve` and a `reject` edge. */
const LINE: RouteFlowGraph = {
  nodes: [
    { id: 'start', type: 'start' },
    { id: 'a', type: 'approval' },
    { id: 'b', type: 'approval' },
    { id: 'ok', type: 'end' },
    { id: 'no', type: 'end' },
  ],
  edges: [
    { source: 'start', target: 'a' },
    { source: 'a', target: 'b', label: 'approve' },
    { source: 'a', target: 'no', label: 'reject' },
    { source: 'b', target: 'ok', label: 'approve' },
    { source: 'b', target: 'no', label: 'reject' },
  ],
};

/** `a` approves into `via`, then one more approval `z`. */
const via = (node: { id: string; type: string; regions?: unknown }, edges: RouteFlowGraph['edges'] = []): RouteFlowGraph => ({
  nodes: [{ id: 'a', type: 'approval' }, node, { id: 'z', type: 'approval' }, { id: 'ok', type: 'end' }],
  edges: [
    { source: 'a', target: node.id, label: 'approve' },
    ...(edges.length ? edges : [{ source: node.id, target: 'z' }]),
    { source: 'z', target: 'ok', label: 'approve' },
  ],
});

describe('passedSteps — what counts as a passed step', () => {
  const current = { id: 'cur', flow_node_id: 'c', created_at: at(30) };

  it('earlier approved rows of the run, oldest first', () => {
    expect(passedSteps(current, [row('b', 'approved', at(20)), row('a', 'approved', at(10))], label)).toEqual([
      { id: 'a', label: 'A', state: 'done' },
      { id: 'b', label: 'B', state: 'done' },
    ]);
  });

  it('a step not approved is not passed: returned, rejected, pending, cancelled', () => {
    const rows = ['returned', 'rejected', 'pending', 'cancelled'].map((s, i) => row(`n${i}`, s, at(10 + i)));
    expect(passedSteps(current, rows, label)).toEqual([]);
  });

  it('a row opened after the current one, and the current node\'s earlier rounds, are not passed', () => {
    expect(passedSteps(current, [row('a', 'approved', at(40)), row('c', 'approved', at(5))], label)).toEqual([]);
  });

  it('a node approved in several rounds is listed once, at its latest round', () => {
    const rows = [row('a', 'approved', at(1)), row('b', 'approved', at(2)), row('a', 'approved', at(3))];
    expect(passedSteps(current, rows, label).map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('a row with no node or no open time passes nothing; nor does a current row without them', () => {
    expect(passedSteps(current, [{ id: 'x', status: 'approved', created_at: at(1) }, { id: 'y', flow_node_id: 'a', status: 'approved' }], label)).toEqual([]);
    expect(passedSteps({ id: 'cur', flow_node_id: 'c' }, [row('a', 'approved', at(1))], label)).toEqual([]);
  });
});

describe('stepsAhead — what the graph alone decides past a node', () => {
  it('a linear tail: every step to the end, `end`', () => {
    expect(stepsAhead(LINE, 'a', label)).toEqual({ steps: [{ id: 'b', label: 'B', state: 'upcoming' }], ahead: 'end' });
    expect(stepsAhead(LINE, 'b', label)).toEqual({ steps: [], ahead: 'end' });
  });

  it('a non-approval node with one unconditioned edge is crossed', () => {
    expect(stepsAhead(via({ id: 'note', type: 'notify' }), 'a', label)).toEqual({
      steps: [{ id: 'z', label: 'Z', state: 'upcoming' }], ahead: 'end',
    });
  });

  it('a decision stops the walk, `undecided`, even with one edge', () => {
    expect(stepsAhead(via({ id: 'gate', type: 'decision' }), 'a', label)).toEqual({ steps: [], ahead: 'undecided' });
  });

  it('a conditioned edge stops the walk', () => {
    const flow = via({ id: 'note', type: 'notify' }, [{ source: 'note', target: 'z', condition: 'record.amount > 1' }]);
    expect(stepsAhead(flow, 'a', label)).toEqual({ steps: [], ahead: 'undecided' });
  });

  it('several out-edges stop the walk: a fan-out has no one order', () => {
    const flow = via({ id: 'fork', type: 'parallel_gateway' }, [{ source: 'fork', target: 'z' }, { source: 'fork', target: 'ok' }]);
    expect(stepsAhead(flow, 'a', label)).toEqual({ steps: [], ahead: 'undecided' });
  });

  it('a node that runs other nodes stops the walk: subflow, map, loop, or any node with regions', () => {
    for (const node of [
      { id: 'sub', type: 'subflow' }, { id: 'each', type: 'map' }, { id: 'loop', type: 'loop' }, { id: 'box', type: 'container', regions: [{}] },
    ]) {
      expect(stepsAhead(via(node), 'a', label), node.type).toEqual({ steps: [], ahead: 'undecided' });
    }
  });

  it('a loop back stops the walk', () => {
    const flow: RouteFlowGraph = {
      nodes: [{ id: 'a', type: 'approval' }, { id: 'b', type: 'approval' }],
      edges: [{ source: 'a', target: 'b', label: 'approve' }, { source: 'b', target: 'a', label: 'approve' }],
    };
    expect(stepsAhead(flow, 'a', label)).toEqual({ steps: [{ id: 'b', label: 'B', state: 'upcoming' }], ahead: 'undecided' });
  });

  it('a fault edge is an error path, never the route; an edge to a missing node stops the walk', () => {
    const fault = via({ id: 'note', type: 'notify' }, [{ source: 'note', target: 'z' }, { source: 'note', target: 'ok', type: 'fault' }]);
    expect(stepsAhead(fault, 'a', label).steps.map((s) => s.id)).toEqual(['z']);
    const missing: RouteFlowGraph = { nodes: [{ id: 'a', type: 'approval' }], edges: [{ source: 'a', target: 'gone', label: 'approve' }] };
    expect(stepsAhead(missing, 'a', label)).toEqual({ steps: [], ahead: 'undecided' });
  });
});

describe('flowRoute — the whole route', () => {
  const runRows = [row('a', 'approved', at(1))];

  it('a pending request: passed, itself current, then the steps ahead', () => {
    expect(flowRoute({ id: 'b1', flow_node_id: 'b', created_at: at(2), status: 'pending' }, LINE, runRows, label)).toEqual({
      steps: [{ id: 'a', label: 'A', state: 'done' }, { id: 'b', label: 'B', state: 'current' }],
      ahead: 'end',
    });
  });

  it('a decided request ends at itself: done once approved, current for any other outcome', () => {
    for (const [status, state] of [['approved', 'done'], ['rejected', 'current'], ['returned', 'current']] as const) {
      expect(flowRoute({ id: 'a2', flow_node_id: 'a', created_at: at(2), status }, LINE, [], label), status).toEqual({
        steps: [{ id: 'a', label: 'A', state }], ahead: 'decided',
      });
    }
  });

  it('a row with no node has no route', () => {
    expect(flowRoute({ id: 'x', status: 'pending' }, LINE, runRows, label)).toBeUndefined();
  });
});

describe('[#35863] routeOutcome — where the record\'s approval stands after a decided request', () => {
  const decided = (status: string, created_at = at(2)) => ({ id: `a@${created_at}`, status, created_at });

  it('a later request pending: the approval went on to that step and waits, whatever the run says', () => {
    const rows = [row('a', 'approved', at(2)), row('b', 'pending', at(3))];
    expect(routeOutcome(decided('approved'), rows, false, label)).toEqual({
      step: { id: 'b', label: 'B' }, status: 'pending', ended: false,
    });
  });

  it('the last step decided and the run ended: the approval ended with that step\'s decision', () => {
    for (const status of ['approved', 'rejected'] as const) {
      const rows = [row('a', 'approved', at(2)), row('b', status, at(3))];
      expect(routeOutcome(decided('approved'), rows, true, label), status).toEqual({
        step: { id: 'b', label: 'B' }, status, ended: true,
      });
    }
  });

  it('no later request and the run ended: the approval ended at this request, with its own decision', () => {
    for (const status of ['approved', 'rejected', 'recalled', 'cancelled'] as const) {
      expect(routeOutcome(decided(status), [row('a', status, at(2))], true, label), status).toEqual({ status, ended: true });
    }
  });

  it('no later request and the run not ended: nothing is known past this request, so no outcome', () => {
    expect(routeOutcome(decided('returned'), [row('a', 'returned', at(2))], false, label)).toBeUndefined();
    expect(routeOutcome(decided('approved'), [], false, label)).toBeUndefined();
  });

  it('a later round of the same node counts: a returned request resubmitted waits at its own step again', () => {
    const rows = [row('a', 'returned', at(2)), row('a', 'pending', at(3))];
    expect(routeOutcome(decided('returned'), rows, false, label)).toEqual({
      step: { id: 'a', label: 'A' }, status: 'pending', ended: false,
    });
  });

  it('a pending later request wins over a decided one opened after it; else the latest decided one', () => {
    const rows = [row('b', 'pending', at(3)), row('c', 'rejected', at(4))];
    expect(routeOutcome(decided('approved'), rows, false, label)?.step?.id).toBe('b');
    const decidedOnly = [row('c', 'approved', at(4)), row('b', 'approved', at(3))];
    expect(routeOutcome(decided('approved'), decidedOnly, true, label)?.step?.id).toBe('c');
  });

  it('several later requests pending at once (parallel steps): no single step, no outcome', () => {
    const rows = [row('b', 'pending', at(3)), row('c', 'pending', at(3))];
    expect(routeOutcome(decided('approved'), rows, false, label)).toBeUndefined();
  });

  it('earlier rows, the request itself, and rows with no node, time or status are not later requests', () => {
    const rows = [
      row('z', 'pending', at(1)),
      { id: 'a@' + at(2), flow_node_id: 'a', status: 'pending', created_at: at(5) },
      { id: 'n1', status: 'pending', created_at: at(3) },
      { id: 'n2', flow_node_id: 'b', status: 'pending' },
      { id: 'n3', flow_node_id: 'b', created_at: at(3) },
    ];
    expect(routeOutcome(decided('approved'), rows, false, label)).toBeUndefined();
    expect(routeOutcome({ id: 'x', status: 'approved' }, [row('b', 'pending', at(3))], false, label)).toBeUndefined();
  });

  it('flowRoute carries it on a decided request only, and only when one is known', () => {
    const rows = [row('a', 'approved', at(2)), row('b', 'pending', at(3))];
    expect(flowRoute({ id: 'a@' + at(2), flow_node_id: 'a', created_at: at(2), status: 'approved' }, LINE, rows, label)).toEqual({
      steps: [{ id: 'a', label: 'A', state: 'done' }],
      ahead: 'decided',
      outcome: { step: { id: 'b', label: 'B' }, status: 'pending', ended: false },
    });
    // A pending request is never handed an outcome, even with the run's rows and an ended run.
    const pending = flowRoute({ id: 'b@' + at(3), flow_node_id: 'b', created_at: at(3), status: 'pending' }, LINE, rows, label, true);
    expect(pending && 'outcome' in pending).toBe(false);
  });
});

describe('[#35863] flowHostsChildRuns — a flow whose run may file requests under a child run', () => {
  const node = (id: string, type: string, config?: Record<string, unknown>) => ({ id, type, label: id, ...(config ? { config } : {}) });
  const region = (...nodes: unknown[]) => ({ nodes, edges: [] });

  it('a subflow or a map node at the top level', () => {
    expect(flowHostsChildRuns({ nodes: [node('s', 'start'), node('legal', 'subflow'), node('e', 'end')] })).toBe(true);
    expect(flowHostsChildRuns({ nodes: [node('s', 'start'), node('each', 'map'), node('e', 'end')] })).toBe(true);
  });

  it('a subflow or a map node inside a container\'s region, at any depth', () => {
    const inLoop = { nodes: [node('l', 'loop', { body: region(node('legal', 'subflow')) })] } as RouteFlowGraph;
    const inBranch = { nodes: [node('p', 'parallel', { branches: [region(node('a', 'approval')), region(node('each', 'map'))] })] } as RouteFlowGraph;
    const inCatch = { nodes: [node('t', 'try_catch', { try: region(node('a', 'approval')), catch: region(node('legal', 'subflow')) })] } as RouteFlowGraph;
    const nested = { nodes: [node('l', 'loop', { body: region(node('t', 'try_catch', { try: region(node('legal', 'subflow')) })) })] } as RouteFlowGraph;
    for (const flow of [inLoop, inBranch, inCatch, nested]) expect(flowHostsChildRuns(flow)).toBe(true);
  });

  it('no such node anywhere: approvals, gateways and in-run containers only', () => {
    expect(flowHostsChildRuns({ nodes: [node('s', 'start'), node('a', 'approval'), node('d', 'decision'), node('e', 'end')] })).toBe(false);
    expect(flowHostsChildRuns({ nodes: [node('l', 'loop', { body: region(node('a', 'approval')) })] } as RouteFlowGraph)).toBe(false);
    expect(flowHostsChildRuns({})).toBe(false);
  });
});

/**
 * `routeOutcome` reads "later" from this request's DECISION (`completed_at`),
 * not its opening: a request of the same run opened while this one was still
 * pending is a sibling (one node fanning out to two approval steps over
 * unconditional edges would open two side by side), not where the approval
 * went after this one. A served run no longer reaches that shape: the parse
 * refuses the fan-out at save, publish and registration, pinned by the
 * `[#38838] a fan-out to two approval steps is refused at publish` describe in
 * `flow-route.integration.test.ts`. These cases keep the guard honest for the
 * bodies the parse does not see.
 */
describe('routeOutcome measures "later" from the decision, not the opening', () => {
  const decided = { id: 'a@1', status: 'approved', created_at: at(1), completed_at: at(5) };

  it('a sibling opened while this request was pending is not where the approval went', () => {
    expect(routeOutcome(decided, [row('b', 'pending', at(2))], false, label)).toBeUndefined();
    expect(routeOutcome(decided, [row('b', 'pending', at(2))], true, label)).toEqual({ status: 'approved', ended: true });
  });

  it('a request opened after the decision is', () => {
    expect(routeOutcome(decided, [row('b', 'pending', at(2)), row('c', 'pending', at(6))], false, label))
      .toEqual({ step: { id: 'c', label: 'C' }, status: 'pending', ended: false });
  });

  it('a row that records no decision time is read from its opening, as before', () => {
    const { completed_at: _dropped, ...opened } = decided;
    expect(routeOutcome(opened, [row('b', 'pending', at(2))], false, label))
      .toEqual({ step: { id: 'b', label: 'B' }, status: 'pending', ended: false });
  });

  it('[#38839] a request opened in the same millisecond as the decision is later, not dropped', () => {
    expect(routeOutcome(decided, [row('c', 'pending', at(5))], false, label))
      .toEqual({ step: { id: 'c', label: 'C' }, status: 'pending', ended: false });
    // Decided there too, once the run has ended: the approval ended at that step, not at this one.
    expect(routeOutcome(decided, [row('c', 'rejected', at(5))], true, label))
      .toEqual({ step: { id: 'c', label: 'C' }, status: 'rejected', ended: true });
  });

  it('[#38839] read from its opening, a tie stays a sibling: a row with no decision time keeps the strict reading', () => {
    const { completed_at: _dropped, ...opened } = decided;
    expect(routeOutcome(opened, [row('b', 'pending', at(1))], false, label)).toBeUndefined();
  });
});
