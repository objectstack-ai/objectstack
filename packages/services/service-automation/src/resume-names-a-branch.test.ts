// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A resume that names a branch follows an out-edge of the parked node that
 * carries it. A branch the node does not have is refused `INVALID_SIGNAL`
 * before any node runs, and the run stays parked for a resume that names one it
 * has. A node whose out-edges carry no label declares no branches, so a named
 * one selects nothing there and the run goes on. A node any of whose out-edges
 * carries a condition has its branch decided by those conditions, so a caller
 * names none there.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } } as any;

describe('a resume names a branch the parked node has', () => {
  let engine: AutomationEngine;
  let ran: string[];

  beforeEach(() => {
    ran = [];
    engine = new AutomationEngine(silent);
    engine.registerNodeExecutor({
      type: 'hold',
      descriptor: defineActionDescriptor({
        type: 'hold', version: '1.0.0', name: 'Hold', category: 'custom', paradigms: ['flow'],
        source: 'plugin', supportsPause: true, resumeAuthority: 'any',
      }),
      async execute() { return { success: true, suspend: true }; },
    } as never);
    engine.registerNodeExecutor({
      type: 'mark',
      async execute(node: { id: string }) { ran.push(node.id); return { success: true }; },
    } as never);
  });

  /** A flow parked at `hold`, with `out` as the hold's out-edges. */
  const park = async (out: ReadonlyArray<{ target: string; label?: string; isDefault?: boolean; type?: 'fault'; condition?: string }>, name = 'held'): Promise<string> => {
    engine.registerFlow(name, {
      name, label: name, type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'hold', type: 'hold', label: 'Hold' },
        ...out.map((e) => ({ id: e.target, type: 'mark', label: e.target })),
      ],
      edges: [
        { id: 'e0', source: 'start', target: 'hold' },
        ...out.map((e, i) => ({ id: `e${i + 1}`, source: 'hold', ...e })),
      ],
    } as never);
    const paused = await engine.execute(name);
    expect(paused.status).toBe('paused');
    return paused.runId!;
  };

  const APPROVE_REJECT = [{ target: 'yes', label: 'approve' }, { target: 'no', label: 'reject' }];

  it('a branch the node does not have is refused, no node runs, and the run stays parked for one it has', async () => {
    const runId = await park(APPROVE_REJECT);

    const refused = await engine.resume(runId, { branchLabel: 'revise', output: { decision: 'revise' } });
    expect(refused).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
    expect(refused.error).toContain("node 'hold' does not have (its branches: 'approve', 'reject')");
    expect(ran).toEqual([]);
    expect(await engine.hasSuspendedRun(runId)).toBe(true);

    expect((await engine.resume(runId, { branchLabel: 'approve' })).success).toBe(true);
    expect(ran).toEqual(['yes']);
  });

  it('two out-edges that carry one label are one branch in the refusal', async () => {
    const runId = await park([{ target: 'yes', label: 'approve' }, { target: 'also', label: 'approve' }]);
    const refused = await engine.resume(runId, { branchLabel: 'reject' });
    expect(refused.error).toContain("(its branches: 'approve')");
  });

  it('one labelled out-edge is one branch: naming another is refused', async () => {
    const runId = await park([{ target: 'yes', label: 'approve' }]);
    expect(await engine.resume(runId, { branchLabel: 'reject' })).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
    expect(ran).toEqual([]);
    expect(await engine.hasSuspendedRun(runId)).toBe(true);
  });

  it('a default edge answers the `default` branch, and no other name', async () => {
    const runId = await park([{ target: 'yes', label: 'approve' }, { target: 'rest', isDefault: true }]);
    expect(await engine.resume(runId, { branchLabel: 'other' })).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
    expect(ran).toEqual([]);
    expect((await engine.resume(runId, { branchLabel: 'default' })).success).toBe(true);
    expect(ran).toEqual(['rest']);
  });

  it('CONTROL: a node whose out-edge carries no label goes on, whatever the resume names', async () => {
    const runId = await park([{ target: 'next' }]);
    expect((await engine.resume(runId, { branchLabel: 'resubmit' })).success).toBe(true);
    expect(ran).toEqual(['next']);
  });

  it('CONTROL: a node with no out-edge ends its run, whatever the resume names', async () => {
    const runId = await park([]);
    expect((await engine.resume(runId, { branchLabel: 'approve' })).success).toBe(true);
    expect(await engine.hasSuspendedRun(runId)).toBe(false);
  });

  it('CONTROL: the label of a `fault` edge is not a branch', async () => {
    const beside = await park([{ target: 'yes', label: 'approve' }, { target: 'broken', label: 'failed', type: 'fault' }]);
    const refused = await engine.resume(beside, { branchLabel: 'failed' });
    expect(refused).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
    expect(refused.error).toContain("(its branches: 'approve')");
    expect(ran).toEqual([]);

    const alone = await park([{ target: 'next' }, { target: 'broken', label: 'failed', type: 'fault' }], 'alone');
    expect((await engine.resume(alone, { branchLabel: 'approve' })).success).toBe(true);
    expect(ran).toEqual(['next']);
  });

  it('CONTROL: a resume that re-enters a `map` follows no branch, so none is asked of it', async () => {
    registerMapNode(engine, { logger: silent } as never);
    engine.registerFlow('item', {
      name: 'item', label: 'Item', type: 'autolaunched',
      nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'hold', type: 'hold', label: 'Hold' }],
      edges: [{ id: 'i1', source: 'start', target: 'hold' }],
    } as never);
    engine.registerFlow('batch', {
      name: 'batch', label: 'Batch', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'each', type: 'map', label: 'Each', config: { flowName: 'item', collection: [1] } },
        { id: 'after', type: 'mark', label: 'After' },
      ],
      edges: [{ id: 'b1', source: 'start', target: 'each' }, { id: 'b2', source: 'each', target: 'after', label: 'done' }],
    } as never);
    const paused = await engine.execute('batch');
    expect(paused.status).toBe('paused');
    const item = engine.listSuspendedRuns().find((r) => r.flowName === 'item')!;
    // The map goes on past an item whose run was cancelled, on a caller's resume.
    expect(await engine.cancelRun(item.runId)).toBe(true);

    expect((await engine.resume(paused.runId!, { branchLabel: 'approve' })).success).toBe(true);
    expect(ran).toEqual(['after']);
  });

  describe('the conditions on the out-edges decide the branch', () => {
    const URGENT = "hold.level == 'urgent'";
    const routes: ReadonlyArray<[string, Parameters<typeof park>[0], string]> = [
      ['the label of an edge with a condition', [{ target: 'fast', label: 'urgent', condition: URGENT }, { target: 'slow', isDefault: true }], 'urgent'],
      ['the label of an edge without one, beside an edge with one', [{ target: 'fast', condition: URGENT }, { target: 'slow', label: 'normal' }], 'normal'],
      ['the default branch', [{ target: 'fast', condition: URGENT }, { target: 'slow', isDefault: true }], 'default'],
    ];

    it.each(routes)('a resume may not name %s: refused, no node runs, and the run stays parked', async (_which, out, branchLabel) => {
      const runId = await park(out);

      const refused = await engine.resume(runId, { branchLabel, output: { level: 'urgent' } });
      expect(refused).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
      expect(refused.error).toContain(`'${branchLabel}'`);
      expect(refused.error).toContain('`output`');
      expect(ran).toEqual([]);
      expect(await engine.hasSuspendedRun(runId)).toBe(true);

      // The data the condition reads, and no label: the condition decides.
      expect((await engine.resume(runId, { output: { level: 'urgent' } })).success).toBe(true);
      expect(ran).toContain('fast');
    });

    it("the owning service's signal names its own branch there", async () => {
      const runId = await park([{ target: 'fast', label: 'urgent', condition: 'false' }, { target: 'slow', label: 'normal' }]);
      expect((await engine.resume(runId, { branchLabel: 'normal', [RESUME_AUTHORITY_SERVICE]: true })).success).toBe(true);
      expect(ran).toEqual(['slow']);
    });

    it('CONTROL: a condition on a `fault` edge decides no branch', async () => {
      const runId = await park([...APPROVE_REJECT, { target: 'broken', type: 'fault', condition: 'true' }]);
      expect((await engine.resume(runId, { branchLabel: 'approve' })).success).toBe(true);
      expect(ran).toEqual(['yes']);
    });
  });

  it('a resume of a parent is judged at the child it lands on: refused there, both stay parked', async () => {
    registerSubflowNode(engine, { logger: silent } as never);
    const childRun = await park(APPROVE_REJECT, 'child');
    await engine.resume(childRun, { branchLabel: 'approve' });
    ran.length = 0;
    engine.registerFlow('parent', {
      name: 'parent', label: 'Parent', type: 'autolaunched',
      nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'child' } },
        { id: 'after', type: 'mark', label: 'After' },
      ],
      edges: [{ id: 'p1', source: 'start', target: 'call' }, { id: 'p2', source: 'call', target: 'after' }],
    } as never);
    const paused = await engine.execute('parent');
    expect(paused.status).toBe('paused');

    expect(await engine.resume(paused.runId!, { branchLabel: 'revise' })).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
    expect(ran).toEqual([]);
    expect(engine.listSuspendedRuns()).toHaveLength(2);

    expect((await engine.resume(paused.runId!, { branchLabel: 'reject' })).success).toBe(true);
    expect(ran).toEqual(['no', 'after']);
  });
});
