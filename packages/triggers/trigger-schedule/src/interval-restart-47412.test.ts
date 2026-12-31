// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#47412] An interval flow across a restart: a run is missed only when the
// previous server's own timer would have fired it. [#47454] That timer counts
// from the job's first registration, never from the clock's round marks, so a
// restart between two of its due times records nothing, whatever mark lies in
// the gap, and a run started by hand moves none of them.
//
// The REAL ScheduleTrigger and the REAL AutomationEngine, over what one server
// leaves to the next: the `sys_job` row (a double of DbJobAdapter's arming),
// the dispatch ledger and the run history.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AutomationEngine, InMemoryFlowDispatchStore, InMemorySuspendedRunStore } from '@objectstack/service-automation';
import type { JobHandler, JobSchedule } from '@objectstack/spec/contracts';
import { ScheduleTrigger, type JobServiceSurface } from './schedule-trigger.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

const FLOW = 'ten_minute_sync';
const JOB = `flow-schedule:${FLOW}`;
const TEN_MINUTES = 600_000;

const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0));
};

/** The clock every server and the ledger read. */
const at = (time: string) => vi.setSystemTime(new Date(`2026-10-22T${time}Z`));

/** One database, and the servers started on it. */
function deployment() {
    let row: { active: boolean; schedule: JobSchedule; lastAliveAt: string; countsFrom: string } | null = null;
    const history = new InMemorySuspendedRunStore();
    const ledger = new InMemoryFlowDispatchStore();
    const logger: any = { info() {}, debug() {}, error() {}, warn() {} };
    logger.child = () => logger;
    let ran = 0;
    /** What the flow's one step waits for. */
    const step: { wait: () => Promise<void> } = { wait: async () => {} };

    const start = async () => {
        let handler: JobHandler | undefined;
        const jobs: JobServiceSurface = {
            async schedule(_name, schedule, run) {
                handler = run;
                const now = new Date().toISOString();
                row = { active: true, schedule, lastAliveAt: now, countsFrom: row?.countsFrom ?? now };
            },
            async cancel() {
                handler = undefined;
                if (row) row.active = false;
            },
            readArming: async () => (row ? { ...row } : null),
        };
        const engine = new AutomationEngine(logger, history);
        engine.setFlowDispatchStore(ledger);
        engine.registerNodeExecutor({
            type: 'create_record',
            async execute() {
                ran++;
                await step.wait();
                return { success: true, output: {} };
            },
        } as never);
        engine.registerFlow(FLOW, {
            name: FLOW,
            label: FLOW,
            type: 'schedule',
            runAs: 'system',
            nodes: [
                { id: 'start', type: 'start', label: 'Start', config: { schedule: { type: 'interval', intervalMs: TEN_MINUTES } } },
                { id: 'mk', type: 'create_record', label: 'Create', config: { objectName: 'thing', fields: { a: 1 } } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [
                { id: 'e1', source: 'start', target: 'mk' },
                { id: 'e2', source: 'mk', target: 'end' },
            ],
        } as never);
        engine.registerTrigger(new ScheduleTrigger(() => jobs, logger, () => engine));
        await flush();
        expect(row?.active, 'the flow did not bind').toBe(true);
        return {
            /** The job runs, by its timer or by hand, and the job's row records the settled run. */
            async fire() {
                await handler!({ jobId: JOB });
                row!.lastAliveAt = new Date().toISOString();
            },
            missed: async () =>
                (await engine.listRuns(FLOW, { status: 'missed' })).map((r) => r.startedAt).sort(),
        };
    };
    return { start, step, ran: () => ran };
}

withScheduledWorkOn('single');

describe('[#47412] an interval flow across a restart', () => {
    beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'] }));
    afterEach(() => void vi.useRealTimers());

    it('started 10:07, restarted 10:12: the first run was due 10:17, so none was missed', async () => {
        const d = deployment();
        at('10:07:00');
        await d.start();

        at('10:12:00'); // the 10:10 mark passed, and no run was due at it
        expect(await (await d.start()).missed()).toEqual([]);
    });

    it('last run 10:17, restarted 10:21: the next was due 10:27, so none was missed', async () => {
        const d = deployment();
        at('10:07:00');
        const a = await d.start();
        at('10:17:00');
        await a.fire();

        at('10:21:00');
        expect(await (await d.start()).missed()).toEqual([]);
        expect(d.ran()).toBe(1);
    });

    it('last run 10:17, down until 10:40: the runs owed at 10:27 and 10:37 are recorded, and not run', async () => {
        const d = deployment();
        at('10:07:00');
        const a = await d.start();
        at('10:17:00');
        await a.fire();

        at('10:40:00');
        const b = await d.start();
        const owed = ['2026-10-22T10:27:00.000Z', '2026-10-22T10:37:00.000Z'];
        expect(await b.missed()).toEqual(owed);
        expect(d.ran()).toBe(1);

        // A third start counts from the second, not over the same gap again.
        at('10:45:00');
        expect(await (await d.start()).missed()).toEqual(owed);
    });

    it('two servers: a run the other one took in the gap is not recorded', async () => {
        const d = deployment();
        at('10:03:00');
        await d.start();
        at('10:05:00');
        const b = await d.start();
        // B's 10:13 run is still going when A comes back: the row still says 10:05.
        let finish = () => {};
        d.step.wait = () => new Promise<void>((r) => { finish = r; });
        at('10:13:00');
        const running = b.fire();
        await flush();

        at('10:14:00');
        expect(await (await d.start()).missed()).toEqual([]);
        finish();
        await running;
    });

    it('stopped in the middle of a run: its claim says that it ran', async () => {
        const d = deployment();
        at('10:09:00');
        const a = await d.start();
        // The 10:19 run took two minutes, so the row says 10:21.
        let finish = () => {};
        d.step.wait = () => new Promise<void>((r) => { finish = r; });
        at('10:19:00');
        const first = a.fire();
        await flush();
        at('10:21:00');
        finish();
        await first;
        // The 10:29 run claimed its window, and the server stopped inside it.
        at('10:29:00');
        void a.fire();
        await flush();

        at('10:33:00');
        expect(await (await d.start()).missed()).toEqual([]);

        expect(d.ran()).toBe(2);
    });

    it('…and what was owed after that run is recorded', async () => {
        const d = deployment();
        at('10:19:00');
        const a = await d.start();
        d.step.wait = () => new Promise<void>(() => {});
        at('10:29:00');
        void a.fire();
        await flush();

        at('10:42:00');
        expect(await (await d.start()).missed()).toEqual(['2026-10-22T10:39:00.000Z']);
    });

    it('a run started by hand at 10:12 and a stop: 10:22 was never a due time, 10:27 is', async () => {
        const d = deployment();
        at('10:07:00');
        const a = await d.start();
        at('10:12:00');
        await a.fire(); // by hand; it takes the window the 10:17 run would have had

        at('10:23:00');
        expect(await (await d.start()).missed()).toEqual([]);
        at('10:28:00');
        expect(await (await d.start()).missed()).toEqual(['2026-10-22T10:27:00.000Z']);
    });
});
