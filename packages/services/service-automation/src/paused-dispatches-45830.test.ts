// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// The dispatch claim of a run that pauses, on SQLite: it says `waiting` until
// the run ends, and the engine settles it wherever that is. What the triggers
// make of it is pinned in `packages/triggers/trigger-schedule`.

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';

import { registerSubflowNode } from './builtin/subflow-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine, type FlowDispatchStore } from './engine.js';
import type { FlowTriggerDispatch, FlowTriggerRunFailure, FlowTriggerRunPause } from './engine-extension-contracts.js';
import { ObjectStoreFlowDispatchStore } from './flow-dispatch-store.js';
import { pausedRunChange, releasedClaim } from './paused-dispatches.js';
import { ObjectStoreSuspendedRunStore } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';
import { SysFlowDispatch } from './sys-flow-dispatch.object.js';

const SYSTEM = { context: { isSystem: true } };
const OWN = (key: string) => key.startsWith('schedule:chase:');
const PREFIX = ['schedule:chase:'];
const KEY = 'schedule:chase:2026-09-07T08:00:00.000Z';
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((r) => setTimeout(r, 1)); };

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { vi.restoreAllMocks(); for (const clean of cleanups.splice(0).reverse()) await clean(); });

type Launch = (key?: string) => Promise<void | FlowTriggerRunFailure | FlowTriggerRunPause>;

/** An engine whose flow `chase` holds twice, then calls a flow that holds too, and a trigger that launches it by hand. */
function engineOver(runs?: ObjectStoreSuspendedRunStore, ledger?: FlowDispatchStore) {
    const warn = vi.fn();
    const logger = { info() {}, warn, error() {}, debug() {}, child: () => logger } as never;
    const engine = new AutomationEngine(logger, runs);
    if (ledger) engine.setFlowDispatchStore(ledger);
    const step = { fails: false };
    engine.registerNodeExecutor({
        type: 'hold',
        descriptor: { type: 'hold', version: '1.0.0', name: 'Hold', supportsPause: true, resumeAuthority: 'any' } as never,
        async execute() { return { success: true, suspend: true, correlation: 'held' }; },
    });
    engine.registerNodeExecutor({
        type: 'work',
        async execute() { return step.fails ? { success: false, error: 'down' } : { success: true }; },
    });
    registerSubflowNode(engine, { logger, getService() { throw new Error('none'); } } as never);
    const node = (id: string, type: string, config?: object) => ({ id, type, label: id, ...(config ? { config } : {}) });
    const flow = (name: string, type: string, nodes: Array<{ id: string }>) => ({
        name, label: name, type, runAs: 'system', nodes,
        edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i]!.id, target: n.id })),
    });
    engine.registerFlow('called', flow('called', 'autolaunched', [
        node('start', 'start'), node('inner', 'hold'), node('innerWork', 'work'), node('end', 'end'),
    ]) as never);
    engine.registerFlow('chase', flow('chase', 'schedule', [
        node('start', 'start', { schedule: { type: 'cron', expression: '0 8 * * *' } }),
        node('first', 'hold'), node('work', 'work'), node('second', 'hold'), node('call', 'subflow', { flowName: 'called' }), node('end', 'end'),
    ]) as never);
    let launch!: (ctx: never, dispatch?: FlowTriggerDispatch) => ReturnType<Launch>;
    engine.registerTrigger({
        type: 'schedule',
        start(binding, callback) { if (binding.flowName === 'chase') launch = callback as never; },
        stop() {},
    });
    /** As a time trigger does it: claim, then launch. */
    const dispatch: Launch = async (key = KEY) => {
        expect(await engine.claim(key)).toBe(true);
        return launch({ event: 'schedule', startedBySystem: true } as never, { claimKeys: [key] });
    };
    return { engine, step, warn, dispatch, outcome: async (key = KEY) => (await engine.readDispatch(key))?.outcome };
}

async function database() {
    const dir = mkdtempSync(join(tmpdir(), 'paused-dispatches-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
    await driver.connect();
    cleanups.push(() => driver.disconnect());
    const ql = new ObjectQL();
    ql.registerDriver(driver, true);
    for (const object of [SysAutomationRun, SysFlowDispatch]) {
        ql.registry.registerObject(object as never, '@objectstack/service-automation', '@objectstack/service-automation');
    }
    await installDefaultOrganization(ql);
    await ql.syncSchemas();
    const logger = { info() {}, warn() {}, error() {}, debug() {}, child: () => logger } as never;
    const ledger = new ObjectStoreFlowDispatchStore(ql as never);
    return {
        ql, ledger, driver,
        /** A server over this database. */
        server: (over: FlowDispatchStore = ledger) => engineOver(new ObjectStoreSuspendedRunStore(ql as never, logger), over),
        row: async (key = KEY) => (await ql.find('sys_flow_dispatch', { where: { id: key }, ...SYSTEM }) as Array<Record<string, unknown>>)[0],
    };
}

const runIdOf = (answer: unknown) => (answer as FlowTriggerRunPause).runId;

describe('the claim of a run that pauses', () => {
    it('waits through every pause of the run and of the flow it calls, and is delivered at its end', async () => {
        const { server, row } = await database();
        const first = server();
        const answer = await first.dispatch();
        expect(answer).toMatchObject({ outcome: 'waiting', runId: expect.any(String) });
        const runId = runIdOf(answer);
        expect(await row()).toMatchObject({ outcome: 'waiting', paused_run_id: runId });

        // Another server takes each step.
        expect(await server().engine.resume(runId)).toMatchObject({ status: 'paused' });
        await flush();
        expect(await first.outcome()).toBe('waiting');
        expect(await server().engine.resume(runId)).toMatchObject({ status: 'paused' });
        const last = server();
        const called = (await last.engine.listSuspendedRunsDurable()).find((run) => run.flowName === 'called')!;
        expect(called.runId).not.toBe(runId);
        expect(await last.engine.resume(called.runId)).toMatchObject({ success: true });
        await flush();
        expect(await row()).toMatchObject({ outcome: 'succeeded', paused_run_id: null });
        expect(await first.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([]);
    });

    it('fails with the run, and the failure is handed out once, to its own flow', async () => {
        const { server, row } = await database();
        const runId = runIdOf(await server().dispatch());
        const other = server();
        other.step.fails = true;
        await other.engine.resume(runId);
        await flush();
        expect(await row()).toMatchObject({ outcome: 'failed', paused_run_id: runId });

        const third = server();
        expect(await third.engine.takePausedRunFailures(() => false, PREFIX)).toEqual([]);
        expect(await third.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([{ key: KEY, runId }]);
        expect(await third.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([]);
        expect(await row(), 'and a replay still finds it failed').toMatchObject({ outcome: 'failed', paused_run_id: null });
    });

    it('waits again once the failed run was restored, and then follows it', async () => {
        const { server } = await database();
        const s = server();
        const runId = runIdOf(await s.dispatch());
        s.step.fails = true;
        await s.engine.resume(runId);
        await flush();
        expect(await s.outcome()).toBe('failed');
        await s.engine.restoreConsumedSuspension(runId);
        await flush();
        expect(await s.outcome()).toBe('waiting');
        expect(await s.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([]);
        await s.engine.cancelRun(runId);
        await flush();
        expect(await s.outcome()).toBe('succeeded');
    });

    it('a run answered before its trigger hears of the pause ends as it ended', async () => {
        const { server } = await database();
        const s = server();
        const paused = new Promise<string>((resolve) => {
            const parking = s.engine['dispatch'].paused.parking.bind(s.engine['dispatch'].paused);
            vi.spyOn(s.engine['dispatch'].paused, 'parking').mockImplementation(async (run) => { resolve(run.runId); return parking(run); });
        });
        const launched = s.dispatch();
        const runId = await paused;
        expect(await launched).toEqual({ outcome: 'waiting', runId });
        await s.engine.cancelRun(runId);
        await flush();
        expect(await s.outcome()).toBe('succeeded');
    });

    it('still names a failure after the ledger\'s 30 days took the row away', async () => {
        const { server, ql, row } = await database();
        const s = server();
        const runId = runIdOf(await s.dispatch());
        await ql.delete('sys_flow_dispatch', { where: { id: KEY }, ...SYSTEM } as never);
        expect(await row()).toBeUndefined();
        s.step.fails = true;
        await s.engine.resume(runId);
        await flush();
        expect(await s.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([{ key: KEY, runId }]);
    });
});

describe('a claim whose run ended without a word to it', () => {
    /** The run fails on a server that cannot write the claim: an older one, or one that lost the ledger. */
    async function unsettled() {
        const db = await database();
        const runId = runIdOf(await db.server().dispatch());
        const silent = db.server(Object.assign(Object.create(db.ledger), { settlePausedRun: async () => { throw new Error('ledger down'); } }));
        silent.step.fails = true;
        await silent.engine.resume(runId);
        await flush();
        expect(await db.row()).toMatchObject({ outcome: 'waiting', paused_run_id: runId });
        return { ...db, runId };
    }

    it('is settled where it is read', async () => {
        const { server, row, runId } = await unsettled();
        expect(await server().outcome()).toBe('failed');
        expect(await row()).toMatchObject({ outcome: 'failed', paused_run_id: runId });
    });

    it('is settled, and its failure named, by the next job run of its flow though nobody reads it', async () => {
        const { server, runId } = await unsettled();
        expect(await server().engine.takePausedRunFailures(OWN, PREFIX)).toEqual([{ key: KEY, runId }]);
    });

    /** The clock this process reads, moved on by `ms`. */
    const later = (ms: number) => { const now = Date.now() + ms; vi.spyOn(Date, 'now').mockImplementation(() => now); };

    it('stops waiting when nothing knew the run twice, a minute apart', async () => {
        const { server, ql, row } = await database();
        const runId = runIdOf(await server().dispatch());
        await ql.delete('sys_automation_run', { where: { id: runId }, ...SYSTEM } as never);
        const s = server();
        later(3_600_000);
        expect(await s.outcome(), 'however old the claim is').toBe('waiting');
        expect(await s.outcome()).toBe('waiting');
        expect(await row()).toMatchObject({ outcome: 'waiting', paused_run_id: runId });
        later(61_000);
        expect(await s.outcome(), 'as after a run that was cut off').toBeNull();
        expect(await row()).toMatchObject({ outcome: null, paused_run_id: null });
    });

    it('goes on waiting while another server, which this one cannot see, takes the run from one pause to the next', async () => {
        const { server, row } = await database();
        const own = server();
        const runId = runIdOf(await own.dispatch());
        const [other, third] = [server(), server()];
        let meanwhile!: () => Promise<void>;
        other.engine.registerNodeExecutor({ type: 'work', async execute() { await meanwhile(); return { success: true }; } });
        later(3_600_000);
        meanwhile = async () => {
            // No pause is stored now. `own` still has its record of the first one; `third` has nothing.
            expect(await own.outcome()).toBe('waiting');
            expect(await third.outcome()).toBe('waiting');
            later(61_000);
            expect(await own.outcome(), 'its own old record is no proof that the run is gone').toBe('waiting');
        };
        expect(await other.engine.resume(runId)).toMatchObject({ status: 'paused' });
        later(61_000);
        expect(await third.outcome(), 'found again').toBe('waiting');
        expect(await row()).toMatchObject({ outcome: 'waiting', paused_run_id: runId });
    });

    it('looks for the pause again when the run was between two at the first look', async () => {
        const { server } = await database();
        const s = server();
        await s.dispatch();
        const held = vi.spyOn(s.engine['suspension'], 'hasSuspendedRun').mockResolvedValueOnce(false);
        vi.spyOn(s.engine['suspension'].readStore()!, 'parkedIds').mockResolvedValueOnce([]);
        later(3_600_000);
        expect(await s.outcome()).toBe('waiting');
        expect(held).toHaveBeenCalledTimes(1);
    });

    it('asks the database for the claims of the flow alone, and for ids of runs, on the index', async () => {
        const { server, ql, driver, ledger } = await database();
        const s = server();
        for (const key of [KEY, 'schedule:chasexmore:2026-09-07T08:00:00.000Z', 'schedule:Chase:2026-09-07T08:00:00.000Z']) await s.dispatch(key);
        const find = vi.spyOn(ql, 'find');
        expect((await ledger.readPausedClaims('waiting', ['schedule:chase:', 'schedule:com.acme:chase:'])).map((c) => c.key)).toEqual([KEY]);
        expect((await ledger.readPausedClaims('waiting', ['schedule:chase_more:'])), '`_` is no wildcard').toEqual([]);
        expect(await ledger.readPausedClaims('waiting')).toHaveLength(3);
        expect(await ledger.readPausedClaims('ended')).toEqual([]);
        find.mockClear();
        expect(await server().outcome()).toBe('waiting');
        expect(find.mock.calls.filter(([object]) => object === 'sys_automation_run').map(([, query]) => query?.fields)).toEqual([['id', 'status']]);
        const plan = await driver.execute(
            "EXPLAIN QUERY PLAN SELECT * FROM sys_flow_dispatch WHERE paused_run_id > '' AND outcome IN ('failed', 'succeeded') ORDER BY paused_run_id LIMIT 500",
        );
        expect(JSON.stringify(plan)).toMatch(/SEARCH .*USING INDEX .*paused_run_id/);
    });

    it('reads every claim of many runs, two to a run, over several pages', async () => {
        const { ql, ledger } = await database();
        const rows = Array.from({ length: 1_201 }, (_, i) => ({
            id: `schedule:${i % 2 ? '' : 'com.acme:'}chase:${i}`, dispatched_at: '2026-09-07T08:00:00.000Z',
            outcome: 'failed', paused_run_id: `run_${String(i >> 1).padStart(4, '0')}`,
        }));
        await ql.insert('sys_flow_dispatch', rows, SYSTEM as never);
        const read = await ledger.readPausedClaims('ended');
        expect(new Set(read.map((claim) => claim.key)).size).toBe(1_201);
        expect(read).toHaveLength(1_201);
    });

    it('reads as it is stored when the runs cannot be read', async () => {
        const { server } = await database();
        const s = server();
        await s.dispatch();
        vi.spyOn(s.engine['suspension'].readStore()!, 'parkedIds').mockRejectedValue(new Error('database down'));
        expect(await s.outcome()).toBe('waiting');
        expect(s.warn.mock.calls.flat().join(' ')).toContain('runs that paused could not be read');
    });
});

describe('without the ledger', () => {
    it('follows the run in the process that has it', async () => {
        const s = engineOver();
        const runId = runIdOf(await s.dispatch());
        expect(await s.outcome()).toBe('waiting');
        s.step.fails = true;
        await s.engine.resume(runId);
        await flush();
        expect(await s.outcome()).toBe('failed');
        expect(await s.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([{ key: KEY, runId }]);
        expect(await s.engine.takePausedRunFailures(OWN, PREFIX)).toEqual([]);
    });

    it('a ledger that cannot say that a run waits hears nothing of it: the pause is delivered, as before', async () => {
        const s = engineOver(undefined, { claim: async () => true, settle: async () => {}, read: async () => null });
        expect(await s.dispatch()).toBeUndefined();
        expect(await s.engine.listSuspendedRunsDurable()).toHaveLength(1);
    });
});

describe('what a claim becomes as its run goes on', () => {
    it.each([
        // claim                                        the run  becomes
        [{ outcome: null, runId: null }, 'waiting', 'r1', { outcome: 'waiting', runId: 'r1' }],
        [{ outcome: 'failed', runId: null }, 'waiting', 'r1', { outcome: 'waiting', runId: 'r1' }],
        [{ outcome: 'failed', runId: 'r0' }, 'waiting', 'r1', { outcome: 'waiting', runId: 'r1' }],
        [{ outcome: 'succeeded', runId: null }, 'waiting', 'r1', { outcome: 'succeeded', runId: 'r1' }],
        [{ outcome: 'waiting', runId: 'r1' }, 'waiting', 'r1', null],
        [{ outcome: 'waiting', runId: 'r1' }, 'failed', 'r1', { outcome: 'failed', runId: 'r1' }],
        [{ outcome: 'waiting', runId: 'r1' }, 'succeeded', 'r1', { outcome: 'succeeded', runId: null }],
        [{ outcome: 'waiting', runId: 'r2' }, 'failed', 'r1', null],
        [{ outcome: 'waiting', runId: 'r2' }, 'succeeded', 'r1', null],
        [{ outcome: 'succeeded', runId: null }, 'failed', 'r1', null],
        [{ outcome: 'succeeded', runId: 'r1' }, 'failed', 'r1', null],
        [{ outcome: null, runId: null }, 'failed', 'r1', { outcome: 'failed', runId: 'r1' }],
    ] as const)('%j, and %s of %s: %j', (claim, state, runId, expected) => {
        expect(pausedRunChange(claim, state, runId)).toEqual(expected);
    });

    it('a released claim keeps how the run ended, and has no outcome where it waited', () => {
        expect(releasedClaim({ outcome: 'failed', runId: 'r1' }, 'r1')).toEqual({ outcome: 'failed', runId: null });
        expect(releasedClaim({ outcome: 'waiting', runId: 'r1' }, 'r1')).toEqual({ outcome: null, runId: null });
        expect(releasedClaim({ outcome: 'waiting', runId: 'r2' }, 'r1')).toBeNull();
    });
});
