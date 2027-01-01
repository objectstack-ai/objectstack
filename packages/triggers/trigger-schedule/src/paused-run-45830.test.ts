// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A cron flow and a date-based flow whose run pauses: what its claim says while
// it waits and once it ended, and where a failure after the pause is named.
// The real engine and the real triggers over ledgers that outlive a process. On
// SQLite, with the real `DbJobAdapter`, the main case is
// `packages/qa/dogfood/test/paused-scheduled-run-45830.dogfood.test.ts`.

import { describe, it, expect } from 'vitest';
import type { JobHandler } from '@objectstack/spec/contracts';
import { AutomationEngine, InMemoryFlowDispatchStore, InMemorySuspendedRunStore } from '@objectstack/service-automation';
import { dispatchKeyPrefixes, dispatchKeyRest, pausedRunFailureNote } from './paused-run-failures.js';
import { ScheduleTrigger, type JobServiceSurface, type ReplayGuard, type ScheduleDispatchLedger } from './schedule-trigger.js';
import { TimeRelativeTrigger, type TimeRelativeDataEngine } from './time-relative-trigger.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

withScheduledWorkOn('single');

const TODAY = new Date('2026-09-07T08:00:00Z');
const LATER_TODAY = new Date('2026-09-07T09:30:00Z');
const TOMORROW = new Date('2026-09-08T08:00:00Z');
const PACKAGE = 'com.acme.crm';
const logger: any = { info() {}, debug() {}, warn() {}, error() {}, child: () => logger };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

type Kind = 'cron' | 'date-based';
type JobRun = { status: 'success' | 'degraded' | 'failed'; error?: string };

/** One flow of `kind` over ledgers that several servers share. */
function deployment(kind: Kind, options: { packaged?: boolean } = {}) {
    const claims = new InMemoryFlowDispatchStore();
    const pauses = new InMemorySuspendedRunStore();
    const clock = { now: TODAY };
    /** The step before the pause and the one after it: what they answer. */
    const step = { first: 'pause' as 'pause' | 'fail' | 'done', afterFails: false,
        /** What happens once while the run of `record` is in its first step. */
        during: undefined as { record: string; act: (engine: AutomationEngine) => Promise<void> } | undefined,
    };
    const started: string[] = [];
    /** What the date window holds. */
    const records = ['c:1'];

    const boot = async () => {
        const engine = new AutomationEngine(logger, pauses);
        engine.setFlowDispatchStore(claims);
        if (options.packaged) engine.flowDispatchHolder = () => ({ packageId: PACKAGE, claimBare: true });
        engine.registerNodeExecutor({
            type: 'hold',
            descriptor: { type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' },
            async execute(_node: unknown, _variables: unknown, ctx: { record?: { id?: string } }) {
                started.push('run');
                if (step.during && step.during.record === ctx?.record?.id) await step.during.act(engine);
                if (step.first === 'fail') return { success: false, error: 'first step down' };
                return step.first === 'pause' ? { success: true, suspend: true, correlation: 'held' } : { success: true };
            },
        } as never);
        engine.registerNodeExecutor({
            type: 'after',
            async execute() { return step.afterFails ? { success: false, error: 'mail server down' } : { success: true }; },
        } as never);
        engine.registerFlow('chase', {
            name: 'chase', label: 'Chase', type: 'schedule', runAs: 'system',
            nodes: [
                {
                    id: 'start', type: 'start', label: 'Start',
                    config: {
                        organization: 'org_2mtx1w9d0k4bqf7v',
                        ...(kind === 'cron'
                            ? { schedule: { type: 'cron', expression: '0 8 * * *', timezone: 'UTC' } }
                            : { timeRelative: { object: 'contract', dateField: 'end_date', withinDays: 30 } }),
                    },
                },
                { id: 'hold', type: 'hold', label: 'Hold' },
                { id: 'after', type: 'after', label: 'After' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'hold' }, { id: 'e2', source: 'hold', target: 'after' },
                { id: 'e3', source: 'after', target: 'end' },
            ],
        } as never);
        let handler: JobHandler | undefined;
        let guard: ReplayGuard | null = null;
        const jobs: JobServiceSurface = {
            async schedule(_name, _schedule, given) { handler = given; },
            async cancel() {},
            setReplayGuard(_name, given) { guard = given; },
        };
        const data: TimeRelativeDataEngine = { find: async () => records.map((id) => ({ id })), getObject: () => ({ name: 'contract' }) };
        engine.registerTrigger(kind === 'cron'
            ? new ScheduleTrigger(() => jobs, logger, () => engine as unknown as ScheduleDispatchLedger, () => clock.now)
            : new TimeRelativeTrigger(() => jobs, () => data, logger, () => clock.now, () => engine));
        await flush();
        const run = (trigger: 'schedule' | 'manual'): Promise<JobRun> => handler!({ jobId: 'chase', trigger }).then(
            (answer) => (answer?.outcome === 'degraded' ? { status: 'degraded', error: answer.reason } : { status: 'success' }),
            (err: Error) => ({ status: 'failed', error: err.message }),
        );
        return {
            engine,
            tick: () => run('schedule'),
            async replay(force = false): Promise<JobRun | 'refused'> {
                const verdict = await guard!({ force });
                return verdict.allow ? run('manual') : 'refused';
            },
        };
    };
    return {
        boot, clock, step, records, started, claims, pauses,
        waiting: async () => (await pauses.list()).map((run) => run.runId),
        outcomes: () => [...(claims as unknown as { claims: Map<string, { outcome: string | null }> }).claims.values()].map((c) => c.outcome),
    };
}

describe.each<Kind>(['cron', 'date-based'])('a %s flow whose run pauses', (kind) => {
    it('waits: no tick, replay or forced replay starts a second run, and only a replay says why', async () => {
        const d = deployment(kind);
        expect(await (await d.boot()).tick()).toEqual({ status: 'success' });
        expect(d.outcomes()).toEqual(['waiting']);

        for (const server of [await d.boot(), await d.boot()]) {
            d.clock.now = LATER_TODAY;
            expect(await server.tick()).toEqual({ status: 'success' });
            for (const force of [false, true]) {
                const replayed = await server.replay(force);
                expect(replayed).toMatchObject({ status: 'degraded', error: expect.stringContaining('still waiting') });
                expect((replayed as JobRun).error).toContain('not even with force');
            }
        }
        expect(d.started).toHaveLength(1);
        expect(d.outcomes()).toEqual(['waiting']);
    });

    it('is delivered when it completes, on whatever server it goes on', async () => {
        const d = deployment(kind);
        await (await d.boot()).tick();
        const other = await d.boot();
        const [runId] = await d.waiting();
        expect(await other.engine.resume(runId!)).toMatchObject({ success: true });
        await flush();
        expect(d.outcomes()).toEqual(['succeeded']);
        expect(await other.tick()).toEqual({ status: 'success' });
        if (kind === 'cron') expect(await other.replay()).toBe('refused');
        else expect(await other.replay()).toMatchObject({ status: 'degraded', error: expect.stringContaining('already run today') });
        expect(d.started).toHaveLength(1);
    });

    it('fails later in its window: a job run names it, a plain replay runs it again, and then it is delivered', async () => {
        const d = deployment(kind);
        await (await d.boot()).tick();
        const other = await d.boot();
        d.step.afterFails = true;
        const [runId] = await d.waiting();
        await other.engine.resume(runId!);
        await flush();
        expect(d.outcomes()).toEqual(['failed']);

        d.clock.now = LATER_TODAY;
        const named = await other.tick();
        expect(named.status).toBe('degraded');
        expect(named.error).toContain('Run Again');
        expect(d.started, 'a timer never repeats it').toHaveLength(1);

        d.step.first = 'done';
        d.step.afterFails = false;
        expect(await other.replay()).toEqual({ status: 'success' });
        expect(d.started).toHaveLength(2);
        expect(d.outcomes()).toEqual(['succeeded']);
    });

    it.each([[false], [true]])('fails after its window has passed: the next job run names it, once (packaged: %s)', async (packaged) => {
        const d = deployment(kind, { packaged });
        const p = await d.boot();
        await p.tick();
        expect(d.outcomes()).toEqual(packaged ? ['waiting', 'waiting'] : ['waiting']);
        const [runId] = await d.waiting();
        d.step.first = 'done';
        d.clock.now = TOMORROW;
        expect(await p.tick(), 'it still waits').toEqual({ status: 'success' });
        d.step.afterFails = true;
        await p.engine.resume(runId!);
        await flush();
        d.step.afterFails = false;

        const next = await d.boot();
        d.clock.now = new Date('2026-09-09T08:00:00Z');
        const named = await next.tick();
        expect(named.status).toBe('degraded');
        expect(named.error).toContain(`1 run that was started earlier and had paused failed afterwards`);
        expect(named.error).toContain(`'${runId}'`);
        expect(named.error).toContain(kind === 'cron' ? '2026-09-07T08:00:00.000Z' : "record 'c:1' of the window of 2026-09-07");
        d.clock.now = new Date('2026-09-10T08:00:00Z');
        expect(await next.tick(), 'named once').toEqual({ status: 'success' });
        expect(d.started).toHaveLength(4);
    });

    it('is named as well on a job run that fails itself', async () => {
        const d = deployment(kind);
        const p = await d.boot();
        await p.tick();
        const [runId] = await d.waiting();
        d.step.afterFails = true;
        await p.engine.resume(runId!);
        await flush();
        d.step.first = 'fail';
        d.clock.now = TOMORROW;
        const named = await p.tick();
        expect(named.status).toBe('failed');
        expect(named.error).toContain('first step down');
        expect(named.error).toContain(`'${runId}'`);
    });

    it('cancelled while it waits is done, and nobody\'s failure', async () => {
        const d = deployment(kind);
        const p = await d.boot();
        await p.tick();
        const [runId] = await d.waiting();
        expect(await p.engine.cancelRun(runId!)).toBe(true);
        await flush();
        expect(d.outcomes()).toEqual(['succeeded']);
        d.step.first = 'done';
        d.clock.now = TOMORROW;
        expect(await p.tick()).toEqual({ status: 'success' });
    });
});

describe('a date-based sweep whose record pauses and fails before the sweep ends', () => {
    /** Two records; while the second one's run is in its first step, `meanwhile` happens to the first. */
    function twoRecords() {
        const d = deployment('date-based');
        d.records.push('late');
        return d;
    }
    const failFirst = (d: ReturnType<typeof deployment>) => async (engine: AutomationEngine) => {
        d.step.during = undefined;
        d.step.afterFails = true;
        const [runId] = await d.waiting();
        await engine.resume(runId!);
        await flush();
        d.step.afterFails = false;
        d.step.first = 'done';
    };

    it('started by this very sweep: this job run names it', async () => {
        const d = twoRecords();
        const p = await d.boot();
        d.step.during = { record: 'late', act: failFirst(d) };
        const named = await p.tick();
        expect(d.outcomes()).toEqual(['failed', 'succeeded']);
        expect(named).toMatchObject({ status: 'degraded', error: expect.stringContaining("record 'c:1'") });
        expect(named.error).toContain('runs again, if it is pressed today');
        d.clock.now = TOMORROW;
        expect(await p.tick(), 'named once').toEqual({ status: 'success' });
    });

    it('read as waiting when the sweep began: this job run names it', async () => {
        const d = deployment('date-based');
        const p = await d.boot();
        await p.tick();
        d.records.push('late');
        d.clock.now = LATER_TODAY;
        d.step.during = { record: 'late', act: failFirst(d) };
        expect(await p.tick()).toMatchObject({ status: 'degraded', error: expect.stringContaining("record 'c:1'") });
        d.clock.now = TOMORROW;
        expect(await p.tick(), 'named once').toEqual({ status: 'success' });
    });
});

describe('the note for runs that failed after a pause', () => {
    it('tells the keys of a flow from those of another one, under both shapes', () => {
        const restOf = (key: string, packageId: string | null = PACKAGE) =>
            dispatchKeyRest(dispatchKeyPrefixes('time-relative', 'chase', packageId), key);
        expect(restOf(`time-relative:${PACKAGE}:chase:2026-09-07:within30:c:1`)).toBe('2026-09-07:within30:c:1');
        expect(restOf('time-relative:chase:2026-09-07:within30:c1')).toBe('2026-09-07:within30:c1');
        expect(restOf('time-relative:chase_more:2026-09-07:within30:c1')).toBeUndefined();
        expect(restOf('time-relative:com.other:chase:2026-09-07:within30:c1')).toBeUndefined();
        expect(restOf('schedule:chase:2026-09-07T08:00:00.000Z')).toBeUndefined();
        // A package whose id is the flow's name.
        expect(restOf('time-relative:chase:other:2026-09-07:within30:c1', null)).toBeUndefined();
    });

    it('names the first five and counts the rest, and is silent without any', async () => {
        const failures = (n: number) => ({
            takePausedRunFailures: async () => Array.from({ length: n }, (_, i) => ({ key: `k:${i}`, runId: `run_${i}` })),
        });
        const note = (n: number) => pausedRunFailureNote(failures(n), ['k:'], (rest) => `k${rest}`);
        expect(await note(7)).toContain("7 runs that were started earlier and had paused failed afterwards: k0 (run 'run_0')");
        expect(await note(7)).toContain("k4 (run 'run_4') and 2 more");
        expect(await note(0)).toBeUndefined();
        expect(await pausedRunFailureNote(null, ['k:'], (rest) => rest)).toBeUndefined();
        expect(await pausedRunFailureNote({}, ['k:'], (rest) => rest)).toBeUndefined();
    });
});
