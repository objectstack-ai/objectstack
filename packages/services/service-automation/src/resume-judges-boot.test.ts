// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A timer that lapsed while the process was down, on a run that passed a step
 * of a node type a plugin after the automation plugin contributes: that type
 * judges whether the run goes on (`NodeExecutor.judgeResume`), so the run is
 * resumed once every plugin has started. Every other run is resumed as the
 * automation plugin starts.
 *
 * The real kernel and a real `sys_automation_run` table over file SQLite, two
 * process lifetimes.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectKernel } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import type { AutomationEngine } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const node = (id: string, type: string, more: Record<string, unknown> = {}) => ({ id, type, label: id, ...more });
const flow = (name: string, nodes: ReturnType<typeof node>[]) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name, label: name, type: 'autolaunched', nodes: all,
        edges: all.slice(1).map((to, i) => ({ id: `e${i}`, source: all[i].id, target: to.id })),
    };
};
const pause = node('pause', 'wait', { waitEventConfig: { eventType: 'timer', timerDuration: '1' } });
const after = node('after', 'after');
const FLOWS = [
    flow('judged', [node('passes', 'judge'), pause, after]),
    flow('unjudged', [node('passes', 'plain'), pause, after]),
    flow('called', [pause, after]),
    flow('caller', [node('passes', 'late'), node('call', 'subflow', { config: { flowName: 'called' } }), after]),
];

describe('a lapsed timer of a run that a node type judges, at boot', () => {
    let dir: string | undefined;
    const kernels: ObjectKernel[] = [];
    /** What happened, in order. */
    const events: string[] = [];

    afterEach(async () => {
        for (const k of kernels.splice(0)) await k.shutdown().catch(() => undefined);
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
        events.length = 0;
    });

    async function boot(file: string, bootPhaseHooks = true) {
        const kernel = new ObjectKernel({ logger: { level: 'fatal' }, gracefulShutdown: false, bootPhaseHooks } as never);
        kernels.push(kernel);
        await kernel.use(new ObjectQLPlugin());
        await kernel.use({
            name: 'test.driver', type: 'standard', version: '1.0.0', dependencies: [],
            async init(ctx: any) {
                const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: file }, useNullAsDefault: true });
                await driver.connect();
                ctx.registerService('driver.default', driver);
            },
            async start(ctx: any) {
                const automation: AutomationEngine = ctx.getService('automation');
                for (const type of ['plain', 'after']) {
                    automation.registerNodeExecutor({
                        type, descriptor: { type } as any,
                        async execute(_n, variables) { if (type === 'after') events.push(`${String(variables.get('$flowName'))} went on`); return { success: true }; },
                    });
                }
                for (const f of FLOWS) automation.registerFlow(f.name, f as any);
            },
        } as never);
        await kernel.use(new AutomationServicePlugin());
        await kernel.use({
            name: 'test.late-judge', type: 'standard', version: '1.0.0', dependencies: ['com.objectstack.service-automation'],
            async init() {},
            async start(ctx: any) {
                events.push('the judge started');
                const automation: AutomationEngine = ctx.getService('automation');
                automation.registerNodeExecutor({ type: 'late', descriptor: { type: 'late' } as any, async execute() { return { success: true }; } });
                automation.registerNodeExecutor({
                    type: 'judge', descriptor: { type: 'judge' } as any,
                    async execute() { return { success: true }; },
                    async judgeResume({ runId }) {
                        events.push('asked');
                        await automation.cancelRun(runId, 'the judge ended it');
                        return { ended: 'the judge ended it' };
                    },
                });
            },
        } as never);
        await kernel.bootstrap();
        await installDefaultOrganization(kernel.getService<ObjectQL>('objectql'));
        return { kernel, automation: kernel.getService<AutomationEngine>('automation') };
    }

    /** One run of each of `flows`, whose timers lapse while no process runs; `run` is the first one's. */
    async function lapsed(...flows: string[]): Promise<{ file: string; run: string }> {
        dir = mkdtempSync(join(tmpdir(), 'os-judged-boot-'));
        const file = join(dir, 'data.db');
        const first = await boot(file);
        const runs: string[] = [];
        for (const name of flows) runs.push((await first.automation.execute(name, {} as never)).runId!);
        await first.kernel.shutdown();
        kernels.splice(0);
        events.length = 0;
        await new Promise((r) => setTimeout(r, 20));
        return { file, run: runs[0] };
    }

    it('waits until every plugin has started, and then asks; another run goes on as before', async () => {
        const { file, run } = await lapsed('judged', 'unjudged');

        const second = await boot(file);

        expect(events).toEqual(['unjudged went on', 'the judge started', 'asked']);
        expect((await second.automation.getRun(run))?.status).toBe('cancelled');
    });

    it('of a called run waits as well, where the flow that called it passed a step of a later plugin, and both then go on', async () => {
        const { file, run } = await lapsed('caller', 'unjudged');

        const second = await boot(file);

        expect(events).toEqual(['unjudged went on', 'the judge started', 'called went on', 'caller went on']);
        expect((await second.automation.getRun(run))?.status).toBe('completed');
    });

    it('stays parked on a kernel that withholds its boot-phase hooks, and is asked at the next resume', async () => {
        const { file, run } = await lapsed('judged', 'unjudged');

        const second = await boot(file, false);

        expect(events).toEqual(['unjudged went on', 'the judge started']);
        expect(await second.automation.resume(run)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(events.slice(2)).toEqual(['asked']);
        expect((await second.automation.getRun(run))?.status).toBe('cancelled');
    });
});
