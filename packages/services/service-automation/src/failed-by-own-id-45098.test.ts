// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A nested run that fails while it is resumed by its OWN id fails every run
 * that waits for it, as it does when the resume came through the run above it.
 *
 * `top` calls `caller`, which calls `one_item`, which waits for an answer. An
 * answer sent to `caller` goes on to the item, and when the item then fails,
 * `caller` fails with it. Nobody holds `top` in that resume, so `caller` itself
 * has to tell it. Left parked, `top` would wait for a run that has ended, and
 * the next resume of it would complete it without the result.
 *
 * Every case runs on SQLite. The same cases run on PostgreSQL where
 * `OS_TEST_POSTGRES_URL` is set, in a schema of their own, and are a named skip
 * otherwise. No CI job provisions that variable for this package.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { defineActionDescriptor } from '@objectstack/spec/automation';

import { registerMapNode } from './builtin/map-node.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine } from './engine.js';
import type { SuspendedRunStore } from './engine-resume.js';
import { InMemorySuspendedRunStore, ObjectStoreSuspendedRunStore } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const TABLE = 'sys_automation_run';
const SYSTEM = { isSystem: true } as never;

const node = (id: string, type: string, config?: object) => ({ id, type, label: id, ...(config ? { config } : {}) });
const flow = (name: string, nodes: Array<{ id: string }>) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name,
        label: name,
        type: 'autolaunched',
        variables: [{ name: 'answer', type: 'text', isInput: false, isOutput: true }],
        nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
    };
};
const call = (flowName: string) => node('call', 'subflow', { flowName, outputVariable: 'result' });
const after = node('after', 'after');
const each = node('each', 'map', { collection: { dialect: 'cel', source: '[1, 2]' }, flowName: 'caller', outputVariable: 'result' });

/** Parks at `ask` while its second branch still runs. That branch then parks too, which `fan` cannot carry, so it fails. */
const fan = {
    name: 'fan',
    label: 'fan',
    type: 'autolaunched',
    nodes: [node('start', 'start'), node('ask', 'ask'), node('late', 'late'), node('ask_too', 'ask'), node('end', 'end')],
    edges: [['start', 'ask'], ['start', 'late'], ['late', 'ask_too'], ['ask', 'end'], ['ask_too', 'end']]
        .map(([source, target]) => ({ id: `${source}_${target}`, source, target })),
};

/** What the step after a call, or after a batch, read. */
let results: unknown[];
/** The answer the item fails on; a restored item is let through by clearing it. */
let refused: string | undefined;
const said: Array<{ level: 'warn' | 'error'; message: string }> = [];
/** Runs just before the item fails. */
let beforeFailing: (() => Promise<unknown>) | undefined;
/** Lets the late branch of `fan` go on to its pause. */
let openLate!: () => void;
let lateBranch: Promise<void>;
/** The run whose next summary line cannot be written. */
let failingLine: string | undefined;
const logger = {
    info(message: string) {
        if (failingLine && message.includes(failingLine)) throw new Error('the log is full');
    },
    debug() {},
    warn(message: string) { said.push({ level: 'warn', message }); },
    error(message: string) { said.push({ level: 'error', message }); },
    child() { return logger; },
} as never;

/** One process's engine over `store`, with the flows of this file. */
function engineOver(store: SuspendedRunStore, booted = true): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(node) {
            // The step asks for the answer by name, so a resume may supply it.
            const screen = { nodeId: node.id, title: 'Ask', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] };
            return { success: true, suspend: true, screen };
        },
    });
    engine.registerNodeExecutor({
        type: 'check',
        async execute(_node, variables) {
            if (refused === undefined || variables.get('answer') !== refused) return { success: true };
            await beforeFailing?.();
            return { success: false, error: 'boom' };
        },
    });
    engine.registerNodeExecutor({
        type: 'after',
        async execute(_node, variables) {
            results.push(variables.get('result'));
            return { success: true };
        },
    });
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    engine.registerNodeExecutor({
        type: 'late',
        async execute() {
            await lateBranch;
            return { success: true };
        },
    });
    for (const definition of [
        flow('one_item', [node('ask', 'ask'), node('check', 'check')]),
        flow('caller', [call('one_item'), after]),
        flow('top', [call('caller'), after]),
        flow('above_top', [call('top'), after]),
        flow('batch', [each, after]),
        fan,
        flow('mid', [call('fan'), after]),
        flow('outer', [call('mid'), after]),
    ]) engine.registerFlow(definition.name, definition as never);
    if (booted) engine.sealNodeTypeVocabulary();
    return engine;
}

const cleanups: Array<() => Promise<void> | void> = [];
beforeEach(() => {
    results = [];
    refused = 'bad';
    failingLine = undefined;
    beforeFailing = undefined;
    lateBranch = new Promise<void>((resolve) => { openLate = resolve; });
    said.length = 0;
});
afterEach(async () => {
    vi.useRealTimers();
    for (const clean of cleanups.splice(0).reverse()) await clean();
});

/** Opens connections to one new database. */
async function database(dialect: 'sqlite' | 'postgres'): Promise<() => Promise<SqlDriver>> {
    let open: () => SqlDriver;
    if (dialect === 'sqlite') {
        const dir = mkdtempSync(join(tmpdir(), 'own-id-'));
        cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
        open = () => new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
    } else {
        const schema = `own_id_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
        const admin = new SqlDriver({ client: 'pg', connection: PG_URL! });
        await admin.connect();
        await admin.execute(`CREATE SCHEMA ${schema}`);
        cleanups.push(async () => {
            await admin.execute(`DROP SCHEMA ${schema} CASCADE`);
            await admin.disconnect();
        });
        open = () => new SqlDriver({ client: 'pg', connection: PG_URL!, searchPath: [schema], pool: { min: 0, max: 6 } });
    }
    return async () => {
        const driver = open();
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        return driver;
    };
}

async function boot(connect: () => Promise<SqlDriver>) {
    const ql = new ObjectQL();
    ql.registerDriver(await connect(), true);
    ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation', '@objectstack/service-automation');
    await installDefaultOrganization(ql);
    await ql.syncSchemas();

    const store = new ObjectStoreSuspendedRunStore(ql as any, logger);
    return {
        ql,
        engine: engineOver(store),
        /** Hold this process's next read of the pause of `runId`: `reached` once it began, `release` to let it answer. */
        holdRead(runId: string): { reached: Promise<void>; release: () => void } {
            const load = store.load.bind(store);
            let release!: () => void;
            const opened = new Promise<void>((resolve) => { release = resolve; });
            const reached = new Promise<void>((resolve) => {
                store.load = async (id) => {
                    if (id !== runId) return load(id);
                    store.load = load;
                    resolve();
                    await opened;
                    return load(id);
                };
            });
            return { reached, release };
        },
        /** Hold this process's next save of a pause of `flowName`, as {@link holdRead} holds a read; `runId` names the run once reached. */
        holdSave(flowName: string): { reached: Promise<void>; release: () => void; runId: () => string } {
            const save = store.save.bind(store);
            let release!: () => void;
            let held = '';
            const opened = new Promise<void>((resolve) => { release = resolve; });
            const reached = new Promise<void>((resolve) => {
                store.save = async (run) => {
                    if (run.flowName !== flowName) return save(run);
                    store.save = save;
                    held = run.runId;
                    resolve();
                    await opened;
                    return save(run);
                };
            });
            return { reached, release, runId: () => held };
        },
    };
}

const answer = (engine: AutomationEngine, runId: string, value: string) => engine.resume(runId, { variables: { answer: value } });

describe.each(['sqlite', 'postgres'] as const)('a nested run resumed by its own id that then fails, on %s', (dialect) => {
    const run = dialect === 'postgres' && !PG_URL ? it.skip : it;
    let a: Awaited<ReturnType<typeof boot>>;
    let b: Awaited<ReturnType<typeof boot>>;

    const start = async () => {
        const connect = await database(dialect);
        a = await boot(connect);
        b = await boot(connect);
    };
    const rows = async (status: string) =>
        (await b.ql.find(TABLE, { where: { status }, context: SYSTEM } as never)) as Array<{ id: string; flow_name: string; error?: string }>;
    const names = async (status: string) => (await rows(status)).map((row) => row.flow_name).sort();
    /** The one parked run of `flowName`. */
    const parked = async (flowName: string) => {
        const found = (await rows('paused')).filter((row) => row.flow_name === flowName);
        expect(found).toHaveLength(1);
        return found[0]!.id;
    };
    /** A `failed` history row is written beside the answer, never awaited by it. */
    const failed = async (...flowNames: string[]) => {
        await vi.waitFor(async () => { expect(await names('failed')).toEqual([...flowNames].sort()); });
        for (const row of await rows('failed')) expect(row.error).toContain('boom');
    };

    run('fails the run above it, which never completes without the result', async () => {
        await start();
        const { runId } = await a.engine.execute('top', {} as never);
        const own = await answer(a.engine, await parked('caller'), 'bad');
        expect(own.success).toBe(false);
        expect(own.error).toContain('boom');

        await failed('one_item', 'caller', 'top');
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
        expect((await a.engine.resume(runId!)).code).toBe('RUN_NOT_FOUND');
        expect(results).toEqual([]);
        expect(said).toEqual([]);
    });

    run.each([
        ['every run further up', 'above_top', 'caller', ['one_item', 'caller', 'top', 'above_top']],
        ['the runs above the one that was resumed, when the item is two runs below it', 'above_top', 'top', ['one_item', 'caller', 'top', 'above_top']],
        ['the batch it is an item of', 'batch', 'caller', ['one_item', 'caller', 'batch']],
        ['nothing else, when it was resumed through the top', 'above_top', 'above_top', ['one_item', 'caller', 'top', 'above_top']],
        ['no other run, when none waits for it', 'caller', 'caller', ['one_item', 'caller']],
    ])('fails %s', async (_name, started, resumed, all) => {
        await start();
        await a.engine.execute(started, {} as never);
        expect((await answer(b.engine, await parked(resumed), 'bad')).error).toContain('boom');
        await failed(...all);
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
        expect(results).toEqual([]);
        expect(said).toEqual([]);
    });

    run('completes every run above it when the item does not fail', async () => {
        await start();
        await a.engine.execute('top', {} as never);
        expect((await answer(a.engine, await parked('caller'), 'fine')).success).toBe(true);
        expect(results).toHaveLength(2);
        expect(results[0]).toEqual({ answer: 'fine' });
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
    });

    run('keeps the run above it waiting until the failure is there, in either process', async () => {
        await start();
        const { runId } = await a.engine.execute('top', {} as never);
        const caller = await parked('caller');
        // `caller` has failed, and the run above it is about to be read, to be failed too.
        const late = a.holdRead(runId!);
        const resuming = answer(a.engine, caller, 'bad');
        await late.reached;
        expect(await names('paused')).toEqual(['top']);
        for (const { engine } of [a, b]) expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        late.release();
        expect((await resuming).success).toBe(false);
        await failed('one_item', 'caller', 'top');
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
        expect(results).toEqual([]);
    });

    run('can be repaired as one chain: restored at any member, and answered again, every run completes', async () => {
        await start();
        const { runId } = await a.engine.execute('above_top', {} as never);
        await answer(a.engine, await parked('caller'), 'bad');
        await failed('one_item', 'caller', 'top', 'above_top');

        const restored = await b.engine.restoreConsumedSuspension(runId!);
        expect(restored.chain).toHaveLength(4);
        expect(await names('paused')).toEqual(['above_top', 'caller', 'one_item', 'top']);
        refused = undefined;
        expect((await answer(b.engine, await parked('caller'), 'bad')).success).toBe(true);
        expect(results).toHaveLength(3);
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
    });
});

describe('a nested run resumed by its own id that then fails, where something else goes wrong', () => {
    let store: InMemorySuspendedRunStore;
    let engine: AutomationEngine;
    beforeEach(() => {
        store = new InMemorySuspendedRunStore();
        engine = engineOver(store);
    });
    const parked = async (flowName: string) => (await store.list()).find((run) => run.flowName === flowName)!.runId;
    const parkedFlows = async () => (await store.list()).map((run) => run.flowName).sort();

    it('fails the run above it too when its flow is gone and it can never continue', async () => {
        const { runId } = await engine.execute('top', {} as never);
        const caller = await parked('caller');
        engine.unregisterFlow('caller');
        const gone = `Flow 'caller' not found for run '${caller}'`;

        expect(await answer(engine, caller, 'fine')).toMatchObject({ code: 'RUN_NOT_FOUND', error: gone });
        expect(await parkedFlows()).toEqual(['one_item']);
        expect(await engine.getRun(runId!)).toMatchObject({ status: 'failed', error: `subflow descendant failed: ${gone}` });
        expect(results).toEqual([]);
        expect(said).toEqual([]);
    });

    it('fails nothing while the boot has yet to bind its flow', async () => {
        engine = engineOver(store, false);
        await engine.execute('top', {} as never);
        engine.unregisterFlow('caller');
        const waiting = await parkedFlows();
        expect((await answer(engine, await parked('caller'), 'fine')).code).toBe('RUN_NOT_FOUND');
        expect(await parkedFlows()).toEqual(waiting);
    });

    it('holds a run above it that did not store its pause within 10 seconds, and the log says how to end it', async () => {
        const save = store.save.bind(store);
        let release!: () => void;
        const late = new Promise<void>((resolve) => { release = resolve; });
        store.save = async (run) => {
            if (run.flowName === 'top') await late;
            return save(run);
        };
        const started = engine.execute('top', {} as never);
        await vi.waitFor(async () => { expect(await parkedFlows()).toEqual(['caller', 'one_item']); });

        vi.useFakeTimers();
        const answered = answer(engine, await parked('caller'), 'bad');
        await vi.advanceTimersByTimeAsync(11_000);
        expect((await answered).error).toContain('boom');
        vi.useRealTimers();
        release();
        const { runId } = await started;

        expect(said).toEqual([{ level: 'error', message: expect.stringContaining(`cancelRun('${runId}')`) }]);
        expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        expect(await engine.cancelRun(runId!)).toBe(true);
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    });

    it('leaves a run that was cancelled meanwhile as it was recorded', async () => {
        await engine.execute('top', {} as never);
        const caller = await parked('caller');
        beforeFailing = () => engine.cancelRun(caller, 'no longer needed');
        expect((await answer(engine, caller, 'bad')).error).toContain('boom');
        expect(await engine.getRun(caller)).toMatchObject({ status: 'cancelled', error: 'no longer needed' });
        expect(await parkedFlows()).toEqual(['top']);
    });

    it('fails the run above it also when the store does not answer the claim', async () => {
        await engine.execute('top', {} as never);
        const caller = await parked('caller');
        const claim = store.claimSuspension.bind(store);
        store.claimSuspension = async (runId, at) => {
            if (runId === caller) throw new Error('no answer');
            return claim(runId, at);
        };
        expect((await answer(engine, caller, 'bad')).error).toContain('boom');
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    });

    it('answers why it failed, and says so in the log, when recording the run above it throws', async () => {
        const { runId } = await engine.execute('top', {} as never);
        failingLine = runId;
        const own = await answer(engine, await parked('caller'), 'bad');
        expect(own.error).toContain('boom');
        expect(said).toEqual([{ level: 'error', message: expect.stringContaining('failing a run that waits for it threw') }]);
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    });
});

/**
 * The failure goes up one run at a time. While it does, every run it has
 * already failed is gone from the store, and the run above that one still
 * waits. Whatever takes the failure so long to get there, that run is not taken
 * on as if the run it waits for had ended without a result.
 */
describe.each(['sqlite', 'postgres'] as const)('a failure on its way up through several runs, on %s', (dialect) => {
    const run = dialect === 'postgres' && !PG_URL ? it.skip : it;
    let a: Awaited<ReturnType<typeof boot>>;
    let b: Awaited<ReturnType<typeof boot>>;

    const start = async () => {
        const connect = await database(dialect);
        a = await boot(connect);
        b = await boot(connect);
    };
    const rows = async (status: string) =>
        (await b.ql.find(TABLE, { where: { status }, context: SYSTEM } as never)) as Array<{ id: string; flow_name: string }>;
    const names = async (status: string) => (await rows(status)).map((row) => row.flow_name).sort();
    const parked = async (flowName: string) => (await rows('paused')).find((row) => row.flow_name === flowName)!.id;

    run('keeps a run two or more above the failed one waiting, in either process', async () => {
        await start();
        const { runId } = await a.engine.execute('above_top', {} as never);
        const top = await parked('top');
        const late = a.holdRead(runId!);
        const resuming = answer(a.engine, await parked('caller'), 'bad');
        await late.reached;
        expect(await names('paused')).toEqual(['above_top']);
        for (const { engine } of [a, b]) {
            expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
            // A resume of the failed run itself finds nothing, and changes nothing for the run above it.
            expect((await engine.resume(top)).code).toBe('RUN_NOT_FOUND');
            expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        }
        late.release();
        expect((await resuming).success).toBe(false);
        await vi.waitFor(async () => { expect(await names('failed')).toEqual(['above_top', 'caller', 'one_item', 'top']); });
        expect(await names('paused')).toEqual([]);
        expect(await names('running')).toEqual([]);
        expect(results).toEqual([]);
        expect(said.filter(({ level }) => level === 'error')).toEqual([]);
    });

    run('keeps the run above one whose flow is gone waiting, in either process', async () => {
        await start();
        const { runId } = await a.engine.execute('top', {} as never);
        a.engine.unregisterFlow('caller');
        const late = a.holdRead(runId!);
        const resuming = answer(a.engine, await parked('caller'), 'fine');
        await late.reached;
        for (const { engine } of [a, b]) expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        late.release();
        expect((await resuming).code).toBe('RUN_NOT_FOUND');
        await vi.waitFor(async () => { expect(await names('failed')).toEqual(['caller', 'top']); });
        expect(await names('paused')).toEqual(['one_item']);
        expect(await names('running')).toEqual([]);
        expect(results).toEqual([]);
    });
});

describe('a failure on its way up that does not get to the last run', () => {
    let store: InMemorySuspendedRunStore;
    let engine: AutomationEngine;
    beforeEach(() => {
        store = new InMemorySuspendedRunStore();
        engine = engineOver(store);
    });
    const parked = async (flowName: string) => (await store.list()).find((run) => run.flowName === flowName)!.runId;
    const parkedFlows = async () => (await store.list()).map((run) => run.flowName).sort();
    /** `runId` still waits, cannot be taken on without the result, and a cancel ends it. */
    const waitsUntilCancelled = async (runId: string) => {
        expect(await parkedFlows()).toEqual([(await store.load(runId))!.flowName]);
        for (let i = 0; i < 2; i++) expect((await engine.resume(runId)).code).toBe('RESUME_IN_PROGRESS');
        expect(await engine.cancelRun(runId)).toBe(true);
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    };

    it('holds a run two above that did not store its pause within 10 seconds', async () => {
        const save = store.save.bind(store);
        let release!: () => void;
        const late = new Promise<void>((resolve) => { release = resolve; });
        store.save = async (run) => {
            if (run.flowName === 'top') await late;
            return save(run);
        };
        const started = engine.execute('top', {} as never);
        await vi.waitFor(async () => { expect(await parkedFlows()).toEqual(['caller', 'one_item']); });

        vi.useFakeTimers();
        const answered = answer(engine, await parked('one_item'), 'bad');
        await vi.advanceTimersByTimeAsync(11_000);
        expect((await answered).error).toContain('boom');
        vi.useRealTimers();
        release();
        const { runId } = await started;

        expect(said).toEqual([{ level: 'error', message: expect.stringContaining(`cancelRun('${runId}')`) }]);
        await waitsUntilCancelled(runId!);
    });

    it('holds a run two above that could not be read', async () => {
        const { runId } = await engine.execute('top', {} as never);
        const item = await parked('one_item');
        const load = store.load.bind(store);
        store.load = async (id) => {
            if (id !== runId) return load(id);
            store.load = load;
            throw new Error('no answer');
        };
        expect((await answer(engine, item, 'bad')).error).toContain('boom');
        await waitsUntilCancelled(runId!);
    });

    it('holds the run above one whose failure could not be recorded', async () => {
        const { runId } = await engine.execute('above_top', {} as never);
        failingLine = await parked('top');
        expect((await answer(engine, await parked('one_item'), 'bad')).error).toContain('boom');
        failingLine = undefined;
        await waitsUntilCancelled(runId!);
    });

    it('holds a run two above whose pause the store neither gave nor removed', async () => {
        const { runId } = await engine.execute('top', {} as never);
        const item = await parked('one_item');
        const { claimSuspension, delete: remove } = store;
        store.claimSuspension = async (id, at) => {
            if (id === runId) throw new Error('no answer');
            return claimSuspension.call(store, id, at);
        };
        store.delete = async (id) => {
            if (id === runId) throw new Error('no answer');
            return remove.call(store, id);
        };
        expect((await answer(engine, item, 'bad')).error).toContain('boom');
        Object.assign(store, { claimSuspension, delete: remove });
        await waitsUntilCancelled(runId!);
    });

    it('leaves a run two above that was cancelled meanwhile as it was recorded', async () => {
        const { runId } = await engine.execute('top', {} as never);
        const item = await parked('one_item');
        const claim = store.claimSuspension.bind(store);
        store.claimSuspension = async (id, at) => {
            if (id === runId) await engine.cancelRun(id, 'no longer needed');
            return claim(id, at);
        };
        expect((await answer(engine, item, 'bad')).error).toContain('boom');
        expect(await engine.getRun(runId!)).toMatchObject({ status: 'cancelled', error: 'no longer needed' });
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    });
});

/**
 * A branch that is still running beside a stored pause fails the run when it
 * parks too. Nobody resumed anything, so the failure comes up from the engine
 * itself, by the same walk and under the same marks.
 */
describe.each(['sqlite', 'postgres'] as const)('the failure of a late branch on its way up, on %s', (dialect) => {
    const run = dialect === 'postgres' && !PG_URL ? it.skip : it;
    let a: Awaited<ReturnType<typeof boot>>;
    let b: Awaited<ReturnType<typeof boot>>;

    const start = async () => {
        const connect = await database(dialect);
        a = await boot(connect);
        b = await boot(connect);
    };
    const rows = async (status: string) =>
        (await b.ql.find(TABLE, { where: { status }, context: SYSTEM } as never)) as Array<{ id: string; flow_name: string; error?: string }>;
    const names = async (status: string) => (await rows(status)).map((row) => row.flow_name).sort();
    /** Every run failed for the late branch, no mark is left, and no step ran past a call. */
    const allFailed = async (...flowNames: string[]) => {
        await vi.waitFor(async () => { expect(await names('failed')).toEqual(flowNames); });
        for (const row of await rows('failed')) expect(row.error).toContain('durable pause');
        await vi.waitFor(async () => { expect(await names('running')).toEqual([]); });
        expect(await names('paused')).toEqual([]);
        expect(results).toEqual([]);
        expect(said.filter(({ level }) => level === 'error')).toEqual([{ level: 'error', message: expect.stringContaining('is now FAILED') }]);
    };

    run.each([
        ['the run above the failed one', 'mid', ['fan', 'mid']],
        ['a run two above it', 'outer', ['fan', 'mid', 'outer']],
    ])('keeps %s waiting, in either process', async (_name, started, all) => {
        await start();
        const { runId } = await a.engine.execute(started, {} as never);
        const held = a.holdRead(runId!);
        openLate();
        await held.reached;
        expect(await names('paused')).toEqual([started]);
        for (const { engine } of [b, a]) expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        held.release();
        await allFailed(...all);
    });

    run('keeps it waiting also when it stores its pause after the run below it has failed', async () => {
        await start();
        const held = a.holdSave('outer');
        const started = a.engine.execute('outer', {} as never);
        await held.reached;
        openLate();
        await vi.waitFor(async () => { expect(await names('failed')).toEqual(['fan', 'mid']); });
        const read = a.holdRead(held.runId());
        held.release();
        const { runId } = await started;
        await read.reached;
        expect(await names('paused')).toEqual(['outer']);
        for (const { engine } of [b, a]) expect((await engine.resume(runId!)).code).toBe('RESUME_IN_PROGRESS');
        read.release();
        await allFailed('fan', 'mid', 'outer');
    });
});

describe('the failure of a late branch that does not get to the last run', () => {
    let store: InMemorySuspendedRunStore;
    let engine: AutomationEngine;
    beforeEach(() => {
        store = new InMemorySuspendedRunStore();
        engine = engineOver(store);
    });
    const parkedFlows = async () => (await store.list()).map((run) => run.flowName).sort();
    const fanFailed = () => vi.waitFor(() => {
        expect(said.some(({ message }) => message.includes('is now FAILED'))).toBe(true);
    });
    /** `runId` still waits, cannot be taken on without the result, and a cancel ends it. */
    const waitsUntilCancelled = async (runId: string) => {
        expect(await parkedFlows()).toEqual([(await store.load(runId))!.flowName]);
        for (let i = 0; i < 2; i++) expect((await engine.resume(runId)).code).toBe('RESUME_IN_PROGRESS');
        expect(await engine.cancelRun(runId)).toBe(true);
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    };

    it.each([
        ['the run above', 'mid', ['fan']],
        ['a run two above', 'outer', ['fan', 'mid']],
    ])('holds %s when it did not store its pause within 10 seconds', async (_name, flowName, below) => {
        const save = store.save.bind(store);
        let release!: () => void;
        const stored = new Promise<void>((resolve) => { release = resolve; });
        store.save = async (run) => {
            if (run.flowName === flowName) await stored;
            return save(run);
        };
        const started = engine.execute(flowName, {} as never);
        await vi.waitFor(async () => { expect(await parkedFlows()).toEqual(below); });

        vi.useFakeTimers();
        openLate();
        await vi.advanceTimersByTimeAsync(11_000);
        vi.useRealTimers();
        await fanFailed();
        release();
        const { runId } = await started;

        expect(said.some(({ level, message }) => level === 'error' && message.includes(`cancelRun('${runId}')`))).toBe(true);
        await waitsUntilCancelled(runId!);
    });

    it('holds a run two above that could not be read', async () => {
        const { runId } = await engine.execute('outer', {} as never);
        const load = store.load.bind(store);
        store.load = async (id) => {
            if (id !== runId) return load(id);
            store.load = load;
            throw new Error('no answer');
        };
        openLate();
        await fanFailed();
        await waitsUntilCancelled(runId!);
    });

    it('leaves a run two above that was cancelled meanwhile as it was recorded', async () => {
        const { runId } = await engine.execute('outer', {} as never);
        const load = store.load.bind(store);
        store.load = async (id) => {
            const read = await load(id);
            if (id === runId) {
                store.load = load;
                await engine.cancelRun(id, 'no longer needed');
            }
            return read;
        };
        openLate();
        await fanFailed();
        expect(await engine.getRun(runId!)).toMatchObject({ status: 'cancelled', error: 'no longer needed' });
        expect(await parkedFlows()).toEqual([]);
        expect(results).toEqual([]);
    });
});
