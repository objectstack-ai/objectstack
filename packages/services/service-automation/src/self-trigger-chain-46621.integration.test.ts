// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#46621] The guard against a flow that starts itself asks about the calls a
 * run descends from, not about the whole process.
 *
 * It used to be one set for the process, so a write lost its run whenever
 * anything else had the same flow going for the same record: a run for a
 * sibling record that updates this one, or another request that saved it.
 * A loop still ends, and so does one whose calls this process cannot follow.
 *
 * The real automation engine over the real data engine on SQLite. The trigger
 * is a stand-in: the package that has the real one depends on this one.
 */

import { AsyncResource } from 'node:async_hooks';

import { afterEach, describe, expect, it } from 'vitest';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectQL } from '@objectstack/objectql';
import type { AutomationContext } from '@objectstack/spec/contracts';

import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine } from './engine.js';

const execution = { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID };
const sys = { context: execution } as never;
const LIMIT = 4;
/** Stops a loop the guard does not end, so a red run ends. */
const RUNAWAY = 12;

interface Task { id: string; title: string; note?: string | null }
type Step = (record: Task, ql: ObjectQL) => Promise<void>;

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

/** One flow, `on_task`, on every update of a `task`; `step` is its only step. */
async function boot(step: Step) {
    const warnings: string[] = [];
    const logger = { info() {}, debug() {}, error() {}, warn(m: string) { warnings.push(m); }, child() { return logger; } } as never;
    const ql = new ObjectQL({ logger } as never);
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    ql.registry.registerObject({
        name: 'task', label: 'Task',
        fields: { title: { name: 'title', type: 'text' }, note: { name: 'note', type: 'text' } },
    } as never, 'test', 'test');
    await ql.init();
    await installDefaultOrganization(ql as never);
    cleanups.push(() => ql.destroy());

    const engine = new AutomationEngine(logger, undefined, { maxRecordChangeChainDepth: LIMIT });
    engine.registerTrigger({
        type: 'record_change',
        start(binding, fire) {
            ql.registerHook('afterUpdate', async (hook) => {
                const record = { ...(hook.result as Task) };
                await ql.runAwaitedAfterOpenUnitsCommit(async () => {
                    await fire({ record, object: 'task', event: 'record-after-update', params: record } as unknown as AutomationContext);
                });
            }, { object: binding.object, packageId: 'test:trigger' });
        },
        stop() {},
    });
    /** The runs whose step began, as `title:note` of the record that started them. */
    const ran: string[] = [];
    engine.registerNodeExecutor({
        type: 'step',
        async execute(_node, variables) {
            const record = variables.get('$record') as Task;
            ran.push(`${record.title}:${record.note}`);
            if (ran.length <= RUNAWAY) await step(record, ql);
            return { success: true };
        },
    });
    engine.registerFlow('on_task', {
        name: 'on_task', label: 'On task', type: 'record_change', status: 'active',
        nodes: [
            { id: 'start', type: 'start', label: 'Start', config: { objectName: 'task', triggerType: 'record-after-update' } },
            { id: 'step', type: 'step', label: 'Step' },
            { id: 'end', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'e1', source: 'start', target: 'step' }, { id: 'e2', source: 'step', target: 'end' }],
    } as never);
    const [a, b] = await ql.insert('task', [{ title: 'a' }, { title: 'b' }], sys) as Task[];
    const save = (id: string, note: string) => ql.update('task', { id, note }, sys);
    const loops = () => warnings.filter((w) => w.includes('re-entered for the same record')).length;
    const crowded = () => warnings.filter((w) => w.includes('no more are started until all of them have ended')).length;
    return { a: a!, b: b!, ran, save, loops, crowded };
}

/** A promise and what settles it. */
function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    return { open, opened };
}

describe('#46621 — a write is not refused its run because another run is going for the record', () => {
    it('a run that updates a sibling record starts that record\'s run, while the sibling\'s own run is going', async () => {
        const waiting = gate();
        const release = gate();
        const ids: Record<string, string> = {};
        const h = await boot(async (record, ql) => {
            if (record.note !== 'saved') return;
            if (record.title === 'a') { waiting.open(); await release.opened; return; }
            await ql.update('task', { id: ids.a!, note: 'from b' }, sys);
        });
        ids.a = h.a.id;

        const first = h.save(h.a.id, 'saved');
        await waiting.opened;
        await h.save(h.b.id, 'saved');
        release.open();
        await first;

        expect(h.ran).toEqual(['a:saved', 'b:saved', 'a:from b']);
        expect(h.loops() + h.crowded()).toBe(0);
    });

    it('two requests that save one record at the same time each start their run', async () => {
        const waiting = gate();
        const release = gate();
        const h = await boot(async (record) => {
            if (record.note === 'one') { waiting.open(); await release.opened; }
        });

        const first = h.save(h.a.id, 'one');
        await waiting.opened;
        await h.save(h.a.id, 'two');
        release.open();
        await first;

        expect(h.ran).toEqual(['a:one', 'a:two']);
        expect(h.loops() + h.crowded()).toBe(0);
    });

    it('a write left behind by a run that has ended starts its run', async () => {
        const ended = gate();
        let later: Promise<unknown> | undefined;
        const h = await boot(async (record, ql) => {
            if (record.note === 'saved') later = ended.opened.then(() => ql.update('task', { id: record.id, note: 'later' }, sys));
        });

        await h.save(h.a.id, 'saved');
        ended.open();
        await later;

        expect(h.ran).toEqual(['a:saved', 'a:later']);
        expect(h.loops()).toBe(0);
    });

    it('a run of another engine in the process, for a flow and a record of the same names', async () => {
        const logger = { info() {}, debug() {}, error() {}, warn() {}, child() { return logger; } } as never;
        const context = { record: { id: 'r1' }, object: 'task', event: 'record-after-update' } as unknown as AutomationContext;
        const ran: string[] = [];
        const engineOf = (name: string, step: () => Promise<unknown>) => {
            const engine = new AutomationEngine(logger);
            engine.registerNodeExecutor({ type: 'step', async execute() { ran.push(name); await step(); return { success: true }; } });
            engine.registerFlow('on_task', {
                name: 'on_task', label: 'On task', type: 'autolaunched', status: 'active',
                nodes: [{ id: 'start', type: 'start', label: 'Start' }, { id: 'step', type: 'step', label: 'Step' }, { id: 'end', type: 'end', label: 'End' }],
                edges: [{ id: 'e1', source: 'start', target: 'step' }, { id: 'e2', source: 'step', target: 'end' }],
            } as never);
            return engine;
        };
        const second = engineOf('second', async () => {});
        const first = engineOf('first', () => second.execute('on_task', context));
        await first.execute('on_task', context);
        expect(ran).toEqual(['first', 'second']);
    });
});

describe('#46621 — a loop still ends', () => {
    it('a flow that writes its own record', async () => {
        const h = await boot(async (record, ql) => { await ql.update('task', { id: record.id, note: 'again' }, sys); });
        await h.save(h.a.id, 'saved');
        expect(h.ran).toEqual(['a:saved']);
        expect(h.loops()).toBe(1);
    });

    it('a flow that writes its own record inside a transaction, so that the run waits for the commit', async () => {
        const h = await boot(async (record, ql) => {
            await ql.transaction(async (trx) => ql.update('task', { id: record.id, note: 'again' }, { context: trx } as never), execution as never);
        });
        await h.save(h.a.id, 'saved');
        expect(h.ran).toEqual(['a:saved']);
        expect(h.loops()).toBe(1);
    });

    it('A updates B, and the run of B updates A', async () => {
        const other: Record<string, string> = {};
        const h = await boot(async (record, ql) => { await ql.update('task', { id: other[record.title]!, note: `from ${record.title}` }, sys); });
        Object.assign(other, { a: h.b.id, b: h.a.id });
        await h.save(h.a.id, 'saved');
        expect(h.ran).toEqual(['a:saved', 'b:from a']);
        expect(h.loops()).toBe(1);
    });

    it('a loop through calls this process cannot follow ends at the chain limit', async () => {
        // As a step that calls this server over HTTP: the write is made in a
        // request of its own, which descends from no run, and the step waits.
        const outside = new AsyncResource('another-request');
        const h = await boot(async (record, ql) => {
            await outside.runInAsyncScope(() => ql.update('task', { id: record.id, note: 'again' }, sys));
        });
        await h.save(h.a.id, 'saved');
        expect(h.ran).toHaveLength(LIMIT);
        expect(h.loops()).toBe(0);
        expect(h.crowded()).toBe(1);
        // The runs have ended, so the next save starts its own.
        await h.save(h.b.id, 'saved');
        expect(h.ran).toHaveLength(2 * LIMIT);
    });

    it.each([
        ['one after another', async (write: () => Promise<unknown>) => { await write(); await write(); }],
        ['at once', async (write: () => Promise<unknown>) => { await Promise.all([write(), write()]); }],
    ])('and does not branch when each of its runs writes twice, %s', async (_how, twice) => {
        const outside = new AsyncResource('another-request');
        const h = await boot(async (record, ql) => {
            await twice(() => outside.runInAsyncScope(() => ql.update('task', { id: record.id, note: 'again' }, sys)));
        });
        await h.save(h.a.id, 'saved');
        expect(h.ran).toHaveLength(LIMIT);
        // Full only until the last of them has ended.
        await h.save(h.a.id, 'saved');
        expect(h.ran).toHaveLength(2 * LIMIT);
    });
});
