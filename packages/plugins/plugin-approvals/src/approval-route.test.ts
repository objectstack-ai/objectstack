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
import { FlowSchema } from '@objectstack/spec/automation';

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
 * `routeOutcome` reads "later" as a later `created_at` in the same run, not a
 * later decision. The two differ only for a request of the same run opened
 * while this one was still pending: a sibling. No flow reaches one. A run is
 * parked at a request until it is decided, so the run opens its next request
 * only after that decision; the one structure that could open two side by
 * side, an approval inside a `parallel` branch (or a `loop` / `try_catch`
 * body, whose regions run inside the same run), is refused when the flow is
 * parsed. A `subflow` body or a `map` item does run beside its parent, but
 * opens its requests under its own run id, which `routeOutcome` never reads
 * (`flow-route.integration.test.ts`, "the legal step runs in a child run").
 */
describe('a run never holds a sibling request: the structures that could open one are refused at parse', () => {
  const approval = (id: string) => ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: 'u1' }] } });
  const flowOf = (region: Record<string, unknown>) => ({
    name: 'sibling_probe', label: 'Sibling probe', type: 'autolaunched',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }, region],
    edges: [{ id: 'e1', source: 'start', target: region.id }],
  });
  const regionTypeIssues = (flow: unknown) => {
    const parsed = FlowSchema.safeParse(flow);
    return parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.')).filter((p) => p.endsWith('.type'));
  };

  it('two approvals in two `parallel` branches: both refused by type', () => {
    const fan = { id: 'fan', type: 'parallel', label: 'Fan', config: { branches: [
      { nodes: [approval('a')], edges: [] }, { nodes: [approval('b')], edges: [] },
    ] } };
    expect(regionTypeIssues(flowOf(fan))).toEqual(['nodes.1.config.branches.0.nodes.0.type', 'nodes.1.config.branches.1.nodes.0.type']);
  });

  it('an approval in a `loop` body or a `try_catch` body: refused by type', () => {
    const loop = { id: 'sweep', type: 'loop', label: 'Sweep', config: {
      collection: { dialect: 'cel', source: 'items' }, body: { nodes: [approval('a')], edges: [] },
    } };
    expect(regionTypeIssues(flowOf(loop))).toEqual(['nodes.1.config.body.nodes.0.type']);
    const guard = { id: 'guard', type: 'try_catch', label: 'Guard', config: {
      try: { nodes: [approval('a')], edges: [] }, catch: { nodes: [approval('b')], edges: [] },
    } };
    expect(regionTypeIssues(flowOf(guard))).toEqual(['nodes.1.config.try.nodes.0.type', 'nodes.1.config.catch.nodes.0.type']);
  });

  it('CONTROL: the same approvals one after another parse green', () => {
    const flow = {
      name: 'sibling_probe', label: 'Sibling probe', type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, approval('a'), approval('b'), { id: 'ok', type: 'end', label: 'Ok' }],
      edges: [
        { id: 'e1', source: 'start', target: 'a' },
        { id: 'e2', source: 'a', target: 'b', label: 'approve' },
        { id: 'e3', source: 'b', target: 'ok', label: 'approve' },
      ],
    };
    expect(FlowSchema.safeParse(flow).success).toBe(true);
  });
});
