// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46524] How often a run's stored rows are read and written, and that no
 * answer is an old one.
 *
 * A round trip is what a hosted database charges for, so the counts are exact:
 * one more is a failure here. They are counted at the store's own engine calls
 * on `sys_automation_run`, over a real `ObjectQL` on better-sqlite3.
 *
 * - A door that asks about a paused run several times before it resumes the run
 *   reads its rows once, inside one inbound request.
 * - What acts on the run (resume, cancel, put back) reads it again.
 * - A row that cannot be there yet is inserted without a look.
 */

import { AsyncResource } from 'node:async_hooks';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { withRequestGrantRows } from '@objectstack/core';
import { SqlDriver } from '@objectstack/driver-sql';
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, ObjectQL } from '@objectstack/objectql';
import { defineActionDescriptor } from '@objectstack/spec/automation';

import { installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine } from './engine.js';
import type { RunRecord, SuspendedRun } from './engine-resume.js';
import { ObjectStoreSuspendedRunStore } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';

const TABLE = 'sys_automation_run';
const SYSTEM = { isSystem: true } as never;
type Row = Record<string, any>;

const logger = { info() {}, debug() {}, warn() {}, error() {}, child() { return logger; } } as never;
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

const node = (id: string, type: string) => ({ id, type, label: id });
/** `start`, then `nodes` in a row, then `end`. */
const flow = (name: string, ...nodes: Array<{ id: string }>) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name, label: name, type: 'autolaunched', variables: [], nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
    };
};

async function boot() {
    const ql = new ObjectQL();
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    ql.registerDriver(driver, true);
    ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation', '@objectstack/service-automation');
    await ql.init();
    await installDefaultOrganization(ql);
    await ql.syncSchemas();
    cleanups.push(() => ql.destroy());

    /** The store's calls on the run table, in order. */
    const calls: string[] = [];
    /** One-shot: runs in front of the store's next call of that name. */
    const before: Partial<Record<string, () => Promise<void>>> = {};
    const data = new Proxy(ql as any, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            if (!['find', 'insert', 'update', 'delete'].includes(String(key))) return member.bind(target);
            return async (object: string, ...rest: unknown[]) => {
                if (object === TABLE) {
                    calls.push(String(key));
                    const first = before[String(key)];
                    delete before[String(key)];
                    await first?.();
                }
                return member.call(target, object, ...rest);
            };
        },
    });
    const store = new ObjectStoreSuspendedRunStore(data, logger);
    // Whether the data engine counts a conditional delete is asked once per store.
    await store.claimSuspension('no_such_run', { nodeId: 'none' });
    calls.length = 0;
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(asked) {
            return { success: true, suspend: true, screen: { nodeId: asked.id, title: asked.id, fields: [] } };
        },
    });
    engine.registerFlow('straight', flow('straight') as never);
    engine.registerFlow('one', flow('one', node('first', 'ask')) as never);
    engine.registerFlow('two', flow('two', node('first', 'ask'), node('second', 'ask')) as never);
    engine.sealNodeTypeVocabulary();

    const start = async (name: string): Promise<string> => {
        const begun = await engine.execute(name, {} as never);
        expect(begun, 'the run waits').toMatchObject({ success: true, status: 'paused' });
        calls.length = 0;
        return begun.runId!;
    };
    /** What `POST …/resume` asks before it resumes: the organization, the delegation, the screen. */
    const door = async (runId: string) => {
        const organization = await engine.suspendedRunOrganization(runId);
        await engine.suspendedRunDelegation(runId);
        const screen = await engine.getSuspendedScreen(runId);
        return { organization, title: screen?.title };
    };
    return {
        ql, store, engine, calls, before, start, door,
        rows: async (): Promise<Row[]> => (await driver.find(TABLE, {} as never)) as Row[],
        /** Another process, or a data write of this one: past the store. */
        elsewhere: {
            remove: (id: string) => driver.delete(TABLE, id),
            put: (row: Row) => driver.create(TABLE, row as never),
            patch: (id: string, patch: Row) => driver.update(TABLE, id, patch as never),
        },
    };
}

/** Outside every request: what runs in it opens a request of its own. */
const elsewhere = new AsyncResource('another-request');
const anotherRequest = <T>(fn: () => Promise<T>) => elsewhere.runInAsyncScope(() => withRequestGrantRows(fn));

type Rig = Awaited<ReturnType<typeof boot>>;

/** The record of `run` having failed on the way on from its pause. */
const stranded = (run: SuspendedRun): RunRecord => ({
    runId: run.runId, flowName: run.flowName, status: 'failed', startedAt: run.startedAt,
    finishedAt: new Date().toISOString(), durationMs: 5, nodeId: run.nodeId, error: 'it failed',
    steps: run.steps, consumedSuspension: run,
} as RunRecord);

describe('the questions a door asks of a paused run', () => {
    it('are answered from one read inside a request, and from one each outside', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        const outside = await rig.door(runId);
        expect(rig.calls).toEqual(['find', 'find', 'find']);

        rig.calls.length = 0;
        expect(await withRequestGrantRows(() => rig.door(runId))).toEqual(outside);
        expect(rig.calls).toEqual(['find']);
        expect(outside.title).toBe('first');
    });

    it('are read again by the next request', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(() => rig.door(runId));
        await rig.elsewhere.remove(runId);
        const next = await withRequestGrantRows(() => rig.door(runId));
        expect(next).toEqual({ organization: null, title: undefined });
    });

    it('hold the run they are about, no other', async () => {
        const rig = await boot();
        const one = await rig.start('one');
        const two = await rig.start('two');
        await withRequestGrantRows(async () => {
            await rig.door(one);
            rig.calls.length = 0;
            await rig.elsewhere.remove(two);
            expect((await rig.door(two)).organization).toBeNull();
            expect(rig.calls, 'every one a read of its own').toHaveLength(3);
        });
    });

    it('keep no read that failed', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            rig.before.find = async () => { throw new Error('the database is away'); };
            await expect(rig.engine.suspendedRunOrganization(runId)).rejects.toThrow('the database is away');
            expect((await rig.door(runId)).title).toBe('first');
        });
    });
});

describe('what acts on the run reads it as it is stored then', () => {
    it('a resume finds the pause another process took since the door asked', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            expect((await rig.door(runId)).title).toBe('first');
            await rig.elsewhere.remove(runId);
            rig.calls.length = 0;
            expect(await rig.engine.resume(runId, {})).toMatchObject({ success: false });
            // It read that the pause is gone, so it had none to claim.
            expect(rig.calls).toContain('find');
            expect(rig.calls).not.toContain('delete');
        });
        expect((await rig.rows()).filter((row) => row.status === 'completed')).toEqual([]);
    });

    it('a cancel finds it too', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            await rig.door(runId);
            await rig.elsewhere.remove(runId);
            expect(await rig.engine.cancelRun(runId, 'too late')).toBe(false);
        });
    });

    it('a restore finds it too', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            await rig.door(runId);
            expect(await rig.engine.restoreConsumedSuspension(runId)).toMatchObject({ refusal: 'RUN_SUSPENDED' });
        });
        await withRequestGrantRows(async () => {
            await rig.door(runId);
            await rig.elsewhere.remove(runId);
            const restored = await rig.engine.restoreConsumedSuspension(runId);
            expect(restored).toMatchObject({ restored: false });
            expect(restored, 'it no longer waits').not.toMatchObject({ refusal: 'RUN_SUSPENDED' });
        });
    });

    it.each([
        ['save', async (rig: Rig, run: SuspendedRun) => { await rig.store.save({ ...run, nodeId: 'moved' }); }, 'moved'],
        ['delete', async (rig: Rig, run: SuspendedRun) => { await rig.store.delete(run.runId); }, undefined],
        ['claimSuspension', async (rig: Rig, run: SuspendedRun) => { await rig.store.claimSuspension(run.runId, { nodeId: run.nodeId }); }, undefined],
    ] as const)('the store\'s own %s ends what the door read', async (_name, write, nodeId) => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            rig.store.beginDoorReads(runId);
            const run = (await rig.store.load(runId))!;
            expect(run.nodeId).toBe('first');
            await write(rig, run);
            expect((await rig.store.load(runId))?.nodeId).toBe(nodeId);
        });
    });

    it.each([
        ['parkIfAbsent', async (rig: Rig, run: SuspendedRun) => { expect(await rig.store.parkIfAbsent(run)).toBe('parked'); }],
        ['takeConsumed', async (rig: Rig, run: SuspendedRun) => {
            const from = (await rig.store.loadTerminal(run.runId))!;
            expect(await rig.store.takeConsumed(run, from)).toBe('parked');
        }],
    ] as const)('%s ends what the door read, and what was known to be absent', async (name, putBack) => {
        const rig = await boot();
        const runId = await rig.start('one');
        const run = (await rig.store.load(runId))!;
        await rig.store.claimSuspension(runId, { nodeId: run.nodeId });
        // The claim leaves the pause known as absent. A recorded end forgets that, so it is noted again.
        if (name === 'takeConsumed') {
            await rig.store.recordTerminal(stranded(run));
            rig.store.noteMinted(runId);
        }
        await withRequestGrantRows(async () => {
            rig.store.beginDoorReads(runId);
            expect(await rig.store.load(runId)).toBeNull();
            await putBack(rig, run);
            expect((await rig.store.load(runId))?.nodeId).toBe('first');
            rig.calls.length = 0;
            await rig.store.save(run);
            expect(rig.calls, 'the row is there, so it is looked for').toEqual(['find', 'update']);
        });
    });

    it('a door\'s read is served for 30 seconds at most', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        await withRequestGrantRows(async () => {
            const at = performance.now();
            rig.store.beginDoorReads(runId);
            expect(await rig.store.load(runId)).not.toBeNull();
            await rig.elsewhere.remove(runId);
            expect(await rig.store.load(runId), 'within the bound').not.toBeNull();
            const clock = vi.spyOn(performance, 'now').mockReturnValue(at + 31_000);
            try {
                expect(await rig.store.load(runId)).toBeNull();
            } finally {
                clock.mockRestore();
            }
        });
    });

    it('after a resume the same request sees the next screen', async () => {
        const rig = await boot();
        const runId = await rig.start('two');
        await withRequestGrantRows(async () => {
            expect((await rig.door(runId)).title).toBe('first');
            expect(await rig.engine.resume(runId, {})).toMatchObject({ success: true, status: 'paused' });
            expect((await rig.door(runId)).title).toBe('second');
            await rig.elsewhere.remove(runId);
            expect((await rig.door(runId)).organization, 'and nothing is held any more').toBeNull();
        });
    });
});

describe('another request that takes the run on ends what this one holds', () => {
    it('and a run it could keep in memory only stays resumable', async () => {
        const rig = await boot();
        const runId = await rig.start('two');
        await withRequestGrantRows(async () => {
            expect((await rig.door(runId)).title).toBe('first');
            // A second click: it takes the pause, and the next one cannot be stored.
            await anotherRequest(async () => {
                rig.before.insert = async () => { throw new Error('disk full'); };
                expect(await rig.engine.resume(runId, {})).toMatchObject({ success: true, status: 'paused' });
            });
            expect(await rig.rows(), 'nothing is stored of it').toEqual([]);
            // The old pause here would read as "the store holds the run", and the next read would lose it.
            expect((await rig.door(runId)).title).toBe('second');
            expect(await rig.engine.resume(runId, {})).toMatchObject({ success: true });
        });
        await vi.waitFor(async () => expect((await rig.rows()).map((row) => row.status)).toEqual(['completed']));
    });

    it('a door that reads beside its write holds nothing', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        let started!: () => void;
        const underWay = new Promise<void>((resolve) => { started = resolve; });
        let land!: () => void;
        const mayLand = new Promise<void>((resolve) => { land = resolve; });
        rig.before.delete = async () => { started(); await mayLand; };
        const claim = anotherRequest(() => rig.store.claimSuspension(runId, { nodeId: 'first' }));
        await underWay;
        await withRequestGrantRows(async () => {
            rig.store.beginDoorReads(runId);
            expect(await rig.store.load(runId), 'the write has not landed').not.toBeNull();
            land();
            expect(await claim).toBe('claimed');
            expect(await rig.store.load(runId)).toBeNull();
        });
    });

    it('nor does one that reads before the unit of work the write ran in has ended', async () => {
        // An engine whose unit of work this test ends: until then a reader beside it gets the row from before.
        const settles: Array<() => void> = [];
        const row = { id: 'run_a', status: 'paused', node_id: 'first', flow_name: 'one', started_at: new Date().toISOString() };
        let stored: Row[] = [row];
        let finds = 0;
        const store = new ObjectStoreSuspendedRunStore({
            async find() { finds += 1; return stored; },
            async insert() {},
            async update(_object: string, data: Row, options?: Row) { assertEngineUpdateDispatch(data, options as never); },
            async delete(_object: string, options?: Row) { assertEngineDeleteDispatch(options as never); return 1; },
            runWhenOpenUnitSettles(settled: () => void) { settles.push(settled); },
        } as never, logger);
        await store.delete('run_a');
        await withRequestGrantRows(async () => {
            store.beginDoorReads('run_a');
            expect(await store.load('run_a')).not.toBeNull();
            expect(await store.load('run_a')).not.toBeNull();
            expect(finds, 'each read its own while the unit is open').toBe(2);
            stored = [];
            for (const settled of settles.splice(0)) settled();
            expect(await store.load('run_a')).toBeNull();
        });
        // Over and done with: the next request holds again.
        stored = [row];
        finds = 0;
        await withRequestGrantRows(async () => {
            store.beginDoorReads('run_a');
            await store.load('run_a');
            await store.load('run_a');
        });
        expect(finds).toBe(1);
    });
});

describe('a row that cannot be there is not looked for', () => {
    it('a run that ends at once, and the first pause of a run', async () => {
        const rig = await boot();
        await rig.engine.execute('straight', {} as never);
        // The history row is written behind the answer. The read after it is the retention check.
        await vi.waitFor(() => expect(rig.calls).toEqual(['insert', 'find']));
        expect((await rig.rows()).map((row) => row.status)).toEqual(['completed']);

        rig.calls.length = 0;
        await rig.engine.execute('one', {} as never);
        expect(rig.calls).toEqual(['insert']);
    });

    it('the next pause of a resumed run', async () => {
        const rig = await boot();
        const runId = await rig.start('two');
        expect(await rig.engine.resume(runId, {})).toMatchObject({ status: 'paused' });
        // The gate's read and the resume's own, the claim, the new pause.
        expect(rig.calls).toEqual(['find', 'find', 'delete', 'insert']);
        expect((await rig.rows()).map((row) => [row.id, row.node_id])).toEqual([[runId, 'second']]);
    });

    it('a row that is there after all is updated, never a second one', async () => {
        const rig = await boot();
        const runId = await rig.start('two');
        const [parked] = await rig.rows();
        // An operator puts the run back from another process, between the claim and the next pause.
        rig.before.insert = async () => { await rig.elsewhere.put(parked!); };
        expect(await rig.engine.resume(runId, {})).toMatchObject({ status: 'paused' });
        expect(rig.calls).toEqual(['find', 'find', 'delete', 'insert', 'find', 'update']);
        expect((await rig.rows()).map((row) => [row.id, row.node_id])).toEqual([[runId, 'second']]);
    });

    it('the end of a run that has waited is looked for: another process may have recorded it', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        const run = (await rig.store.load(runId))!;
        // Another process ends the run. Its store knows nothing of what this one noted.
        await new ObjectStoreSuspendedRunStore(rig.ql as never, logger).recordTerminal(stranded(run));
        rig.calls.length = 0;
        await rig.store.recordTerminal({ ...stranded(run), status: 'completed' });
        expect(rig.calls).toEqual(['find', 'update']);
        expect((await rig.rows()).filter((row) => row.id !== runId).map((row) => row.status)).toEqual(['completed']);
    });

    it('an insert that fails with no row there fails as before', async () => {
        const rig = await boot();
        const run = (await rig.store.load(await rig.start('one'))) as SuspendedRun;
        rig.store.noteMinted('run_new');
        rig.before.insert = async () => { throw new Error('disk full'); };
        await expect(rig.store.save({ ...run, runId: 'run_new' })).rejects.toThrow('disk full');
    });

    it('a claim inside an open unit of work is still looked for: the unit may undo it', async () => {
        const rig = await boot();
        const runId = await rig.start('one');
        const run = (await rig.store.load(runId))!;
        rig.calls.length = 0;
        await rig.ql.transaction(async () => {
            expect(await rig.store.claimSuspension!(runId, { nodeId: run.nodeId })).toBe('claimed');
            await rig.store.save(run);
        }, SYSTEM);
        expect(rig.calls).toEqual(['delete', 'find', 'insert']);
    });
});
