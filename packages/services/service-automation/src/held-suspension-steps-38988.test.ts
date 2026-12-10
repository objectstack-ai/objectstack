// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#38988] A suspension held in memory keeps the step log it was parked with.
 *
 * The engine runs a node's unconditional out-edges together. When one branch
 * pauses, the others are not stopped: they go on appending steps to the run's
 * live log after the pause. A durable store copies the run as it saves it
 * (`InMemorySuspendedRunStore` and `ObjectStoreSuspendedRunStore.save`), so
 * its snapshot ends at the pause. A suspension held in memory (no store, the
 * `suspendedRunStore: 'memory'` composition, or a pause whose durable save
 * failed) was the live log itself, so a run cancelled or failed where it
 * waited carried the other branch's steps, completed before its end. A reader
 * of where the run stood (the approvals plugin reads the last step) then
 * placed it at the other branch's node.
 *
 * The held entry is copied at the pause, as the stores copy it, and each read
 * hands out its own copy, as a store hands a row.
 */

import { describe, it, expect } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';
import type { SuspendedRun, SuspendedRunStore } from './engine.js';

function silentLogger(): any {
  return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } };
}

/** start -> fork -> { park (pauses), slow (succeeds once released) }. */
const FORK_FLOW = {
  name: 'fork_park',
  label: 'Fork, one branch parks',
  type: 'autolaunched',
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'fork', type: 'step', label: 'Fork' },
    { id: 'park', type: 'park', label: 'Park' },
    { id: 'slow', type: 'step', label: 'Slow' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'fork' },
    { id: 'e2', source: 'fork', target: 'park' },
    { id: 'e3', source: 'fork', target: 'slow' },
    { id: 'e4', source: 'park', target: 'end' },
    { id: 'e5', source: 'slow', target: 'end' },
  ],
} as any;

/** A store that takes no row: every save fails, and a load finds nothing. */
function refusingStore(): SuspendedRunStore {
  const inner = new InMemorySuspendedRunStore();
  return {
    async save() { throw new Error('sqlite: attempt to write a readonly database'); },
    load: (id: string) => inner.load(id),
    delete: (id: string) => inner.delete(id),
    list: () => inner.list(),
  };
}

/** An engine running {@link FORK_FLOW}; `slow` finishes only when `release` is called, and `logged` resolves once it has. */
function forkEngine(store?: SuspendedRunStore) {
  const engine = new AutomationEngine(silentLogger(), store);
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  let done!: () => void;
  const logged = new Promise<void>((r) => { done = r; });
  engine.registerNodeExecutor({
    type: 'step',
    descriptor: defineActionDescriptor({ type: 'step', version: '1.0.0', name: 'Step' }),
    async execute(node: any) {
      if (node.id === 'slow') {
        await gate;
        // The step is logged by the traversal after this returns.
        setTimeout(done, 0);
      }
      return { success: true };
    },
  } as any);
  engine.registerNodeExecutor({
    type: 'park',
    descriptor: defineActionDescriptor({
      type: 'park', version: '1.0.0', name: 'Park', supportsPause: true, resumeAuthority: 'service',
    }),
    async execute(node: any) {
      return { success: true, suspend: true, correlation: `req_${node.id}` };
    },
  } as any);
  engine.registerFlow('fork_park', FORK_FLOW);
  return { engine, release, logged };
}

/** Park the run on one branch, then let the other branch log a step after the pause. */
async function parkThenLogLate(store?: SuspendedRunStore) {
  const { engine, release, logged } = forkEngine(store);
  const result: any = await engine.execute('fork_park');
  expect(result.status).toBe('paused');
  release();
  await logged;
  const live: any = await engine.getRun(result.runId);
  expect(live.steps.map((s: any) => s.nodeId), 'the other branch is logged after the pause').toEqual(['start', 'fork', 'park', 'slow']);
  return { engine, runId: String(result.runId) };
}

describe('[#38988] a suspension held in memory keeps the step log it was parked with', () => {
  it('no store: a run cancelled where it waited ends at the node it parked at', async () => {
    const { engine, runId } = await parkThenLogLate();
    expect(await engine.cancelRun(runId)).toBe(true);
    const cancelled: any = await engine.getRun(runId);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.steps.map((s: any) => s.nodeId)).toEqual(['start', 'fork', 'park']);
  });

  it('a pause whose durable save failed: the run held in memory ends at the node it parked at', async () => {
    const { engine, runId } = await parkThenLogLate(refusingStore());
    expect(await engine.cancelRun(runId)).toBe(true);
    const cancelled: any = await engine.getRun(runId);
    expect(cancelled.status).toBe('cancelled');
    expect(cancelled.steps.map((s: any) => s.nodeId)).toEqual(['start', 'fork', 'park']);
  });

  it('control: a durable store copies the run as it saves it, so its snapshot already ends at the pause', async () => {
    const { engine, runId } = await parkThenLogLate(new InMemorySuspendedRunStore());
    expect(await engine.cancelRun(runId)).toBe(true);
    const cancelled: any = await engine.getRun(runId);
    expect(cancelled.steps.map((s: any) => s.nodeId)).toEqual(['start', 'fork', 'park']);
  });

  it('each read of a held suspension hands out its own step log: what a reader writes into it leaves the pause as it was', async () => {
    const { engine, runId } = await parkThenLogLate();
    const load = (id: string) => (engine as any).suspension.loadSuspendedRunStrict(id) as Promise<SuspendedRun | null>;
    const first = await load(runId);
    expect(first!.steps.map((s) => s.nodeId)).toEqual(['start', 'fork', 'park']);
    first!.steps.push({ ...first!.steps[0], nodeId: 'written_by_a_reader' });
    first!.steps[2] = { ...first!.steps[2], status: 'failure' };
    const again = await load(runId);
    expect(again!.steps.map((s) => [s.nodeId, s.status])).toEqual([['start', 'success'], ['fork', 'success'], ['park', 'success']]);
  });
});
