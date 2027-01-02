// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A scheduled flow whose run fails leaves a FAILED job run and a FAILED window
// claim. Every case goes through the engine's OWN callback: the engine answers
// a failing run, it does not throw one, so a callback that throws (which is
// what the pins in `schedule-dispatch-claim.test.ts` use) never met the defect.
//
// The handler is asserted as the trigger registered it: rejecting is how the
// `JobHandler` contract says `failed`. What a job service makes of a rejection
// (`sys_job_run.status`, `failure_count`, the next tick) is pinned in
// `packages/services/service-job/src/rejecting-handler-keeps-ticking-45515.test.ts`,
// where `DbJobAdapter` is in-package source.

import { describe, it, expect } from 'vitest';
import { AutomationEngine, InMemoryFlowDispatchStore } from '@objectstack/service-automation';
import {
    ScheduleTrigger,
    computeTickWindow,
    scheduleDispatchKey,
    type JobServiceSurface,
    type ReplayGuard,
    type ScheduleDispatchLedger,
} from './schedule-trigger.js';
import { TimeRelativeTrigger, type TimeRelativeDataEngine } from './time-relative-trigger.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

withScheduledWorkOn('single');

const ORG = 'org_2mtx1w9d0k4bqf7v';
const SCHEDULE = { type: 'cron' as const, expression: '0 1 * * *', timezone: 'UTC' };
const TONIGHT = new Date('2026-09-07T01:00:00Z');
const TOMORROW = new Date('2026-09-08T01:00:00Z');
const JOB = 'flow-schedule:nightly';
const SWEEP_JOB = 'flow-time-relative:renewals';
const windowKey = (at: Date) => scheduleDispatchKey('nightly', computeTickWindow(SCHEDULE, at)!);

type StepAnswer = { success: boolean; error?: string; suspend?: boolean; correlation?: string };
type Handler = (ctx: { jobId: string }) => Promise<unknown>;

/** The job service as the trigger sees it: no timers, every argument kept. */
function captureJobs() {
    const handlers = new Map<string, Handler>();
    const guards = new Map<string, ReplayGuard | null>();
    const scheduleCalls: unknown[][] = [];
    const service: JobServiceSurface = {
        async schedule(...args: Parameters<JobServiceSurface['schedule']>) {
            scheduleCalls.push(args);
            handlers.set(args[0], args[2] as Handler);
        },
        async cancel() { /* the handler a tick already took stays reachable */ },
        setReplayGuard(name, guard) { guards.set(name, guard); },
    };
    return { service, handlers, guards, scheduleCalls };
}

function recordingLogger() {
    const errors: string[] = [];
    const warns: string[] = [];
    const logger: any = {
        info() {}, debug() {},
        warn: (m: string) => { warns.push(m); },
        error: (m: string) => { errors.push(m); },
        child: () => logger,
    };
    return { logger, errors, warns };
}

/** The real engine, whose one `work` step answers (or throws) what `step` says. */
function engineWith(step: (recordId: string | undefined) => StepAnswer) {
    const log = recordingLogger();
    const engine = new AutomationEngine(log.logger);
    const store = new InMemoryFlowDispatchStore();
    engine.setFlowDispatchStore(store);
    // Only a packaged flow has a switch (`toggleFlow`), so these are packaged.
    engine.setPackagedFlowSource(() => 'crm');
    const ran: Array<string | undefined> = [];
    engine.registerNodeExecutor({
        type: 'work',
        descriptor: { type: 'work', version: '1.0.0', name: 'Work', supportsPause: true, resumeAuthority: 'any' },
        async execute(_node: unknown, _variables: unknown, ctx: { record?: { id?: string } }) {
            ran.push(ctx?.record?.id);
            return step(ctx?.record?.id);
        },
    } as never);
    return { engine, store, ran, ...log };
}

function flow(name: string, startConfig: Record<string, unknown>, work: Record<string, unknown> = {}) {
    return {
        name, label: name, type: 'schedule', runAs: 'system',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { organization: ORG, ...startConfig } },
            { id: 'work', type: 'work', label: 'Work', ...work },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'work' }, { id: 'e2', source: 'work', target: 'end' }],
    } as never;
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0));

async function nightly(step: () => StepAnswer, work?: Record<string, unknown>) {
    const rig = engineWith(step);
    const jobs = captureJobs();
    let now = TONIGHT;
    rig.engine.registerFlow('nightly', flow('nightly', { schedule: SCHEDULE }, work));
    rig.engine.registerTrigger(
        new ScheduleTrigger(() => jobs.service, rig.logger, () => rig.engine as unknown as ScheduleDispatchLedger, () => now),
    );
    await settle();
    return {
        ...rig, jobs,
        setNow: (at: Date) => { now = at; },
        tick: () => jobs.handlers.get(JOB)!({ jobId: 'tick' }),
        /** `DbJobAdapter.replay()` without `force`, up to the handler. */
        async replay() {
            const verdict = await jobs.guards.get(JOB)!({ force: false });
            if (!verdict.allow) throw new Error(`refused: ${verdict.window}`);
            return jobs.handlers.get(JOB)!({ jobId: 'replay' });
        },
        claim: (at = TONIGHT) => rig.store.read(windowKey(at)),
        history: async () => (await rig.engine.listRuns('nightly')).map((r) => r.status),
    };
}

describe('a scheduled flow whose run fails', () => {
    it.each<[string, () => StepAnswer]>([
        ['a step answers a failure', () => ({ success: false, error: 'stock service refused' })],
        ['a step throws', () => { throw new Error('stock service refused'); }],
    ])('%s: the job handler rejects with the run\'s error and the claim is `failed`', async (_label, step) => {
        const r = await nightly(step);

        await expect(r.tick()).rejects.toThrow('stock service refused');

        expect(r.ran).toHaveLength(1);
        await expect(r.history()).resolves.toEqual(['failed']);
        await expect(r.claim()).resolves.toMatchObject({ outcome: 'failed' });
    });

    it('settles the claim BEFORE the handler rejects', async () => {
        const r = await nightly(() => ({ success: false, error: 'down' }));
        const order: string[] = [];
        const settleDispatch = r.engine.settleDispatch.bind(r.engine);
        r.engine.settleDispatch = async (...args) => {
            await settleDispatch(...args);
            order.push(`claim ${args[1]}`);
        };

        await r.tick().catch(() => order.push('job rejected'));

        expect(order).toEqual(['claim failed', 'job rejected']);
    });

    it('a plain replay() runs the window again; once it is delivered the next one is refused', async () => {
        let broken = true;
        const r = await nightly(() => (broken ? { success: false, error: 'down' } : { success: true }));
        await expect(r.tick()).rejects.toThrow('down');
        await expect(r.replay(), 'still broken: failed again, not refused').rejects.toThrow('down');
        await expect(r.claim()).resolves.toMatchObject({ outcome: 'failed' });

        broken = false;
        await expect(r.replay()).resolves.toBeUndefined();
        expect(r.ran).toHaveLength(3);
        await expect(r.claim()).resolves.toMatchObject({ outcome: 'succeeded' });

        await expect(r.replay()).rejects.toThrow(/^refused: /);
        expect(r.ran).toHaveLength(3);
    });

    it('the next window still fires', async () => {
        const r = await nightly(() => ({ success: false, error: 'down' }));
        await expect(r.tick()).rejects.toThrow('down');
        r.setNow(TOMORROW);
        await expect(r.tick()).rejects.toThrow('down');
        expect(r.ran).toHaveLength(2);
        await expect(r.claim(TOMORROW)).resolves.toMatchObject({ outcome: 'failed' });
    });

    it('asks the job service for no retry: the job is scheduled with no options', async () => {
        const r = await nightly(() => ({ success: true }));
        expect(r.jobs.scheduleCalls).toHaveLength(1);
        expect(r.jobs.scheduleCalls[0]).toEqual([JOB, SCHEDULE, expect.any(Function)]);
    });

    it('is logged once: the engine says it, the trigger does not say it again', async () => {
        const r = await nightly(() => ({ success: false, error: 'down' }));
        r.warns.length = 0;
        await expect(r.tick()).rejects.toThrow('down');
        expect(r.errors).toHaveLength(1);
        expect(r.errors[0]).toContain("'nightly'");
        expect(r.warns.filter((m) => m.startsWith('[schedule]'))).toEqual([]);
    });

    it('a run refused before it started is a failed one too: the work of the window was due and did not happen', async () => {
        const r = await nightly(() => ({ success: true }), {
            config: { count: 'not_a_number' },
            inputSchema: { count: { type: 'number', required: true } },
        });

        await expect(r.tick()).rejects.toThrow("expected type 'number'");

        expect(r.ran, 'no node ran').toEqual([]);
        await expect(r.claim()).resolves.toMatchObject({ outcome: 'failed' });
    });
});

describe('a scheduled flow whose run does not fail is no failed job', () => {
    it.each<[string, StepAnswer, string, string]>([
        ['completes', { success: true }, 'completed', 'succeeded'],
        ['pauses', { success: true, suspend: true, correlation: 'held' }, 'paused', 'waiting'],
    ])('a run that %s: the handler resolves and the claim says so', async (_label, answer, status, outcome) => {
        const r = await nightly(() => answer);
        await expect(r.tick()).resolves.toBeUndefined();
        expect(r.ran).toHaveLength(1);
        await expect(r.history()).resolves.toEqual([status]);
        await expect(r.claim()).resolves.toMatchObject({ outcome });
    });

    it('a flow switched off while its tick was in flight is no failed job', async () => {
        const r = await nightly(() => ({ success: true }));
        await r.engine.toggleFlow('nightly', false);
        await expect(r.tick()).resolves.toBeUndefined();
        expect(r.ran, 'it did not run').toEqual([]);
        expect(r.errors).toEqual([]);
        await expect(r.claim()).resolves.toMatchObject({ outcome: 'succeeded' });
    });
});

describe('a time-relative sweep', () => {
    async function sweep(step: (id: string | undefined) => StepAnswer) {
        const rig = engineWith(step);
        const jobs = captureJobs();
        const data: TimeRelativeDataEngine = {
            async find() { return ['a', 'b', 'c', 'd'].map((id) => ({ id, end_date: '2026-09-08' })); },
            getObject: () => ({ name: 'contract' }),
        };
        rig.engine.registerFlow('renewals', flow('renewals', {
            timeRelative: { object: 'contract', dateField: 'end_date', withinDays: 3 },
        }));
        rig.engine.registerTrigger(
            new TimeRelativeTrigger(() => jobs.service, () => data, rig.logger, () => TONIGHT, () => rig.engine as never),
        );
        await settle();
        return { ...rig, jobs, tick: () => jobs.handlers.get(SWEEP_JOB)!({ jobId: 'tick' }) };
    }

    it('tries every matched record, then rejects once with how many failed and why the first did', async () => {
        const r = await sweep((id) => {
            if (id === 'b') return { success: false, error: 'stock service refused' };
            if (id === 'd') throw new Error('boom');
            return { success: true };
        });

        const failure = await r.tick().then(() => undefined, (err: Error) => err.message);

        expect(r.ran).toEqual(['a', 'b', 'c', 'd']);
        expect(failure).toContain('2 of 4 records failed');
        expect(failure).toContain("record 'b'");
        expect(failure).toContain('stock service refused');
        expect(r.errors, 'one line for each failed record, from the engine').toHaveLength(2);
        expect(r.jobs.scheduleCalls[0], 'and no retry is asked for').toHaveLength(3);
    });

    it('resolves when no record failed', async () => {
        const r = await sweep(() => ({ success: true }));
        await expect(r.tick()).resolves.toBeUndefined();
        expect(r.ran).toEqual(['a', 'b', 'c', 'd']);
        expect(r.errors).toEqual([]);
    });
});
