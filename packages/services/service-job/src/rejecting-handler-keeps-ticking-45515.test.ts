// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A handler that rejects at every TIMER fire does not stop its schedule. The
// job service is the only thing that protects the ticker of a flow: the
// schedule triggers reject their job handler when the run failed, so a
// rejection reaches the timer callback every night a flow is broken. The cases
// elsewhere in this package start a failing handler by `trigger()` or
// `replay()`, which is not the path a night takes.

import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import type { IJobService, JobSchedule } from '@objectstack/spec/contracts';
import { DbJobAdapter } from './db-job-adapter.js';
import { CronJobAdapter } from './cron-job-adapter.js';
import { IntervalJobAdapter } from './interval-job-adapter.js';

const TICK = 1_000;
const JOB = 'flow-schedule:nightly';
const EVERY_TICK: JobSchedule = { type: 'interval', intervalMs: TICK };
const EVERY_SECOND: JobSchedule = { type: 'cron', expression: '* * * * * *', timezone: 'UTC' };
const START = new Date('2026-09-07T01:00:00.500Z');
const refuse = async () => { throw new Error('stock service refused'); };

/** Node reports an unhandled rejection after the microtasks, on real time. */
async function unhandledRejections() {
    vi.useRealTimers();
    await new Promise((r) => setTimeout(r, 0));
    return unhandled;
}

/** The two tables the adapter writes: `find` by equality and `limit`, `insert`, `update` by id. */
function fakeEngine() {
    const tables: Record<string, any[]> = { sys_job: [], sys_job_run: [] };
    return {
        tables,
        async find(table: string, opts: any = {}) {
            const matched = tables[table].filter((r) => Object.entries(opts.where ?? {}).every(([k, v]) => {
                if (k.startsWith('$')) throw new Error(`fake engine: unsupported operator ${k}`);
                return r[k] === v;
            }));
            return typeof opts?.limit === 'number' ? matched.slice(0, opts.limit) : matched;
        },
        async insert(table: string, data: any) { tables[table].push({ ...data }); return { id: data.id }; },
        async update(table: string, data: any, options?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, options);
            const row = tables[table].find((r) => r.id === data.id);
            if (!row) throw new Error(`row ${data.id} not in ${table}`);
            return Object.assign(row, data);
        },
    };
}

const unhandled: unknown[] = [];
const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
let adapter: (IJobService & { destroy(): Promise<void> }) | undefined;

beforeEach(() => {
    unhandled.length = 0;
    process.on('unhandledRejection', onUnhandled);
});

afterEach(async () => {
    await adapter?.destroy();
    adapter = undefined;
    vi.useRealTimers();
    process.off('unhandledRejection', onUnhandled);
});

describe('a handler that rejects at every timer fire', () => {
    it.each<[string, () => IntervalJobAdapter | CronJobAdapter, JobSchedule]>([
        ['IntervalJobAdapter, an interval', () => new IntervalJobAdapter(), EVERY_TICK],
        ['CronJobAdapter, an interval', () => new CronJobAdapter(), EVERY_TICK],
        ['CronJobAdapter, a cron expression', () => new CronJobAdapter(), EVERY_SECOND],
    ])('%s: every fire is a failed run and the next one still comes', async (_label, make, schedule) => {
        vi.useFakeTimers({ now: START });
        adapter = make();
        await adapter.schedule(JOB, schedule, refuse);

        await vi.advanceTimersByTimeAsync(TICK);
        await expect(adapter.getExecutions!(JOB)).resolves.toHaveLength(1);
        await vi.advanceTimersByTimeAsync(TICK);

        const runs = await adapter.getExecutions!(JOB);
        expect(runs.map((r) => [r.status, r.error])).toEqual([
            ['failed', 'stock service refused'],
            ['failed', 'stock service refused'],
        ]);
        await expect(unhandledRejections()).resolves.toEqual([]);
    });

    it.each<[string, () => CronJobAdapter | undefined, JobSchedule]>([
        ['an interval, without the cron adapter', () => undefined, EVERY_TICK],
        ['an interval, on the cron adapter', () => new CronJobAdapter(), EVERY_TICK],
        ['a cron expression, on the cron adapter', () => new CronJobAdapter(), EVERY_SECOND],
    ])('DbJobAdapter, %s: two fires leave two failed rows and a count of two', async (_label, cron, schedule) => {
        vi.useFakeTimers({ now: START });
        const engine = fakeEngine();
        adapter = new DbJobAdapter({ engine, cron: cron() });
        await adapter.schedule(JOB, schedule, refuse);

        await vi.advanceTimersByTimeAsync(TICK);
        expect(engine.tables.sys_job_run.map((r) => r.status)).toEqual(['failed']);
        await vi.advanceTimersByTimeAsync(TICK);

        expect(engine.tables.sys_job_run).toHaveLength(2);
        for (const run of engine.tables.sys_job_run) {
            expect(run).toMatchObject({ trigger: 'schedule', status: 'failed', error: 'stock service refused' });
        }
        expect(engine.tables.sys_job[0]).toMatchObject({ last_status: 'failed', run_count: 2, failure_count: 2, active: true });
        await expect(unhandledRejections()).resolves.toEqual([]);
    });
});
