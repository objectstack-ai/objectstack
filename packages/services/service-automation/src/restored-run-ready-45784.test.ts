// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A run that was restored after the flow it called had ended holds that flow's
 * result, and asks for nothing more: it shows no form, it says that it only
 * needs to be continued, and a resume that sends values is told that they were
 * not used.
 *
 * Such a run used to show the called flow's first form, empty. An answer
 * changed there was accepted with success and dropped.
 *
 * Every case runs on an engine that keeps its runs in memory and on one that
 * keeps them in a SQLite database.
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';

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
const form = (id: string, name: string) =>
    node(id, 'screen', { title: id, fields: [{ name, label: name, type: 'text', required: true }] });
/** A form with no fields: a text and a button, so an empty answer is a complete one. */
const confirmation = (id: string) => node(id, 'screen', { title: id, description: 'Please confirm.' });
const flow = (name: string, nodes: Array<{ id: string }>, variables: object[] = []) => {
    const all = [node('start', 'start'), ...nodes, node('end', 'end')];
    return {
        name, label: name, type: 'autolaunched', variables, nodes: all,
        edges: all.slice(1).map((n, i) => ({ id: `${all[i]!.id}_${n.id}`, source: all[i]!.id, target: n.id })),
    };
};
const given = (name: string) => ({ name, type: 'text', isOutput: true });

const FLOWS = [
    flow('wizard', [form('first', 'one'), form('second', 'two')], [given('one'), given('two')]),
    flow('caller', [node('call', 'subflow', { flowName: 'wizard', outputVariable: 'called' }), node('after', 'mark')]),
    flow('middle', [node('inner', 'subflow', { flowName: 'wizard', outputVariable: 'called' }), node('within', 'mark')]),
    flow('outer', [node('call', 'subflow', { flowName: 'middle' }), node('after', 'mark')]),
    flow('batch', [
        node('each', 'map', { collection: { dialect: 'cel', source: '[1, 2]' }, flowName: 'wizard' }),
        node('after', 'mark'),
    ]),
    flow('caller_then_confirm', [
        node('call', 'subflow', { flowName: 'wizard' }), node('between', 'mark'), confirmation('confirm'), node('after', 'mark'),
    ]),
    flow('batch_then_confirm', [
        node('each', 'map', { collection: { dialect: 'cel', source: '[1]' }, flowName: 'wizard' }),
        node('between', 'mark'), confirmation('confirm'), node('after', 'mark'),
    ]),
    flow('own_form', [form('employee', 'reason'), node('after', 'mark')]),
];

/** The steps after the forms that ran, with what they read. */
let ran: Array<{ step: string; one: unknown; called: unknown; reason: unknown }>;
/** Whether the next step after a form fails. */
let failNext = false;

function engineOver(store?: SuspendedRunStore): AutomationEngine {
    const engine = new AutomationEngine(logger, store);
    engine.registerNodeExecutor({
        type: 'mark',
        async execute(step, variables) {
            if (failNext) {
                failNext = false;
                return { success: false, error: 'down' };
            }
            ran.push({ step: step.id, one: variables.get('one'), called: variables.get('called'), reason: variables.get('reason') });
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

/** An engine over a new database; `store.load` can be made to fail. */
async function overDatabase(): Promise<{ engine: AutomationEngine; store: ObjectStoreSuspendedRunStore }> {
    const dir = mkdtempSync(join(tmpdir(), 'ready-to-continue-'));
    cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'data.db') }, useNullAsDefault: true });
    await driver.connect();
    cleanups.push(() => driver.disconnect());
    const ql = new ObjectQL();
    ql.registerDriver(driver, true);
    ql.registry.registerObject(SysAutomationRun as never, '@objectstack/service-automation', '@objectstack/service-automation');
    await installDefaultOrganization(ql);
    await ql.syncSchemas();
    const store = new ObjectStoreSuspendedRunStore(ql as never, logger);
    return { engine: engineOver(store), store };
}

const held = async (engine: AutomationEngine, runId: string) =>
    (await engine.listSuspendedRunsDurable()).find((run) => run.runId === runId)!;
const shown = async (engine: AutomationEngine, runId: string) => (await engine.getSuspendedScreen(runId))?.nodeId ?? null;
const start = async (engine: AutomationEngine, name: string) => {
    const started = await engine.execute(name, {});
    expect(started).toMatchObject({ success: true, status: 'paused' });
    return started.runId!;
};
/** The one showing of the first form, in the run {@link restored} put back last. */
let firstShowing: string | undefined;
/** Starts `name`, answers both forms of the called flow, loses the step after them, and restores the run. */
async function restored(engine: AutomationEngine, name: string): Promise<string> {
    const runId = await start(engine, name);
    firstShowing = (await engine.getSuspendedScreen(runId))?.visitId;
    await engine.resume(runId, { variables: { one: '1' } });
    failNext = true;
    expect(await engine.resume(runId, { variables: { two: '2' } })).toMatchObject({ success: false, status: 'stranded' });
    await engine.restoreConsumedSuspension(runId);
    return runId;
}
const AS_ANSWERED = { one: '1', two: '2' };

describe.each(['memory', 'database'] as const)('a restored run, on an engine that keeps runs in the %s', (kind) => {
    let engine: AutomationEngine;
    beforeEach(async () => { engine = kind === 'memory' ? engineOver() : (await overDatabase()).engine; });

    it('shows no form of the called flow, and is ready to continue', async () => {
        const runId = await restored(engine, 'caller');
        expect(await engine.getSuspendedScreen(runId)).toBeNull();
        expect(await engine.getSuspendedScreen(runId, { strict: true })).toBeNull();
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(true);
        // Asked with a screen: the one the call first showed, and no other.
        expect(await engine.isSuspendedRunReadyToContinue(runId, 'first')).toBe(true);
        expect(await engine.isSuspendedRunReadyToContinue(runId, 'second')).toBe(false);
        // And with the one showing of it, where an earlier form had the same node id.
        expect(firstShowing).toEqual(expect.any(String));
        expect(await engine.isSuspendedRunReadyToContinue(runId, 'first', firstShowing)).toBe(true);
        expect(await engine.isSuspendedRunReadyToContinue(runId, 'first', 'another showing')).toBe(false);
        expect(await engine.isSuspendedRunReadyToContinue(runId, undefined, 'another showing')).toBe(false);
    });

    it('goes on with nothing sent, and has nothing to say of an answer', async () => {
        const runId = await restored(engine, 'caller');
        const done = await engine.resume(runId);
        expect(done).toMatchObject({ success: true });
        expect(done).not.toHaveProperty('unusedAnswer');
        expect(ran).toMatchObject([{ step: 'after', called: AS_ANSWERED }]);
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(false);
    });

    it('names what was sent and not used, and no value of it', async () => {
        const runId = await restored(engine, 'caller');
        const done = await engine.resume(runId, { variables: { one: 'changed', two: '2' }, output: { note: 'secret' }, screenNodeId: 'first' });
        expect(done).toMatchObject({ success: true });
        expect(done.unusedAnswer).toEqual({ variables: ['one', 'two'], output: ['note'] });
        expect(JSON.stringify(done.unusedAnswer)).not.toMatch(/changed|secret/);
        expect(ran).toMatchObject([{ step: 'after', one: undefined, called: AS_ANSWERED }]);
    });

    it('names a branch that was sent and not followed', async () => {
        const runId = await restored(engine, 'caller');
        const done = await engine.resume(runId, { branchLabel: 'other' });
        expect(done).toMatchObject({ success: true, unusedAnswer: { branchLabel: 'other' } });
    });

    it('whose called flow failed after a flow IT called, is asked through the outer run too', async () => {
        const outer = await start(engine, 'outer');
        const middle = (await held(engine, outer)).correlation!.slice('subflow:'.length);
        expect(await shown(engine, outer)).toBe('first');
        await engine.resume(outer, { variables: { one: '1' } });
        failNext = true;
        expect(await engine.resume(outer, { variables: { two: '2' } })).toMatchObject({ success: false });
        await engine.restoreConsumedSuspension(outer);
        // The outer run waits for the middle one again, which holds the wizard's result.
        expect((await held(engine, outer)).correlation).toBe(`subflow:${middle}`);
        for (const runId of [outer, middle]) {
            expect(await engine.getSuspendedScreen(runId)).toBeNull();
            expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(true);
            expect(await engine.isSuspendedRunReadyToContinue(runId, 'first')).toBe(true);
        }
        const done = await engine.resume(outer, { variables: { one: 'changed' } });
        expect(done).toMatchObject({ success: true, unusedAnswer: { variables: ['one'] } });
        expect(ran.map(({ step }) => step)).toEqual(['within', 'after']);
        expect(ran[0]!.called).toEqual(AS_ANSWERED);
    });

    it('that ran a batch, is ready to continue and says that values were not used', async () => {
        const runId = await start(engine, 'batch');
        for (const last of [false, true]) {
            const item = (await held(engine, runId)).correlation!.slice('map:'.length);
            await engine.resume(item, { variables: { one: '1' } });
            failNext = last;
            await engine.resume(item, { variables: { two: '2' } });
        }
        await engine.restoreConsumedSuspension(runId);
        expect(await engine.getSuspendedScreen(runId)).toBeNull();
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(true);
        expect(await engine.isSuspendedRunReadyToContinue(runId, 'first')).toBe(false);
        expect(await engine.isSuspendedRunReadyToContinue(runId, undefined, 'any showing')).toBe(false);
        // It shows no form, so an answer that names one is for a form it has left.
        expect(await engine.resume(runId, { variables: { one: 'changed' }, screenNodeId: 'first' }))
            .toMatchObject({ success: false, code: 'RESUME_IN_PROGRESS' });
        const done = await engine.resume(runId, { variables: { one: 'changed' } });
        expect(done).toMatchObject({ success: true, unusedAnswer: { variables: ['one'] } });
        expect(ran).toMatchObject([{ step: 'after', one: undefined }]);
    });

    it.each(['caller_then_confirm', 'batch_then_confirm'])('of %s is not judged by the door that continues it; the form it reaches is', async (name) => {
        const runId = await start(engine, name);
        const answered = name === 'batch_then_confirm' ? (await held(engine, runId)).correlation!.slice('map:'.length) : runId;
        await engine.resume(answered, { variables: { one: '1' } });
        failNext = true;
        await engine.resume(answered, { variables: { two: '2' } });
        await engine.restoreConsumedSuspension(runId);
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(true);

        // What a door hands along that was told the run needs no answer.
        const go = { [RESUME_SUPPLIED_ADMISSION]: async ({ nodeId }: { nodeId: string }) => { throw new Error(`reached ${nodeId}`); } };
        expect(await engine.resume(runId, go)).toMatchObject({ success: true, status: 'paused' });
        await expect(engine.resume(runId, go)).rejects.toThrow('reached confirm');
        expect(await shown(engine, runId)).toBe('confirm');
        expect(ran.map(({ step }) => step)).toEqual(['between']);
    });

    it('that waits at its own form, shows it and takes the answer', async () => {
        const runId = await start(engine, 'own_form');
        failNext = true;
        expect(await engine.resume(runId, { variables: { reason: 'taxi' } })).toMatchObject({ success: false });
        await engine.restoreConsumedSuspension(runId);

        expect(await shown(engine, runId)).toBe('employee');
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(false);
        const done = await engine.resume(runId, { variables: { reason: 'train' } });
        expect(done).toMatchObject({ success: true });
        expect(done).not.toHaveProperty('unusedAnswer');
        expect(ran).toMatchObject([{ step: 'after', reason: 'train' }]);
    });

    it('that was never restored, shows each form of the called flow and takes each answer', async () => {
        const runId = await start(engine, 'caller');
        for (const [screen, name] of [['first', 'one'], ['second', 'two']] as const) {
            expect(await shown(engine, runId)).toBe(screen);
            expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(false);
            const answered = await engine.resume(runId, { variables: { [name]: name }, screenNodeId: screen });
            expect(answered).toMatchObject({ success: true });
            expect(answered).not.toHaveProperty('unusedAnswer');
        }
        expect(ran).toMatchObject([{ step: 'after', called: { one: 'one', two: 'two' } }]);
    });

    it('whose called run was cancelled, still shows the form, and says that the answer was not used', async () => {
        const runId = await start(engine, 'caller');
        await engine.cancelRun((await held(engine, runId)).correlation!.slice('subflow:'.length), 'test');
        expect(await shown(engine, runId)).toBe('first');
        expect(await engine.isSuspendedRunReadyToContinue(runId)).toBe(false);
        const done = await engine.resume(runId, { variables: { one: '1' }, screenNodeId: 'first' });
        expect(done).toMatchObject({ success: true, unusedAnswer: { variables: ['one'] } });
        expect(ran).toMatchObject([{ step: 'after', one: undefined }]);
    });

    it('that goes past a cancelled item of a batch, says that values were not used', async () => {
        const runId = await start(engine, 'batch');
        await engine.cancelRun((await held(engine, runId)).correlation!.slice('map:'.length), 'test');
        const on = await engine.resume(runId, { variables: { one: '1' } });
        expect(on).toMatchObject({ success: true, status: 'paused', unusedAnswer: { variables: ['one'] } });
    });

    it('that does not exist, is not ready to continue', async () => {
        expect(await engine.isSuspendedRunReadyToContinue('run_none')).toBe(false);
    });
});

it('a run stored before a showing had an id is judged by the node id alone', async () => {
    const { engine, store } = await overDatabase();
    const runId = await restored(engine, 'caller');
    const load = store.load.bind(store);
    store.load = async (id) => {
        const run = await load(id);
        if (run?.screen) delete run.screen.visitId;
        return run;
    };
    // A second process, which holds no copy of the run.
    const other = engineOver(store);
    expect(await other.isSuspendedRunReadyToContinue(runId, 'first', 'some showing')).toBe(true);
    expect(await other.isSuspendedRunReadyToContinue(runId, 'second', 'some showing')).toBe(false);
});

it('a store that cannot be read is no "not ready": the read throws', async () => {
    const { engine, store } = await overDatabase();
    const runId = await restored(engine, 'caller');
    store.load = async () => { throw new Error('connection lost'); };
    await expect(engine.isSuspendedRunReadyToContinue(runId)).rejects.toMatchObject({ code: 'STORE_UNAVAILABLE', status: 503 });
});
