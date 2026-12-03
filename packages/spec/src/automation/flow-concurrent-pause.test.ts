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
import { concurrentPauseRefusals, sequentialPauseRefusals } from './flow-concurrent-pause';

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
    // Not concurrent, so not THIS rule's. Its sequential twin refuses the shape
    // all the same (the first branch parks before the second is taken): pinned
    // in the describe below, and the fan-out sentence never fires on it.
    expect(refusalsOf(flowOf([step('x1'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'],
      ['x1', 'a_review', { condition: 'record.amount > 5' }], ['x1', 'b_review', { condition: 'record.amount <= 5' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toEqual([]);
  });

  it('an `isDefault` edge beside an UNCONDITIONAL sibling is taken on its own, never with it', () => {
    // `traverseNext` awaits the default bucket before the unconditional one, so
    // the two never run together; only the filter on `isDefault` keeps this
    // node's concurrent set at one edge. Not THIS rule's — but its sequential
    // twin refuses the shape at `edges.2` (the default branch parks before the
    // unconditional sibling is taken): pinned in the describe below as the
    // `isDefault` case, and the fan-out sentence never fires on it.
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

/** The sequential refusals of `flow` as `[path, message]`, judged through the real parse. */
const droppedOf = (flow: Flow): Array<[string, string]> => {
  const result = FlowSchema.safeParse(flow);
  if (result.success) return [];
  return result.error.issues
    .filter((i) => i.message.includes('a node that parks the run. The engine takes a node\'s conditioned out-edges'))
    .map((i) => [i.path.join('.'), i.message]);
};

/**
 * Its sequential twin (#38875): a node takes its conditioned out-edges one
 * after another, then its `isDefault` edge, then its unconditional edges
 * together, and a run that parks inside an earlier branch resumes from the
 * node it parked at, never back at the node — so every edge the node would
 * have taken after a branch that parks is silently never taken.
 *
 * Measured on the real engine and approval service before the rule (the PR's
 * table): the refused shapes below completed their run with the later branch
 * never run; the controls ran every branch they should. Every refusal case
 * here parsed green before the rule.
 */
describe('a branch that parks the run, taken before its siblings, is refused', () => {
  const ROUTED: E[] = [['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }]];
  const X1: FlowNode = step('x1');
  const decision = (mode?: 'exclusive' | 'inclusive'): FlowNode =>
    ({ id: 'x1', type: 'decision', label: 'x1', ...(mode ? { config: { mode } } : {}) });

  it('two conditioned edges, both true, each to an approval (the measured card shape)', () => {
    const flow = flowOf([X1, approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 'b_review', { condition: 'true' }], ...ROUTED,
    ]);
    const refusals = droppedOf(flow);
    // Anchored on the edge whose branch parks the run, naming the edge it leaves untaken.
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain(
      'Node `x1` takes edge `e1` (`x1` → `a_review`) before `e2` (`x1` → `b_review`), and that edge\'s branch '
      + 'reaches `a_review` (`approval`), a node that parks the run.',
    );
    expect(refusals[0][1]).toContain('never back at `x1`, so the edges after that branch are never taken');
    // The prescription: the pausing branch last, a chain, or a decision.
    expect(refusals[0][1]).toContain('Make the branch that parks the last one the node takes');
    expect(refusals[0][1]).toContain('route them through a `decision`, which takes only the first edge whose condition holds');
    // Not the concurrent rule's: one refusal, this one.
    expect(refusalsOf(flow)).toEqual([]);
  });

  it('the first conditioned branch parks, the second runs synchronously: the second is dropped', () => {
    expect(droppedOf(flowOf([X1, approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 's1', { condition: 'true' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ])).map(([path]) => path)).toEqual(['edges.1']);
  });

  it('the pause two hops down the first branch', () => {
    expect(droppedOf(flowOf([X1, step('h1'), approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'h1', { condition: 'true' }], ['h1', 'a_review'], ['x1', 's1', { condition: 'true' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ])).map(([path]) => path)).toEqual(['edges.1']);
  });

  it.each(FLOW_PAUSE_CAPABLE_NODE_TYPES.filter((t) => t !== 'approval_revise'))('the first branch reaches a `%s`', (type) => {
    const first = type === 'wait' ? wait('p1') : type === 'screen' ? screen('p1') : approval('p1');
    expect(droppedOf(flowOf([X1, first, step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'p1', { condition: 'true' }], ['x1', 's1', { condition: 'true' }],
      ['s1', 'ok2'], ['p1', 'ok', ...(type === 'approval' ? [{ label: 'approve' }] : [])] as E,
    ])).map(([path]) => path)).toEqual(['edges.1']);
  });

  it('an inclusive `decision` takes every true edge the same way, and is told it can drop `mode: \'inclusive\'`', () => {
    const refusals = droppedOf(flowOf([decision('inclusive'), approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 's1', { condition: 'true' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain("delete `mode: 'inclusive'`, so the decision takes only the first edge whose condition holds");
  });

  it('mutually exclusive conditions are refused too: the parse cannot tell which conditions may hold together', () => {
    const refusals = droppedOf(flowOf([X1, approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'x1'],
      ['x1', 'a_review', { condition: 'record.amount > 5' }], ['x1', 'b_review', { condition: 'record.amount <= 5' }],
      ...ROUTED,
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain('A `condition` on the edges does not exempt them');
  });

  it('a conditioned branch that parks drops an UNCONDITIONAL sibling, whichever is declared first', () => {
    // The unconditional edges run last, after every conditioned edge is done —
    // declaration order between the two kinds does not move that.
    const shape = (unconditionalFirst: boolean): Flow => flowOf([X1, approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'],
      ...((unconditionalFirst
        ? [['x1', 's1'], ['x1', 'a_review', { condition: 'true' }]]
        : [['x1', 'a_review', { condition: 'true' }], ['x1', 's1']]) as E[]),
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]);
    expect(droppedOf(shape(false)).map(([path]) => path)).toEqual(['edges.1']);
    expect(droppedOf(shape(true)).map(([path]) => path)).toEqual(['edges.2']);
    expect(droppedOf(shape(true))[0][1]).toContain('before `e1` (`x1` → `s1`)');
  });

  it('an exclusive `decision` with an unconditional sibling beside its conditioned branch: the sibling is dropped', () => {
    const refusals = droppedOf(flowOf([decision(), approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 's1'],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    // Already a first-match `decision`: the rewrite named is the `isDefault` otherwise-branch, not another decision.
    expect(refusals[0][1]).toContain('where a sibling is the otherwise-branch, mark it `isDefault: true`');
    expect(refusals[0][1]).not.toContain('route them through a `decision`');
  });

  it('an `isDefault` edge that parks before a LATER `isDefault` edge of a plain node: the later one is dropped', () => {
    // Default edges are awaited one after another, like conditioned ones.
    const refusals = droppedOf(flowOf([X1, approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { isDefault: true }], ['x1', 's1', { isDefault: true }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain('before `e2` (`x1` → `s1`)');
  });

  it('an edge carrying both `condition` and `isDefault` is taken with the conditioned ones, before a later conditioned sibling', () => {
    // `traverseNext` buckets on `condition` first; read as a default edge, the pair would never meet.
    expect(droppedOf(flowOf([X1, approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true', isDefault: true }], ['x1', 's1', { condition: 'true' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ])).map(([path]) => path)).toEqual(['edges.1']);
  });

  it('an `isDefault` branch that parks drops its unconditional sibling', () => {
    const refusals = droppedOf(flowOf([X1, step('s0'), approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 's0', { condition: 'false' }], ['x1', 'a_review', { isDefault: true }], ['x1', 's1'],
      ['s0', 'ok2'], ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.2']);
    expect(refusals[0][1]).toContain('before `e3` (`x1` → `s1`)');
  });

  it('three conditioned branches: one refusal, anchored on the first that parks, naming every edge after it', () => {
    const refusals = droppedOf(flowOf([X1, step('s0'), approval('a_review'), approval('b_review'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 's0', { condition: 'true' }], ['x1', 'a_review', { condition: 'true' }],
      ['x1', 'b_review', { condition: 'true' }], ['s0', 'ok2'], ...ROUTED,
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.2']);
    expect(refusals[0][1]).toContain('before `e3` (`x1` → `b_review`)');
  });
});

/**
 * A `decision` that declares `config.conditions` routes by label (patch round
 * 1 of #38875). On a run matching none of them it picks `default`: with no
 * out-edge labelled `default`, `traverseNext` claims EVERY `isDefault` edge,
 * whatever its label, and awaits them in turn; with no claimant at all, it
 * takes every out-edge. Measured on the real engine (no condition matching):
 * the first claimed `isDefault` branch parked, the run completed after its
 * decision, and the second never ran; with the first one synchronous both ran.
 */
describe('a label-routed `decision`: its no-match pick is judged as the engine claims it', () => {
  const routed = (conditions = [{ label: 'hi', expression: 'record.amount > 1000' }]): FlowNode =>
    ({ id: 'x1', type: 'decision', label: 'x1', config: { conditions } });
  const tail: E[] = [['h', 'ok2'], ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }]];
  const nodes = (): FlowNode[] => [routed(), approval('a_review'), step('s1'), step('h'), end('ok'), end('ok2')];

  it.each([
    ['one labelled, one not', { label: 'x' }, {}],
    ['two different labels', { label: 'x' }, { label: 'y' }],
  ])('two `isDefault` edges (%s), the first parks: the second is dropped', (_, first, second) => {
    const refusals = droppedOf(flowOf(nodes(), [
      ['start', 'x1'], ['x1', 'h', { label: 'hi' }],
      ['x1', 'a_review', { ...first, isDefault: true }], ['x1', 's1', { ...second, isDefault: true }], ...tail,
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.2']);
    expect(refusals[0][1]).toContain('before `e3` (`x1` → `s1`)');
  });

  it('CONTROL: the claimed `isDefault` edge that parks taken last, or the only one, parses', () => {
    expect(parses(flowOf(nodes(), [
      ['start', 'x1'], ['x1', 'h', { label: 'hi' }],
      ['x1', 's1', { isDefault: true }], ['x1', 'a_review', { label: 'x', isDefault: true }], ...tail,
    ]))).toBe(true);
    expect(parses(flowOf(nodes(), [
      ['start', 'x1'], ['x1', 'h', { label: 'hi' }], ['x1', 's1'], ['s1', 'ok2'],
      ['x1', 'a_review', { label: 'x', isDefault: true }], ['h', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('no fallback edge at all: a no-match run takes every out-edge, so a guarded branch that parks drops its sibling', () => {
    // The label passes alone never meet `a` and `b`; only the whole-set pass does.
    const refusals = droppedOf(flowOf([routed([{ label: 'a', expression: 'record.amount > 5' }, { label: 'b', expression: 'record.amount > 1' }]),
      approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { label: 'a', condition: 'true' }], ['x1', 's1', { label: 'b' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
    expect(refusals[0][1]).toContain('before `e2` (`x1` → `s1`)');
  });

  it('one refusal when the same edge is the first to park in two passes (its label pass and the whole set)', () => {
    const refusals = droppedOf(flowOf([routed([{ label: 'a', expression: 'record.amount > 5' }]),
      approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { label: 'a', condition: 'true' }], ['x1', 's1', { label: 'a' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]));
    expect(refusals.map(([path]) => path)).toEqual(['edges.1']);
  });

  it('CONTROL: branches under different labels, with a claimed fallback, are never taken together', () => {
    // Judged as one pass, the guarded `a` edge would sit before the unconditional `b` edge and be refused.
    expect(parses(flowOf([routed([{ label: 'a', expression: 'record.amount > 5' }, { label: 'b', expression: 'record.amount > 1' }]),
      approval('a_review'), step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { label: 'a', condition: 'true' }], ['x1', 's1', { label: 'b' }],
      ['x1', 'ok2', { label: 'default' }], ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });
});

describe('controls: the branch that parks is the last one taken, or the only one', () => {
  const X1: FlowNode = step('x1');

  it('the LAST conditioned branch parks: every earlier one has run by then', () => {
    expect(parses(flowOf([X1, step('s1'), approval('a_review'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 's1', { condition: 'true' }], ['x1', 'a_review', { condition: 'true' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('an exclusive `decision` (the default) takes one conditioned edge, so nothing is left behind it', () => {
    for (const config of [undefined, { mode: 'exclusive' as const }]) {
      expect(parses(flowOf([
        { id: 'x1', type: 'decision', label: 'x1', ...(config ? { config } : {}) },
        approval('a_review'), approval('b_review'), end('ok'),
      ], [
        ['start', 'x1'], ['x1', 'a_review', { condition: 'record.amount > 5' }], ['x1', 'b_review', { condition: 'true' }],
        ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
      ]))).toBe(true);
    }
  });

  it('an `isDefault` edge beside the conditioned ones: it runs only when none held, never with them', () => {
    expect(parses(flowOf([X1, step('s1'), approval('a_review'), approval('b_review'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'record.amount > 5' }], ['x1', 'b_review', { isDefault: true }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('a `fault` edge beside a conditioned branch that parks: the fault edge runs only instead', () => {
    expect(parses(flowOf([X1, step('s1'), approval('a_review'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 's1', { type: 'fault' }],
      ['s1', 'ok2'], ['a_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('an approval\'s `approve` / `reject` edges, each guarded and each to its own pause: one label is taken', () => {
    expect(parses(flowOf([approval('m_review'), approval('a_review'), approval('b_review'), end('ok')], [
      ['start', 'm_review'],
      ['m_review', 'a_review', { label: 'approve', condition: 'true' }], ['m_review', 'b_review', { label: 'reject', condition: 'true' }],
      ['a_review', 'ok', { label: 'approve' }], ['b_review', 'ok', { label: 'approve' }],
    ]))).toBe(true);
  });

  it('⛔ a `subflow` on the first branch is not judged by type (its child is another record)', () => {
    // Measured: a child that pauses drops the later sibling all the same. Met
    // only at run time, by the boundary the region rule and the fan-out rule keep.
    expect(parses(flowOf([X1, { id: 'sub', type: 'subflow', label: 'Sub', config: { flowName: 'child' } }, step('s1'), end('ok'), end('ok2')], [
      ['start', 'x1'], ['x1', 'sub', { condition: 'true' }], ['x1', 's1', { condition: 'true' }], ['sub', 'ok'], ['s1', 'ok2'],
    ]))).toBe(true);
  });

  it('judges the population it is handed, and skips malformed members', () => {
    const flow = flowOf([X1, approval('a_review'), approval('b_review')], [
      ['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 'b_review', { condition: 'true' }],
    ]);
    expect(sequentialPauseRefusals(flow, [])).toEqual([]);
    expect(sequentialPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)).toHaveLength(1);
    expect(sequentialPauseRefusals(
      { nodes: [null, { id: 'x1', type: 'assignment' }, { id: 'a', type: 'approval' }, { id: 'b', type: 'approval' }],
        edges: [null, { source: 'x1', target: 'a', condition: 'true' }, { source: 'x1' }, { source: 'x1', target: 'b', condition: 'true' }] },
      FLOW_PAUSE_CAPABLE_NODE_TYPES,
    ).map((r) => r.path)).toEqual([['edges', 1]]);
  });
});

/**
 * [#38876] The predicate-parameterised form, one traversal model for two
 * callers: the flow parse hands the always-pausing types, and the engine's
 * arming gate a predicate that also counts a `subflow` / `map` whose child it
 * holds can suspend (maintainer ruling 「38876 选 A」, record 7336647907). The
 * parse's verdicts do not move: every case above still runs through
 * `FlowSchema`, and the list form equals the predicate that reads the same
 * types over every shape here.
 */
describe('the pause readings judge a type list or a node predicate over one traversal (#38876)', () => {
  const X1: FlowNode = step('x1');
  const sub = (id: string, flowName = 'child'): FlowNode => ({ id, type: 'subflow', label: id, config: { flowName } });
  const suspendingChild = new Set(['child']);
  /** The engine's population: an always-pausing type, or a `subflow` whose child (by name here) can suspend. */
  const withCalls = (node: { type: string; config?: unknown }): boolean =>
    FLOW_PAUSE_CAPABLE_NODE_TYPES.includes(node.type)
    || (node.type === 'subflow' && suspendingChild.has(String((node.config as { flowName?: unknown } | undefined)?.flowName)));
  const sameTypes = (node: { type: string }): boolean => FLOW_PAUSE_CAPABLE_NODE_TYPES.includes(node.type);

  const SHAPES: Flow[] = [
    flowOf([approval('a_review'), approval('b_review')], [['start', 'a_review'], ['start', 'b_review']]),
    flowOf([approval('a_review'), wait('hold'), step('s1')], [['start', 's1'], ['s1', 'a_review'], ['start', 'hold']]),
    flowOf([{ id: 'route', type: 'decision', label: 'Route', config: { conditions: [{ label: 'a', expression: 'x == 1' }] } }, approval('a_review'), screen('ask')], [
      ['start', 'route'], ['route', 'a_review', { label: 'a' }], ['route', 'ask', { label: 'b' }],
    ]),
    flowOf([X1, approval('a_review'), step('s1')], [['start', 'x1'], ['x1', 'a_review', { condition: 'true' }], ['x1', 's1', { condition: 'true' }]]),
    flowOf([X1, approval('a_review'), step('s1')], [['start', 'x1'], ['x1', 'a_review', { isDefault: true }], ['x1', 's1']]),
    flowOf([X1, approval('a_review'), step('s1')], [['start', 'x1'], ['x1', 's1', { condition: 'true' }], ['x1', 'a_review', { condition: 'true' }]]),
    flowOf([approval('a_review'), sub('sub'), end('ok')], [['start', 'a_review'], ['start', 'sub'], ['a_review', 'ok', { label: 'approve' }]]),
  ];

  it('a type list and the predicate reading the same types give the same refusals, shape by shape', () => {
    for (const flow of SHAPES) {
      expect(concurrentPauseRefusals(flow, sameTypes)).toEqual(concurrentPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES));
      expect(sequentialPauseRefusals(flow, sameTypes)).toEqual(sequentialPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES));
    }
    // Not vacuous: the shapes hold refusals of both readings under the list.
    expect(SHAPES.flatMap((f) => concurrentPauseRefusals(f, FLOW_PAUSE_CAPABLE_NODE_TYPES)).length).toBeGreaterThan(0);
    expect(SHAPES.flatMap((f) => sequentialPauseRefusals(f, FLOW_PAUSE_CAPABLE_NODE_TYPES)).length).toBeGreaterThan(0);
  });

  it('a refusal says structurally what its message says: the node, each pausing branch and what it reaches', () => {
    const [refusal] = concurrentPauseRefusals(SHAPES[0], FLOW_PAUSE_CAPABLE_NODE_TYPES);
    expect(refusal).toMatchObject({
      shape: 'concurrent',
      nodeId: 'start',
      path: ['edges', 1],
      branches: [
        { edge: { id: 'e0', source: 'start', target: 'a_review' }, pauses: [{ id: 'a_review', type: 'approval' }] },
        { edge: { id: 'e1', source: 'start', target: 'b_review' }, pauses: [{ id: 'b_review', type: 'approval' }] },
      ],
    });
    // A `decision` with conditions and no fallback edge is its own group: its fix keeps the routing.
    const [unclaimed] = concurrentPauseRefusals(SHAPES[2], FLOW_PAUSE_CAPABLE_NODE_TYPES);
    expect(unclaimed).toMatchObject({ shape: 'decision_without_fallback', nodeId: 'route' });
    expect(unclaimed.message).toContain('declares `config.conditions` but no fallback edge');
    const withFallback = flowOf([{ id: 'route', type: 'decision', label: 'Route', config: { conditions: [{ label: 'a', expression: 'x == 1' }] } }, approval('a_review'), screen('ask')], [
      ['start', 'route'], ['route', 'a_review', { label: 'a' }], ['route', 'ask', { label: 'b', isDefault: true }],
    ]);
    expect(concurrentPauseRefusals(withFallback, FLOW_PAUSE_CAPABLE_NODE_TYPES)).toEqual([]);
    const [dropped] = sequentialPauseRefusals(SHAPES[3], FLOW_PAUSE_CAPABLE_NODE_TYPES);
    expect(dropped).toMatchObject({
      shape: 'sequential',
      nodeId: 'x1',
      branches: [{ edge: { id: 'e1', source: 'x1', target: 'a_review' }, pauses: [{ id: 'a_review' }] }],
      untaken: [{ id: 'e2', source: 'x1', target: 's1' }],
    });
  });

  it('a predicate that counts a `subflow` whose child suspends refuses the fan-out the parse accepts', () => {
    const flow = flowOf([approval('a_review'), sub('sub'), end('ok'), end('ok2')], [
      ['start', 'a_review'], ['start', 'sub'], ['a_review', 'ok', { label: 'approve' }], ['sub', 'ok2'],
    ]);
    expect(parses(flow)).toBe(true);
    expect(concurrentPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)).toEqual([]);
    const refusals = concurrentPauseRefusals(flow, withCalls);
    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toMatchObject({ shape: 'concurrent', nodeId: 'start', path: ['edges', 1] });
    expect(refusals[0].branches.map((b) => b.pauses.map((p) => p.id))).toEqual([['a_review'], ['sub']]);
    // The predicate is handed the node with its `config`, so it can read the child it names.
    expect(concurrentPauseRefusals(
      flowOf([approval('a_review'), sub('sub', 'plain'), end('ok')], [['start', 'a_review'], ['start', 'sub'], ['a_review', 'ok', { label: 'approve' }]]),
      withCalls,
    )).toEqual([]);
  });

  it('and the sequential twin: an earlier conditioned or `isDefault` branch into such a call, naming the edges it leaves', () => {
    const conditioned = flowOf([X1, sub('sub'), step('s1'), end('ok')], [
      ['start', 'x1'], ['x1', 'sub', { condition: 'true' }], ['x1', 's1', { condition: 'true' }], ['sub', 'ok'],
    ]);
    const byDefault = flowOf([X1, sub('sub'), step('s1')], [['start', 'x1'], ['x1', 'sub', { isDefault: true }], ['x1', 's1']]);
    for (const flow of [conditioned, byDefault]) {
      expect(parses(flow)).toBe(true);
      expect(sequentialPauseRefusals(flow, FLOW_PAUSE_CAPABLE_NODE_TYPES)).toEqual([]);
      const [refusal, ...rest] = sequentialPauseRefusals(flow, withCalls);
      expect(rest).toEqual([]);
      expect(refusal).toMatchObject({
        shape: 'sequential', nodeId: 'x1', branches: [{ pauses: [{ id: 'sub', type: 'subflow' }] }], untaken: [{ target: 's1' }],
      });
    }
    // CONTROL: the call's branch is the last one taken.
    expect(sequentialPauseRefusals(
      flowOf([X1, sub('sub'), step('s1')], [['start', 'x1'], ['x1', 's1', { condition: 'true' }], ['x1', 'sub', { condition: 'true' }]]),
      withCalls,
    )).toEqual([]);
  });
});
