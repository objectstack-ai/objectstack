// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// A record whose run failed in a time-relative sweep: what the next sweep, a
// `replay()` and a restart do with it. The real engine, the real trigger and the
// real dispatch ledger over a table double. The job service is the slice the
// trigger sees; with the real `DbJobAdapter`, ObjectQL and SQLite the main case
// is `packages/qa/dogfood/test/failed-sweep-record-45602.dogfood.test.ts`.

import { describe, it, expect } from 'vitest';
import { assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import type { JobHandler, JobRunOutcome } from '@objectstack/spec/contracts';
import { AutomationEngine, ObjectStoreFlowDispatchStore, type FlowDispatchStore } from '@objectstack/service-automation';
import type { JobServiceSurface, ReplayGuard } from './schedule-trigger.js';
import { TimeRelativeTrigger, type FlowDispatchClaimSurface, type TimeRelativeDataEngine } from './time-relative-trigger.js';
import { withScheduledWorkOn } from './deployment-switch.test-support.js';

withScheduledWorkOn('single');

const JOB = 'flow-time-relative:renewals';
const PACKAGE = 'com.acme.crm';
const TODAY = new Date('2026-09-07T08:00:00Z');
const TOMORROW = new Date('2026-09-08T08:00:00Z');

const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0)); };

/** What outlives a process: the ledger's table. the operators the ledger uses on `find`, `limit` honoured, statements counted. */
function database() {
    const tables: Record<string, any[]> = { sys_flow_dispatch: [] };
    const statements: string[] = [];
    /** What the ledger refuses while it is set. */
    const refuses = { bulkRead: false, update: false };
    const matches = (value: unknown, wanted: any) =>
        wanted === null || typeof wanted !== 'object' ? value === wanted
            : '$in' in wanted ? wanted.$in.includes(value)
                : '$startsWith' in wanted ? String(value).startsWith(wanted.$startsWith)
                    : '$gt' in wanted && value != null && (value as string) > wanted.$gt;
    const holds = (row: Record<string, unknown>, where: Record<string, any>): boolean => Object.entries(where).every(([k, v]) => {
        if (k === '$or') return v.some((branch: Record<string, any>) => holds(row, branch));
        if (k.startsWith('$')) throw new Error(`this double does not implement ${k}`);
        return matches(row[k], v);
    });
    return {
        tables,
        statements,
        refuses,
        async find(table: string, opts: any = {}) {
            statements.push(`read ${table}`);
            if (refuses.bulkRead && typeof opts.where?.id === 'object') throw new Error('read refused');
            const rows = tables[table].filter((r) => holds(r, opts.where ?? {}));
            return (typeof opts.limit === 'number' ? rows.slice(0, opts.limit) : rows).map((r) => ({ ...r }));
        },
        async insert(table: string, data: any) {
            statements.push(`write ${table}`);
            if (tables[table].some((r) => r.id === data.id)) throw new Error(`UNIQUE constraint failed: ${table}.id`);
            tables[table].push({ ...data });
            return { id: data.id };
        },
        async update(table: string, data: any, options?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, options);
            if (refuses.update) throw new Error('write refused');
            statements.push(`write ${table}`);
            const row = tables[table].find((r) => r.id === data.id);
            if (!row) throw new Error(`row ${data.id} not in ${table}`);
            return Object.assign(row, data);
        },
    };
}

/**
 * The job service as the trigger sees it, with no timer: every run is started
 * by hand and recorded with the status and the text `DbJobAdapter` gives it.
 */
function jobService(runs: Array<{ trigger: string; status: string; error?: string }>) {
    let handler: JobHandler | undefined;
    let guard: ReplayGuard | null = null;
    const service: JobServiceSurface = {
        async schedule(_name, _schedule, given) { handler = given; },
        async cancel() {},
        setReplayGuard(_name, given) { guard = given; },
    };
    const run = async (trigger: 'schedule' | 'manual', as: string = trigger) => {
        const record = await handler!({ jobId: JOB, trigger }).then(
            (outcome: void | JobRunOutcome) => (outcome?.outcome === 'degraded' ? { status: 'degraded', error: outcome.reason } : { status: 'success' }),
            (err: Error) => ({ status: 'failed', error: err.message }),
        );
        runs.push({ trigger: as, ...record });
    };
    return {
        service,
        run,
        async replay(force: boolean, beforeRun?: () => Promise<void>) {
            const verdict = await guard!({ force });
            if (!verdict.allow) throw new Error(`refused: ${verdict.window}`);
            await beforeRun?.();
            await run('manual', 'replay');
        },
    };
}

type Window = { withinDays: number } | { offsetDays: number[] };

function deployment(options: { window?: Window; packaged?: boolean } = {}) {
    const db = database();
    const clock = { now: TODAY };
    /** The records the date window holds, and the ones whose run fails. */
    const records = { matching: ['a', 'b', 'c'], failing: new Set<string>(['b']) };
    const ran: string[] = [];
    const runs: Array<{ trigger: string; status: string; error?: string }> = [];
    /** Set to hold a run open: the step waits for it. */
    const held: { run?: Promise<void> } = {};

    /** One process over the shared database. */
    const boot = async (surfaceOf: (engine: AutomationEngine) => FlowDispatchClaimSurface | null = (engine) => engine) => {
        const logger: any = { info() {}, debug() {}, warn() {}, error() {} };
        logger.child = () => logger;
        const engine = new AutomationEngine(logger);
        engine.setFlowDispatchStore(new ObjectStoreFlowDispatchStore(db));
        if (options.packaged) engine.flowDispatchHolder = () => ({ packageId: PACKAGE, claimBare: true });
        engine.registerNodeExecutor({
            type: 'work',
            descriptor: { type: 'work', version: '1.0.0', name: 'Work', supportsPause: true, resumeAuthority: 'any' },
            async execute(_node: unknown, _variables: unknown, ctx: { record: { id: string; pause?: boolean } }) {
                ran.push(ctx.record.id);
                await held.run;
                if (records.failing.has(ctx.record.id)) return { success: false, error: 'mail server down' };
                return ctx.record.id.startsWith('pause') ? { success: true, suspend: true, correlation: 'held' } : { success: true };
            },
        } as never);
        engine.registerFlow('renewals', {
            name: 'renewals', label: 'Renewals', type: 'schedule', runAs: 'system',
            nodes: [
                {
                    id: 'start', type: 'start', label: 'Start',
                    config: { organization: 'org_2mtx1w9d0k4bqf7v', timeRelative: { object: 'contract', dateField: 'end_date', ...(options.window ?? { withinDays: 30 }) } },
                },
                { id: 'work', type: 'work', label: 'Work' },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'work' }, { id: 'e2', source: 'work', target: 'end' }],
        } as never);
        const jobs = jobService(runs);
        const data: TimeRelativeDataEngine = {
            find: async () => records.matching.map((id) => ({ id })),
            getObject: () => ({ name: 'contract' }),
        };
        engine.registerTrigger(new TimeRelativeTrigger(() => jobs.service, () => data, logger, () => clock.now, () => surfaceOf(engine)));
        await flush();
        return {
            engine,
            sweep: () => jobs.run('schedule'),
            trigger: () => jobs.run('manual'),
            replay: (force = false, beforeRun?: () => Promise<void>) => jobs.replay(force, beforeRun),
        };
    };

    return {
        db, clock, records, ran, held, boot,
        lastRun: () => runs[runs.length - 1]!,
        outcomes: () => Object.fromEntries(db.tables.sys_flow_dispatch.map((r) => [r.id, r.outcome ?? null])),
        /** What this call ran, and nothing before it. */
        async ranBy(call: () => Promise<unknown>) {
            const before = ran.length;
            await call();
            return ran.slice(before);
        },
    };
}

describe.each<[string, Window, string]>([
    ['withinDays', { withinDays: 30 }, '2026-09-07:within30'],
    ['offsetDays', { offsetDays: [30] }, '2026-10-07:offset30'],
])('a sweep with %s of which one record failed', (_label, window, scope) => {
    it('the next sweep runs nothing and is no clean success; a replay runs that record alone; a second one runs none', async () => {
        const d = deployment({ window });
        const p = await d.boot();

        expect(await d.ranBy(p.sweep)).toEqual(['a', 'b', 'c']);
        expect(d.lastRun()).toMatchObject({ status: 'failed', error: expect.stringContaining('1 of 3 records failed') });
        expect(d.outcomes()).toEqual({
            [`time-relative:renewals:${scope}:a`]: 'succeeded',
            [`time-relative:renewals:${scope}:b`]: 'failed',
            [`time-relative:renewals:${scope}:c`]: 'succeeded',
        });
        d.records.failing.clear();

        expect(await d.ranBy(p.sweep), 'a timer never repeats a failed record').toEqual([]);
        expect(d.lastRun()).toMatchObject({ trigger: 'schedule', status: 'degraded', error: expect.stringContaining("'b'") });

        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
        expect(d.lastRun()).toMatchObject({ trigger: 'replay', status: 'success' });

        expect(await d.ranBy(() => p.replay())).toEqual([]);
        expect(d.lastRun(), 'and says that it ran nothing').toMatchObject({ trigger: 'replay', status: 'degraded' });
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(d.lastRun(), 'nothing is left behind').toMatchObject({ trigger: 'schedule', status: 'success' });
    });
});

describe('who repeats a failed record', () => {
    it('a trigger() does not, and does not turn the job green', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        expect(await d.ranBy(p.trigger)).toEqual([]);
        expect(d.lastRun()).toMatchObject({ trigger: 'manual', status: 'degraded' });
    });

    it('a sweep that starts between the replay\'s announcement and its run does not', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        expect(await d.ranBy(() => p.replay(false, async () => {
            expect(await d.ranBy(p.sweep), 'the sweep in between').toEqual([]);
        }))).toEqual(['b']);
    });

    it('a record that fails again stays failed, and the next replay runs it once more', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
        expect(d.lastRun()).toMatchObject({ trigger: 'replay', status: 'failed', error: expect.stringContaining('1 of 1 records failed') });
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
    });

    it('a replay leaves out a failed record that is not in the window any more, and runs one that is new in it', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        d.records.matching = ['a', 'c', 'new'];
        expect(await d.ranBy(() => p.replay())).toEqual(['new']);
        expect(d.lastRun()).toMatchObject({ status: 'success' });
    });

    it('a new day is a new window: with withinDays the record runs again by itself', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.clock.now = TOMORROW;
        expect(await d.ranBy(p.sweep)).toEqual(['a', 'b', 'c']);
    });

    it('a sweep with a new failure names the record left behind as well', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.records.matching.push('d');
        d.records.failing.add('d');
        expect(await d.ranBy(p.sweep)).toEqual(['d']);
        const { status, error } = d.lastRun();
        expect(status).toBe('failed');
        expect(error).toContain("record 'd'");
        expect(error).toContain("'b'");
    });
});

describe('a record that succeeded is never run twice', () => {
    it('not by a sweep, a replay, a forced replay or a trigger(), also after a restart', async () => {
        const d = deployment();
        d.records.failing.clear();
        await (await d.boot()).sweep();
        for (let restart = 0; restart < 2; restart++) {
            const p = await d.boot();
            expect(await d.ranBy(async () => {
                await p.sweep();
                await p.replay();
                await p.replay(true);
                await p.trigger();
            })).toEqual([]);
        }
    });

    it('a restart keeps the failed record for the replay', async () => {
        const d = deployment();
        await (await d.boot()).sweep();
        d.records.failing.clear();
        const p = await d.boot();
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
    });

    it('a run that pauses is not started a second time', async () => {
        const d = deployment();
        d.records.matching = ['pause1'];
        const p = await d.boot();
        await p.sweep();
        expect(Object.values(d.outcomes())).toEqual(['waiting']);
        expect(await d.ranBy(() => p.replay(true))).toEqual([]);
    });

    it('a replay beside a sweep that is still running skips the record in flight', async () => {
        const d = deployment();
        d.records.matching = ['a'];
        const p = await d.boot();
        let release!: () => void;
        d.held.run = new Promise<void>((r) => { release = r; });
        const sweep = p.sweep();
        await flush();
        expect(d.ran).toEqual(['a']);
        await p.replay(true);
        expect(d.lastRun(), 'and does not call it done').toMatchObject({ trigger: 'replay', status: 'degraded', error: expect.stringContaining('may still be running') });
        release();
        await sweep;
        expect(d.ran).toEqual(['a']);
        expect(Object.values(d.outcomes())).toEqual(['succeeded']);
    });

    it('two processes that replay one after the other: the second reads the repair of the first before it runs', async () => {
        const d = deployment();
        d.records.failing = new Set(['a', 'b']);
        const [one, two] = [await d.boot(), await d.boot()];
        await one.sweep();
        d.records.failing.clear();
        // `two` has read both claims as failed and is running `a`; `one` repairs `b` meanwhile.
        let release!: () => void;
        d.held.run = new Promise<void>((r) => { release = r; });
        const replay = two.replay();
        await flush();
        expect(d.ran[d.ran.length - 1]).toBe('a');
        d.held.run = undefined;
        d.records.matching = ['b'];
        await one.replay();
        release();
        await replay;
        expect(d.ran.filter((id) => id === 'b')).toHaveLength(2); // the failed run and the repair
    });
});

describe('a claim with no outcome', () => {
    /** An older release: it claims and never settles. */
    const older = (engine: AutomationEngine): FlowDispatchClaimSurface => ({ claim: (key) => engine.claim(key) });

    it('every claim of an older release has none: a plain replay runs nothing twice and says so', async () => {
        const d = deployment({ packaged: true });
        d.records.failing.clear();
        await (await d.boot(older)).sweep();
        expect(Object.values(d.outcomes())).toEqual([null, null, null]);

        const p = await d.boot();
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(await d.ranBy(() => p.replay())).toEqual([]);
        expect(d.lastRun()).toMatchObject({ trigger: 'replay', status: 'degraded', error: expect.stringContaining("'a', 'b', 'c'") });
    });

    it('a process that stopped in a run: a sweep goes on with the others, and only a forced replay repeats the record', async () => {
        const d = deployment({ packaged: true });
        d.records.failing.clear();
        const p = await d.boot();
        await p.engine.claim('time-relative:renewals:2026-09-07:within30:a');
        await p.engine.claim(`time-relative:${PACKAGE}:renewals:2026-09-07:within30:a`);

        expect(await d.ranBy(p.sweep)).toEqual(['b', 'c']);
        expect(d.lastRun()).toMatchObject({ status: 'degraded', error: expect.stringContaining("'a'") });
        expect(await d.ranBy(() => p.replay())).toEqual([]);
        expect(await d.ranBy(() => p.replay(true))).toEqual(['a']);
        expect(new Set(Object.values(d.outcomes()))).toEqual(new Set(['succeeded']));
        expect(await d.ranBy(() => p.replay(true)), 'delivered now').toEqual([]);
    });

    it('a run still going on another server has none: it is left alone, and the note does not call it done', async () => {
        const d = deployment({ packaged: true });
        d.records.matching = ['a'];
        d.records.failing.clear();
        const [one, two] = [await d.boot(), await d.boot()];
        let release!: () => void;
        d.held.run = new Promise<void>((r) => { release = r; });
        const sweep = one.sweep();
        await flush();
        expect(await d.ranBy(two.sweep)).toEqual([]);
        expect(await d.ranBy(() => two.replay())).toEqual([]);
        expect(d.lastRun().error).toContain('It may still be running, or have been done');
        expect(d.lastRun().error).toContain('While no sweep of this job is running');
        release();
        await sweep;
        expect(await d.ranBy(() => two.replay(true))).toEqual([]);
    });
});

describe('a ledger that fails', () => {
    it('outcomes that cannot be read: a replay repeats nothing, says why and does not advise force', async () => {
        const d = deployment({ packaged: true });
        d.records.failing.clear();
        const p = await d.boot();
        await p.sweep();
        d.db.refuses.bulkRead = true;
        for (const force of [false, true]) {
            expect(await d.ranBy(() => p.replay(force))).toEqual([]);
            const { status, error } = d.lastRun();
            expect(status).toBe('degraded');
            expect(error).toContain('could not be read');
            expect(error).not.toContain('force');
        }
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(d.lastRun(), 'a sweep has nothing to say about it, as before').toMatchObject({ status: 'success' });
    });

    it('a repair whose result cannot be written is no clean success: the job run names the record a replay would run again', async () => {
        const d = deployment({ packaged: true });
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        d.db.refuses.update = true;
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
        const { status, error } = d.lastRun();
        expect(status).toBe('degraded');
        expect(error).toContain("could not be put on record: 'b'. A further replay runs it again: a plain one if it had failed before");

        d.db.refuses.update = false;
        expect(await d.ranBy(() => p.replay()), 'the limit the note names').toEqual(['b']);
        expect(d.lastRun()).toMatchObject({ status: 'success' });
    });

    it('a first sweep whose results cannot be written is no clean success either', async () => {
        const d = deployment();
        d.records.failing.clear();
        const p = await d.boot();
        d.db.refuses.update = true;
        expect(await d.ranBy(p.sweep)).toEqual(['a', 'b', 'c']);
        expect(d.lastRun()).toMatchObject({ status: 'degraded', error: expect.stringContaining("'a', 'b', 'c'") });
        d.db.refuses.update = false;
        expect(await d.ranBy(() => p.replay()), 'they have no result: only force runs them, as the note says').toEqual([]);
        expect(await d.ranBy(() => p.replay(true))).toEqual(['a', 'b', 'c']);
    });

    it('a repair whose result can be neither written nor read back is still named', async () => {
        const d = deployment();
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        let release!: () => void;
        d.held.run = new Promise<void>((r) => { release = r; });
        const replay = p.replay();
        await flush();
        d.db.refuses.update = true;
        d.db.refuses.bulkRead = true;
        release();
        await replay;
        expect(d.lastRun()).toMatchObject({ status: 'degraded', error: expect.stringContaining("could not be checked that the result is on record: 'b'") });
    });

    it('claims that cannot be read all through a sweep say nothing about what it ran', async () => {
        const d = deployment({ packaged: true });
        d.records.failing.clear();
        const p = await d.boot();
        d.db.refuses.bulkRead = true;
        expect(await d.ranBy(p.sweep)).toEqual(['a', 'b', 'c']);
        expect(d.lastRun()).toEqual({ trigger: 'schedule', status: 'success' });
    });

    it.each<[string, Partial<FlowDispatchStore>]>([
        ['read', { settle: async () => {} }],
        ['settle', { read: async (key) => ({ key, claimedAt: TODAY.toISOString(), outcome: null, settledAt: null }) }],
    ])('a ledger that has no `%s`: every sweep is what it was before outcomes, and a replay repeats nothing', async (_missing, half) => {
        const d = deployment();
        d.records.failing.clear();
        const p = await d.boot();
        const claimed = new Set<string>();
        p.engine.setFlowDispatchStore({ claim: async (key) => !claimed.has(key) && !!claimed.add(key), ...half });
        expect(await d.ranBy(p.sweep)).toEqual(['a', 'b', 'c']);
        expect(d.lastRun()).toEqual({ trigger: 'schedule', status: 'success' });
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(d.lastRun()).toEqual({ trigger: 'schedule', status: 'success' });
        expect(await d.ranBy(() => p.replay(true))).toEqual([]);
        expect(d.lastRun()).toMatchObject({ status: 'degraded', error: expect.stringContaining('whether the ledger of these claims can be read') });
    });

    it('an automation service that keeps no outcomes: a replay is a plain sweep, as before', async () => {
        const d = deployment();
        const p = await d.boot((engine) => ({ claim: (key) => engine.claim(key) }));
        await p.sweep();
        d.records.failing.clear();
        expect(await d.ranBy(() => p.replay(true))).toEqual([]);
        expect(d.lastRun()).toMatchObject({ trigger: 'replay', status: 'success' });
    });
});

describe('the two keys of a packaged flow', () => {
    it('both are settled, so a server that knows only one of them reads the same outcome', async () => {
        const d = deployment({ packaged: true });
        const p = await d.boot();
        await p.sweep();
        const of = (record: string) => Object.entries(d.outcomes()).filter(([key]) => key.endsWith(`:${record}`)).map(([, outcome]) => outcome);
        expect([of('a'), of('b')]).toEqual([['succeeded', 'succeeded'], ['failed', 'failed']]);
        d.records.failing.clear();
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
        expect(of('b')).toEqual(['succeeded', 'succeeded']);
    });

    it('delivered under one of them is delivered', async () => {
        const d = deployment({ packaged: true });
        const p = await d.boot();
        await p.sweep();
        d.records.failing.clear();
        await p.engine.settleDispatch('time-relative:renewals:2026-09-07:within30:b', 'succeeded');
        expect(await d.ranBy(() => p.replay(true))).toEqual([]);
    });
});

describe('without an automation service that claims', () => {
    it('the in-process claims follow the same rule', async () => {
        const d = deployment();
        const p = await d.boot(() => null);
        await p.sweep();
        d.records.failing.clear();
        expect(await d.ranBy(p.sweep)).toEqual([]);
        expect(d.lastRun()).toMatchObject({ status: 'degraded' });
        expect(await d.ranBy(() => p.replay())).toEqual(['b']);
        expect(await d.ranBy(() => p.replay())).toEqual([]);
    });
});

describe('a sweep of many records', () => {
    it('reads the claims in one query', async () => {
        const d = deployment();
        d.records.matching = Array.from({ length: 150 }, (_, i) => `r${i}`);
        d.records.failing = new Set(['r3']);
        const p = await d.boot();
        const ledgerReads = async (call: () => Promise<unknown>) => {
            d.db.statements.length = 0;
            await call();
            return d.db.statements.filter((s) => s === 'read sys_flow_dispatch').length;
        };
        await p.sweep();
        // And one for the runs that failed after a pause.
        expect(await ledgerReads(p.sweep)).toBe(1 + 1);
        expect(d.lastRun().error).toContain("'r3'");
        expect(Object.entries(d.outcomes()).filter(([, outcome]) => outcome === 'failed').map(([key]) => key))
            .toEqual(['time-relative:renewals:2026-09-07:within30:r3']);
        d.records.failing.clear();
        // The sweep's one read, the read before the run, the settle's own, and
        // the one that checks what was put on record.
        expect(await ledgerReads(() => p.replay())).toBe(4 + 1);
    });

    it('names the first five records it left behind and counts the rest', async () => {
        const d = deployment();
        d.records.matching = Array.from({ length: 7 }, (_, i) => `r${i}`);
        d.records.failing = new Set(d.records.matching);
        const p = await d.boot();
        await p.sweep();
        await p.sweep();
        expect(d.lastRun().error).toContain('7 records failed');
        expect(d.lastRun().error).toContain("'r4' and 2 more");
        expect(d.lastRun().error).not.toContain("'r5'");
    });
});
