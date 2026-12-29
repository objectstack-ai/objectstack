// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A node type that judges a resume (`NodeExecutor.judgeResume`) is asked, once,
 * before a run goes on from any pause where a step of that type was passed on
 * its record: by the run, by a run above it, or by one it called. A run that
 * holds none asks nobody. A run it ended goes no further, and a judge that
 * cannot tell leaves the run parked.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { STARTED_BY_KEY } from '@objectstack/core';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { AutomationEngine, type NodeExecutor } from './engine.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { rearmSuspendedWaitTimers } from './builtin/wait-node.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

type Judge = NonNullable<NodeExecutor['judgeResume']>;

const errors: string[] = [];
function logger(): any {
  return { info() {}, warn() {}, error(message: string) { errors.push(message); }, debug() {}, child() { return logger(); } };
}
const node = (id: string, type: string, config?: Record<string, unknown>) => ({ id, type, label: id, ...(config ? { config } : {}) });
/** start, `nodes` in a row, end. */
const line = (name: string, nodes: ReturnType<typeof node>[], variables?: unknown[]) => {
  const all = [node('start', 'start'), ...nodes, node('end', 'end')];
  return {
    name, label: name, type: 'autolaunched', nodes: all, ...(variables ? { variables } : {}),
    edges: all.slice(1).map((to, i) => ({ id: `e${i}`, source: all[i].id, target: to.id })),
  };
};
const calls = (flowName: string) => node('call', 'subflow', { flowName });
const each = (flowName: string, itemObject?: string) =>
  node('each', 'map', { collection: { dialect: 'cel', source: 'items' }, flowName, ...(itemObject ? { itemObject } : {}) });
const ITEMS = [{ name: 'items', type: 'list', isInput: true }];

const FLOWS = [
  line('signs', [node('sign', 'sign'), node('pause', 'pause'), node('after', 'after')]),
  line('plain', [node('pause', 'pause'), node('after', 'after')]),
  line('signs_only', [node('sign', 'sign')]),
  line('signs_then_calls', [node('sign', 'sign'), calls('plain'), node('later', 'after')]),
  line('other_then_calls', [node('other', 'other'), calls('plain'), node('later', 'after')]),
  line('calls_signer', [calls('signs_only'), node('pause', 'pause'), node('after', 'after')]),
  line('calls_signer_and_fails', [calls('signs_only'), node('fail', 'fail'), node('after', 'after')]),
  line('calls_signs', [calls('signs'), node('later', 'after')]),
  line('batch_records', [each('signs_only', 'crm_invoice'), node('pause', 'pause'), node('after', 'after')], ITEMS),
  line('batch_values', [each('signs_only'), node('pause', 'pause'), node('after', 'after')], ITEMS),
];
const RECORD = { object: 'crm_order', record: { id: 'r1' } };

describe('the judges of a resume', () => {
  let store: InMemorySuspendedRunStore;
  let engine: AutomationEngine;
  let ran: string[];
  let fails: boolean;
  let asked: Array<{ runId: string; nodeId: string; nodeType: string; passed: string[] }>;
  let judge: Judge;

  /** `registers`: whether the plugin that contributes the judging type has started; `other`: the one of a type that judges nothing. */
  function boot(registers = true, other = true): AutomationEngine {
    const booted = new AutomationEngine(logger(), store);
    const pauses = (type: string, judgeResume?: Judge): NodeExecutor => ({
      type,
      descriptor: defineActionDescriptor({ type, version: '1.0.0', name: type, supportsPause: true, resumeAuthority: 'any' }),
      async execute() { return { success: true, suspend: true }; },
      ...(judgeResume ? { judgeResume } : {}),
    });
    booted.registerNodeExecutor(pauses('pause'));
    if (registers) booted.registerNodeExecutor(pauses('sign', async (resuming) => {
      asked.push({
        runId: resuming.runId, nodeId: resuming.nodeId, nodeType: resuming.nodeType,
        passed: resuming.passed.map((s) => `${s.object}/${s.recordId}`),
      });
      return judge(resuming);
    }));
    booted.registerNodeExecutor({ type: 'after', async execute(n) { ran.push(n.id); return { success: true }; } });
    if (other) booted.registerNodeExecutor({ type: 'other', async execute() { return { success: true }; } });
    booted.registerNodeExecutor({ type: 'fail', async execute() { if (fails) throw new Error('the node failed'); return { success: true }; } });
    const ctx: any = { logger: logger(), getService() { throw new Error('none'); } };
    registerMapNode(booted, ctx);
    registerSubflowNode(booted, ctx);
    for (const flow of FLOWS) booted.registerFlow(flow.name, flow as never);
    return booted;
  }
  beforeEach(() => {
    errors.length = 0;
    [ran, asked, fails, judge] = [[], [], true, async () => undefined];
    store = new InMemorySuspendedRunStore();
    engine = boot();
  });
  const start = async (name: string, more: Record<string, unknown> = {}) => (await engine.execute(name, { ...RECORD, ...more } as never)).runId!;
  const parked = (flowName: string) => engine.listSuspendedRuns().find((r) => r.flowName === flowName)?.runId;
  const status = async (runId: string) => (await engine.getRun(runId))?.status;
  /** Ends the run it is asked about, and `alsoEnds`, unless it stands at the judging step itself. */
  const ends = (alsoEnds: string[] = []): Judge => async ({ runId, nodeType }) => {
    if (nodeType === 'sign') return undefined;
    for (const id of [runId, ...alsoEnds]) await engine.cancelRun(id, 'a reason');
    return { ended: 'a reason' };
  };

  it('are asked at each pause of a run that passed their step, with the record it was passed on', async () => {
    const run = await start('signs');
    await engine.resume(run);
    expect((await engine.resume(run)).success).toBe(true);

    expect(asked).toEqual([
      { runId: run, nodeId: 'sign', nodeType: 'sign', passed: ['crm_order/r1'] },
      { runId: run, nodeId: 'pause', nodeType: 'pause', passed: ['crm_order/r1'] },
    ]);
    expect(ran).toEqual(['after']);
  });

  it('are not asked about a run that passed none of their steps', async () => {
    const run = await start('plain');
    expect((await engine.resume(run)).success).toBe(true);

    expect(asked).toEqual([]);
    expect(ran).toEqual(['after']);
  });

  it('are not asked about steps that a run with no caller was started with', async () => {
    const run = await start('plain', { $passedSteps: [{ type: 'sign', runId: 'run_other', object: 'crm_order', recordId: 'r2' }] });
    expect((await engine.resume(run)).success).toBe(true);

    expect(asked).toEqual([]);
  });

  it('end a run before it goes on: the resume is refused with the reason, and no edge is followed', async () => {
    const run = await start('signs');
    await engine.resume(run);
    judge = ends();

    expect(await engine.resume(run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND', error: expect.stringContaining('a reason') });

    expect(ran).toEqual([]);
    expect(await status(run)).toBe('cancelled');
    expect(engine.listSuspendedRuns()).toEqual([]);
  });

  it('that cannot tell leave the run parked, and the same resume can be made again', async () => {
    const run = await start('signs');
    await engine.resume(run);
    judge = async () => { throw new Error('the store did not answer'); };

    expect(await engine.resume(run)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE', error: expect.stringContaining('the store did not answer') });
    expect(ran).toEqual([]);
    expect(await engine.hasSuspendedRun(run)).toBe(true);
    expect(errors.filter((line) => line.includes('stays parked'))).toHaveLength(1);

    judge = async () => undefined;
    expect((await engine.resume(run)).success).toBe(true);
    expect(ran).toEqual(['after']);
  });

  it('are asked in a called run about the step of the run that called it, and once for both', async () => {
    const run = await start('signs_then_calls');
    await engine.resume(run);
    asked.length = 0;
    const child = parked('plain')!;

    expect((await engine.resume(child)).success).toBe(true);

    expect(asked).toEqual([{ runId: child, nodeId: 'pause', nodeType: 'pause', passed: ['crm_order/r1'] }]);
    expect(ran).toEqual(['after', 'later']);
  });

  it.each(['its own id', 'the id of the run that called it'])('are asked about the step of a called run, resumed by %s, at a later pause of the caller', async (by) => {
    const run = await start('calls_signer');
    const child = parked('signs_only')!;
    await engine.resume(by === 'its own id' ? child : run);
    expect(asked).toEqual([{ runId: child, nodeId: 'sign', nodeType: 'sign', passed: ['crm_order/r1'] }]);
    asked.length = 0;

    await engine.resume(run);

    expect(asked).toEqual([{ runId: run, nodeId: 'pause', nodeType: 'pause', passed: ['crm_order/r1'] }]);
    expect(ran).toEqual(['after']);
  });

  it('end a called run with its caller: a resume by the id of the caller is refused with the reason, and neither has failed', async () => {
    const run = await start('calls_signs');
    const child = parked('signs')!;
    await engine.resume(child);
    judge = ends([run]);

    expect(await engine.resume(run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND', error: expect.stringContaining('a reason') });

    expect([await status(child), await status(run)]).toEqual(['cancelled', 'cancelled']);
    expect(ran).toEqual([]);
  });

  it('that cannot tell about a called run leave its caller parked too', async () => {
    const run = await start('calls_signs');
    await engine.resume(parked('signs')!);
    judge = async () => { throw new Error('the store did not answer'); };

    expect((await engine.resume(run)).code).toBe('STORE_UNAVAILABLE');
    expect(engine.listSuspendedRuns()).toHaveLength(2);

    judge = async () => undefined;
    expect((await engine.resume(run)).success).toBe(true);
    expect(ran).toEqual(['after', 'later']);
  });

  it.each([
    ['batch_records', 'is a record of its own stays with the item', []],
    ['batch_values', 'is no record is passed on the record of the batch', ['crm_order/r1']],
  ] as const)('%s: a step passed by an item that %s', async (name, _what, passed) => {
    const run = await start(name, { [STARTED_BY_KEY]: { kind: 'system' }, params: { items: [name === 'batch_records' ? { id: 'i1' } : 'a value'] } });
    await engine.resume(parked('signs_only')!);
    asked.length = 0;

    expect((await engine.resume(run)).success).toBe(true);

    expect(asked.map((a) => a.passed)).toEqual(passed.length ? [passed] : []);
    expect(ran).toEqual(['after']);
  });

  it('are waited for while a plugin may still register one, by every door, and not once none can come', async () => {
    const run = await start('signs');
    await engine.resume(run);
    asked = [];
    engine = boot(false);

    expect(await engine.resume(run)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
    expect([await status(run), ran]).toEqual(['paused', []]);

    engine.sealNodeTypeVocabulary();
    expect((await engine.resume(run)).success).toBe(true);
    expect([ran, asked]).toEqual([['after'], []]);
  });

  it('are waited for by a called run as well, where the run that waits for it passed the step', async () => {
    const run = await start('other_then_calls');
    engine = boot(true, false);
    const called = (await store.list()).find((r) => r.flowName === 'plain')!.runId;

    expect(await engine.resume(called)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
    expect([await status(called), await status(run), ran]).toEqual(['paused', 'paused', []]);

    engine.sealNodeTypeVocabulary();
    expect((await engine.resume(called)).success).toBe(true);
    expect([await status(run), ran]).toEqual(['completed', ['after', 'later']]);
  });

  it('are asked after a restart as before it', async () => {
    const run = await start('calls_signer');
    await engine.resume(parked('signs_only')!);
    asked.length = 0;
    engine = boot();
    judge = ends();

    expect((await engine.resume(run)).code).toBe('RUN_NOT_FOUND');

    expect(asked.map((a) => a.passed)).toEqual([['crm_order/r1']]);
    expect(ran).toEqual([]);
  });

  it('are asked about the step of a called run once its caller failed and was put back', async () => {
    const run = await start('calls_signer_and_fails');
    await engine.resume(parked('signs_only')!);
    expect(await status(run)).toBe('failed');
    expect((await engine.restoreConsumedSuspension(run)).restored).toBe(true);
    asked.length = 0;
    fails = false;

    await engine.resume(run);

    expect(asked).toEqual([{ runId: run, nodeId: 'call', nodeType: 'subflow', passed: ['crm_order/r1'] }]);
    expect(ran).toEqual(['after']);
  });

  it('that cannot tell about an overdue timer at boot leave it parked, and it is told at `error`', async () => {
    const run = await start('signs');
    await engine.resume(run);
    const [parkedRun] = await store.list();
    await store.save({ ...parkedRun, variables: { ...parkedRun.variables, 'pause.waitUntil': new Date(0).toISOString() } });
    engine = boot();
    judge = async () => { throw new Error('the store did not answer'); };
    errors.length = 0;

    expect(await rearmSuspendedWaitTimers(engine, store, undefined, logger())).toBe(0);

    expect(errors.some((line) => line.includes(`suspended run '${run}' is OVERDUE`))).toBe(true);
    expect(await engine.hasSuspendedRun(run)).toBe(true);
    judge = async () => undefined;
    expect(await rearmSuspendedWaitTimers(engine, store, undefined, logger())).toBe(1);
    expect(ran).toEqual(['after']);
  });
});
