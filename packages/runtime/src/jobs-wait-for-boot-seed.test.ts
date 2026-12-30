// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A packaged job runs on a stock deployment, and never on half-loaded seed
 * data: real kernel, real `AppPlugin`, a seed held open past its budget.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { SCHEDULED_WORK_ENV } from '@objectstack/types';
import { AppPlugin } from './app-plugin.js';
import { scheduleAppArtifactJobs } from './app-artifact-handlers.js';
// The source under test reaches `@objectstack/metadata` by dynamic import
// (`app-plugin.ts`); paid here, at collection, not inside a case's clock.
import '@objectstack/metadata';

const APP_ID = 'com.acme.seeded';
const ENV = [SCHEDULED_WORK_ENV, 'OS_TENANCY_POSTURE', 'OS_INLINE_SEED_BUDGET_MS'] as const;
const EVERY_HOUR = { type: 'interval', intervalMs: 3_600_000 };
const JOB = { name: 'reorder_check', schedule: EVERY_HOUR, body: { language: 'js', source: 'return 1;', capabilities: [] } };
const PULL = { name: 'orders_pull', schedule: EVERY_HOUR, pull: { mapping: 'orders' } };

const prior = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
beforeEach(() => {
    for (const key of ENV) delete process.env[key];
    process.env.OS_INLINE_SEED_BUDGET_MS = '10';
});
afterEach(() => {
    vi.restoreAllMocks();
    for (const key of ENV) {
        if (prior[key] === undefined) delete process.env[key];
        else process.env[key] = prior[key];
    }
});

function bundle(jobs: unknown[], seeded: boolean) {
    return {
        manifest: { id: APP_ID, name: 'Seeded', version: '1.0.0', type: 'app' },
        jobs,
        mappings: [{ name: 'orders', targetObject: 'orders', connectorSource: { connector: 'shop', action: 'list' }, fieldMapping: [] }],
        ...(seeded ? { data: [{ object: 'item', records: [{ name: 'a' }, { name: 'b' }] }] } : {}),
    };
}

/** Boot one app whose seed writes only once `release` is called; `fail` makes every write fail. */
async function boot(jobs: unknown[], opts: { seeded?: boolean; fail?: boolean; hook?: [string, () => Promise<void>]; bootFails?: boolean; seedDies?: boolean } = {}) {
    const armed: string[] = [];
    const rowsWhenArmed: number[] = [];
    const rows: unknown[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const cleanups: Array<(args: { packageId: string }) => Promise<unknown>> = [];
    let ctx!: PluginContext;
    const ql = {
        insert: async (_object: string, row: unknown) => {
            await gate;
            if (opts.fail) throw new Error('the store is gone');
            rows.push(row);
            return { id: String(rows.length) };
        },
    };
    const services: Plugin = {
        name: 'test.services',
        version: '1.0.0',
        init: async (c) => {
            ctx = c;
            if (opts.hook) c.hook(...opts.hook);
            c.registerService('manifest', { register: vi.fn() });
            c.registerService('objectql', ql);
            c.registerService('protocol', { registerUninstallCleanup: (_: string, cleanup: (typeof cleanups)[number]) => cleanups.push(cleanup) });
            c.registerService('automation', { pullConnectorSource: vi.fn() });
            c.registerService('job', {
                schedule: async (name: string) => { armed.push(name); rowsWhenArmed.push(rows.length); },
                cancel: async () => undefined,
                trigger: async () => undefined,
            });
        },
    };
    const kernel = new ObjectKernel({
        logger: { level: 'silent' }, gracefulShutdown: false, skipSystemValidation: true, rollbackOnFailure: !opts.seedDies,
    } as never);
    await kernel.use(services);
    await kernel.use(new AppPlugin(bundle(jobs, opts.seeded ?? true)));
    if (opts.seedDies) {
        release();
        // The last line of either load path: nothing after it catches.
        const { logger } = (kernel as unknown as { context: PluginContext }).context;
        vi.spyOn(logger, 'info').mockImplementation((line: string) => {
            if (line.includes('Data seeding complete')) throw new Error('the seed died');
        });
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    }
    if (opts.bootFails) await expect(kernel.bootstrap()).rejects.toThrow();
    else await kernel.bootstrap();
    return {
        kernel, armed, rows, rowsWhenArmed, release, ql, ctx,
        uninstall: () => Promise.all(cleanups.map((cleanup) => cleanup({ packageId: APP_ID }))),
        settle: () => new Promise((resolve) => setTimeout(resolve, 30)),
    };
}

describe('packaged jobs on a deployment that never set the switch', () => {
    it('unset: the job is scheduled; `false`: it is not', async () => {
        const on = await boot([JOB], { seeded: false });
        expect(on.armed).toEqual(['reorder_check']);
        await on.kernel.shutdown();

        process.env[SCHEDULED_WORK_ENV] = 'false';
        const off = await boot([JOB], { seeded: false });
        expect(off.armed).toEqual([]);
        await off.kernel.shutdown();
    });

    it('`isolated`, a pull job with no organization: the server starts and the job alone stays off; switched on by name, the boot is refused', async () => {
        process.env.OS_TENANCY_POSTURE = 'isolated';
        const scoped = { ...JOB, organization: 'org_1' };
        const byDefault = await boot([PULL, scoped], { seeded: false });
        expect(byDefault.armed).toEqual(['reorder_check']);
        await byDefault.kernel.shutdown();

        process.env[SCHEDULED_WORK_ENV] = 'true';
        await expect(boot([PULL, scoped], { seeded: false })).rejects.toMatchObject({ reason: 'job_organization_missing' });
    });
});

describe('a boot seed that outlasts its budget', () => {
    it('holds every packaged job until the seed has settled', async () => {
        const app = await boot([JOB]);
        await app.settle();
        expect(app.rows, 'control: the server is up and the seed is still writing').toEqual([]);
        expect(app.armed).toEqual([]);

        app.release();
        await vi.waitFor(() => expect(app.armed).toEqual(['reorder_check']));
        expect(app.rowsWhenArmed, 'the job was handed over with every seed row in').toEqual([2]);
        await app.kernel.shutdown();
    });

    it('schedules them after a seed that failed, too', async () => {
        const app = await boot([JOB], { fail: true });
        expect(app.armed).toEqual([]);
        app.release();
        await vi.waitFor(() => expect(app.armed).toEqual(['reorder_check']));
        expect(app.rows).toEqual([]);
        await app.kernel.shutdown();
    });

    it.each([
        ['throws', async () => { throw new Error('another plugin'); }],
        ['never returns', () => new Promise<void>(() => {})],
    ])('schedules them although another `app:seeded` handler %s', async (_how, handler) => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const app = await boot([JOB], { hook: ['app:seeded', handler] });
            app.release();
            await app.settle();
            expect(app.rows, 'control: the seed did settle').toHaveLength(2);
            vi.advanceTimersByTime(11_000);
            await vi.waitFor(() => expect(app.armed).toEqual(['reorder_check']));
            await app.kernel.shutdown();
        } finally {
            vi.useRealTimers();
        }
    });

    it('arms nothing on a kernel whose boot failed while the jobs waited', async () => {
        const app = await boot([JOB], { bootFails: true, hook: ['kernel:bootstrapped', async () => { throw new Error('no port'); }] });
        app.release();
        await app.settle();
        expect(app.rows, 'control: the seed did settle').toHaveLength(2);
        expect(app.armed).toEqual([]);
    });

    it('a seed that dies inside its budget settles too, on a kernel that keeps going', async () => {
        process.env.OS_INLINE_SEED_BUDGET_MS = '5000';
        const app = await boot([JOB], { seedDies: true });
        expect(app.armed).toEqual(['reorder_check']);
        await app.kernel.shutdown();
    });

    it('arms nothing for an app uninstalled, or a kernel shut down, in the meantime', async () => {
        const gone = await boot([JOB]);
        await gone.uninstall();
        gone.release();
        await gone.settle();
        expect(gone.rows, 'control: the seed did settle').toHaveLength(2);
        expect(gone.armed).toEqual([]);
        await gone.kernel.shutdown();

        const stopped = await boot([JOB]);
        await stopped.kernel.shutdown();
        stopped.release();
        await stopped.settle();
        expect(stopped.armed).toEqual([]);
    });

    it('a later version of the app takes the turn: only its jobs are armed', async () => {
        const app = await boot([JOB]);
        const again = await scheduleAppArtifactJobs(app.ctx, bundle([{ ...JOB, name: 'reorder_check_v2' }], false), { appId: APP_ID, ql: app.ql as never });
        expect(again.withheld).toBe('boot-seed-loading');
        app.release();
        await vi.waitFor(() => expect(app.armed).toEqual(['reorder_check_v2']));
        await app.settle();
        expect(app.armed).toEqual(['reorder_check_v2']);
        await app.kernel.shutdown();
    });
});
