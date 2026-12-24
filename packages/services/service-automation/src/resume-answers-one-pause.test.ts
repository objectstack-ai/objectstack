// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A resume signal that names the pause it answers (`ResumeSignal.correlation`)
 * takes only that pause: at any other one the run is paused at, or one that
 * carries no `correlation`, it is refused `RESUME_IN_PROGRESS`, nothing is
 * applied and the run stays parked. A signal that names none is judged as
 * before.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

function silentLogger(): any {
  return { info() {}, warn() {}, error() {}, debug() {}, child() { return silentLogger(); } };
}
const pluginCtx: any = { logger: silentLogger(), getService() { throw new Error('none'); } };

const flow = (name: string, nodes: Array<Record<string, unknown>>, variables: unknown[] = []) => ({
  name, label: name, type: 'autolaunched', variables,
  nodes: [{ id: 'start', type: 'start', label: 'Start' }, ...nodes.map((n) => ({ label: String(n.id), ...n })), { id: 'end', type: 'end', label: 'End' }],
  edges: ['start', ...nodes.map((n) => String(n.id))].map((source, i) => ({
    id: `e${i}`, source, target: String(nodes[i]?.id ?? 'end'),
  })),
});

describe('a resume signal that names the pause it answers', () => {
  let engine: AutomationEngine;
  let ran: string[];

  beforeEach(() => {
    ran = [];
    engine = new AutomationEngine(silentLogger());
    // Pauses under the correlation its config names, or under none.
    engine.registerNodeExecutor({
      type: 'decision_step',
      descriptor: defineActionDescriptor({
        type: 'decision_step', version: '1.0.0', name: 'Decision', supportsPause: true, resumeAuthority: 'service',
      }),
      async execute(node: any) {
        return { success: true, suspend: true, ...(node.config?.key ? { correlation: node.config.key } : {}) };
      },
    });
    engine.registerNodeExecutor({ type: 'mark', async execute(node: any) { ran.push(node.id); return { success: true }; } });
    registerMapNode(engine, pluginCtx);
    registerSubflowNode(engine, pluginCtx);
    engine.registerFlow('two_steps', flow('two_steps', [
      { id: 'first', type: 'decision_step', config: { key: 'req_1' } },
      { id: 'between', type: 'mark' },
      { id: 'second', type: 'decision_step', config: { key: 'req_2' } },
      { id: 'after', type: 'mark' },
    ]) as never);
    engine.registerFlow('unnamed', flow('unnamed', [{ id: 'only', type: 'decision_step' }, { id: 'after', type: 'mark' }]) as never);
    engine.registerFlow('item', flow('item', [{ id: 'step', type: 'decision_step', config: { key: 'req_item' } }]) as never);
    engine.registerFlow('batch', flow('batch', [
      {
        id: 'each', type: 'map',
        config: { collection: { dialect: 'cel', source: 'items' }, flowName: 'item', outputVariable: 'results' },
      },
      { id: 'second', type: 'decision_step', config: { key: 'req_2' } },
      { id: 'after', type: 'mark' },
    ], [{ name: 'items', type: 'list', isInput: true }]) as never);
    engine.registerFlow('caller', flow('caller', [
      { id: 'call', type: 'subflow', config: { flowName: 'item' } }, { id: 'after', type: 'mark' },
    ]) as never);
  });

  const service = (more: Record<string, unknown> = {}) => ({ ...more, [RESUME_AUTHORITY_SERVICE]: true as const });
  const parkedAt = (runId: string) => engine.listSuspendedRuns().find((r) => r.runId === runId);
  const itemOf = (runId: string) => parkedAt(runId)!.correlation!.replace(/^(map|subflow):/, '');

  it('takes the pause it names', async () => {
    const { runId } = await engine.execute('two_steps', {});
    expect(await engine.resume(runId!, service({ correlation: 'req_1' }))).toMatchObject({ success: true, status: 'paused' });
    expect(await engine.resume(runId!, service({ correlation: 'req_2' }))).toMatchObject({ success: true });
    expect(ran).toEqual(['between', 'after']);
  });

  it('is refused at another pause of the same run, with nothing applied', async () => {
    const { runId } = await engine.execute('two_steps', {});
    await engine.resume(runId!, service({ correlation: 'req_1' }));

    const refused = await engine.resume(runId!, service({ correlation: 'req_1', output: { decision: 'approve' } }));

    expect(refused).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'second', correlation: 'req_2' });
    expect(ran).toEqual(['between']);
    // The pause still goes on for the one that names it.
    expect(await engine.resume(runId!, service({ correlation: 'req_2' }))).toMatchObject({ success: true });
  });

  it('is refused at a pause that carries no correlation', async () => {
    const { runId } = await engine.execute('unnamed', {});
    expect(await engine.resume(runId!, service({ correlation: 'req_1' }))).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'only' });
  });

  it('that names the empty correlation takes only a pause that carries none', async () => {
    const named = await engine.execute('two_steps', {});
    expect(await engine.resume(named.runId!, service({ correlation: '' }))).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(named.runId!)).toMatchObject({ nodeId: 'first' });
    const { runId } = await engine.execute('unnamed', {});
    expect(await engine.resume(runId!, service({ correlation: '' }))).toMatchObject({ success: true });
    expect(ran).toEqual(['after']);
  });

  it('that names no pause is judged as before', async () => {
    const { runId } = await engine.execute('two_steps', {});
    expect(await engine.resume(runId!, {})).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
    expect(await engine.resume(runId!, service())).toMatchObject({ success: true, status: 'paused' });
    expect(await engine.resume(runId!, service())).toMatchObject({ success: true });
  });

  it('gives its caller no authority the pause asks for', async () => {
    const { runId } = await engine.execute('two_steps', {});
    expect(await engine.resume(runId!, { correlation: 'req_1' })).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'first' });
  });

  it('wakes a map past the cancelled item it names, and no later pause', async () => {
    const { runId } = await engine.execute('batch', { params: { items: [{ id: 'a' }] } });
    const item = itemOf(runId!);
    await engine.cancelRun(item, 'test');

    expect(await engine.resume(runId!, service({ correlation: 'map:other' }))).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'each' });

    expect(await engine.resume(runId!, service({ correlation: `map:${item}` }))).toMatchObject({ success: true, status: 'paused' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'second' });

    expect(await engine.resume(runId!, service({ correlation: `map:${item}` }))).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(runId!)).toMatchObject({ nodeId: 'second' });
    expect(ran).toEqual([]);
  });

  it('at a run waiting for a called run names that run\'s own pause, and the called run goes on', async () => {
    const { runId } = await engine.execute('caller', {});
    const called = itemOf(runId!);
    expect(await engine.resume(runId!, service({ correlation: 'req_item' }))).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
    expect(parkedAt(called)).toMatchObject({ nodeId: 'step' });
    expect(await engine.resume(runId!, service({ correlation: `subflow:${called}` }))).toMatchObject({ success: true });
    expect(ran).toEqual(['after']);
  });
});
