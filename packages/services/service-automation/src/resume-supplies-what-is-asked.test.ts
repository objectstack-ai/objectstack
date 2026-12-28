// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A caller that continues a paused run supplies only what the waiting step asks
 * for. A step that asks for nothing takes no variable; data sent with the event
 * goes in `output`, under the step's own id. A refused resume consumes nothing.
 *
 * The screens are in `builtin/screen-resume-validation.test.ts`, the branch in
 * `resume-names-a-branch.test.ts`.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
    RESUME_AUTHORITY_SERVICE,
    RESUME_SUPPLIED_ADMISSION,
    type JobHandler,
    type ResumeSuppliedStep,
} from '@objectstack/spec/contracts';
import { AutomationEngine } from './engine.js';
import { admitSuppliedValues } from './engine-resume-admission.js';
import { engineBuilt } from './engine-resume.js';
import { installBuiltinNodes } from './builtin/index.js';
import { InMemorySuspendedRunStore } from './suspended-run-store.js';

const silent = { info() {}, warn() {}, error() {}, debug() {}, child() { return silent; } } as any;

/** What the step after the pause saw of the run's variables. */
type Seen = Record<string, unknown>;

/** An engine with the built-in nodes, a recorder behind the pause, and a job service whose jobs the test fires. */
function makeEngine(store = new InMemorySuspendedRunStore()) {
    const jobs = new Map<string, JobHandler>();
    const job = {
        async schedule(name: string, _at: unknown, handler: JobHandler) { jobs.set(name, handler); },
        async cancel(name: string) { jobs.delete(name); },
        async trigger() {},
    };
    const engine = new AutomationEngine(silent, store);
    installBuiltinNodes(engine, { logger: silent, getService: (id: string) => (id === 'job' ? job : undefined) } as any);
    const seen: Seen[] = [];
    engine.registerNodeExecutor({
        type: 'record',
        async execute(_node: unknown, variables: Map<string, unknown>) {
            seen.push(Object.fromEntries([...variables].filter(([name]) => !name.startsWith('$'))));
            return { success: true };
        },
    } as never);
    return { engine, store, jobs, seen };
}

/** start → `ask` → record → end, with a variable the flow sets itself. */
const flowPausingAt = (ask: Record<string, unknown>, name = 'asks') => ({
    name, label: name, type: 'autolaunched',
    variables: [{ name: 'amount', type: 'number', defaultValue: 10 }],
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'ask', label: 'Ask', ...ask },
        { id: 'record', type: 'record', label: 'Record' },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [
        { id: 'e1', source: 'start', target: 'ask' },
        { id: 'e2', source: 'ask', target: 'record' },
        { id: 'e3', source: 'record', target: 'end' },
    ],
});

const SIGNAL_WAIT = { type: 'wait', waitEventConfig: { eventType: 'signal', signalName: 'paid' } };
const TIMER_WAIT = { type: 'wait', waitEventConfig: { eventType: 'timer', timerDuration: 'PT1H' } };
const FIELD_SCREEN = { type: 'screen', config: { title: 'Kind', fields: [{ name: 'kind', label: 'Kind', type: 'text', required: true }] } };
const OBJECT_FORM = { type: 'screen', config: { objectName: 'crm_account', mode: 'create', idVariable: 'account_id' } };

/** start → subflow(asks) → end. */
const PARENT = {
    name: 'parent', label: 'Parent', type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start' },
        { id: 'call', type: 'subflow', label: 'Call', config: { flowName: 'asks' } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'p1', source: 'start', target: 'call' }, { id: 'p2', source: 'call', target: 'end' }],
};

describe('a step that asks for nothing takes no variable', () => {
    let made: ReturnType<typeof makeEngine>;
    beforeEach(() => { made = makeEngine(); });

    const pause = async (ask: Record<string, unknown>): Promise<string> => {
        made.engine.registerFlow('asks', flowPausingAt(ask) as never);
        const paused = await made.engine.execute('asks');
        expect(paused.status).toBe('paused');
        return paused.runId!;
    };

    it.each([
        ['a signal wait', SIGNAL_WAIT],
        ['a timer wait', TIMER_WAIT],
    ])('%s: a variable is refused, whether or not the flow declares it, and the run stays parked', async (_kind, ask) => {
        const runId = await pause(ask);
        for (const variables of [{ amount: 1 }, { other: 1 }, { 'record.amount': 1 }]) {
            const refused = await made.engine.resume(runId, { variables });
            expect(refused).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
            expect(refused.error).toContain(`'${Object.keys(variables)[0]}'`);
            expect(refused.error).toContain('`output`');
            expect(refused.fields).toBeUndefined();
        }
        expect(made.seen).toEqual([]);
        expect(await made.engine.hasSuspendedRun(runId)).toBe(true);
    });

    it('a signal wait: an empty bag continues it, and `output` is kept under the step’s own id', async () => {
        const runId = await pause(SIGNAL_WAIT);
        expect((await made.engine.resume(runId, { variables: {}, output: { amount: 1 } })).success).toBe(true);
        expect(made.seen).toEqual([expect.objectContaining({ amount: 10, 'ask.amount': 1 })]);
    });

    it('a timer wait: its own wake continues it after a refused resume', async () => {
        const runId = await pause(TIMER_WAIT);
        expect((await made.engine.resume(runId, { variables: { amount: 1 } })).code).toBe('INVALID_SIGNAL');
        await made.jobs.get(`flow-wait:${runId}:ask`)!({ jobId: 'wake' });
        expect(made.seen).toEqual([expect.objectContaining({ amount: 10 })]);
        expect(await made.engine.hasSuspendedRun(runId)).toBe(false);
    });

    it('a step the run is parked at again after a restart asks for the same', async () => {
        const runId = await pause(SIGNAL_WAIT);

        const restarted = makeEngine(made.store);
        restarted.engine.registerFlow('asks', flowPausingAt(SIGNAL_WAIT) as never);
        expect(await restarted.engine.resume(runId, { variables: { amount: 1 } })).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
        expect(restarted.seen).toEqual([]);
        expect((await restarted.engine.resume(runId, { output: { amount: 1 } })).success).toBe(true);
        expect(restarted.seen).toEqual([expect.objectContaining({ amount: 10, 'ask.amount': 1 })]);
    });

    it('a signal handed down to a called run is judged at that run’s step', async () => {
        made.engine.registerFlow('asks', flowPausingAt(SIGNAL_WAIT) as never);
        made.engine.registerFlow('parent', PARENT as never);
        const paused = await made.engine.execute('parent');

        const refused = await made.engine.resume(paused.runId!, { variables: { amount: 1 } });
        expect(refused).toMatchObject({ success: false, code: 'INVALID_SIGNAL' });
        expect(refused.error).toContain("Step 'ask'");
        expect(made.engine.listSuspendedRuns()).toHaveLength(2);

        expect((await made.engine.resume(paused.runId!, { output: { amount: 1 } })).success).toBe(true);
        expect(made.seen).toEqual([expect.objectContaining({ amount: 10, 'ask.amount': 1 })]);
        expect(made.engine.listSuspendedRuns()).toEqual([]);
    });

    it('CONTROL: a called run’s field screen takes its fields through the calling run', async () => {
        made.engine.registerFlow('asks', flowPausingAt(FIELD_SCREEN) as never);
        made.engine.registerFlow('parent', PARENT as never);
        const paused = await made.engine.execute('parent');
        expect((await made.engine.resume(paused.runId!, { variables: { kind: 'a' } })).success).toBe(true);
        expect(made.seen).toEqual([expect.objectContaining({ kind: 'a' })]);
    });

    it('the owning service’s signal is not judged by this rule', async () => {
        const runId = await pause(SIGNAL_WAIT);
        expect((await made.engine.resume(runId, { variables: { amount: 1 }, [RESUME_AUTHORITY_SERVICE]: true })).success).toBe(true);
        expect(made.seen).toEqual([expect.objectContaining({ amount: 1 })]);
    });
});

describe('the door is asked whether its caller may supply the values', () => {
    let made: ReturnType<typeof makeEngine>;
    let asked: ResumeSuppliedStep[];
    const admits = async (step: ResumeSuppliedStep): Promise<void> => { asked.push(step); };
    const refuses = async (): Promise<void> => { throw Object.assign(new Error('not yours'), { code: 'RECORD_NOT_FOUND', status: 404 }); };
    beforeEach(() => { made = makeEngine(); asked = []; });

    it('at the step the resume takes, with that run’s flow, and before the pause is consumed', async () => {
        made.engine.registerFlow('asks', flowPausingAt(OBJECT_FORM) as never);
        made.engine.registerFlow('parent', PARENT as never);
        const paused = await made.engine.execute('parent');
        const variables = { account_id: 'acc_1' };

        await expect(made.engine.resume(paused.runId!, { variables, [RESUME_SUPPLIED_ADMISSION]: refuses }))
            .rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(made.seen).toEqual([]);
        expect(made.engine.listSuspendedRuns()).toHaveLength(2);

        expect((await made.engine.resume(paused.runId!, { variables, [RESUME_SUPPLIED_ADMISSION]: admits })).success).toBe(true);
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({
            flowName: 'asks', nodeId: 'ask', variables,
            flow: { name: 'asks' },
            screen: { kind: 'object-form', objectName: 'crm_account', idVariable: 'account_id' },
        });
        expect(asked[0]!.runId).not.toBe(paused.runId);
        expect(made.seen).toEqual([expect.objectContaining({ account_id: 'acc_1' })]);
    });

    it('not for values the step refuses, and also for a resume that supplies none', async () => {
        made.engine.registerFlow('asks', flowPausingAt(OBJECT_FORM) as never);
        const paused = await made.engine.execute('asks');
        const refused = await made.engine.resume(paused.runId!, { variables: { other: 'x' }, [RESUME_SUPPLIED_ADMISSION]: admits });
        expect(refused.code).toBe('INVALID_SCREEN_INPUT');
        expect(asked).toEqual([]);
        expect((await made.engine.resume(paused.runId!, { variables: {}, [RESUME_SUPPLIED_ADMISSION]: admits })).success).toBe(true);
        expect(asked).toEqual([expect.objectContaining({ nodeId: 'ask', variables: {}, output: {} })]);
    });

    it('for `output` as for a variable, at the called run’s own step, and before the pause is consumed', async () => {
        made.engine.registerFlow('asks', flowPausingAt(SIGNAL_WAIT) as never);
        made.engine.registerFlow('parent', PARENT as never);
        const paused = await made.engine.execute('parent');
        const output = { doc: 'doc_1' };

        await expect(made.engine.resume(paused.runId!, { output, [RESUME_SUPPLIED_ADMISSION]: refuses }))
            .rejects.toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(made.seen).toEqual([]);
        expect(made.engine.listSuspendedRuns()).toHaveLength(2);

        expect((await made.engine.resume(paused.runId!, { output, [RESUME_SUPPLIED_ADMISSION]: admits })).success).toBe(true);
        // Once: the calling run goes on by the signal the engine builds, which is not asked about.
        expect(asked).toHaveLength(1);
        expect(asked[0]).toMatchObject({ flowName: 'asks', nodeId: 'ask', variables: {}, output, flow: { name: 'asks' } });
        expect(made.seen).toEqual([expect.objectContaining({ 'ask.doc': 'doc_1' })]);
        expect(made.engine.listSuspendedRuns()).toEqual([]);
    });

    it('a signal the engine built is not asked about; the owning service’s, with no question on it, goes on', async () => {
        made.engine.registerFlow('asks', flowPausingAt(SIGNAL_WAIT) as never);
        const { runId } = await made.engine.execute('asks');
        const run = made.engine.listSuspendedRuns()[0]!;
        await admitSuppliedValues(run as never, {} as never, engineBuilt({ output: { doc: 'doc_1' }, [RESUME_SUPPLIED_ADMISSION]: refuses }));
        expect((await made.engine.resume(runId!, { output: { doc: 'doc_1' }, [RESUME_AUTHORITY_SERVICE]: true })).success).toBe(true);
        expect(made.seen).toEqual([expect.objectContaining({ 'ask.doc': 'doc_1' })]);
    });
});
