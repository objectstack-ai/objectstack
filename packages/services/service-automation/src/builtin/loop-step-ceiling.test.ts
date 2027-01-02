// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { beforeEach, describe, expect, it } from 'vitest';
import { LOOP_MAX_ITERATIONS_CEILING } from '@objectstack/spec/automation';
import type { AutomationContext } from '@objectstack/spec/contracts';
import { AutomationEngine, MAX_PERSISTED_HISTORY_STEPS } from '../engine.js';
import type { NodeExecutor, StepLogEntry } from '../engine.js';
import { attachPartialSteps } from '../partial-steps.js';
import { InMemorySuspendedRunStore } from '../suspended-run-store.js';
import { registerLogicNodes } from './logic-nodes.js';
import { registerLoopNode } from './loop-node.js';
import { registerTryCatchNode } from './try-catch-node.js';

/**
 * A loop runs up to its declared ceiling whatever its body holds.
 *
 * The run log used to grow by spreading one step list into the arguments of a
 * `push`. V8 puts every argument on the stack, so above roughly 120,000 steps
 * the append threw `Maximum call stack size exceeded`: every pass had run and
 * written, and the run was then reported as failed.
 *
 * One case walks the whole ceiling. The rest pin each append on its own, with a
 * node that answers with a large step list at once (`bulk`), because walking
 * the ceiling once per append costs seconds and proves nothing more.
 */

/** Above the largest spread the engine's stack takes (between 120,000 and 130,000). */
const BULK = 150_000;

const silent: any = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } };
const pluginCtx: any = { logger: silent, getService() { throw new Error('none'); } };

const bulkSteps = (): StepLogEntry[] => Array.from({ length: BULK }, () => ({
  nodeId: 'inner', nodeType: 'work', status: 'success' as const, startedAt: '2026-01-01T00:00:00.000Z', parentNodeId: 'bulk',
}));

type Nodes = Array<Record<string, unknown>>;
const chain = (nodes: Nodes) => ({
  nodes,
  edges: nodes.slice(1).map((n, i) => ({ id: `${nodes[i].id}_${n.id}`, source: nodes[i].id, target: n.id })),
});
/** `after` witnesses that the run went on to End: an `end` node records no step of its own. */
const flowOf = (name: string, ...middle: Nodes) => ({
  name, label: name, type: 'autolaunched', status: 'active', runAs: 'system',
  variables: [{ name: 'items', type: 'list', isInput: true }],
  ...chain([{ id: 'start', type: 'start', label: 'Start' }, ...middle, assign('after'), { id: 'end', type: 'end', label: 'End' }]),
});
const assign = (id: string) => ({ id, type: 'assignment', label: id, config: { assignments: { x: 1 } } });
const loopOver = (id: string, collection: unknown, ...body: Nodes) => ({
  id, type: 'loop', label: id, config: { collection, iteratorVariable: 'item', body: chain(body) },
});
const ITEMS = { dialect: 'cel', source: 'vars.items' };

describe('a loop runs up to its declared ceiling whatever its body holds', () => {
  let engine: AutomationEngine;
  let store: InMemorySuspendedRunStore;

  beforeEach(() => {
    store = new InMemorySuspendedRunStore();
    engine = new AutomationEngine(silent, store);
    registerLoopNode(engine, pluginCtx);
    registerTryCatchNode(engine, pluginCtx);
    registerLogicNodes(engine, pluginCtx);
    const node = (type: string, execute: NodeExecutor['execute']) => engine.registerNodeExecutor({ type, execute } as NodeExecutor);
    node('bulk', async () => ({ success: true, childSteps: bulkSteps() }));
    node('bulk_refuses', async () => ({ success: false, error: 'the last row was refused', childSteps: bulkSteps() }));
    node('bulk_throws', async () => { throw attachPartialSteps(new Error('the last row was refused'), bulkSteps()); });
    node('refuses', async () => ({ success: false, error: 'the last row was refused' }));
    node('refuses_last', async (_node, variables) => variables.get('item') === LOOP_MAX_ITERATIONS_CEILING - 1
      ? { success: false, error: 'the last row was refused' }
      : { success: true });
  });

  async function run(flow: ReturnType<typeof flowOf>, items: unknown[] = []) {
    engine.registerFlow(flow.name, flow as never);
    const result = await engine.execute(flow.name, { params: { items } } as unknown as AutomationContext);
    const [log] = await engine.listRuns(flow.name);
    return { result, log };
  }
  const runsOf = (log: { summary?: { nodes: Array<{ nodeId: string; runs: number }> } }, nodeId: string) =>
    log.summary?.nodes.find((n) => n.nodeId === nodeId)?.runs;

  const allItems = Array.from({ length: LOOP_MAX_ITERATIONS_CEILING }, (_, i) => i);

  it('ends as a success at the ceiling with a two-step body, and goes on to End', async () => {
    const { result, log } = await run(flowOf('ceiling', loopOver('each', ITEMS, assign('a'), assign('b'))), allItems);

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(log.status).toBe('completed');
    expect(runsOf(log, 'a')).toBe(LOOP_MAX_ITERATIONS_CEILING);
    expect(runsOf(log, 'b')).toBe(LOOP_MAX_ITERATIONS_CEILING);
    expect(runsOf(log, 'after')).toBe(1);

    // The durable row is trimmed, and its totals are the whole run's.
    const [row] = await store.listHistory('ceiling', 10);
    expect(row.status).toBe('completed');
    expect(row.steps!.length).toBeLessThanOrEqual(MAX_PERSISTED_HISTORY_STEPS);
    expect(runsOf(row, 'b')).toBe(LOOP_MAX_ITERATIONS_CEILING);
  });

  it('reports the error of a failing last pass at the ceiling, with the steps done so far', async () => {
    const failing = { id: 'b', type: 'refuses_last', label: 'b' };
    const { result, log } = await run(flowOf('late_failure', loopOver('each', ITEMS, assign('a'), failing)), allItems);

    expect(result.success).toBe(false);
    expect(result.error).toContain('the last row was refused');
    expect(log.status).toBe('failed');
    expect(log.error).toContain('the last row was refused');
    expect(runsOf(log, 'a')).toBe(LOOP_MAX_ITERATIONS_CEILING);
    expect(runsOf(log, 'b')).toBe(LOOP_MAX_ITERATIONS_CEILING);
    expect(runsOf(log, 'after')).toBeUndefined();
  });

  const bulk = { id: 'bulk', type: 'bulk', label: 'bulk' };
  const refuses = { id: 'refuses', type: 'refuses', label: 'refuses' };
  const tryCatch = (region: Nodes, config: Record<string, unknown> = {}) => ({
    id: 'guarded', type: 'try_catch', label: 'guarded', config: { try: chain(region), ...config },
  });

  // Each row is a place a container's step list is handed on.
  it.each<[string, Nodes, number]>([
    ['a container that succeeded', [bulk], 1],
    ['a loop around it', [loopOver('each', [1], bulk)], 1],
    ['a loop in a loop', [loopOver('outer', [1], loopOver('each', [1], bulk))], 1],
    ['a try region', [tryCatch([bulk])], 1],
    ['a try region that holds a loop', [tryCatch([loopOver('each', [1], bulk)])], 1],
    ['a failed try region with a handler', [tryCatch([bulk, refuses], { catch: chain([assign('a')]) })], 1],
    ['a try region that fails twice', [tryCatch([bulk, refuses], {
      retry: { maxRetries: 1, retryDelayMs: 0 }, catch: chain([assign('a')]),
    })], 2],
  ])('keeps a large step list and goes on to End: %s', async (_place, middle, times) => {
    const { result, log } = await run(flowOf('bulk_ok', ...middle));

    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(runsOf(log, 'inner')).toBe(BULK * times);
    expect(runsOf(log, 'after')).toBe(1);
  });

  it.each<[string, Nodes]>([
    ['a container that returns its failure', [{ id: 'bulk', type: 'bulk_refuses', label: 'bulk' }]],
    ['a container that throws its failure', [{ id: 'bulk', type: 'bulk_throws', label: 'bulk' }]],
    ['a loop that fails after it', [loopOver('each', [1], bulk, refuses)]],
    ['a loop in a loop that fails after it', [loopOver('outer', [1], loopOver('each', [1], bulk, refuses))]],
    ['a try region with no handler', [tryCatch([bulk, refuses])]],
  ])('keeps a large step list and reports the failure itself: %s', async (_place, middle) => {
    const { result, log } = await run(flowOf('bulk_failed', ...middle));

    expect(result.success).toBe(false);
    expect(result.error).toContain('the last row was refused');
    expect(runsOf(log, 'inner')).toBe(BULK);
    expect(runsOf(log, 'after')).toBeUndefined();
  });
});
