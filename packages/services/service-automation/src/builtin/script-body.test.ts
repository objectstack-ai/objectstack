// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

import { FLOW_SCRIPT_RUNNER_SERVICE, type FlowScriptCall, type FlowScriptRunner } from '@objectstack/spec/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AutomationEngine } from '../engine.js';
import { registerLogicNodes } from './logic-nodes.js';
import { registerScreenNodes } from './screen-nodes.js';

const logger = (): any => {
    const l: any = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
    l.child = () => l;
    return l;
};
const cel = (source: string) => ({ dialect: 'cel', source });
const flowOf = (script: Record<string, unknown>, after: unknown[] = []): any => ({
    name: 'count_days', label: 'Count days', type: 'autolaunched',
    variables: [{ name: 'days', type: 'number', isInput: true }, { name: 'doubled', type: 'number', isOutput: true }],
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'compute', type: 'script', label: 'Compute', config: script },
        ...after,
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'compute' },
        { id: 'e2', source: 'compute', target: 'end' },
    ],
});
const body = { language: 'js', source: 'return ctx.input.days * 2;', capabilities: [] };

describe('a script step that carries its script (#47329)', () => {
    let engine: AutomationEngine;
    let calls: FlowScriptCall[];
    let runner: FlowScriptRunner | undefined;
    const wire = (over: Partial<FlowScriptRunner> = {}) => void (runner = {
        runsAuthoredScripts: true,
        run: async (call) => { calls.push(call); return Number(call.input.days) * 2; },
        ...over,
    });

    beforeEach(() => {
        engine = new AutomationEngine(logger());
        runner = undefined;
        const ctx: any = {
            logger: logger(),
            getService: (name: string) => {
                if (name === FLOW_SCRIPT_RUNNER_SERVICE && runner) return runner;
                throw new Error('none');
            },
        };
        registerScreenNodes(engine, ctx);
        registerLogicNodes(engine, ctx);
        calls = [];
    });

    it('hands the runner the evaluated inputs and the run, and binds what it returns with its type', async () => {
        wire();
        engine.registerFlow('count_days', flowOf({ body, inputs: { days: cel('days') }, outputVariable: 'doubled' }));
        const result = await engine.execute('count_days', { params: { days: 3 }, userId: 'u1', tenantId: 'o1', timezone: 'Asia/Shanghai' } as any);
        expect(result.error).toBeUndefined();
        expect((result as any).output).toMatchObject({ doubled: 6 });
        expect(calls).toEqual([{ flow: 'count_days', nodeId: 'compute', body, input: { days: 3 }, userId: 'u1', organizationId: 'o1', timezone: 'Asia/Shanghai' }]);
    });

    it('fails the step with the sentence the script threw, and a `fault` edge catches it', async () => {
        wire({ run: async () => { throw Object.assign(new Error("flow 'count_days/compute' threw: Error: no days"), { innerMessage: 'no days' }); } });
        engine.registerFlow('count_days', flowOf({ body }));
        const failed = await engine.execute('count_days', { params: {} } as any);
        expect(failed.success).toBe(false);
        expect(failed.error).toContain("script of node 'compute' failed: no days");

        const caught = flowOf({ body }, [{ id: 'fallback', type: 'assignment', label: 'Fallback', config: { assignments: { doubled: 0 } } }]);
        caught.edges.push(
            { id: 'e3', source: 'compute', target: 'fallback', type: 'fault' },
            { id: 'e4', source: 'fallback', target: 'end' },
        );
        engine.registerFlow('count_days', caught);
        const result = await engine.execute('count_days', { params: {} } as any);
        expect(result.success).toBe(true);
        expect((result as any).output).toMatchObject({ doubled: 0 });
    });

    it('says so where the server has no sandbox', async () => {
        engine.registerFlow('count_days', flowOf({ body }));
        expect((await engine.execute('count_days', { params: {} } as any)).error).toContain('no sandbox to run it in');
    });

    it('runs no script written in the environment where the operator switched them off, and still runs a packaged flow\'s', async () => {
        wire({ runsAuthoredScripts: false });
        engine.registerFlow('count_days', flowOf({ body, inputs: { days: cel('days') } }));
        const off = await engine.execute('count_days', { params: { days: 1 } } as any);
        expect(off.error).toContain('OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1');
        expect(calls).toEqual([]);

        vi.spyOn(engine, 'flowCallerPackage').mockReturnValue('com.acme.leave');
        expect((await engine.execute('count_days', { params: { days: 1 } } as any)).success).toBe(true);
        expect(calls).toHaveLength(1);
    });

    it('judges the script the run executes, not the one armed under the name now', async () => {
        wire({ runsAuthoredScripts: false });
        engine.registerNodeExecutor({ type: 'hold', descriptor: { type: 'hold', name: 'Hold', version: '1.0.0', supportsPause: true, resumeAuthority: 'any' }, execute: async () => ({ success: true, suspend: true }) } as any);
        const held = (source: string) => {
            const flow = flowOf({ body: { ...body, source } });
            flow.nodes.splice(1, 0, { id: 'hold', type: 'hold', label: 'Hold' });
            flow.edges = [{ id: 'e0', source: 'start', target: 'hold' }, { id: 'e1', source: 'hold', target: 'compute' }, flow.edges[1]];
            return flow;
        };
        engine.registerFlow('count_days', held('return 1;'));
        const waiting = await engine.execute('count_days', { params: {} } as any);
        expect(waiting.status).toBe('paused');

        // The app's own version of the flow is armed while the run waits.
        engine.registerFlow('count_days', held('return 2;'));
        vi.spyOn(engine, 'flowCallerPackage').mockReturnValue('com.acme.leave');
        const resumed = await engine.resume(waiting.runId!);
        expect(resumed.error).toContain('OS_DISABLE_AUTHORED_FLOW_SCRIPTS=1');
        expect(calls).toEqual([]);

        const fresh = await engine.execute('count_days', { params: {} } as any);
        await engine.resume(fresh.runId!);
        expect(calls.map((call) => call.body.source)).toEqual(['return 2;']);
    });
});
