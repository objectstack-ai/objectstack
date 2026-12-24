// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A `metadata:reloaded` (every publish, package install and package delete
 * raises one) reaches the job service only for the scheduled flows it changed.
 *
 * Real `LiteKernel`, `AutomationServicePlugin`, `ScheduleTriggerPlugin` and
 * `TimeRelativeTriggerPlugin`. The doubles are the protocol's flow view and the
 * job service, and the latter records EVERY call: each `schedule`, `cancel` and
 * `readArming` of the persisted adapter reads or writes the flow's `sys_job`
 * row by name, so no call here is no `sys_job` read and no write there.
 *
 * ⚠️ `@objectstack/service-automation` resolves to its `dist/` here, as in
 * `per-kernel-scheduled-work-policy.test.ts`: build it first. The engine's
 * source-level pins are in that package's `flow-hot-reload.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import { LiteKernel } from '@objectstack/core';
import type { Plugin, PluginContext } from '@objectstack/core';
import { AutomationServicePlugin } from '@objectstack/service-automation';
import type { JobHandler, JobSchedule } from '@objectstack/spec/contracts';
import { ScheduleTriggerPlugin } from './plugin.js';
import { TimeRelativeTriggerPlugin } from './time-relative-plugin.js';
import { withScheduledWorkOff, withScheduledWorkOn } from './deployment-switch.test-support.js';

const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

/** start (schedule) → mark(tag) → end. */
const scheduled = (name: string, expression: string, tag = 'v1') => ({
    name,
    label: name,
    type: 'schedule',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'cron', expression } } },
        { id: 'mark', type: 'mark', label: 'Mark', config: { tag } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'mark' },
        { id: 'e2', source: 'mark', target: 'end' },
    ],
});

const sweep = {
    name: 'renewal_alert',
    label: 'Renewal alert',
    type: 'autolaunched',
    nodes: [
        {
            id: 'start',
            type: 'start',
            label: 'Start',
            config: { timeRelative: { object: 'contract', dateField: 'end_date', withinDays: 30 } },
        },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
};

const NIGHTLY = 'flow-schedule:nightly';
const HOURLY = 'flow-schedule:hourly';
const SWEEP = 'flow-time-relative:renewal_alert';

/** A job service that records every call it takes, and can refuse to schedule. */
function recordingJobs() {
    const calls: string[] = [];
    const jobs = new Map<string, { schedule: JobSchedule; handler: JobHandler }>();
    const refuse = new Set<string>();
    return {
        calls,
        jobs,
        refuse,
        service: {
            async schedule(name: string, schedule: JobSchedule, handler: JobHandler) {
                calls.push(`schedule ${name}`);
                if (refuse.has(name)) throw new Error('job store unavailable');
                jobs.set(name, { schedule, handler });
            },
            async cancel(name: string) {
                calls.push(`cancel ${name}`);
                jobs.delete(name);
            },
            async readArming(name: string) {
                calls.push(`readArming ${name}`);
                return null;
            },
        },
    };
}

async function boot(initial: unknown[], refuse: string[] = []) {
    const jobs = recordingJobs();
    for (const name of refuse) jobs.refuse.add(name);
    let flows = initial;
    const ran: string[] = [];
    let context!: PluginContext;
    const host: Plugin = {
        name: 'com.objectstack.engine.objectql',
        version: '1.0.0',
        async init(ctx: PluginContext) {
            context = ctx;
            // A fresh copy per read, as a store read answers.
            ctx.registerService('protocol', {
                async getMetaItemsForExecution(q: { type: string }) {
                    return { items: q.type === 'flow' ? structuredClone(flows) : [] };
                },
            });
            ctx.registerService('objectql', {
                registry: { listItems: () => [], getObject: () => undefined },
                async find() { return []; },
                getObject: (name: string) => ({ name }),
            });
        },
    };
    const jobPlugin: Plugin = {
        name: 'com.objectstack.service.job',
        version: '1.0.0',
        async init(ctx: PluginContext) { ctx.registerService('job', jobs.service); },
    };
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernel.use(jobPlugin);
    kernel.use(host);
    kernel.use(new AutomationServicePlugin({ suspendedRunStore: 'memory' }));
    kernel.use(new ScheduleTriggerPlugin());
    kernel.use(new TimeRelativeTriggerPlugin());
    await kernel.bootstrap();
    const automation = kernel.getService<{
        registerNodeExecutor(e: unknown): void;
        listFlows(): Promise<string[]>;
    }>('automation');
    automation.registerNodeExecutor({
        type: 'mark',
        async execute(node: { config?: { tag?: string } }) {
            ran.push(String(node.config?.tag));
            return { success: true, output: {} };
        },
    });
    await flush();
    return {
        kernel,
        jobs,
        ran,
        automation,
        setFlows(next: unknown[]) { flows = next; },
        /** What a publish announces; answers the job service calls it caused. */
        async reload() {
            jobs.calls.length = 0;
            await context.trigger('metadata:reloaded', {});
            await flush();
            return [...jobs.calls];
        },
    };
}

describe('a metadata reload touches only the scheduled jobs of the flows it changed', () => {
    withScheduledWorkOn('single');

    it('makes no job service call when no flow changed, and the jobs still fire', async () => {
        const app = await boot([scheduled('nightly', '0 1 * * *'), scheduled('hourly', '0 * * * *'), sweep]);
        try {
            expect([...app.jobs.jobs.keys()].sort(), 'the boot armed all three').toEqual([HOURLY, NIGHTLY, SWEEP].sort());
            const armed = app.jobs.jobs.get(NIGHTLY)!.handler;

            expect(await app.reload()).toEqual([]);
            expect(await app.reload(), 'and none on the next publish').toEqual([]);

            expect(app.jobs.jobs.get(NIGHTLY)!.handler, 'the very job the boot armed').toBe(armed);
            await app.jobs.jobs.get(NIGHTLY)!.handler({ jobId: NIGHTLY } as never);
            expect(app.ran).toEqual(['v1']);
        } finally {
            await app.kernel.shutdown();
        }
    });

    it('re-arms only the flow whose schedule changed, and the new schedule is the one armed', async () => {
        const app = await boot([scheduled('nightly', '0 1 * * *'), scheduled('hourly', '0 * * * *'), sweep]);
        try {
            app.setFlows([scheduled('nightly', '30 2 * * *', 'v2'), scheduled('hourly', '0 * * * *'), sweep]);
            expect(await app.reload()).toEqual([`cancel ${NIGHTLY}`, `schedule ${NIGHTLY}`]);
            expect(app.jobs.jobs.get(NIGHTLY)!.schedule).toMatchObject({ type: 'cron', expression: '30 2 * * *' });
            await app.jobs.jobs.get(NIGHTLY)!.handler({ jobId: NIGHTLY } as never);
            expect(app.ran, 'the new definition runs').toEqual(['v2']);
        } finally {
            await app.kernel.shutdown();
        }
    });

    it('cancels only the job of a flow that left the view', async () => {
        const app = await boot([scheduled('nightly', '0 1 * * *'), scheduled('hourly', '0 * * * *'), sweep]);
        try {
            app.setFlows([scheduled('hourly', '0 * * * *'), sweep]);
            expect(await app.reload()).toEqual([`cancel ${NIGHTLY}`]);
            expect(await app.automation.listFlows()).not.toContain('nightly');
        } finally {
            await app.kernel.shutdown();
        }
    });

    it('retries, unchanged, a flow whose job the job service refused', async () => {
        const app = await boot([scheduled('nightly', '0 1 * * *'), scheduled('hourly', '0 * * * *'), sweep], [NIGHTLY, SWEEP]);
        try {
            expect([...app.jobs.jobs.keys()]).toEqual([HOURLY]);
            app.jobs.refuse.clear();

            expect((await app.reload()).sort()).toEqual([`schedule ${NIGHTLY}`, `schedule ${SWEEP}`]);
            expect([...app.jobs.jobs.keys()].sort()).toEqual([HOURLY, NIGHTLY, SWEEP].sort());
            expect(await app.reload(), 'armed now, so left alone').toEqual([]);
        } finally {
            await app.kernel.shutdown();
        }
    });
});

describe('a metadata reload where scheduled work is switched off', () => {
    withScheduledWorkOff();

    it('makes no job service call: the boot already disarmed what an earlier kernel left armed', async () => {
        const app = await boot([scheduled('nightly', '0 1 * * *'), sweep]);
        try {
            expect(app.jobs.calls).toContain(`cancel ${NIGHTLY}`);
            expect(app.jobs.jobs.size).toBe(0);
            expect(await app.reload()).toEqual([]);
        } finally {
            await app.kernel.shutdown();
        }
    });
});
