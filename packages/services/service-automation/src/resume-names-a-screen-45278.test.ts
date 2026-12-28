// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An answer to a form that names the form it answers (`ResumeSignal.screenNodeId`)
 * is taken by that form and by no other.
 *
 * One answer sent twice reaches the run twice. The first moves it on; without a
 * name the second is taken by whatever form the run shows next, so a field of
 * the same name is filled with the earlier form's value, and a confirmation with
 * no fields is confirmed by an answer that carries no values. The last case of
 * the first block keeps that reading for an answer that names no form.
 *
 * Every case runs on an engine that keeps its runs in memory and on one that
 * keeps them in a database. Two processes are two engines over one SQLite file,
 * each with its own connection.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { defineActionDescriptor } from '@objectstack/spec/automation';
import { RESUME_AUTHORITY_SERVICE } from '@objectstack/spec/contracts';

import { registerMapNode } from './builtin/map-node.js';
import { registerScreenNodes } from './builtin/screen-nodes.js';
import { registerSubflowNode } from './builtin/subflow-node.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { AutomationEngine } from './engine.js';
import type { SuspendedRunStore } from './engine-resume.js';
import { ObjectStoreSuspendedRunStore } from './suspended-run-store.js';
import { SysAutomationRun } from './sys-automation-run.object.js';

const logger = { info() {}, warn() {}, error() {}, debug() {}, child() { return logger; } } as never;

const node = (id: string, type: string, config?: object) => ({ id, type, label: id, ...(config ? { config } : {}) });
const form = (id: string, ...names: string[]) =>
    node(id, 'screen', { title: id, fields: names.map((name) => ({ name, label: name, type: 'text', required: true })) });
/** A form with no fields: a text and a button. */
const message = (id: string) => node(id, 'screen', { title: id, description: 'Please confirm.' });
const flow = (name: string, nodes: Array<{ id: string }>) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name, label: name, type: 'autolaunched', variables: [], nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
    };
};

const FLOWS = [
    flow('claim', [form('amount', 'amount'), message('confirm'), node('submit', 'mark')]),
    flow('review', [form('employee', 'reason'), form('manager', 'reason'), node('decided', 'mark')]),
    flow('then_approval', [form('employee', 'reason'), node('approve', 'decision_step'), node('decided', 'mark')]),
    flow('then_event', [form('employee', 'reason'), node('event', 'event_step'), node('decided', 'mark')]),
    flow('wizard', [form('first', 'one'), form('second', 'two')]),
    flow('caller', [form('intro', 'topic'), node('call', 'subflow', { flowName: 'wizard' }), node('after', 'mark')]),
    flow('outer', [node('call_caller', 'subflow', { flowName: 'caller' }), node('after', 'mark')]),
    flow('batch', [
        node('each', 'map', { collection: { dialect: 'cel', source: '[1, 2]' }, flowName: 'wizard' }),
        node('after', 'mark'),
    ]),
];

/** The steps after the forms that ran, with the `reason` they read, in either process. */
let ran: Array<[step: string, reason: unknown]>;
/** Whether the next step after a form fails. */
let failNext = false;

function engineOver(store?: SuspendedRunStore): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    const pausing = (type: string, resumeAuthority: 'any' | 'service') => engine.registerNodeExecutor({
        type,
        descriptor: defineActionDescriptor({ type, version: '1.0.0', name: type, supportsPause: true, resumeAuthority }),
        async execute() { return { success: true, suspend: true }; },
    });
    pausing('decision_step', 'service');
    pausing('event_step', 'any');
    engine.registerNodeExecutor({
        type: 'mark',
        async execute(step, variables) {
            if (failNext) {
                failNext = false;
                return { success: false, error: 'down' };
            }
            ran.push([step.id, variables.get('reason')]);
            return { success: true };
        },
    });
    const ctx = { logger, getService() { throw new Error('none'); } } as never;
    registerScreenNodes(engine, ctx);
    registerMapNode(engine, ctx);
    registerSubflowNode(engine, ctx);
    for (const definition of FLOWS) engine.registerFlow(definition.name, definition as never);
    engine.sealNodeTypeVocabulary();
    return engine;
}

const cleanups: Array<() => Promise<void> | void> = [];
beforeEach(() => { ran = []; failNext = false; });
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

/** Boots processes over one new database. `afterRead` is told of each run a process read there. */
function database(): (afterRead?: () => Promise<void>) => Promise<AutomationEngine> {
    const dir = mkdtempSync(join(tmpdir(), 'names-a-screen-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    return async (afterRead) => {
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        const ql = new ObjectQL();
        ql.registerDriver(driver, true);
        ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation', '@objectstack/service-automation');
        await installDefaultOrganization(ql);
        await ql.syncSchemas();
        const store = new ObjectStoreSuspendedRunStore(ql as never, logger);
        if (afterRead) {
            const load = store.load.bind(store);
            store.load = async (runId) => {
                const read = await load(runId);
                await afterRead();
                return read;
            };
        }
        return engineOver(store);
    };
}

/** The refusal of an answer whose form the run has left. */
const MOVED_ON = { success: false, code: 'RESUME_IN_PROGRESS' };
const start = async (engine: AutomationEngine, name: string) => {
    const started = await engine.execute(name, {});
    expect(started).toMatchObject({ success: true, status: 'paused' });
    return started.runId!;
};
const shown = async (engine: AutomationEngine, runId: string) => (await engine.getSuspendedScreen(runId))?.nodeId;
/** What the run holds, as its next step would read it. */
const held = async (engine: AutomationEngine, runId: string) =>
    (await engine.listSuspendedRunsDurable()).find((run) => run.runId === runId);

describe.each(['memory', 'database'] as const)('an answer that names its form, on an engine that keeps runs in the %s', (kind) => {
    let engine: AutomationEngine;
    beforeEach(async () => { engine = kind === 'memory' ? engineOver() : await database()(); });

    it('sent twice, does not confirm a form with no fields', async () => {
        const runId = await start(engine, 'claim');
        await engine.resume(runId, { variables: { amount: '120' }, screenNodeId: 'amount' });
        const before = await held(engine, runId);

        // No values, so nothing but the name tells it from a confirmation.
        const late = await engine.resume(runId, { variables: {}, screenNodeId: 'amount' });

        expect(late).toMatchObject(MOVED_ON);
        expect(late.error).toContain("'amount'");
        expect(late.error).toContain("'confirm'");
        expect(await shown(engine, runId)).toBe('confirm');
        expect(await held(engine, runId)).toEqual(before);
        expect(ran).toEqual([]);

        expect(await engine.resume(runId, { screenNodeId: 'confirm' })).toMatchObject({ success: true });
        expect(ran).toHaveLength(1);
    });

    it('sent twice, does not fill a field of the same name on the next form', async () => {
        const runId = await start(engine, 'review');
        const answer = { variables: { reason: 'taxi' }, screenNodeId: 'employee' };
        await engine.resume(runId, answer);
        const before = await held(engine, runId);

        expect(await engine.resume(runId, answer)).toMatchObject(MOVED_ON);
        expect(await shown(engine, runId)).toBe('manager');
        expect(await held(engine, runId)).toEqual(before);

        await engine.resume(runId, { variables: { reason: 'approved' }, screenNodeId: 'manager' });
        expect(ran).toEqual([['decided', 'approved']]);
    });

    it('is told the run has moved on, whatever else the answer would be refused for', async () => {
        const runId = await start(engine, 'claim');
        await engine.resume(runId, { variables: { amount: '120' }, screenNodeId: 'amount' });
        // `amount` is no field of `confirm`, and no step has this branch.
        for (const more of [{ variables: { amount: '120' } }, { branchLabel: 'nowhere' }, { variables: { $runId: 'x' } }]) {
            expect(await engine.resume(runId, { ...more, screenNodeId: 'amount' })).toMatchObject(MOVED_ON);
        }
        expect(await shown(engine, runId)).toBe('confirm');
    });

    it.each(['unknown', '', 7 as never])('that names %j, no form of the run, is refused and nothing moves', async (screenNodeId) => {
        const runId = await start(engine, 'claim');
        const refused = await engine.resume(runId, { variables: { amount: '120' }, screenNodeId });
        expect(refused).toMatchObject(MOVED_ON);
        expect(refused.error).toContain(`Run '${runId}' is not at screen '${screenNodeId}'`);
        expect(await shown(engine, runId)).toBe('amount');
    });

    it('is refused at a step that shows no form, by the id of that step too', async () => {
        const approval = await start(engine, 'then_approval');
        await engine.resume(approval, { variables: { reason: 'taxi' }, screenNodeId: 'employee' });
        const event = await start(engine, 'then_event');
        await engine.resume(event, { variables: { reason: 'taxi' }, screenNodeId: 'employee' });

        for (const [runId, step] of [[approval, 'approve'], [event, 'event']] as const) {
            for (const screenNodeId of ['employee', step]) {
                expect(await engine.resume(runId, { screenNodeId })).toMatchObject(MOVED_ON);
            }
            expect(await held(engine, runId)).toMatchObject({ nodeId: step });
        }
        // Without a name both are judged as before.
        expect(await engine.resume(approval, {})).toMatchObject({ success: false, code: 'PERMISSION_DENIED' });
        expect(await engine.resume(event, {})).toMatchObject({ success: true });
        expect(await engine.resume(approval, { [RESUME_AUTHORITY_SERVICE]: true })).toMatchObject({ success: true });
    });

    it('through the run that called the form\'s flow, names the called flow\'s form', async () => {
        const runId = await start(engine, 'caller');
        await engine.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
        expect(await shown(engine, runId)).toBe('first');

        // The calling run's own earlier form, and the step it waits at.
        for (const screenNodeId of ['intro', 'call', 'second']) {
            expect(await engine.resume(runId, { variables: { one: '1' }, screenNodeId })).toMatchObject(MOVED_ON);
            expect(await shown(engine, runId)).toBe('first');
        }

        await engine.resume(runId, { variables: { one: '1' }, screenNodeId: 'first' });
        expect(await shown(engine, runId)).toBe('second');
        // The calling run's row still carries the form the call first paused at.
        expect(await engine.resume(runId, { variables: { one: '1' }, screenNodeId: 'first' })).toMatchObject(MOVED_ON);
        expect(await shown(engine, runId)).toBe('second');

        expect(await engine.resume(runId, { variables: { two: '2' }, screenNodeId: 'second' })).toMatchObject({ success: true });
        expect(ran).toHaveLength(1);
    });

    it('by the called run\'s own id, names the same form', async () => {
        const runId = await start(engine, 'caller');
        await engine.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
        const called = (await held(engine, runId))!.correlation!.slice('subflow:'.length);
        await engine.resume(called, { variables: { one: '1' }, screenNodeId: 'first' });
        expect(await engine.resume(called, { variables: { one: '1' }, screenNodeId: 'first' })).toMatchObject(MOVED_ON);
        expect(await engine.resume(called, { variables: { two: '2' }, screenNodeId: 'second' })).toMatchObject({ success: true });
        expect(ran).toHaveLength(1);
    });

    it('where the called run was cancelled, names the form the run still shows', async () => {
        const runId = await start(engine, 'caller');
        await engine.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
        await engine.cancelRun((await held(engine, runId))!.correlation!.slice('subflow:'.length), 'test');

        expect(await shown(engine, runId)).toBe('first');
        expect(await engine.resume(runId, { variables: { one: '1' }, screenNodeId: 'intro' })).toMatchObject(MOVED_ON);
        expect(ran).toEqual([]);
        expect(await engine.resume(runId, { variables: { one: '1' }, screenNodeId: 'first' })).toMatchObject({ success: true });
        expect(ran).toHaveLength(1);
    });

    it('where the innermost of three runs was cancelled, is refused by the id the caller sent', async () => {
        const runId = await start(engine, 'outer');
        await engine.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
        const middle = (await held(engine, runId))!.correlation!.slice('subflow:'.length);
        await engine.cancelRun((await held(engine, middle))!.correlation!.slice('subflow:'.length), 'test');

        const refused = await engine.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
        expect(refused).toMatchObject(MOVED_ON);
        expect(refused.error).toContain(`Run '${runId}' is not at screen 'intro'`);
        expect(refused.error).not.toContain(middle);
        expect(refused.durationMs).toEqual(expect.any(Number));
        expect(ran).toEqual([]);
    });

    it('where a restored run holds the called run\'s result, goes on with that result and is stored nowhere', async () => {
        const runId = await start(engine, 'caller');
        await engine.resume(runId, { variables: { topic: 'x' } });
        await engine.resume(runId, { variables: { one: '1' } });
        failNext = true;
        const last = { variables: { two: '2' }, screenNodeId: 'second' };
        expect(await engine.resume(runId, last)).toMatchObject({ success: false });
        await engine.restoreConsumedSuspension(runId);

        expect(await engine.resume(runId, last)).toMatchObject({ success: true });
        expect(ran.map(([step]) => step)).toEqual(['after']);
    });

    it('at a batch, is sent to the item that waits, and is refused once that item is gone', async () => {
        const runId = await start(engine, 'batch');
        const item = (await held(engine, runId))!.correlation!.slice('map:'.length);
        for (const screenNodeId of ['first', 'second', undefined]) {
            expect(await engine.resume(runId, { screenNodeId })).toMatchObject({ success: false, code: 'RESUME_CHILD_PENDING' });
        }
        await engine.resume(item, { variables: { one: '1' }, screenNodeId: 'first' });
        expect(await engine.resume(item, { variables: { one: '1' }, screenNodeId: 'first' })).toMatchObject(MOVED_ON);

        await engine.cancelRun(item, 'test');
        expect(await engine.resume(runId, { screenNodeId: 'second' })).toMatchObject(MOVED_ON);
        expect((await held(engine, runId))!.correlation).toBe(`map:${item}`);
        // Without a name the batch goes on past the cancelled item, as before.
        expect(await engine.resume(runId, {})).toMatchObject({ success: true, status: 'paused' });
    });

    it('that names no form is taken by the form the run shows, as before', async () => {
        const claim = await start(engine, 'claim');
        await engine.resume(claim, { variables: { amount: '120' } });
        expect(await engine.resume(claim, { variables: {} })).toMatchObject({ success: true });
        const review = await start(engine, 'review');
        await engine.resume(review, { variables: { reason: 'taxi' } });
        expect(await engine.resume(review, { variables: { reason: 'taxi' } })).toMatchObject({ success: true });
        expect(ran.map(([step]) => step)).toEqual(['submit', 'decided']);
        expect(ran[1]).toEqual(['decided', 'taxi']);
    });
});

describe('an answer that names its form, in two processes over one database', () => {
    let a: AutomationEngine;
    let b: AutomationEngine;
    beforeEach(async () => {
        const boot = database();
        a = await boot();
        b = await boot();
    });

    it('sent again to the other process, is refused there', async () => {
        const runId = await start(a, 'review');
        const answer = { variables: { reason: 'taxi' }, screenNodeId: 'employee' };
        expect(await a.resume(runId, answer)).toMatchObject({ success: true, status: 'paused' });
        expect(await b.resume(runId, answer)).toMatchObject(MOVED_ON);
        expect(await shown(a, runId)).toBe('manager');
        expect(await b.resume(runId, { variables: { reason: 'approved' }, screenNodeId: 'manager' })).toMatchObject({ success: true });
        expect(ran).toEqual([['decided', 'approved']]);
    });

    it('that was judged while its form still showed, is refused by the pause it would take', async () => {
        const boot = database();
        const other = await boot();
        let meanwhile: (() => Promise<unknown>) | undefined;
        const late = await boot(async () => {
            const move = meanwhile;
            meanwhile = undefined;
            await move?.();
        });
        const runId = await start(other, 'claim');
        // The other process takes the first copy between the two reads of the second.
        meanwhile = async () => expect(await other.resume(runId, { variables: { amount: '120' }, screenNodeId: 'amount' }))
            .toMatchObject({ success: true, status: 'paused' });
        expect(await late.resume(runId, { variables: {}, screenNodeId: 'amount' })).toMatchObject(MOVED_ON);
        expect(meanwhile).toBeUndefined();
        expect(await shown(other, runId)).toBe('confirm');
        expect(ran).toEqual([]);
    });

    it('that a called run refuses, is refused by the id the caller sent', async () => {
        const boot = database();
        const other = await boot();
        let reads = 0;
        let moveAt = 0;
        let move: (() => Promise<unknown>) | undefined;
        const late = await boot(async () => { if (++reads === moveAt) await move?.(); });
        const answer = { variables: { one: '1' }, screenNodeId: 'first' };
        // The other process gets in after each read of the late copy but the last,
        // where the late copy loses the claim instead.
        for (const at of [1, 2, 3, 4]) {
            const runId = await start(other, 'caller');
            await other.resume(runId, { variables: { topic: 'x' }, screenNodeId: 'intro' });
            [reads, moveAt, move] = [0, at, () => other.resume(runId, answer)];
            const refused = await late.resume(runId, answer);
            expect(refused).toMatchObject(MOVED_ON);
            expect(refused.error).toContain(`Run '${runId}' is not at screen 'first'`);
            expect(await shown(other, runId)).toBe('second');
        }
        expect(ran).toEqual([]);
    });

    it('sent to both at once, is taken once', async () => {
        for (let round = 0; round < 10; round++) {
            const runId = await start(round % 2 ? a : b, 'claim');
            const answer = () => ({ variables: { amount: '120' }, screenNodeId: 'amount' });
            const late = () => ({ variables: {}, screenNodeId: 'amount' });
            const [first, second] = await Promise.all([a.resume(runId, answer()), b.resume(runId, answer())]);
            expect([first, second].filter((r) => r.success)).toHaveLength(1);
            expect([first, second].find((r) => !r.success)).toMatchObject(MOVED_ON);
            // And two late copies while nobody has confirmed.
            for (const refused of await Promise.all([a.resume(runId, late()), b.resume(runId, late())])) {
                expect(refused).toMatchObject(MOVED_ON);
            }
            expect(await shown(a, runId)).toBe('confirm');
        }
        expect(ran).toEqual([]);
    });
});
