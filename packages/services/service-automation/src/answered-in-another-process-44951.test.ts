// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * How a nested run ends reaches the run that waits for it, also when another
 * process answers it before the waiting run has stored its own pause.
 *
 * A `map` item (or a called flow) stores its pause first; the batch stores its
 * own after it. `answered-before-parked-44725.test.ts` and
 * `failed-before-parked-44950.test.ts` hold the same window inside one process,
 * which knows from its own memory that the batch is under way. Here a second
 * process answers the item, and what it knows is what the store says.
 *
 * Two processes are two automation engines, each with its own data engine and
 * its own connection, over one database. The write of the waiting run's pause
 * is held until the case lets it go, so every case answers inside the window.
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
const flow = (name: string, nodes: Array<{ id: string }>, extra: object = {}) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name,
        label: name,
        type: 'autolaunched',
        variables: [{ name: 'answer', type: 'text', isInput: false, isOutput: true }],
        nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
        ...extra,
    };
};
const each = node('each', 'map', {
    collection: { dialect: 'cel', source: '[1, 2, 3]' }, iteratorVariable: 'item', input: { item: { dialect: 'cel', source: 'item' } },
    flowName: 'one_item', outputVariable: 'result',
});
const call = (flowName: string) => node('call', 'subflow', { flowName, outputVariable: 'result' });
const after = node('after', 'after');

/** What the steps after a batch, or after a call, read, in either process. */
let results: unknown[];
/** Items that end at once instead of pausing. */
let inline: ReadonlySet<unknown>;
/** How many more times the step before a batch fails. */
let failures: number;
const said: Array<{ level: 'warn' | 'error'; message: string }> = [];
const logger = {
    info() {}, debug() {},
    warn(message: string) { said.push({ level: 'warn', message }); },
    error(message: string) { said.push({ level: 'error', message }); },
    child() { return logger; },
} as never;

/** One process's engine over `store`, with the flows of this file. */
function engineOver(store: SuspendedRunStore): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'ask',
        descriptor: defineActionDescriptor({ type: 'ask', version: '1.0.0', name: 'Ask', supportsPause: true, resumeAuthority: 'any' }),
        async execute(node, variables) {
            const item = variables.get('item');
            // The step asks for the answer by name, so a resume may supply it.
            const screen = { nodeId: node.id, title: 'Ask', fields: [{ name: 'answer', label: 'Answer', type: 'text' }] };
            if (!inline.has(item)) return { success: true, suspend: true, screen };
            variables.set('answer', `inline ${item}`);
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'check',
        async execute(_node, variables) {
            return variables.get('answer') === 'bad' ? { success: false, error: 'boom' } : { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'after',
        async execute(_node, variables) {
            results.push(variables.get('result'));
            return { success: true };
        },
    });
    engine.registerNodeExecutor({
        type: 'flaky',
        async execute() {
            return failures-- > 0 ? { success: false, error: 'not yet' } : { success: true };
        },
    });
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    const oneItem = flow('one_item', [node('ask', 'ask'), node('check', 'check')]);
    oneItem.variables.push({ name: 'item', type: 'number', isInput: true, isOutput: false });
    const retry = { errorHandling: { strategy: 'retry', maxRetries: 1, backoffMs: 0 } };
    for (const definition of [
        oneItem,
        flow('batch', [each, after]),
        flow('retried_batch', [node('flaky', 'flaky'), each, after], retry),
        flow('caller', [call('one_item'), after]),
        flow('round', [call('batch'), after]),
    ]) engine.registerFlow(definition.name, definition as never);
    engine.sealNodeTypeVocabulary();
    return engine;
}

const cleanups: Array<() => Promise<void> | void> = [];
beforeEach(() => {
    results = [];
    inline = new Set();
    failures = 0;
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
        const dir = mkdtempSync(join(tmpdir(), 'other-process-'));
        cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
        open = () => new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
    } else {
        const schema = `other_process_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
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

interface Process {
    readonly engine: AutomationEngine;
    /** Hold this process's next write of a pause of `flowName`: `reached` once it began, `release` to let it land. */
    hold(flowName: string): { reached: Promise<void>; release: () => void };
    /** How many marks this process wrote. */
    marksWritten(): number;
    /** From now on this process cannot write a mark. */
    refuseMarks(): void;
}

type Row = Record<string, unknown>;

async function boot(connect: () => Promise<SqlDriver>): Promise<Process & { ql: ObjectQL }> {
    const ql = new ObjectQL();
    ql.registerDriver(await connect(), true);
    ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation', '@objectstack/service-automation');
    await installDefaultOrganization(ql);
    await ql.syncSchemas();

    let holding: { flowName: string; reached: () => void; opened: Promise<void> } | undefined;
    let marks = 0;
    let refusing = false;
    const seen = async (row: Row) => {
        if (row.status === 'running') {
            if (refusing) throw new Error('no marks today');
            marks++;
        }
        if (!holding || row.status !== 'paused' || row.flow_name !== holding.flowName) return;
        const { reached, opened } = holding;
        holding = undefined;
        reached();
        await opened;
    };
    const data = new Proxy(ql as any, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            if (key !== 'insert' && key !== 'update') return member.bind(target);
            return async (object: string, row: Row, options: unknown) => {
                await seen(row);
                return member.call(target, object, row, options);
            };
        },
    });
    return {
        ql,
        engine: engineOver(new ObjectStoreSuspendedRunStore(data, logger)),
        hold(flowName) {
            let release!: () => void;
            let reached!: () => void;
            const opened = new Promise<void>((resolve) => { release = resolve; });
            const began = new Promise<void>((resolve) => { reached = resolve; });
            holding = { flowName, reached, opened };
            return { reached: began, release };
        },
        marksWritten: () => marks,
        refuseMarks() { refusing = true; },
    };
}

const answer = (engine: AutomationEngine, runId: string, value: string) => engine.resume(runId, { variables: { answer: value } });
/** Long enough for a result that waits for nothing to have been handed over, and lost. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 60));

describe.each(['sqlite', 'postgres'] as const)('a nested run answered in another process, on %s', (dialect) => {
    const run = dialect === 'postgres' && !PG_URL ? it.skip : it;
    let a: Awaited<ReturnType<typeof boot>>;
    let b: Awaited<ReturnType<typeof boot>>;

    const start = async () => {
        const connect = await database(dialect);
        a = await boot(connect);
        b = await boot(connect);
    };
    const rows = async (status: string) =>
        (await b.ql.find(TABLE, { where: { status }, context: SYSTEM } as never)) as Array<{ id: string; flow_name: string; correlation?: string }>;
    const parked = async (flowName: string) => (await rows('paused')).filter((row) => row.flow_name === flowName);
    /** The one item that waits for an answer. */
    const waiting = async () => {
        const items = await parked('one_item');
        expect(items).toHaveLength(1);
        return items[0]!.id;
    };
    const nothingLeft = async () => {
        expect(await rows('paused')).toEqual([]);
        expect(await rows('running')).toEqual([]);
        expect(said).toEqual([]);
    };

    run.each([
        ['the first run of the batch', 'batch', 0],
        ['a retry of the batch after its first run failed', 'retried_batch', 1],
    ])('item 1, while %s is still storing its pause', async (_name, batch, failing) => {
        await start();
        failures = failing;
        const late = a.hold(batch);
        const started = a.engine.execute(batch, {} as never);
        await late.reached;

        const first = answer(b.engine, await waiting(), 'one');
        await aWhile();
        // What the answering process waits on is in the store, and names the batch.
        expect((await rows('running')).map((row) => row.flow_name)).toEqual([batch]);
        late.release();
        const { status, runId } = await started;
        expect(status).toBe('paused');
        expect((await first).success).toBe(true);
        expect((await parked(batch)).map((row) => row.id)).toEqual([runId]);

        expect((await answer(a.engine, await waiting(), 'two')).success).toBe(true);
        expect((await answer(b.engine, await waiting(), 'three')).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        await nothingLeft();
    });

    run('items 2 and 3, while the resume that started each is still storing the pause of the batch', async () => {
        await start();
        await a.engine.execute('batch', {} as never);
        for (const [own, other, value] of [[a, b, 'one'], [b, a, 'two']] as const) {
            const late = own.hold('batch');
            const taken = answer(own.engine, await waiting(), value);
            await late.reached;
            const last = value === 'two';
            const next = last ? answer(other.engine, await waiting(), 'three') : undefined;
            await aWhile();
            late.release();
            expect((await taken).success).toBe(true);
            if (next) expect((await next).success).toBe(true);
        }
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        await nothingLeft();
    });

    run('item 2, answered by the process that did not start the batch', async () => {
        await start();
        await a.engine.execute('batch', {} as never);
        const late = a.hold('batch');
        const first = answer(a.engine, await waiting(), 'one');
        await late.reached;
        const second = answer(b.engine, await waiting(), 'two');
        await aWhile();
        late.release();
        expect((await first).success).toBe(true);
        expect((await second).success).toBe(true);
        expect((await answer(a.engine, await waiting(), 'three')).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        await nothingLeft();
    });

    run('a called flow, while the first run of its caller is still storing its pause', async () => {
        await start();
        const late = a.hold('caller');
        const started = a.engine.execute('caller', {} as never);
        await late.reached;
        const called = answer(b.engine, await waiting(), 'yes');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await called).success).toBe(true);
        expect(results).toEqual([{ answer: 'yes' }]);
        await nothingLeft();
    });

    run('at every level: the item ends its batch while the flow that called the batch is still storing its pause', async () => {
        await start();
        inline = new Set([2, 3]);
        const late = a.hold('round');
        const started = a.engine.execute('round', {} as never);
        await late.reached;
        const first = answer(b.engine, await waiting(), 'one');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'inline 2' }, { answer: 'inline 3' }], { answer: undefined }]);
        await nothingLeft();
    });

    run.each([
        ['item 1, in the first run of the batch', false],
        ['item 2, in a resume of the batch', true],
    ])('an item that fails there fails its batch: %s', async (_name, resumed) => {
        await start();
        if (resumed) await a.engine.execute('batch', {} as never);
        const late = a.hold('batch');
        const going = resumed ? answer(a.engine, await waiting(), 'one') : a.engine.execute('batch', {} as never);
        await late.reached;
        const failed = answer(b.engine, await waiting(), 'bad');
        await aWhile();
        late.release();
        expect((await going).success).toBe(true);
        expect((await failed).success).toBe(false);

        await vi.waitFor(async () => {
            expect((await rows('failed')).map((row) => row.flow_name).sort()).toEqual(['batch', 'one_item']);
        });
        expect(results).toEqual([]);
        await nothingLeft();
    });

    run('a resume of the batch that is refused meanwhile, in either process, changes nothing', async () => {
        await start();
        const late = a.hold('batch');
        const started = a.engine.execute('batch', {} as never);
        await late.reached;
        const batchId = String((await rows('running'))[0]!.correlation).slice('advancing:'.length);
        for (const { engine } of [a, b]) expect((await engine.resume(batchId)).code).toBe('RUN_NOT_FOUND');

        const first = answer(b.engine, await waiting(), 'one');
        await aWhile();
        late.release();
        expect((await started).runId).toBe(batchId);
        expect((await first).success).toBe(true);
        for (const value of ['two', 'three']) expect((await answer(b.engine, await waiting(), value)).success).toBe(true);
        expect(results).toEqual([[{ answer: 'one' }, { answer: 'two' }, { answer: 'three' }]]);
        await nothingLeft();
    });

    run('a run is marked only when a run it started parks, once for each of its stretches', async () => {
        await start();
        inline = new Set([1, 2, 3]);
        expect((await a.engine.execute('batch', {} as never)).success).toBe(true);
        expect(a.marksWritten()).toBe(0);

        inline = new Set();
        await a.engine.execute('batch', {} as never);
        expect(a.marksWritten()).toBe(1);
        await answer(a.engine, await waiting(), 'one');
        expect(a.marksWritten()).toBe(2);
        await answer(a.engine, await waiting(), 'two');
        await answer(a.engine, await waiting(), 'three');
        // The last resume of the batch started no run.
        expect(a.marksWritten()).toBe(3);
        await nothingLeft();
    });

    run('a mark that cannot be written is said, and the process that has the batch goes on as before', async () => {
        await start();
        a.refuseMarks();
        const late = a.hold('batch');
        const started = a.engine.execute('batch', {} as never);
        await late.reached;
        expect(said).toEqual([{ level: 'warn', message: expect.stringContaining('could not be marked as under way') }]);
        const first = answer(a.engine, await waiting(), 'one');
        await aWhile();
        late.release();
        expect((await started).status).toBe('paused');
        expect((await first).success).toBe(true);
        expect(await parked('batch')).toHaveLength(1);
        expect(await waiting()).toBeTruthy();
    });
});

describe('a process that stopped while its batch was on its way to its pause', () => {
    it('keeps the answer waiting for 10 seconds, then the log names the item, the batch and the way out', async () => {
        const store = new InMemorySuspendedRunStore();
        const save = store.save.bind(store);
        // The first process never gets to store the pause of the batch.
        store.save = async (run) => (run.flowName === 'batch' ? new Promise<never>(() => {}) : save(run));
        void engineOver(store).execute('batch', {} as never);
        const other = engineOver(store);
        await vi.waitFor(async () => { expect(await store.list()).toHaveLength(1); });
        const [item] = await store.list();
        const batchId = String((item!.context as Row).$parentRunId);

        vi.useFakeTimers();
        const answered = answer(other, item!.runId, 'late');
        await vi.advanceTimersByTimeAsync(9_000);
        expect(said).toEqual([]);
        await vi.advanceTimersByTimeAsync(1_500);
        expect((await answered).success).toBe(true);
        expect(said).toEqual([{ level: 'error', message: expect.stringContaining(`map item run '${item!.runId}'`) }]);
        expect(said[0]!.message).toContain(`cancelRun('${batchId}')`);
        expect(said[0]!.message).toContain('the process that had it under way has stopped');
        expect(await other.cancelRun(batchId)).toBe(false);
    });
});
