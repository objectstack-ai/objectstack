// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A resume of a run parked on a `map` node whose item run was CANCELLED records
 * that item as cancelled, in its own slot, and the map goes on (#27971).
 *
 * `cancelRun` on the item terminates it and never touches the parent, so the
 * parent stays parked on `map:<itemRunId>` with nothing to wake it. Measured on
 * the in-process door before this change: a parent-id resume re-ran the map,
 * which advanced past the item with nothing recorded — `results` held only the
 * later items' outputs, `results[0]` was no longer item 0, and the parent
 * finished `completed`.
 *
 * The rules pinned here: the cancelled item's slot holds the closed marker
 * `{ $status: 'cancelled', $itemRunId }`; `count` leaves it out; a downstream
 * node reads it where it reads the results; an item whose suspension is gone
 * WITHOUT a `cancelled` history row (or whose history cannot be read) is
 * refused with #27877's code, nothing moved; a caller still cannot write the
 * handoff variable. The still-suspended refusal and the ordinary up-bubble are
 * the controls.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine } from './engine.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { MAP_ITEM_PENDING_REFUSAL_CODE } from './run-resume.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

function silentLogger(): any {
  return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } };
}
function pluginCtx(): any {
  return { logger: silentLogger(), getService() { throw new Error('none'); } };
}

/** start → `open_pause` (raw-resumable) → `after` → end; `after` outputs which item ran. */
const ITEM_FLOW = {
  name: 'one_item',
  label: 'one_item',
  type: 'autolaunched',
  variables: [{ name: 'tag', type: 'text', isInput: true }, { name: 'done', type: 'text', isOutput: true }],
  nodes: [
    { id: 'start', type: 'start', label: 'Start' },
    { id: 'pause', type: 'open_pause', label: 'Pause' },
    { id: 'after', type: 'after', label: 'After' },
    { id: 'end', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'e1', source: 'start', target: 'pause' },
    { id: 'e2', source: 'pause', target: 'after' },
    { id: 'e3', source: 'after', target: 'end' },
  ],
};

/** start → map → `peek` (the downstream reader) → end. */
const BATCH_FLOW = {
  name: 'batch_flow',
  label: 'batch_flow',
  type: 'autolaunched',
  variables: [{ name: 'items', type: 'list', isInput: true }],
  nodes: [
    { id: 'hs', type: 'start', label: 'Start' },
    {
      id: 'signoffs', type: 'map', label: 'Sign off each',
      config: {
        collection: { dialect: 'cel', source: 'items' }, flowName: 'one_item', outputVariable: 'results',
        input: { tag: { dialect: 'cel', source: 'item.id' } },
      },
    },
    { id: 'pk', type: 'peek', label: 'Peek' },
    { id: 'he', type: 'end', label: 'End' },
  ],
  edges: [
    { id: 'h1', source: 'hs', target: 'signoffs' },
    { id: 'h2', source: 'signoffs', target: 'pk' },
    { id: 'h3', source: 'pk', target: 'he' },
  ],
};

describe('a parent-id resume of a map whose item run was cancelled (#27971)', () => {
  let engine: AutomationEngine;
  let seen: { results: unknown; nodeResults: unknown; count: unknown } | undefined;

  beforeEach(() => {
    seen = undefined;
    engine = new AutomationEngine(silentLogger());
    engine.registerNodeExecutor({
      type: 'open_pause',
      descriptor: defineActionDescriptor({
        type: 'open_pause', version: '1.0.0', name: 'Open Pause', supportsPause: true, resumeAuthority: 'any',
      }),
      async execute() { return { success: true, suspend: true }; },
    });
    engine.registerNodeExecutor({
      type: 'after',
      async execute(_node, variables) { variables.set('done', `ran ${String(variables.get('tag'))}`); return { success: true }; },
    });
    engine.registerNodeExecutor({
      type: 'peek',
      async execute(_node, variables) {
        seen = { results: variables.get('results'), nodeResults: variables.get('signoffs.results'), count: variables.get('signoffs.count') };
        return { success: true };
      },
    });
    registerMapNode(engine, pluginCtx());
    registerSubflowNode(engine, pluginCtx());
    engine.registerFlow('one_item', ITEM_FLOW as never);
    engine.registerFlow('batch_flow', BATCH_FLOW as never);
  });

  const launch = () => engine.execute('batch_flow', { params: { items: [{ id: 't1' }, { id: 't2' }] } });
  const parked = (flowName: string) => engine.listSuspendedRuns().filter(r => r.flowName === flowName);
  const callerFlow = (name: string, callee: string, input?: Record<string, unknown>) => engine.registerFlow(name, {
    name, label: name, type: 'autolaunched',
    nodes: [
      { id: 'cs', type: 'start', label: 'Start' },
      { id: 'call', type: 'subflow', label: `Call ${callee}`, config: { flowName: callee, ...(input ? { input } : {}) } },
      { id: 'ce', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'c1', source: 'cs', target: 'call' }, { id: 'c2', source: 'call', target: 'ce' }],
  } as never);
  const variablesOf = (runId: string) => (engine as any).suspension.parked.suspendedRuns.get(runId)?.variables;
  const mapState = (runId: string) =>
    variablesOf(runId)?.['signoffs.$mapState'];

  it('records the cancelled item in its slot, outside count, and the map goes on to the next item', async () => {
    const paused = await launch();
    const [item1] = parked('one_item');
    expect(await engine.cancelRun(item1!.runId, 'operator')).toBe(true);

    const resumed = await engine.resume(paused.runId!, {});

    expect(resumed.success).toBe(true);
    expect(resumed.status).toBe('paused');
    // Item 1's slot holds the marker; the map parked on item 2.
    expect(mapState(paused.runId!)).toEqual({
      started: 2, results: [{ $status: 'cancelled', $itemRunId: item1!.runId }],
    });
    const [item2] = parked('one_item');
    expect(item2!.runId).not.toBe(item1!.runId);

    const finished = await engine.resume(item2!.runId, {});
    expect(finished.success).toBe(true);

    // The downstream node reads the marker where it reads the results, and
    // `count` is the one item that RAN.
    const marker = { $status: 'cancelled', $itemRunId: item1!.runId };
    expect(seen).toEqual({ results: [marker, { done: 'ran t2' }], nodeResults: [marker, { done: 'ran t2' }], count: 1 });
    expect(engine.listSuspendedRuns()).toEqual([]);
    expect((await engine.getRun(paused.runId!))?.status).toBe('completed');
  });

  const values = { items: [], results: 'own', note: 'own' };
  const output = { count: 9, results: 'own' };
  it.each([
    ['resumed by its own id, only variables sent', false, { variables: values }],
    ['resumed by its own id, only output sent', false, { output }],
    ['resumed by the run that called it, both sent', true, { variables: values, output }],
  ])('goes on by the engine\'s own signal, %s: no value of the resume is taken', async (_name, called, own) => {
    callerFlow('outer_flow', 'batch_flow', { items: [{ id: 't1' }, { id: 't2' }] });
    const resumed = called ? await engine.execute('outer_flow') : await launch();
    const [batch] = parked('batch_flow');

    // Both items are asked for, one after the other, and the run keeps its own values.
    for (const tag of ['t1', 't2']) {
      const [item] = parked('one_item');
      expect(variablesOf(item!.runId).tag).toBe(tag);
      await engine.cancelRun(item!.runId);
      expect((await engine.resume(resumed.runId!, own)).success).toBe(true);
      if (tag === 't2') continue;
      const variables = variablesOf(batch!.runId);
      expect(variables.items).toEqual([{ id: 't1' }, { id: 't2' }]);
      expect(variables).not.toHaveProperty('note');
      expect(variables).not.toHaveProperty(['signoffs.count']);
    }
    expect(seen).toMatchObject({ results: [{ $status: 'cancelled' }, { $status: 'cancelled' }], count: 0 });
    expect((await engine.getRun(batch!.runId))?.status).toBe('completed');
  });

  it('records it one level down when the resumed id is a subflow parent of the map', async () => {
    engine.registerFlow('outer_flow', {
      name: 'outer_flow', label: 'outer_flow', type: 'autolaunched',
      nodes: [
        { id: 'os', type: 'start', label: 'Start' },
        { id: 'call', type: 'subflow', label: 'Call batch', config: { flowName: 'batch_flow', input: { items: [{ id: 't1' }] } } },
        { id: 'oe', type: 'end', label: 'End' },
      ],
      edges: [{ id: 'o1', source: 'os', target: 'call' }, { id: 'o2', source: 'call', target: 'oe' }],
    } as never);
    const outer = await engine.execute('outer_flow');
    const [item1] = parked('one_item');
    await engine.cancelRun(item1!.runId);

    const resumed = await engine.resume(outer.runId!, {});

    expect(resumed.success).toBe(true);
    expect(seen).toEqual({
      results: [{ $status: 'cancelled', $itemRunId: item1!.runId }],
      nodeResults: [{ $status: 'cancelled', $itemRunId: item1!.runId }],
      count: 0,
    });
    expect(engine.listSuspendedRuns()).toEqual([]);
  });

  it('refuses, nothing moved, when the item row is gone without a cancelled history row', async () => {
    const paused = await launch();
    const [item1] = parked('one_item');
    // The suspension is gone but nothing cancelled it: its history still says
    // `paused` (a consumed strand, or a child that completed without bubbling).
    (engine as any).suspension.parked.suspendedRuns.delete(item1!.runId);
    expect((await engine.getRun(item1!.runId))?.status).toBe('paused');

    const refused = await engine.resume(paused.runId!, {});

    expect(refused.success).toBe(false);
    expect(refused.code).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
    expect(refused.error).toContain(`item run '${item1!.runId}', which is no longer suspended`);
    // The remedy names the run to cancel — the map's own, not the gone item's.
    expect(refused.error).toContain(`To end the batch, cancel run '${paused.runId}'`);
    expect(mapState(paused.runId!)).toEqual({ started: 1, results: [] });
    expect(parked('batch_flow').map(r => r.runId)).toEqual([paused.runId]);
    expect(seen).toBeUndefined();
  });

  it('refuses when the item run history cannot be read', async () => {
    const paused = await launch();
    const [item1] = parked('one_item');
    await engine.cancelRun(item1!.runId);
    // `getRun` degrades a store failure to `null` — indistinguishable from no row.
    (engine as any).getRun = async () => null;

    const refused = await engine.resume(paused.runId!, {});

    expect(refused.code).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
    expect(refused.error).toContain('no run history for it can be read');
    expect(refused.error).toContain(`To end the batch, cancel run '${paused.runId}'`);
    expect(mapState(paused.runId!)).toEqual({ started: 1, results: [] });
  });

  // [#28202] Cancelling a run never cascades, so the remedy names every run
  // the operator must cancel: the map's own, then each run waiting on it, up
  // to the one they resumed.
  it('names the waiting run in the remedy when the map sits one subflow link below the resumed run', async () => {
    callerFlow('outer_flow', 'batch_flow', { items: [{ id: 't1' }] });
    const outer = await engine.execute('outer_flow');
    const [map] = parked('batch_flow');
    const [item1] = parked('one_item');
    (engine as any).suspension.parked.suspendedRuns.delete(item1!.runId);

    const refused = await engine.resume(outer.runId!, {});

    expect(refused.success).toBe(false);
    expect(refused.code).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
    expect(refused.error).toContain(
      `To end the batch, cancel run '${map!.runId}' and run '${outer.runId}', which waits on it; `,
    );
    expect(parked('outer_flow').map(r => r.runId)).toEqual([outer.runId]);
    expect(parked('batch_flow').map(r => r.runId)).toEqual([map!.runId]);
  });

  it('names every run of a three-level chain in the remedy, from the map up to the resumed run', async () => {
    callerFlow('mid_flow', 'batch_flow', { items: [{ id: 't1' }] });
    callerFlow('outer_flow', 'mid_flow');
    const outer = await engine.execute('outer_flow');
    const [mid] = parked('mid_flow');
    const [map] = parked('batch_flow');
    const [item1] = parked('one_item');
    (engine as any).suspension.parked.suspendedRuns.delete(item1!.runId);

    const refused = await engine.resume(outer.runId!, {});

    expect(refused.success).toBe(false);
    expect(refused.code).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
    expect(refused.error).toContain(
      `To end the batch, cancel run '${map!.runId}' and runs '${mid!.runId}' and '${outer.runId}', ` +
        `which wait on it in turn; `,
    );
    // Nothing moved at any level.
    expect(mapState(map!.runId)).toEqual({ started: 1, results: [] });
    expect(parked('outer_flow').map(r => r.runId)).toEqual([outer.runId]);
    expect(parked('mid_flow').map(r => r.runId)).toEqual([mid!.runId]);
    expect(parked('batch_flow').map(r => r.runId)).toEqual([map!.runId]);
  });

  it('still refuses a caller signal that writes the engine namespace, so the marker cannot be forged', async () => {
    const paused = await launch();
    const [item1] = parked('one_item');
    await engine.cancelRun(item1!.runId);

    const refused = await engine.resume(paused.runId!, { output: { $mapItemCancelled: 'run_forged' } } as never);

    expect(refused.success).toBe(false);
    expect(refused.code).toBe('INVALID_SIGNAL');
    expect(mapState(paused.runId!)).toEqual({ started: 1, results: [] });
    expect(parked('batch_flow').map(r => r.runId)).toEqual([paused.runId]);
  });

  it.each([
    ['paused', 'by its own id'],
    ['cancelled', 'by its own id'],
    ['paused', 'by the run that called it'],
    ['cancelled', 'by the run that called it'],
  ])('goes on only past an item it could read: the item is %s, the batch is resumed %s', async (state, by) => {
    callerFlow('outer_flow', 'batch_flow', { items: [{ id: 't1' }, { id: 't2' }] });

    /** Parks a batch in a store of its own, and resumes it while the reads of that store at the places in `failing` fail. */
    const resumeWhile = async (failing: number[], item: string) => {
      seen = undefined;
      const store = new InMemorySuspendedRunStore();
      const load = store.load.bind(store);
      const reads: Array<{ runId: string; failed: boolean }> = [];
      let answering = true;
      store.load = async (runId) => {
        if (answering) return load(runId);
        const failed = failing.includes(reads.length + 1);
        reads.push({ runId, failed });
        if (failed) throw new Error('store down');
        return load(runId);
      };
      engine.setSuspendedRunStore(store);
      const top = (await (by === 'by its own id' ? launch() : engine.execute('outer_flow'))).runId!;
      const batchRow = async () => (await store.list()).find((r) => r.flowName === 'batch_flow')!;
      const first = (await batchRow()).correlation!.slice('map:'.length);
      if (item === 'cancelled') expect(await engine.cancelRun(first, 'operator')).toBe(true);
      const before = await store.list();
      const resume = () => engine.resume(top, { variables: { results: ['own'] }, output: { results: ['own'] } });

      answering = false;
      const res = await resume();
      answering = true;
      const at = `reads ${JSON.stringify(failing)} of ${reads.length} failed, answered ${res.code ?? res.status}`;

      const expectRefused = async () => {
        expect(await store.list(), at).toEqual(before);
        expect(seen, at).toBeUndefined();
      };
      const expectGoneOn = async () => {
        // One item further, with the cancelled one in its slot and no value of the resume taken.
        const { variables, correlation } = await batchRow();
        expect(variables['signoffs.$mapState'], at).toEqual({ started: 2, results: [{ $status: 'cancelled', $itemRunId: first }] });
        expect(variables.results, at).toBeUndefined();
        expect(correlation, at).not.toBe(`map:${first}`);
        expect(seen, at).toBeUndefined();
      };
      if (res.success) {
        expect(item, at).toBe('cancelled');
        expect(reads.filter((r) => r.runId === first).pop(), at).toEqual({ runId: first, failed: false });
        await expectGoneOn();
      } else {
        await expectRefused();
        // The store answers again: the same resume gets what it gets with no failed read.
        const again = await resume();
        if (item === 'cancelled') {
          expect(again.success, at).toBe(true);
          await expectGoneOn();
        } else {
          expect(again.code, at).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
          await expectRefused();
        }
      }
      const last = reads[reads.length - 1];
      return { res, reads, at, stoppedAtItem: last?.runId === first && last.failed };
    };

    // A resume that goes on makes every read there is to make, so its count bounds the places.
    const clean = await resumeWhile([], 'cancelled');
    expect(clean.res.success).toBe(true);
    const places = clean.reads.map((_, i) => i + 1);
    const pairs = places.flatMap((one) => places.filter((other) => other > one).map((other) => [one, other]));

    const refusals = ['STORE_UNAVAILABLE'];
    if (state === 'paused') refusals.push(MAP_ITEM_PENDING_REFUSAL_CODE);
    // The calling run's answer where it could not read the run it called.
    if (by === 'by the run that called it') refusals.push('RESUME_IN_PROGRESS');
    const itemUnread: unknown[] = [];
    for (const failing of [...places.map((one) => [one]), ...pairs]) {
      const { res, reads, at, stoppedAtItem } = await resumeWhile(failing, state);
      expect(reads.length, at).toBeLessThanOrEqual(places.length);
      if (res.success) continue;
      expect(refusals, at).toContain(res.code);
      if (stoppedAtItem) itemUnread.push(res.code);
    }
    // Reached, not only allowed: an item that could not be read is answered so.
    expect(itemUnread).toContain('STORE_UNAVAILABLE');
  });

  it.each([
    ['is at another item', true],
    ['is gone', false],
  ])('takes only the pause it loaded: the batch\'s own pause %s when it is read again', async (_name, stored) => {
    const codes: unknown[] = [];
    // The pause changes at the first, second, … read of the batch's row.
    for (let place = 1; place <= 3; place++) {
      const store = new InMemorySuspendedRunStore();
      engine.setSuspendedRunStore(store);
      const batch = (await launch()).runId!;
      const load = store.load.bind(store);
      const parkedAt = (await load(batch))!;
      expect(await engine.cancelRun(parkedAt.correlation!.slice('map:'.length), 'operator')).toBe(true);
      let reads = 0;
      store.load = async (runId) => {
        if (runId === batch && ++reads === place) {
          if (stored) await store.save({ ...parkedAt, correlation: 'map:run_other' });
          else await store.delete(batch);
        }
        return load(runId);
      };

      const refused = await engine.resume(batch, { variables: { results: ['own'] } });

      const at = `changed at read ${place}`;
      expect(refused.success, at).toBe(false);
      codes.push(refused.code);
      // Whatever is there now is left as it is.
      expect(await load(batch), at).toEqual(stored ? { ...parkedAt, correlation: 'map:run_other' } : null);
      expect(seen, at).toBeUndefined();
    }
    // Changed after the resume had loaded it: another resume has moved the run.
    expect(codes[2]).toBe('RESUME_IN_PROGRESS');
  });

  it('control: a still-suspended item is still refused, naming it', async () => {
    const paused = await launch();
    const [item1] = parked('one_item');

    const refused = await engine.resume(paused.runId!, {});

    expect(refused.code).toBe(MAP_ITEM_PENDING_REFUSAL_CODE);
    expect(refused.error).toContain(`Resume run '${item1!.runId}' instead`);
    expect(mapState(paused.runId!)).toEqual({ started: 1, results: [] });
  });

  it('control: items that complete are recorded as before, and count is every item', async () => {
    await launch();
    await engine.resume(parked('one_item')[0]!.runId, {});
    await engine.resume(parked('one_item')[0]!.runId, {});

    expect(seen).toEqual({
      results: [{ done: 'ran t1' }, { done: 'ran t2' }],
      nodeResults: [{ done: 'ran t1' }, { done: 'ran t2' }],
      count: 2,
    });
  });
});
