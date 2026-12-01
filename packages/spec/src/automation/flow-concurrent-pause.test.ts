// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Two durable pauses on concurrent branches of one fan-out are refused at the
 * flow parse (#38838) — the top-level-graph sibling of the region rule in
 * `flow-region-pause-and-end.test.ts`, by the same ruling (#3267 禁: a
 * durable pause where the run cannot park).
 *
 * Every refused shape below was measured BROKEN on the real engine with the
 * real approval service (an approval request left `pending` whose decision
 * cannot resume its run, or resumes it from the other branch's node), and
 * every accepted shape was measured to park and resume correctly; the
 * measurements are in the PR. The served path over the real engine is the
 * fan-out pin in `plugin-approvals/src/flow-route.integration.test.ts`.
 *
 * Every refusal case here fails without the rule: the shapes all parsed green
 * before it.
 */
import { describe, it, expect } from 'vitest';
import { FlowSchema, FLOW_PAUSE_CAPABLE_NODE_TYPES, type Flow, type FlowNode, type FlowEdge } from './flow.zod';
import { concurrentPauseRefusals } from './flow-concurrent-pause';

const approval = (id: string): FlowNode => ({ id, type: 'approval', label: id, config: { approvers: [{ type: 'user', value: 'u1' }] } });
const wait = (id: string): FlowNode => ({ id, type: 'wait', label: id, waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } });
const screen = (id: string): FlowNode => ({ id, type: 'screen', label: id, config: { fields: [{ name: 'note', label: 'Note', type: 'text' }] } });
const step = (id: string): FlowNode => ({ id, type: 'assignment', label: id });
const end = (id: string): FlowNode => ({ id, type: 'end', label: id });
const START: FlowNode = { id: 'start', type: 'start', label: 'Start' };

type E = [string, string, Partial<FlowEdge>?];
const flowOf = (nodes: FlowNode[], edges: E[]): Flow => ({
  name: 'fan_out', label: 'Fan out', type: 'autolaunched',
  nodes: [START, ...nodes],
  edges: edges.map(([source, target, extra], i) => ({ id: `e${i}`, source, target, ...(extra ?? {}) })),
});

/** The fan-out refusals of `flow` as `[path, message]`, judged through the real parse. */
const refusalsOf = (flow: Flow): Array<[string, string]> => {
  const result = FlowSchema.safeParse(flow);
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.message.includes('fans out to concurrent branches'))
    .map((i) => [i.path.join('.'), i.message]);
};

/** Every issue of `flow`'s parse, so a control proves the WHOLE flow parses, not only this rule. */
const parses = (flow: Flow): boolean => {
  const result = FlowSchema.safeParse(flow);
  if (!result.success) throw new Error(result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
  return true;
};

describe('a fan-out whose concurrent branches both reach a node that parks the run is refused', () => {
  it('two approvals as the direct targets of one node\'s two unconditional edges (the measured card shape)', () => {
    const flow = flowOf([approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'a_review'], ['start', 'b_review'],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]);
    const refusals = refusalsOf(flow);
    expect(refusals).toHaveLength(1);
    // Anchored on the edge that opens the SECOND pausing branch: the one to remove or redirect.
    expect(refusals[0][0]).toBe('edges.1');
    expect(refusals[0][1]).toContain(
      'Node `start` fans out to concurrent branches that each reach a node that parks the run — '
      + 'edge `e0` (`start` → `a_review`) reaches `a_review` (`approval`); '
      + 'edge `e1` (`start` → `b_review`) reaches `b_review` (`approval`).',
    );
    // The prescription: what to write instead, never a `parallel` region.
    expect(refusals[0][1]).toContain('Chain the pausing steps one after another on a single branch');
    expect(refusals[0][1]).toContain('a `parallel` region is no way out');
  });

  it.each(FLOW_PAUSE_CAPABLE_NODE_TYPES.filter((t) => t !== 'approval_revise'))(
    'an approval beside a `%s` on the other branch',
    (type) => {
      const other = type === 'wait' ? wait('other') : type === 'screen' ? screen('other') : approval('other');
      const flow = flowOf([approval('a_review'), other, end('ok'), end('ok2')], [
        ['start', 'a_review'], ['start', 'other'], ['a_review', 'ok', { label: 'approve' }], ['other', 'ok2'],
      ]);
      expect(refusalsOf(flow).map(([path]) => path)).toEqual(['edges.1']);
    },
  );

  it('a pause two hops down one branch, an approval on the other', () => {
    const flow = flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'], ['start', 'b_review'], ['x1', 'a_review'],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]);
    expect(refusalsOf(flow).map(([path]) => path)).toEqual(['edges.1']);
  });

  it('two synchronous branches that merge into ONE approval: the merge node runs once per branch', () => {
    const flow = flowOf([step('x1'), step('y1'), approval('a_review'), end('ok')], [
      ['start', 'x1'], ['start', 'y1'], ['x1', 'a_review'], ['y1', 'a_review'], ['a_review', 'ok', { label: 'approve' }],
    ]);
    const refusals = refusalsOf(flow);
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain('edge `e0` (`start` → `x1`) reaches `a_review` (`approval`); edge `e1` (`start` → `y1`) reaches `a_review` (`approval`)');
  });

  it('two edges carrying the SAME label out of an approval: the decision takes both together', () => {
    const flow = flowOf([approval('m_review'), approval('a_review'), approval('b_review'), end('ok'), end('no')], [
      ['start', 'm_review'],
      ['m_review', 'a_review', { label: 'approve' }], ['m_review', 'b_review', { label: 'approve' }],
      ['m_review', 'no', { label: 'reject' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]);
    const refusals = refusalsOf(flow);
    expect(refusals.map(([path]) => path)).toEqual(['edges.2']);
    expect(refusals[0][1]).toContain('Node `m_review` fans out');
  });

  it('two branches each guarded by an edge condition: the parse cannot tell whether both may hold', () => {
    // Measured broken with both conditions holding; measured correct with
    // exclusive ones. The parse cannot evaluate a condition, so it judges the
    // shape as if both may hold — the reading save-notice-placement takes —
    // and the prescription names the `decision` that makes the choice explicit.
    const flow = flowOf([step('x1'), step('y1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'], ['start', 'y1'],
      ['x1', 'a_review', { condition: 'record.amount > 5' }], ['y1', 'b_review', { condition: 'record.amount <= 5' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]);
    expect(refusalsOf(flow).map(([path]) => path)).toEqual(['edges.1']);
    expect(refusalsOf(flow)[0][1]).toContain('route them through one `decision` whose fallback edge is marked `isDefault: true`, so exactly one is taken');
  });

  it('three branches, two of which pause: one refusal, anchored on the second pausing branch', () => {
    const flow = flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['start', 'a_review'], ['start', 'b_review'], ['x1', 'ok2'],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]);
    expect(refusalsOf(flow).map(([path]) => path)).toEqual(['edges.2']);
  });
});

describe('a `decision` routing by label with no fallback edge runs every branch on a no-match run', () => {
  // Measured in review on the real engine and the built-in `decision`
  // executor: a record that matches no condition gets the `default` label, no
  // out-edge claims it, and `traverseNext` runs every out-edge together.
  const routed = (fallback: E[] = []) => flowOf([
    { id: 'route', type: 'decision', label: 'Route', config: { conditions: [
      { label: 'high', expression: 'record.amount > 1000' }, { label: 'low', expression: 'record.amount < 10' },
    ] } },
    approval('a_review'), approval('b_review'), end('ok'), end('other'),
  ], [
    ['start', 'route'], ['route', 'a_review', { label: 'high' }], ['route', 'b_review', { label: 'low' }],
    ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ...fallback,
  ]);
  const unclaimed = (flow: Flow): Array<[string, string]> => {
    const result = FlowSchema.safeParse(flow);
    if (result.success) return [];
    return result.error.issues
      .filter((i) => i.message.includes('declares `config.conditions` but no fallback edge'))
      .map((i) => [i.path.join('.'), i.message]);
  };

  it('is refused, anchored on the second pausing branch, prescribing the fallback edge', () => {
    const refusals = unclaimed(routed());
    expect(refusals.map(([path]) => path)).toEqual(['edges.2']);
    expect(refusals[0][1]).toContain(
      'Decision `route` declares `config.conditions` but no fallback edge — none of its out-edges is labelled '
      + '`default` or marked `isDefault: true` — and its branches reach nodes that park the run: '
      + 'edge `e1` (`route` → `a_review`) reaches `a_review` (`approval`); edge `e2` (`route` → `b_review`) reaches `b_review` (`approval`).',
    );
    expect(refusals[0][1]).toContain('Mark the fallback edge `isDefault: true` (or label it `default`)');
    // The plain fan-out sentence does not fire as well: the label groups hold one edge each.
    expect(refusalsOf(routed())).toEqual([]);
  });

  it('CONTROL: the same decision with its fallback edge marked `isDefault: true` parses', () => {
    expect(parses(routed([['route', 'other', { isDefault: true }]]))).toBe(true);
  });

  it('CONTROL: the same decision with its fallback edge labelled `default` parses', () => {
    expect(parses(routed([['route', 'other', { label: 'default' }]]))).toBe(true);
  });

  /** The same two branches, the second condition replaced by `expression` (a catch-all candidate). */
  const catchAll = (expression: string) => flowOf([
    { id: 'route', type: 'decision', label: 'Route', config: { conditions: [
      { label: 'high', expression: 'record.amount > 1000' }, { label: 'low', expression },
    ] } },
    approval('a_review'), approval('b_review'), end('ok'),
  ], [
    ['start', 'route'], ['route', 'a_review', { label: 'high' }], ['route', 'b_review', { label: 'low' }],
    ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
  ]);

  it.each(['true', ' true '])(
    'CONTROL: a literal `true` catch-all condition (%j) makes the decision exhaustive, so no fallback edge is owed',
    (expression) => {
      // Measured in review on the real engine: a matching record pauses at
      // `a_review` only, any other at `b_review` only; the no-match pick is
      // unreachable. The lint suite's own control for a label-routed decision.
      expect(parses(catchAll(expression))).toBe(true);
    },
  );

  it('any OTHER always-true expression is not read as exhaustive: the parse does not evaluate it', () => {
    expect(unclaimed(catchAll('1 == 1')).map(([path]) => path)).toEqual(['edges.2']);
    expect(unclaimed(catchAll('(true)')).map(([path]) => path)).toEqual(['edges.2']);
  });

  it('a `fault` edge labelled `default` does not claim the no-match pick', () => {
    expect(unclaimed(routed([['route', 'other', { label: 'default', type: 'fault' }]])).map(([path]) => path)).toEqual(['edges.2']);
  });
});

describe('controls: shapes that park at one place are accepted', () => {
  it('one pausing branch beside a synchronous branch that runs to its own end', () => {
    expect(parses(flowOf([approval('a_review'), step('x1'), step('x2'), end('ok'), end('ok2')], [
      ['start', 'a_review'], ['start', 'x1'], ['x1', 'x2'], ['x2', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('one pausing branch beside a synchronous branch that reconverges after the pause', () => {
    expect(parses(flowOf([approval('a_review'), step('x1'), step('after'), end('ok')], [
      ['start', 'a_review'], ['start', 'x1'], ['a_review', 'after', { label: 'approve' }], ['x1', 'after'], ['after', 'ok'],
    ]))).toBe(true);
  });

  it('an approval after a `parallel` region: the region joins before it', () => {
    expect(parses(flowOf([
      { id: 'par', type: 'parallel', label: 'Par', config: { branches: [
        { name: 'a', nodes: [step('p1')], edges: [] }, { name: 'b', nodes: [step('p2')], edges: [] },
      ] } },
      approval('a_review'), end('ok'),
    ], [['start', 'par'], ['par', 'a_review'], ['a_review', 'ok', { label: 'approve' }]]))).toBe(true);
  });

  it('an approval\'s `approve` and `reject` edges, each to its own approval: one is taken', () => {
    expect(parses(flowOf([approval('m_review'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'm_review'],
      ['m_review', 'a_review', { label: 'approve' }], ['m_review', 'b_review', { label: 'reject' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('a `decision` that declares its branches, each to its own approval: one is taken', () => {
    expect(parses(flowOf([
      { id: 'route', type: 'decision', label: 'Route', config: { conditions: [{ label: 'big', expression: 'record.amount > 5' }] } },
      approval('a_review'), approval('b_review'), end('ok'),
    ], [
      ['start', 'route'], ['route', 'a_review', { label: 'big' }], ['route', 'b_review', { label: 'default' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('a conditional fan-out: edge conditions out of one node are evaluated one after another, never together', () => {
    expect(parses(flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'],
      ['x1', 'a_review', { condition: 'record.amount > 5' }], ['x1', 'b_review', { condition: 'record.amount <= 5' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('an `isDefault` edge beside an UNCONDITIONAL sibling is taken on its own, never with it', () => {
    // `traverseNext` awaits the default bucket before the unconditional one, so
    // the two never run together; only the filter on `isDefault` keeps this
    // node's concurrent set at one edge.
    expect(refusalsOf(flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'],
      ['x1', 'a_review'], ['x1', 'b_review', { isDefault: true }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toEqual([]);
  });

  it('a `fault` edge beside a success edge to a second pausing node: the fault edge runs only instead', () => {
    expect(refusalsOf(flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'],
      ['x1', 'a_review'], ['x1', 'b_review', { type: 'fault' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toEqual([]);
  });
});

describe('the declared boundaries', () => {
  it('⛔ a `subflow` on a concurrent branch is not judged by type (its child is another record)', () => {
    // Measured broken on the real engine when the child pauses — but whether it
    // pauses is decided by the flow `config.flowName` names, which is not in
    // hand here: the same ruling keeps `subflow` / `map` out of the region
    // rule's population. That case is met at run time, not by this parse.
    expect(parses(flowOf([approval('a_review'), { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child' } }, end('ok'), end('ok2')], [
      ['start', 'a_review'], ['start', 'sub'], ['a_review', 'ok', { label: 'approve' }], ['sub', 'ok2'],
    ]))).toBe(true);
  });

  it('judges the population it is handed: an empty one refuses nothing', () => {
    const flow = flowOf([approval('a_review'), approval('b_review')], [['start', 'a_review'], ['start', 'b_review']]);
    expect(concurrentPauseRefusals(flow, [])).toEqual([]);
    expect(concurrentPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)).toHaveLength(1);
  });

  it('skips malformed members rather than reading through them', () => {
    expect(concurrentPauseRefusals(
      { nodes: [null, { id: 'start', type: 'start' }, { id: 'a', type: 'approval' }, { id: 'b', type: 'approval' }],
        edges: [null, { source: 'start', target: 'a' }, { source: 'start' }, { source: 'start', target: 'b' }] },
      FLOW_PAUSE_CAPABLE_NODE_TYPES,
    ).map((r) => r.path)).toEqual([['edges', 3]]);
  });
});
