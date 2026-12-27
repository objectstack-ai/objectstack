// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A paused run goes on only when the pause it takes allows the caller, and a
 * calling flow waits for the flow it called.
 *
 * Two processes over one real database: two kernels, each with its own
 * automation engine, on one SQLite file. The flows:
 *
 *     inner: form (screen) -> work -> sign (its service resumes it) -> end
 *     outer: call (subflow inner) -> after -> end
 *     top:   call (subflow outer) -> after -> end
 *     batch: each (map of two items, one outer each) -> after -> end
 *     round: call (subflow batch_inner) -> after -> end
 *     batch_inner: each (map of two items, one inner each) -> after -> end
 *
 * `work` runs for as long as a case holds it, so a case can ask about a called
 * run while that run is going on.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';

import type { AutomationEngine } from './engine.js';
import { engineBuilt } from './engine-resume.js';
import { AutomationServicePlugin } from './plugin.js';
import { SysAutomationRun } from './sys-automation-run.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { isSystem: true } as never;
const TABLE = 'sys_automation_run';

const edge = (source: string, target: string) => ({ id: `${source}_${target}`, source, target });
const node = (id: string, type: string, config?: object) => ({ id, type, label: id, ...(config ? { config } : {}) });
const screen = (id: string, field: string) =>
    node(id, 'screen', { title: id, fields: [{ name: field, label: field, type: 'text', required: true }] });
const each = (flowName: string) =>
    node('each', 'map', { collection: { dialect: 'cel', source: '[1, 2]' }, iteratorVariable: 'item', flowName, outputVariable: 'result' });
const flow = (name: string, nodes: object[]) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')] as { id: string }[];
    return {
        name,
        label: name,
        type: 'autolaunched',
        variables: [{ name: 'signed', type: 'text', isInput: false, isOutput: true }],
        nodes: all,
        edges: all.slice(1).map((n, i) => edge(all[i]!.id, n.id)),
    };
};
/** Calls `called`, and goes on to `after` when it was signed, to `other` when it was not. */
const judged = (name: string, called: string, signedEdge: object, otherEdge: object) => ({
    ...flow(name, [node('call', 'subflow', { flowName: called, outputVariable: 'result' }), node('after', 'after'), node('other', 'other')]),
    variables: [{ name: 'result', type: 'object', isInput: false, isOutput: false, defaultValue: { signed: 'no' } }],
    edges: [
        edge('start', 'call'), { ...edge('call', 'after'), ...signedEdge }, { ...edge('call', 'other'), ...otherEdge },
        edge('after', 'end'), edge('other', 'end'),
    ],
});
const whenSigned = { condition: { dialect: 'cel', source: "result.signed == 'yes'" } };
const otherwise = { isDefault: true, type: 'default' };
/** A step sets `result` first, and the one call is made again after each signed one. */
const again = (() => {
    const { nodes, edges, ...rest } = judged('judged_again', 'signing', whenSigned, otherwise);
    return {
        ...rest,
        nodes: [...nodes, node('set', 'set')],
        edges: [edge('start', 'set'), edge('set', 'call'), ...edges.filter((e) => e.source !== 'start' && e.source !== 'after'), { ...edge('after', 'call'), type: 'back' }],
    };
})();
/** The same called flow at two steps, one after the other, both into `result`. */
const twice = (name: string, defaultValue?: object) => {
    const { nodes, edges, ...rest } = judged(name, 'signing', whenSigned, otherwise);
    return {
        ...rest,
        variables: [{ name: 'result', type: 'object', isInput: false, isOutput: false, ...(defaultValue ? { defaultValue } : {}) }],
        nodes: [...nodes, node('earlier', 'subflow', { flowName: 'signing', outputVariable: 'result' })],
        edges: [edge('start', 'earlier'), edge('earlier', 'call'), ...edges.filter((e) => e.source !== 'start')],
    };
};
const FLOWS = [
    flow('signing', [node('sign', 'sign')]),
    judged('judged', 'signing', whenSigned, otherwise),
    judged('judged_labels', 'signing', { ...whenSigned, label: 'signed' }, { ...otherwise, label: 'unsigned' }),
    judged('judged_form', 'inner', whenSigned, otherwise),
    twice('judged_twice', { signed: 'no' }),
    again,
    twice('judged_twice_no_default'),
    flow('judged_top', [node('call', 'subflow', { flowName: 'judged', outputVariable: 'result' }), node('after', 'after')]),
    flow('batch_signing', [each('signing'), node('after', 'after')]),
    flow('then_sign', [node('call', 'subflow', { flowName: 'signing', outputVariable: 'result' }), node('after', 'after'), node('own', 'sign')]),
    flow('unnamed', [node('set', 'set'), node('call', 'subflow', { flowName: 'signing' }), node('tell', 'tell')]),
    flow('unnamed_top', [node('call', 'subflow', { flowName: 'unnamed', outputVariable: 'result' }), node('after', 'after')]),
    flow('unnamed_twice', [node('set', 'set'), node('call', 'subflow', { flowName: 'unnamed_top' }), node('tell', 'tell')]),
    flow('inner', [screen('form', 'note'), node('work', 'work'), node('sign', 'sign')]),
    flow('outer', [node('call', 'subflow', { flowName: 'inner', outputVariable: 'result' }), node('after', 'after')]),
    flow('top', [node('call', 'subflow', { flowName: 'outer', outputVariable: 'result' }), node('after', 'after')]),
    flow('batch', [each('outer'), node('after', 'after')]),
    flow('batch_inner', [each('inner'), node('after', 'after')]),
    flow('round', [node('call', 'subflow', { flowName: 'batch_inner', outputVariable: 'result' }), node('after', 'after')]),
    flow('wizard', [screen('first', 'a'), screen('second', 'b')]),
    flow('wizard_caller', [node('call', 'subflow', { flowName: 'wizard' }), node('after', 'after')]),
];

const kernels: ObjectKernel[] = [];
let dir: string;
let trail: string[];
/** While set, `work` waits for it. */
let hold: Promise<void> | undefined;
/** While set, `work` fails. */
let broken = false;
/** While set, the steps after a call fail. */
let laterFails = false;
/** The names of the variables the steps after a call saw. */
let names: string[] = [];

async function boot() {
    const kernel = new ObjectKernel({ logger: { level: 'silent' } } as never);
    kernels.push(kernel);
    await kernel.use(new ObjectQLPlugin());
    await kernel.use(new AutomationServicePlugin());
    await kernel.bootstrap();
    const ql = kernel.getService<ObjectQL>('objectql');
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
    await driver.connect();
    ql.registerDriver(driver, true);
    await ql.syncSchemas();
    await installDefaultOrganization(ql);

    const engine = kernel.getService<AutomationEngine>('automation');
    engine.registerNodeExecutor({
        type: 'work',
        async execute() {
            trail.push('work');
            await hold;
            return broken ? { success: false, error: 'work failed' } : { success: true };
        },
    } as never);
    engine.registerNodeExecutor({
        type: 'after',
        async execute(_node: unknown, variables: Map<string, unknown>) {
            names.push(...variables.keys());
            if (laterFails) throw new Error('mail server down');
            trail.push(`after:${JSON.stringify(variables.get('result') ?? null)}`);
            return { success: true };
        },
    } as never);
    engine.registerNodeExecutor({ type: 'set', async execute(_node: unknown, variables: Map<string, unknown>) {
        trail.push('set');
        variables.set('result', { signed: 'yes' });
        return { success: true };
    } } as never);
    engine.registerNodeExecutor({ type: 'tell', async execute(_node: unknown, variables: Map<string, unknown>) {
        trail.push(`tell:${JSON.stringify([variables.get('result'), variables.get('call.output')])}`);
        return { success: true };
    } } as never);
    engine.registerNodeExecutor({ type: 'other', async execute(_node: unknown, variables: Map<string, unknown>) {
        if (laterFails) throw new Error('mail server down');
        trail.push(`other:${JSON.stringify([variables.get('result'), variables.get('note') ?? null])}`);
        return { success: true };
    } } as never);
    engine.registerNodeExecutor({
        type: 'sign',
        descriptor: defineActionDescriptor({
            type: 'sign', version: '1.0.0', name: 'Sign', supportsPause: true, resumeAuthority: 'service',
        }),
        async execute(n: { id: string }) {
            trail.push('sign');
            return { success: true, suspend: true, correlation: `signature:${n.id}` };
        },
    } as never);
    for (const definition of FLOWS) engine.registerFlow(definition.name, definition as never);
    return { ql, engine };
}
type Process = Awaited<ReturnType<typeof boot>>;

const rows = async (p: Process) => (await p.ql.find(TABLE, { where: {}, context: SYSTEM } as never)) as Record<string, any>[];
const marksOf = async (p: Process, runId: string) => (await rows(p)).filter((r) => r.correlation === `advancing:${runId}`);
const pausedAt = async (p: Process, runId: string) => (await rows(p)).find((r) => r.id === runId)?.node_id;
const called = async (p: Process, flowName: string) =>
    (await rows(p)).find((r) => r.flow_name === flowName && r.status === 'paused')!.id as string;
const signed = (value: string) => ({ variables: { signed: value }, [RESUME_AUTHORITY_SERVICE]: true }) as never;
const note = { variables: { note: 'n' } } as never;
/** A resume that gives a result, a value and an output of its own. */
const own = { variables: { result: { signed: 'yes' }, note: 'own' }, output: { output: { signed: 'yes' }, signed: 'yes' } };

/** Hold `work`; answers its release. */
function holdWork(): () => void {
    let release!: () => void;
    hold = new Promise<void>((resolve) => { release = resolve; });
    return () => { hold = undefined; release(); };
}
const working = () => vi.waitFor(() => expect(trail).toContain('work'), { timeout: 5000, interval: 5 });

let a: Process;
let b: Process;

/** Set while the cases of one describe share its two processes. */
let shared = false;

async function bootBoth() {
    dir = mkdtempSync(join(tmpdir(), 'os-called-flow-'));
    a = await boot();
    b = await boot();
}
async function shutBoth() {
    for (const kernel of kernels.splice(0)) await kernel.shutdown().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
}

beforeEach(async () => {
    trail = [];
    hold = undefined;
    broken = laterFails = false;
    names = [];
    if (!shared) await bootBoth();
});

afterEach(async () => {
    if (!shared) await shutBoth();
});

async function start(name: string, inner = 'inner') {
    const started = await a.engine.execute(name, {} as never);
    expect(started.status).toBe('paused');
    return { outer: started.runId!, inner: await called(a, inner) };
}

describe('a calling flow waits for the flow it called', () => {
    it('that another resume takes just before its own does: refused, and told to read the calling run again', async () => {
        const runs = await start('outer');
        const release = holdWork();
        const find = b.ql.find.bind(b.ql);
        let reads = 0;
        let first: Promise<{ status?: string }> | undefined;
        vi.spyOn(b.ql, 'find').mockImplementation((async (object: string, query: any, ...rest: any[]) => {
            // The calling run's resume reads the called run twice before that run's own resume does.
            if (object === TABLE && query?.where?.id === runs.inner && ++reads === 3) {
                first = a.engine.resume(runs.inner, note);
                await working();
            }
            return (find as any)(object, query, ...rest);
        }) as never);
        expect(await b.engine.resume(runs.outer, note)).toMatchObject({
            success: false,
            code: 'RESUME_IN_PROGRESS',
            error: expect.stringMatching(/another resume has just taken .* Read the run again before resuming it$/),
        });
        release();
        expect((await first)?.status).toBe('paused');
        expect(trail).toEqual(['work', 'sign']);
        expect(await pausedAt(a, runs.outer)).toBe('call');
    });

    it.each([
        ['the called run was resumed through the calling run', 'outer'],
        ['the called run was resumed by its own id', 'inner'],
    ] as const)('while it is going on (%s), in either process, and a later resume is judged at its new pause', async (_name, target) => {
        const runs = await start('outer');
        const release = holdWork();
        const first = a.engine.resume(runs[target], note);
        await working();

        expect(await marksOf(b, runs.inner)).toHaveLength(1);
        for (const p of [a, b]) {
            const waiting = await p.engine.resume(runs.outer, note);
            expect(waiting).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
            // The process that resumes the calling run itself refuses at that run, before it reads the called one.
            expect(waiting.error).toContain(
                p === a && target === 'outer'
                    ? `Run '${runs.outer}' is already being resumed`
                    : `Once run '${runs.inner}' has parked again or ended, read the run again before resuming it`,
            );
        }
        expect(await pausedAt(b, runs.outer)).toBe('call');

        release();
        expect((await first).status).toBe('paused');
        expect(await pausedAt(b, runs.inner)).toBe('sign');
        expect(await marksOf(b, runs.inner)).toEqual([]);

        expect(await b.engine.resume(runs.outer, note)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
        expect(trail).toEqual(['work', 'sign']);

        expect((await b.engine.resume(runs.inner, signed('yes'))).success).toBe(true);
        expect(trail).toEqual(['work', 'sign', 'after:{"signed":"yes"}']);
        expect(await pausedAt(a, runs.outer)).toBeUndefined();
        expect(await marksOf(a, runs.inner)).toEqual([]);
    });

    it('at every level of a nested call', async () => {
        const started = await a.engine.execute('top', {} as never);
        const top = started.runId!;
        const [outer, inner] = [await called(a, 'outer'), await called(a, 'inner')];
        const release = holdWork();
        const first = a.engine.resume(top, note);
        await working();

        for (const id of [top, outer]) {
            expect(await b.engine.resume(id, note)).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        }
        release();
        await first;
        for (const id of [top, outer, inner]) {
            expect(await b.engine.resume(id, note)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
        }
        expect((await b.engine.resume(inner, signed('yes'))).success).toBe(true);
        expect(trail).toEqual(['work', 'sign', 'after:{"signed":"yes"}', 'after:{}']);
        expect((await rows(a)).filter((r) => r.status === 'running' || r.status === 'paused')).toEqual([]);
    });

    it('a called run that itself waits is marked while it goes on', async () => {
        const started = await a.engine.execute('top', {} as never);
        const [outer, inner] = [await called(a, 'outer'), await called(a, 'inner')];
        await a.engine.resume(started.runId!, note);
        let seen: unknown[] = [];
        a.engine.registerNodeExecutor({
            type: 'after',
            async execute() {
                if (seen.length === 0) seen = await marksOf(b, outer);
                return { success: true };
            },
        } as never);
        expect((await a.engine.resume(inner, signed('yes'))).success).toBe(true);
        expect(seen).toHaveLength(1);
    });

    it('when the calling run is an item of a map: it waits, and gets the result', async () => {
        const batch = await a.engine.execute('batch', {} as never);
        for (const [i, answer] of ['yes', 'no'].entries()) {
            trail = [];
            const [outer, inner] = [await called(a, 'outer'), await called(a, 'inner')];
            const release = holdWork();
            const first = a.engine.resume(inner, note);
            await working();
            expect(await marksOf(b, inner)).toHaveLength(1);
            for (const p of [a, b]) {
                expect(await p.engine.resume(outer, note)).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
                expect((await p.engine.resume(batch.runId!, note)).success).toBe(false);
            }
            expect([await pausedAt(b, outer), await pausedAt(b, batch.runId!)]).toEqual(['call', 'each']);
            release();
            await first;
            expect(await b.engine.resume(outer, note)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
            expect((await b.engine.resume(inner, signed(answer))).success).toBe(true);
            expect(trail.slice(0, 3)).toEqual(['work', 'sign', `after:{"signed":"${answer}"}`]);
            expect(trail).toHaveLength(i === 0 ? 3 : 4);
        }
        expect((await rows(a)).filter((r) => r.status === 'running' || r.status === 'paused')).toEqual([]);
    });

    it('an item of a map inside a called flow goes back to its map, also when its row carries the link of the call', async () => {
        for (const carriesCall of [false, true]) {
            trail = [];
            await a.engine.execute('round', {} as never);
            for (const answer of ['yes', 'no']) {
                const inner = await called(a, 'inner');
                const row = (await rows(a)).find((r) => r.id === inner)!;
                const context = JSON.parse(row.context_json);
                expect(context).toMatchObject({ $parentMapNode: 'each' });
                expect(context).not.toHaveProperty('$parentNodeId');
                if (carriesCall) {
                    await a.ql.update(TABLE, { context_json: JSON.stringify({ ...context, $parentNodeId: 'call' }) }, { where: { id: inner }, context: SYSTEM } as never);
                }
                expect((await b.engine.resume(inner, note)).status).toBe('paused');
                expect((await b.engine.resume(inner, signed(answer))).success).toBe(true);
            }
            expect(trail.slice(0, 4)).toEqual(['work', 'sign', 'work', 'sign']);
            expect(trail[4]).toBe('after:[{"signed":"yes"},{"signed":"no"}]');
            expect(trail).toHaveLength(6);
            expect((await rows(a)).filter((r) => r.status === 'running' || r.status === 'paused')).toEqual([]);
        }
    });

    it('and goes on once it has ended, with its history row or without', async () => {
        for (const keepHistory of [true, false]) {
            trail = [];
            const runs = await start('outer');
            expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
            await vi.waitFor(async () => {
                expect((await rows(a)).some((r) => r.id === `run_${runs.inner}` && r.status === 'cancelled')).toBe(true);
            });
            if (!keepHistory) await a.ql.delete(TABLE, { where: { id: `run_${runs.inner}` }, context: SYSTEM } as never);

            expect((await b.engine.resume(runs.outer, note)).success).toBe(true);
            expect(trail).toEqual(['after:null']);
        }
    });

    it.each([
        ['a value', 'judged', 'signing', own],
        ['a branch', 'judged_labels', 'signing', { ...own, branchLabel: 'signed' }],
        ['a form of the called run', 'judged_form', 'inner', { ...own, variables: { note: 'own' } }],
    ])('once it has ended with no result, nobody gives one in its place: %s', async (_name, caller, called, signal) => {
        for (const end of ['cancelled', 'failed', 'deleted']) {
            trail = [];
            const runs = await start(caller, called);
            expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
            const history = `run_${runs.inner}`;
            await vi.waitFor(async () => expect((await rows(a)).some((r) => r.id === history)).toBe(true));
            if (end === 'failed') await a.ql.update(TABLE, { id: history, status: 'failed' }, { context: SYSTEM } as never);
            if (end === 'deleted') await a.ql.delete(TABLE, { where: { id: history }, context: SYSTEM } as never);

            expect((await b.engine.resume(runs.outer, signal as never)).success).toBe(true);
            expect(trail.filter((step) => step !== 'sign')).toEqual(['other:[{"signed":"no"},null]']);
        }
    });

    it('also when that run really failed, and the calling run could not be read to end with it', async () => {
        const runs = await start('judged_form', 'inner');
        const find = a.ql.find.bind(a.ql);
        const outage = vi.spyOn(a.ql, 'find').mockImplementation(((object: string, query: any, ...rest: any[]) =>
            query?.where?.id === runs.outer ? Promise.reject(new Error('connection lost')) : (find as any)(object, query, ...rest)) as never);
        broken = true;
        expect((await a.engine.resume(runs.inner, note)).success).toBe(false);
        outage.mockRestore();
        await vi.waitFor(async () => expect((await rows(b)).find((r) => r.id === `run_${runs.inner}`)?.status).toBe('failed'));
        expect(await pausedAt(b, runs.outer)).toBe('call');

        expect((await b.engine.resume(runs.outer, { ...own, variables: { note: 'own' } } as never)).success).toBe(true);
        expect(trail).toEqual(['work', 'other:[{"signed":"no"},null]']);
    });

    it('and one level down, when the resume comes from the topmost calling run', async () => {
        const runs = await start('judged_top', 'signing');
        expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
        expect((await b.engine.resume(runs.outer, own as never)).success).toBe(true);
        expect(trail).toEqual(['sign', 'other:[{"signed":"no"},null]', 'after:{}']);
    });

    it.each([
        ['started directly', 'unnamed', []],
        ['called by a step that names one', 'unnamed_top', ['after:{}']],
        ['two calls down from a step that names one', 'unnamed_twice', ['after:{}', 'tell:[{"signed":"yes"},{}]']],
    ])('a step that names no output variable leaves every variable of its flow as it was: %s', async (_name, caller, then) => {
        await start(caller, 'signing');
        expect((await b.engine.resume(await called(a, 'signing'), signed('changed'))).success).toBe(true);
        expect(trail.filter((step) => step !== 'set' && step !== 'sign')).toEqual(['tell:[{"signed":"yes"},{"signed":"changed"}]', ...then]);
    });

    it.each([
        ['the default of the variable stands', 'judged_twice', true, 'other:[{"signed":"no"},null]'],
        ['with no default the condition that reads it ends the run as failed', 'judged_twice_no_default', false, undefined],
    ])('the result of an earlier call does not stand for it: %s', async (_name, caller, success, went) => {
        const started = await a.engine.execute(caller, {} as never);
        expect((await a.engine.resume(await called(a, 'signing'), signed('yes'))).success).toBe(true);
        expect((await rows(a)).find((r) => r.id === started.runId)?.node_id).toBe('call');
        expect(await a.engine.cancelRun(await called(a, 'signing'), 'withdrawn')).toBe(true);
        expect((await b.engine.resume(started.runId!)).success).toBe(success);
        expect(trail.filter((step) => step !== 'sign')).toEqual(went ? [went] : []);
        if (!success) await vi.waitFor(async () => expect((await rows(b)).find((r) => r.id === `run_${started.runId}`)?.status).toBe('failed'));
    });

    it('nor does the result of the same step the time before, or a value an earlier step set', async () => {
        const started = await a.engine.execute('judged_again', {} as never);
        expect((await a.engine.resume(await called(a, 'signing'), signed('yes'))).success).toBe(true);
        expect(await a.engine.cancelRun(await called(a, 'signing'), 'withdrawn')).toBe(true);
        expect((await b.engine.resume(started.runId!)).success).toBe(true);
        expect(trail.filter((step) => step !== 'sign')).toEqual(['set', 'after:{"signed":"yes"}', 'other:[{"signed":"no"},null]']);
    });

    it('and what a resume may not send is still refused: a reserved name, a branch the step does not have', async () => {
        const runs = await start('judged_labels', 'signing');
        expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
        for (const signal of [{ variables: { $x: 1 } }, { variables: { 'call.$x': 1 } }, { output: { $x: 1 } }, { variables: { 'a.constructor': 1 } }, { branchLabel: 'nope' }]) {
            expect(await b.engine.resume(runs.outer, signal as never)).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
            expect(await pausedAt(a, runs.outer)).toBe('call');
        }
    });

    it('shows the form the called run waits on, and its own row stays as it was', async () => {
        for (const context of [{}, { tenantId: DEFAULT_ORGANIZATION_ID }]) {
            const started = await a.engine.execute('wizard_caller', context as never);
            const caller = started.runId!;
            const row = async () => (await rows(b)).find((r) => r.id === caller);
            const before = await row();
            expect((await b.engine.getSuspendedScreen(caller))?.title).toBe('first');

            expect((await a.engine.resume(caller, { variables: { a: '1' } } as never)).screen?.title).toBe('second');
            for (const p of [a, b]) expect((await p.engine.getSuspendedScreen(caller))?.title).toBe('second');
            expect(await row()).toEqual(before);

            expect((await b.engine.resume(caller, { variables: { b: '2' } } as never)).success).toBe(true);
            for (const p of [a, b]) {
                expect(await p.engine.resume(caller, { variables: { b: '2' } } as never)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
                expect(await p.engine.getSuspendedScreen(caller)).toBeNull();
            }
        }
    });

    it('shows no form while the called run waits on anything else', async () => {
        const runs = await start('outer');
        expect((await b.engine.getSuspendedScreen(runs.outer))?.title).toBe('form');
        await a.engine.resume(runs.outer, note);
        for (const p of [a, b]) expect(await p.engine.getSuspendedScreen(runs.outer)).toBeNull();
    });

    it.each([
        ['a form', 'wizard_caller', 'wizard', { variables: { a: '1' } }, 'first'],
        ['anything else', 'outer', 'inner', { variables: { note: 'n' } }, 'form'],
    ])('shows the form the call first paused at once the called run is cancelled at %s, and checks a resume against it', async (_name, caller, name, form, first) => {
        const runs = await start(caller, name);
        await a.engine.resume(runs.outer, form as never);
        expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
        for (const p of [a, b]) {
            expect((await p.engine.getSuspendedScreen(runs.outer))?.title).toBe(first);
            expect(await p.engine.resume(runs.outer, { variables: { b: '2' } } as never)).toMatchObject({ success: false, code: 'INVALID_SCREEN_INPUT' });
        }
        expect((await b.engine.resume(runs.outer, form as never)).success).toBe(true);
        expect(trail[trail.length - 1]).toBe('after:null');
    });

    it('its result reaches the calling run while another resume of that run is being answered', async () => {
        for (let i = 0; i < 12; i++) {
            trail = [];
            const runs = await start('outer');
            await a.engine.resume(runs.inner, note);
            const ended = a.engine.resume(runs.inner, signed('yes'));
            for (let turn = 0; turn < i * 4; turn++) await Promise.resolve();
            const [, other] = await Promise.all([ended, a.engine.resume(runs.outer, note)]);
            expect(other.success).toBe(false);
            expect(trail).toEqual(['work', 'sign', 'after:{"signed":"yes"}']);
        }
    });
});

describe('a restored pause keeps the result that was handed to it', () => {
    /** `caller` took the result of `signing`, and the step after that failed. */
    async function stranded(caller: string, through: 'called' | 'caller' = 'called') {
        const started = await a.engine.execute(caller, {} as never);
        const outer = started.runId!;
        for (let left = caller === 'batch_signing' ? 2 : 1; left > 0; left--) {
            laterFails = left === 1;
            const inner = await called(a, 'signing');
            await a.engine.resume(through === 'called' ? inner : outer, signed('yes'));
        }
        await vi.waitFor(async () => expect((await rows(a)).some((r) => r.id === `run_${outer}` && r.status === 'failed')).toBe(true));
        laterFails = false;
        trail = [];
        return outer;
    }
    const other = { variables: { result: { signed: 'no' }, note: 'own' }, output: { output: { signed: 'no' } }, branchLabel: 'nope' };

    it.each([
        ['a called flow', 'judged', 'called', 'after:{"signed":"yes"}'],
        ['a called flow, resumed through the calling run', 'judged', 'caller', 'after:{"signed":"yes"}'],
        ['a batch, after its last item', 'batch_signing', 'called', 'after:[{"signed":"yes"},{"signed":"yes"}]'],
    ] as const)('and goes on with it, whatever the resume sends: %s', async (_name, caller, through, went) => {
        for (const p of [a, b]) for (const signal of [undefined, other]) {
            const outer = await stranded(caller, through);
            expect(await p.engine.restoreConsumedSuspension(outer)).toMatchObject({ restored: true });
            expect((await p.engine.resume(outer, signal as never)).success).toBe(true);
            expect(trail).toEqual([went]);
        }
    });

    it('as often as the step after it fails, and at every level of a nested call', async () => {
        const outer = await stranded('judged');
        for (const p of [a, b]) {
            await p.engine.restoreConsumedSuspension(outer);
            laterFails = true;
            expect((await p.engine.resume(outer)).status).toBe('stranded');
            laterFails = false;
            // The next process restores from the row, and a restore takes the pause off it: wait for this failure's own.
            await vi.waitFor(async () => expect((await rows(b)).find((r) => r.id === `run_${outer}`)!.variables_json).not.toBeNull());
        }
        await b.engine.restoreConsumedSuspension(outer);
        expect((await b.engine.resume(outer)).success).toBe(true);
        expect(trail).toEqual(['after:{"signed":"yes"}']);

        const top = await stranded('judged_top');
        expect((await b.engine.restoreConsumedSuspension(top)).chain).toHaveLength(2);
        expect((await b.engine.resume(top)).success).toBe(true);
        expect(trail).toEqual(['after:{"signed":"yes"}', 'after:{}']);
    });

    it('once: the next pause, and the next call of the same step, do not find it', async () => {
        const outer = await stranded('then_sign');
        await b.engine.restoreConsumedSuspension(outer);
        expect((await b.engine.resume(outer)).status).toBe('paused');
        expect((await rows(b)).find((r) => r.id === outer)).toMatchObject({ node_id: 'own', variables_json: expect.not.stringContaining('$handedOver') });

        const cycle = await stranded('judged_again');
        await b.engine.restoreConsumedSuspension(cycle);
        expect((await b.engine.resume(cycle)).status).toBe('paused');
        expect(await a.engine.cancelRun((await rows(a)).find((r) => r.id === cycle)!.correlation.slice('subflow:'.length), 'withdrawn')).toBe(true);
        expect((await b.engine.resume(cycle)).success).toBe(true);
        expect(trail).toEqual(['after:{"signed":"yes"}', 'sign', 'other:[{"signed":"no"},null]']);
    });

    it('a called run that was cancelled leaves none to keep', async () => {
        const runs = await start('judged', 'signing');
        expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
        laterFails = true;
        expect((await a.engine.resume(runs.outer)).status).toBe('stranded');
        laterFails = false;
        await vi.waitFor(async () => expect((await rows(a)).some((r) => r.id === `run_${runs.outer}`)).toBe(true));
        await b.engine.restoreConsumedSuspension(runs.outer);
        expect((await b.engine.resume(runs.outer, own as never)).success).toBe(true);
        expect(trail).toEqual(['sign', 'other:[{"signed":"no"},null]']);
    });

    it.each(['judged', 'batch_signing'])('with none kept for a run that completed, nothing moves, and the run is cancelled and started again: %s', async (caller) => {
        const outer = await stranded(caller);
        const history = (await rows(a)).find((r) => r.id === `run_${outer}`)!;
        const { $handedOver, ...variables } = JSON.parse(history.variables_json);
        expect($handedOver).toMatchObject({ output: { signed: 'yes' } });
        await a.ql.update(TABLE, { id: history.id, variables_json: JSON.stringify(variables) }, { context: SYSTEM } as never);
        await b.engine.restoreConsumedSuspension(outer);
        for (const signal of [undefined, own]) {
            expect(await b.engine.resume(outer, signal as never)).toMatchObject({
                success: false, code: 'RESUME_CHILD_PENDING', error: expect.stringMatching(/cancel run/),
            });
        }
        expect(trail).toEqual([]);
        expect(await b.engine.cancelRun(outer, 'start again')).toBe(true);
    });

    it('and while the history of the called run cannot be read, nothing moves and the same resume works later', async () => {
        const runs = await start('judged', 'signing');
        expect(await a.engine.cancelRun(runs.inner, 'withdrawn')).toBe(true);
        await vi.waitFor(async () => expect((await rows(a)).some((r) => r.id === `run_${runs.inner}`)).toBe(true));
        const find = b.ql.find.bind(b.ql);
        const outage = vi.spyOn(b.ql, 'find').mockImplementation(((object: string, query: any, ...rest: any[]) =>
            JSON.stringify(query?.where ?? {}).includes(`run_${runs.inner}`) ? Promise.reject(new Error('connection lost')) : (find as any)(object, query, ...rest)) as never);
        expect(await b.engine.resume(runs.outer)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
        expect(await pausedAt(a, runs.outer)).toBe('call');
        outage.mockRestore();
        expect((await b.engine.resume(runs.outer)).success).toBe(true);
        expect(trail).toEqual(['sign', 'other:[{"signed":"no"},null]']);
    });

    describe('a batch goes on only past an item it could read, whichever read of the resume fails, alone or with all after it', () => {
        // Every read the resume makes when none fails is a round of its own, so that no case pays for more than one.
        // The case `the rounds fail every read` holds these counts: change them where it says so.
        const READS = { 'with the last output kept': 6, 'with none kept': 3 };
        const kinds = Object.keys(READS) as (keyof typeof READS)[];
        const rounds = kinds.flatMap((kind) => ['alone', 'and all after it'].flatMap((which) =>
            Array.from({ length: READS[kind] }, (_, i) => [kind, i + 1, which] as const)));

        // Each round strands a run of its own, so one pair of processes serves them all.
        beforeAll(async () => {
            await bootBoth();
            shared = true;
        });
        afterEach(() => { vi.restoreAllMocks(); });
        afterAll(async () => {
            shared = false;
            await shutBoth();
        });

        /** A restored batch, and its row. */
        async function restored(kind: keyof typeof READS) {
            const outer = await stranded('batch_signing');
            if (kind === 'with none kept') {
                const history = (await rows(a)).find((r) => r.id === `run_${outer}`)!;
                const { $handedOver: _dropped, ...variables } = JSON.parse(history.variables_json);
                await a.ql.update(TABLE, { id: history.id, variables_json: JSON.stringify(variables) }, { context: SYSTEM } as never);
            }
            expect(await b.engine.restoreConsumedSuspension(outer)).toMatchObject({ restored: true });
            return { outer, parked: (await rows(b)).find((r) => r.id === outer)! };
        }
        /** Counts the reads `b` makes of the runs, and fails those `fails` names. */
        function watchReads(fails: (read: number) => boolean) {
            const find = b.ql.find.bind(b.ql);
            const watch = { reads: 0, end: () => spy.mockRestore() };
            const spy = vi.spyOn(b.ql, 'find').mockImplementation(((object: string, ...rest: any[]) =>
                object === TABLE && fails(++watch.reads) ? Promise.reject(new Error('connection lost')) : (find as any)(object, ...rest)) as never);
            return watch;
        }

        it.each(rounds)('%s: read %i %s', async (kind, place, which) => {
            const kept = kind === 'with the last output kept';
            const { outer, parked } = await restored(kind);

            const outage = watchReads((read) => read === place || (which === 'and all after it' && read > place));
            const first = await b.engine.resume(outer, other as never);
            // The last read of a run that went on is its history's, which the resume does not wait for.
            await vi.waitFor(() => expect(outage.reads, 'the read this round fails was never made').toBeGreaterThanOrEqual(place));
            outage.end();
            const at = `${outage.reads} reads, answered ${first.code ?? first.status}`;
            // With every read failing, there is nothing to go on.
            if (place === 1 && which === 'and all after it') expect(first.code, at).toBe('STORE_UNAVAILABLE');
            if (!first.success) {
                expect(trail, at).toEqual([]);
                expect((await rows(b)).find((r) => r.id === outer), at).toEqual(parked);
            }
            const last = first.success ? first : await b.engine.resume(outer, other as never);
            expect(last.success, at).toBe(kept);
            expect(trail, at).toEqual(kept ? ['after:[{"signed":"yes"},{"signed":"yes"}]'] : []);
            if (!kept) expect(last.code, at).toBe('RESUME_CHILD_PENDING');
        });

        it.each(kinds)('the rounds fail every read: %s', async (kind) => {
            const { outer } = await restored(kind);
            const watch = watchReads(() => false);
            const { success } = await b.engine.resume(outer, other as never);
            // Read through `a`, so that this wait is not counted.
            if (success) await vi.waitFor(async () => expect((await rows(a)).find((r) => r.id === `run_${outer}`)?.status).toBe('completed'));
            watch.end();
            expect(watch.reads, `a resume ${kind} makes ${watch.reads} reads and the rounds above fail the first ${READS[kind]}: set READS['${kind}'] to ${watch.reads}`).toBe(READS[kind]);
        });
    });

    it.each(['judged', 'batch_signing'])('is no variable of the run, for a step or for a read of the run: %s', async (caller) => {
        const outer = await stranded(caller);
        const seen = async () => JSON.stringify([
            await b.engine.getRun(outer), await b.engine.listRuns(caller), b.engine.listSuspendedRuns(), await b.engine.suspensionOf(outer),
        ]);
        expect(await seen()).not.toContain('handedOver');
        await b.engine.restoreConsumedSuspension(outer);
        expect(await seen()).not.toContain('handedOver');
        expect(await b.engine.resume(outer, { variables: { $handedOver: { runId: 'x' } } } as never)).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
        names = [];
        expect((await b.engine.resume(outer)).success).toBe(true);
        expect(names).toContain('result');
        expect(names.filter((name) => name.includes('handedOver'))).toEqual([]);
        expect(await seen()).not.toContain('handedOver');
    });
});

describe('a stored pause', () => {
    it.each([
        ['', false],
        [' and the store could not be read right after', true],
    ])('is served from the store by every process, also when its save answered an error%s', async (_name, unreadable) => {
        const started = await a.engine.execute('wizard', {} as never);
        const insert = a.ql.insert.bind(a.ql);
        let lost: { mockRestore(): void } | undefined;
        const spy = vi.spyOn(a.ql, 'insert').mockImplementation((async (object: string, data: any, options: any) => {
            const stored = await insert(object, data, options);
            if (object !== TABLE || data?.id !== started.runId) return stored;
            if (unreadable) lost = vi.spyOn(a.ql, 'find').mockRejectedValue(new Error('connection lost'));
            throw new Error('connection lost');
        }) as never);
        expect((await a.engine.resume(started.runId!, { variables: { a: '1' } } as never)).screen?.title).toBe('second');
        spy.mockRestore();
        lost?.mockRestore();
        expect((await b.engine.resume(started.runId!, { variables: { b: '2' } } as never)).success).toBe(true);
        await vi.waitFor(async () => expect((await rows(b)).some((r) => r.id === `run_${started.runId}`)).toBe(true));
        for (const p of [a, b]) {
            expect(await p.engine.hasSuspendedRun(started.runId!)).toBe(false);
            expect(await p.engine.resume(started.runId!, { variables: { b: '2' } } as never)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        }
    });
});

describe('the mark of a called run going on', () => {
    it('is stored before the pause is taken: with no mark, nothing is taken and the same resume works later', async () => {
        const runs = await start('outer');
        const insert = a.ql.insert.bind(a.ql);
        const spy = vi.spyOn(a.ql, 'insert').mockImplementation(((object: string, data: any, options: any) =>
            object === TABLE && data?.status === 'running' ? Promise.reject(new Error('disk full')) : insert(object, data, options)) as never);
        expect(await a.engine.resume(runs.outer, note)).toMatchObject({ success: false, code: 'STORE_UNAVAILABLE' });
        expect([await pausedAt(b, runs.inner), await pausedAt(b, runs.outer)]).toEqual(['form', 'call']);
        expect(trail).toEqual([]);
        spy.mockRestore();
        expect((await a.engine.resume(runs.outer, note)).status).toBe('paused');
        expect(trail).toEqual(['work', 'sign']);
    });

    it.each([
        ['by its own id', 'inner'],
        ['through the calling run', 'outer'],
    ] as const)('stays when the called run ended %s and its result was not handed on: the calling run waits until it is cancelled', async (_name, target) => {
        const runs = await start('outer');
        await a.engine.resume(runs.inner, note);
        const remove = a.ql.delete.bind(a.ql);
        const spy = vi.spyOn(a.ql, 'delete').mockImplementation(((object: string, options: any) =>
            object === TABLE && options?.where?.id === runs.outer ? Promise.reject(new Error('connection lost')) : remove(object, options)) as never);
        await a.engine.resume(runs[target], signed('yes'));
        spy.mockRestore();
        expect(await pausedAt(b, runs.inner)).toBeUndefined();

        for (const p of [a, b]) {
            expect(await p.engine.resume(runs.outer, note)).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        }
        expect(await pausedAt(b, runs.outer)).toBe('call');
        expect(trail).toEqual(['work', 'sign']);
        expect(await b.engine.cancelRun(runs.outer, 'given up')).toBe(true);
        expect(await marksOf(b, runs.inner)).toEqual([]);
    });

    it('is one per resume: the one that did not get the run removes its own and leaves the other', async () => {
        const runs = await start('outer');
        const release = holdWork();
        const both = [a, b].map((p) => p.engine.resume(runs.inner, note));
        await working();
        const second = await Promise.race(both);
        expect(second.success).toBe(false);
        expect(await marksOf(a, runs.inner)).toHaveLength(1);
        release();
        await Promise.all(both);
        expect(trail).toEqual(['work', 'sign']);
        expect(await marksOf(a, runs.inner)).toEqual([]);
    });

    it('stays while the new pause is held in one process only, and goes with the next one', async () => {
        const runs = await start('outer');
        const insert = a.ql.insert.bind(a.ql);
        const spy = vi.spyOn(a.ql, 'insert').mockImplementation(((object: string, data: any, options: any) =>
            object === TABLE && data?.id === runs.inner ? Promise.reject(new Error('disk full')) : insert(object, data, options)) as never);
        expect((await a.engine.resume(runs.inner, note)).status).toBe('paused');
        spy.mockRestore();

        expect(await marksOf(b, runs.inner)).toHaveLength(1);
        expect(await b.engine.resume(runs.outer, note)).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        expect(await a.engine.resume(runs.outer, note)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });

        expect((await a.engine.resume(runs.inner, signed('yes'))).success).toBe(true);
        expect(trail[trail.length - 1]).toBe('after:{"signed":"yes"}');
        expect(await marksOf(b, runs.inner)).toEqual([]);
    });

    const strayMark = (p: Process, runId: string) => p.ql.insert(TABLE, {
        id: `adv_stopped_${runId}`, flow_name: 'inner', node_id: 'form', status: 'running',
        correlation: `advancing:${runId}`, started_at: new Date().toISOString(),
    }, { context: SYSTEM } as never);

    it('left by a stopped process does not hold back a called run that has its pause, nor its result', async () => {
        const runs = await start('outer');
        await strayMark(a, runs.inner);
        expect((await b.engine.resume(runs.outer, note)).status).toBe('paused');
        expect((await b.engine.resume(runs.inner, signed('yes'))).success).toBe(true);
        expect(trail).toEqual(['work', 'sign', 'after:{"signed":"yes"}']);
        expect((await marksOf(a, runs.inner)).map((r) => r.id)).toEqual([`adv_stopped_${runs.inner}`]);
    });

    it('left with no pause keeps the calling run waiting, names the way out, and goes when that run is cancelled', async () => {
        const runs = await start('outer');
        await strayMark(a, runs.inner);
        await a.ql.delete(TABLE, { where: { id: runs.inner }, context: SYSTEM } as never);

        const waiting = await b.engine.resume(runs.outer, note);
        expect(waiting).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        expect(waiting.error).toContain(`cancel run '${runs.outer}'`);

        expect(await b.engine.cancelRun(runs.outer, 'stopped')).toBe(true);
        expect(await marksOf(a, runs.inner)).toEqual([]);
    });

    it('is no run of its own: not listed, not counted, not restored, not swept', async () => {
        const runs = await start('outer');
        const release = holdWork();
        const first = a.engine.resume(runs.inner, note);
        await working();
        const [mark] = await marksOf(b, runs.inner);

        expect((await b.engine.listRuns('inner')).map((r) => r.id)).not.toContain(mark!.id);
        expect(await b.engine.getRun(mark!.id)).toBeNull();
        expect(await b.engine.resume(mark!.id, note)).toMatchObject({ success: false, code: 'RUN_NOT_FOUND' });
        expect(await b.engine.hasSuspendedRun(runs.inner)).toBe(false);
        expect(await b.engine.restoreConsumedSuspension(runs.inner)).toMatchObject({ restored: false });
        const swept = (SysAutomationRun as any).lifecycle.retention.onlyWhen.status.$in as string[];
        expect(swept).not.toContain(mark!.status);

        // A process that starts meanwhile leaves it as it is.
        const c = await boot();
        expect(await marksOf(c, runs.inner)).toEqual([mark]);
        release();
        await first;
        expect(await marksOf(c, runs.inner)).toEqual([]);
    });
});

describe('a paused run goes on only when the pause it takes allows the caller', () => {
    const take = (p: Process, runId: string, signal: object) =>
        (p.engine as any).resumeInternal(runId, signal, false) as ReturnType<AutomationEngine['resume']>;

    it('the pause a resume takes is asked the question the door asks, whoever built the signal', async () => {
        const started = await a.engine.execute('inner', {} as never);
        const runId = started.runId!;
        await a.engine.resume(runId, note);
        for (const signal of [{}, note, engineBuilt({ output: { output: {} } })]) {
            expect(await take(b, runId, signal)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
        }
        expect(await pausedAt(a, runId)).toBe('sign');
        expect((await b.engine.resume(runId, signed('yes'))).success).toBe(true);
    });

    it('a signal that tells the end of one run takes only the pause that waits for that run', async () => {
        await a.engine.execute('round', {} as never);
        const [round, batch, item] = [await called(a, 'round'), await called(a, 'batch_inner'), await called(a, 'inner')];
        const before = await rows(b);
        for (const runId of [round, batch, item]) {
            for (const ended of [undefined, 'run_of_another']) {
                const told = engineBuilt({ output: { output: { signed: 'other' } }, variables: { 'each.$mapItemDone': true } } as never, ended);
                expect(await take(b, runId, told)).toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
            }
        }
        expect(await rows(b)).toEqual(before);
    });

    it('past a cancelled item a map goes on by one item, and the calling run gets the map\'s result', async () => {
        const started = await a.engine.execute('round', {} as never);
        const round = started.runId!;
        const own = { output: { output: 'own' }, variables: { result: 'own' } } as never;
        for (const left of [1, 0]) {
            const item = await called(a, 'inner');
            expect(await b.engine.resume(round, own)).toMatchObject({ success: false, code: 'RESUME_CHILD_PENDING' });
            expect(await a.engine.cancelRun(item, 'withdrawn')).toBe(true);
            await vi.waitFor(async () => expect((await rows(a)).some((r) => r.id === `run_${item}` && r.status === 'cancelled')).toBe(true));
            expect((await b.engine.resume(round, own)).success).toBe(true);
            expect((await rows(a)).filter((r) => r.flow_name === 'inner' && r.status === 'paused')).toHaveLength(left);
        }
        expect(trail).toEqual([expect.stringMatching(/^after:\[\{.*\},\{.*\}\]$/), 'after:{}']);
        expect(trail[0]).not.toContain('own');
    });

    it('and a calling run stays parked when its called run answers so', async () => {
        const runs = await start('outer');
        await a.engine.resume(runs.inner, note);
        expect(await take(b, runs.outer, note)).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
        expect([await pausedAt(a, runs.inner), await pausedAt(a, runs.outer)]).toEqual(['sign', 'call']);
    });
});

describe('ordinary resumes', () => {
    it('a wizard inside a called flow takes one step per submit', async () => {
        const runs = await start('wizard_caller', 'wizard');
        expect((await b.engine.resume(runs.outer, { variables: { a: '1' } })).screen?.nodeId).toBe('second');
        expect((await a.engine.resume(runs.outer, { variables: { b: '2' } })).success).toBe(true);
        expect(trail).toEqual(['after:null']);
        expect((await rows(a)).filter((r) => r.status === 'running' || r.status === 'paused')).toEqual([]);
    });

    it('one form submitted twice moves the run once', async () => {
        const runs = await start('outer');
        const answers = await Promise.all([a.engine.resume(runs.outer, note), a.engine.resume(runs.outer, note)]);
        expect(answers.filter((r) => r.success)).toHaveLength(1);
        expect(trail).toEqual(['work', 'sign']);
    });

    it('a run no flow called writes no mark', async () => {
        const started = await a.engine.execute('inner', {} as never);
        const release = holdWork();
        const first = a.engine.resume(started.runId!, note);
        await working();
        expect(await marksOf(a, started.runId!)).toEqual([]);
        release();
        await first;
    });
});
