// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * MCP `resume_run`, runtime half (#15705): the bridge member that continues a
 * paused screen run, and the admission it applies.
 *
 * The maintainer's ruling on #15705 asked for a resume verb that passes the
 * SAME authorization and caller-scope checks as `run_action`, with #16370's
 * record-scope refusal named as the rule it must not get around. This file
 * drives the real bridge (`buildMcpBridge`, through `HttpDispatcher`) against
 * a stateful automation double. The double keeps paused runs, their trigger
 * identity and their screen, as the real engine does, and records a side
 * effect when a run completes. So every pin reads what the bridge made the
 * engine do, not only what it answered.
 *
 * The double stands in for the engine's own resume rules (the screen field
 * contract, `resumeAuthority`, the claim). Those are pinned on the real engine
 * in `@objectstack/service-automation`. What is pinned here is the door:
 *
 *  (a) a screen flow started by `run_action` WITHOUT its inputs pauses, and
 *      `resumeRun` with the values completes it. The side effect lands once.
 *      A two-screen wizard is walked by resuming twice.
 *  (b) a caller who may not resume is refused BEFORE the engine is asked:
 *      another user's run, a record the caller can no longer read, a missing
 *      capability, an action that is not AI-exposed, a run no flow action
 *      could have started, a disabled action, and a confirmation-gated action
 *      without `confirm`. Each refusal is asserted as `code` + `status`, and
 *      the run is shown to be still parked afterwards.
 *  (c) an unknown `runId` is refused 404, with the SAME envelope as another
 *      user's run: the door does not tell the two apart.
 *  (d) the engine's own answers reach the caller with the code and status the
 *      REST resume door gives for the same engine result, compared door
 *      against door for every row of the shared table.
 */

import { describe, it, expect, vi } from 'vitest';
import { admittedSessionOf } from '@objectstack/core';
import { RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';
// Paid at collection, not inside a case's clock: the dispatcher's reach loads it lazily.
import '@objectstack/metadata';

import { HttpDispatcher } from './http-dispatcher.js';

/** The record check the door puts on a signal that supplies a variable (`resume-record-admission.test.ts` pins what it answers). */
const RECORD_CHECK = { [RESUME_SUPPLIED_ADMISSION]: expect.any(Function), [Symbol.for('objectstack.core.valueSuppliedBy')]: expect.any(Array) };

const OBJECT = 'crm_lead';

const SCREEN_1 = {
    nodeId: 'screen_1',
    title: 'Schedule Follow-up',
    fields: [
        { name: 'subject', label: 'Subject', type: 'text', required: true },
        { name: 'dueDate', label: 'Due date', type: 'date', required: false },
    ],
};
const SCREEN_2 = {
    nodeId: 'screen_2',
    title: 'Confirm',
    fields: [{ name: 'priority', label: 'Priority', type: 'text', required: true }],
};

/** The card's specimen: an AI-exposed flow action whose flow opens on a screen. */
const SCHEDULE = {
    name: 'schedule_followup',
    label: 'Schedule Follow-up',
    objectName: OBJECT,
    type: 'flow',
    target: 'schedule_followup',
    locations: ['record_page'],
    ai: { exposed: true, description: 'Schedule a follow-up task for this lead.' },
};
/** Two screens in a row, so a resume can pause again. */
const WIZARD = {
    name: 'followup_wizard',
    label: 'Follow-up Wizard',
    objectName: OBJECT,
    type: 'flow',
    target: 'followup_wizard',
    locations: ['record_page'],
    ai: { exposed: true, description: 'Walk through a two-step follow-up wizard.' },
};
/** Gated on a capability the default caller does not hold. */
const GATED = {
    name: 'escalate_lead',
    label: 'Escalate',
    objectName: OBJECT,
    type: 'flow',
    target: 'escalate_lead',
    requiredPermissions: ['crm.escalate'],
    ai: { exposed: true, description: 'Escalate this lead to a manager.' },
};
/** The author asked for a human's confirmation. */
const CONFIRMED = {
    name: 'close_lead',
    label: 'Close Lead',
    objectName: OBJECT,
    type: 'flow',
    target: 'close_lead',
    ai: { exposed: true, requiresConfirmation: true, description: 'Close this lead for good.' },
};
/** A console-only flow action: not exposed to AI. */
const CONSOLE_ONLY = {
    name: 'merge_lead',
    label: 'Merge',
    objectName: OBJECT,
    type: 'flow',
    target: 'merge_lead',
};

const FLOW_SCREENS: Record<string, unknown[]> = {
    schedule_followup: [SCREEN_1],
    followup_wizard: [SCREEN_1, SCREEN_2],
    escalate_lead: [SCREEN_1],
    close_lead: [SCREEN_1],
    merge_lead: [SCREEN_1],
    orphan_flow: [SCREEN_1],
    // A flow and the flow it calls, as Studio names their nodes.
    alike_wizard: [{ ...SCREEN_1, visitId: 'v1' }, { ...SCREEN_1, visitId: 'v2' }],
    send_digest: [SCREEN_1],
    score_lead: [SCREEN_1],
};

interface Run {
    runId: string;
    flowName: string;
    status: 'paused' | 'completed';
    userId?: string;
    object?: string;
    recordId?: string;
    /** The screens still to answer; `null` for a pause on a non-screen node. */
    screens: unknown[] | null;
    /** The context the run was started with, which a resumed segment runs on. */
    ctx?: any;
}

/**
 * The automation double. `execute` pauses on the flow's first screen, as the
 * real engine does for a caller that did not answer it. `resume` checks the
 * screen's required fields (refusing with the engine's `INVALID_SCREEN_INPUT`
 * and leaving the run parked), then moves to the next screen or completes and
 * records the task the flow would create.
 */
function makeEngine() {
    const runs = new Map<string, Run>();
    const tasks: Array<Record<string, unknown>> = [];
    let n = 0;
    const engine = {
        runs,
        tasks,
        getFlow: vi.fn(async (name: string) => (FLOW_SCREENS[name] ? { name } : null)),
        execute: vi.fn(async (flowName: string, ctx: any) => {
            const runId = `run_${++n}`;
            runs.set(runId, {
                runId,
                flowName,
                status: 'paused',
                userId: ctx?.userId,
                object: ctx?.object,
                recordId: ctx?.record?.id,
                screens: [...(FLOW_SCREENS[flowName] ?? [])],
                ctx,
            });
            return { success: true, status: 'paused', runId, durationMs: 1, screen: FLOW_SCREENS[flowName]?.[0] };
        }),
        getRun: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            if (!run) return null;
            return {
                id: run.runId,
                flowName: run.flowName,
                status: run.status,
                startedAt: '2026-09-24T00:00:00.000Z',
                trigger: { type: 'manual', userId: run.userId, object: run.object, recordId: run.recordId },
                steps: [],
            };
        }),
        // [ADR-0090 D10] The engine's read of the delegation a paused run's
        // stored context carries (`suspendedRunDelegation`, pinned on the
        // real engine in `@objectstack/service-automation`).
        suspendedRunDelegation: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            if (!run || run.status !== 'paused') return null;
            const delegator = run.ctx?.onBehalfOf?.userId;
            if (typeof delegator !== 'string' || !delegator) return {};
            const clientId = run.ctx?.performedBy?.clientId;
            return { onBehalfOf: { userId: delegator, principalKind: 'human' }, ...(typeof clientId === 'string' ? { clientId } : {}) };
        }),
        getSuspendedScreen: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            return run?.status === 'paused' && run.screens ? (run.screens[0] as any) ?? null : null;
        }),
        resume: vi.fn(async (runId: string, signal: any): Promise<any> => {
            const run = runs.get(runId);
            if (!run || run.status !== 'paused') {
                return { success: false, code: 'RUN_NOT_FOUND', error: `No suspended run '${runId}'` };
            }
            const screen: any = run.screens?.[0];
            const values = signal?.variables ?? {};
            const missing = (screen?.fields ?? []).filter((f: any) => f.required && values[f.name] === undefined);
            if (missing.length > 0) {
                return {
                    success: false,
                    code: 'INVALID_SCREEN_INPUT',
                    error: `Invalid screen input: required field '${missing[0].name}' is missing`,
                };
            }
            run.screens = run.screens?.slice(1) ?? null;
            if (run.screens && run.screens.length > 0) {
                return { success: true, status: 'paused', runId, durationMs: 1, screen: run.screens[0] };
            }
            run.status = 'completed';
            tasks.push({ flow: run.flowName, lead: run.recordId, by: run.userId, values });
            return { success: true, status: 'completed', output: { taskCreated: true }, durationMs: 2 };
        }),
    };
    return engine;
}

type Engine = ReturnType<typeof makeEngine>;

/**
 * Lead rows with an owner; the data double answers a caller only its own rows (RLS).
 *
 * [#25139] `merged` adds a `protocol` whose merged listing (`getMetaItems`)
 * serves the object, and empties the metadata service's `listObjects()`, the
 * way an `environmentId` kernel holds no copy of a package's object; `'throws'`
 * makes that listing fail while the metadata service still lists the object.
 *
 * [#25297] `standalone` are the `action` items no object embeds: the merged
 * listing serves them, and the metadata service's `loadMany('action')` holds
 * them only where there is no merged listing. `'action-throws'` makes the
 * merged `action` listing alone fail, the object listing still served.
 */
function makeHarness(
    opts: {
        actions?: any[]; standalone?: any[]; engine?: Engine; merged?: 'listing' | 'throws' | 'action-throws';
        /** [#27681] The object the actions are declared on (a `sys_*` name for the system-object cases). */
        objectName?: string;
        /** [ADR-0106 D1] The object's fields, and the `security` service judging the caller's view of them. */
        fields?: Record<string, unknown>;
        security?: unknown;
        /** The `audit` slot, so a pin can read the invocation rows the door writes. */
        audit?: boolean;
        /** [ADR-0150 D3, #31696] The package that ships the object (its embedded actions inherit it). */
        objectPackage?: string;
        /** [ADR-0150 D3, #31696] The registry's holder table, merged into the ObjectQL registry double. */
        registry?: Record<string, unknown>;
    } = {},
) {
    const engine = opts.engine ?? makeEngine();
    const leads: Array<{ id: string; owner: string; name: string }> = [
        { id: 'lead_1', owner: 'u1', name: 'Ada' },
        { id: 'lead_2', owner: 'u2', name: 'Grace' },
    ];
    let disabled = new Set<string>();
    const object = {
        name: opts.objectName ?? OBJECT,
        label: 'Lead',
        fields: opts.fields ?? {},
        actions: opts.actions ?? [SCHEDULE, WIZARD, GATED, CONFIRMED, CONSOLE_ONLY],
        ...(opts.objectPackage ? { _packageId: opts.objectPackage } : {}),
    };
    const ql: any = {
        executeAction: vi.fn(),
        registry: { getObject: () => object, ...opts.registry },
        // Row-level security, as the data plane applies it: a caller reads only
        // the leads it owns, and a row it cannot read is simply not there.
        find: vi.fn(async (_o: string, q: any) => {
            const caller = q?.context?.userId;
            return leads.filter((l) => l.owner === caller && (q?.where?.id === undefined || l.id === q.where.id));
        }),
        insert: vi.fn(),
        update: vi.fn(),
        delete: vi.fn(),
        isActionEnabled: (name: string) => !disabled.has(name),
    };
    const metadata: any = {
        listObjects: vi.fn(async () => (opts.merged === 'listing' ? [] : [object])),
        getObject: vi.fn(async () => object),
        loadMany: vi.fn(async () => (opts.merged ? [] : opts.standalone ?? [])),
    };
    const invocations: any[] = [];
    const audit = { recordActionInvocation: vi.fn(async (event: any) => { invocations.push(event); }) };
    const services: Record<string, unknown> = {
        objectql: ql, data: ql, metadata, automation: engine, ...(opts.security ? { security: opts.security } : {}),
        ...(opts.audit ? { audit } : {}),
    };
    const protocol = {
        getMetaItems: vi.fn(async (request: { type: string }) => {
            if (opts.merged === 'throws') throw new Error('merged listing unavailable');
            if (request.type === 'action') {
                if (opts.merged === 'action-throws') throw new Error('merged action listing unavailable');
                return { type: request.type, items: opts.standalone ?? [] };
            }
            return { type: request.type, items: request.type === 'object' ? [object] : [] };
        }),
    };
    if (opts.merged) services.protocol = protocol;
    const resolve = (name: string) => services[name] ?? null;
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const ctxFor = (userId: string, systemPermissions: string[] = []): any => ({
        request: {},
        environmentId: 'platform',
        executionContext: { userId, systemPermissions },
    });
    return {
        engine,
        leads,
        metadata,
        protocol,
        dispatcher,
        ctxFor,
        disable: (name: string) => { disabled = new Set([...disabled, name]); },
        bridgeFor: (userId: string, systemPermissions: string[] = []) =>
            (dispatcher as any).buildMcpBridge(ctxFor(userId, systemPermissions)),
        /** The bridge for a caller whose whole envelope the pin states. */
        bridgeAs: (executionContext: Record<string, unknown>) =>
            (dispatcher as any).buildMcpBridge({ request: {}, environmentId: 'platform', executionContext }),
        ql,
        invocations,
    };
}

/** What a refusal carries: the ADR-0112 fields the MCP tool layer renders. */
async function refusalOf(p: Promise<unknown>): Promise<{ code: unknown; status: unknown; message: string; details?: any }> {
    try {
        await p;
    } catch (err: any) {
        return { code: err?.code, status: err?.status, message: String(err?.message), details: err?.details };
    }
    throw new Error('expected the call to be refused, and it resolved');
}

/** A caller the session `sessionId` admitted, as the request's own resolution marks it (`admitted-session.ts`, `@objectstack/core`). */
const bySession = (sessionId: string) => ({
    userId: 'u1', systemPermissions: [], [Symbol.for('objectstack.core.admittedSession')]: { sessionId, userId: 'u1' },
});

/** Start the card's specimen through `run_action`, WITHOUT the screen's inputs. */
async function startPaused(h: ReturnType<typeof makeHarness>, action = SCHEDULE.name, userId = 'u1', extra: any = {}) {
    const started = await h.bridgeFor(userId, extra.systemPermissions).runAction(action, {
        recordId: extra.recordId ?? 'lead_1',
        ...(extra.confirm ? { confirm: true } : {}),
    });
    expect(started.result.status).toBe('paused');
    expect(started.result.screen).toBeDefined();
    return started.result.runId as string;
}

describe('MCP resumeRun — (a) a paused screen flow is completed', () => {
    it('run_action without the inputs pauses; resumeRun with the values completes it and the task lands once', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        expect(h.engine.tasks).toHaveLength(0);

        const values = { subject: 'Call back', dueDate: '2026-10-01' };
        const resumed = await h.bridgeFor('u1').resumeRun(runId, { values });

        // run_action's envelope, with the engine's own answer inside it.
        expect(resumed).toEqual({
            ok: true,
            action: 'schedule_followup',
            objectName: OBJECT,
            recordId: 'lead_1',
            result: { success: true, status: 'completed', output: { taskCreated: true }, durationMs: 2 },
        });
        // The values reached the engine as the screen's variables, built one
        // field at a time: nothing else of the call rides on the signal.
        expect(h.engine.resume).toHaveBeenCalledTimes(1);
        expect(h.engine.resume).toHaveBeenCalledWith(runId, { variables: values, ...RECORD_CHECK });
        // The side effect: the flow's task, for this lead, as this caller.
        expect(h.engine.tasks).toEqual([{ flow: 'schedule_followup', lead: 'lead_1', by: 'u1', values }]);
    });

    it('the resume carries the session that admitted the caller, and the language they read', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        await h.bridgeAs({ ...bySession('ses_1'), locale: 'zh-CN' } as any).resumeRun(runId, { values: { subject: 'Call back' } });
        expect(admittedSessionOf(h.engine.resume.mock.calls[0]![1])?.sessionId).toBe('ses_1');
        expect(h.engine.resume.mock.calls[0]![1]).toMatchObject({ locale: 'zh-CN' });
    });

    it('a two-screen wizard pauses again on its next screen, and a second resumeRun finishes it', async () => {
        const h = makeHarness();
        const runId = await startPaused(h, WIZARD.name);

        const first = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Step one' } });
        expect(first.result).toMatchObject({ status: 'paused', runId, screen: { nodeId: 'screen_2' } });
        expect(h.engine.tasks).toHaveLength(0);

        const second = await h.bridgeFor('u1').resumeRun(runId, { values: { priority: 'high' } });
        expect(second.result.status).toBe('completed');
        expect(h.engine.tasks).toHaveLength(1);
    });

    it('CONTROL — a submission missing a required field is the engine\'s 400, and the run stays parked', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);

        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { dueDate: '2026-10-01' } }));
        // [#21724] The engine's own code. This pin used to name
        // `VALIDATION_ERROR`, the member the builder derived from the 400.
        expect(refused).toMatchObject({ code: 'INVALID_SCREEN_INPUT', status: 400 });
        expect(refused.message).toMatch(/required field 'subject'/);
        // Retry with the field: it completes.
        await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Now complete' } });
        expect(h.engine.tasks).toHaveLength(1);
    });
});

describe('MCP resumeRun — values that name the screen they answer (`screenNodeId`)', () => {
    it('sent twice, are taken once: the second call is refused 409, the engine is not asked, and the run stays on its next screen', async () => {
        const h = makeHarness();
        const runId = await startPaused(h, WIZARD.name);
        const call = { values: { subject: 'Step one' }, screenNodeId: 'screen_1' };

        expect((await h.bridgeFor('u1').resumeRun(runId, call)).result).toMatchObject({ status: 'paused', screen: { nodeId: 'screen_2' } });
        expect(h.engine.resume).toHaveBeenLastCalledWith(runId, { variables: call.values, screenNodeId: 'screen_1', ...RECORD_CHECK });

        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, call));
        expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(refused.message).toContain("is not at screen 'screen_1', which these values are for");
        expect(refused.message).toContain("now paused on screen 'screen_2'");
        expect(h.engine.resume).toHaveBeenCalledTimes(1);

        expect((await h.bridgeFor('u1').resumeRun(runId, { values: { priority: 'high' }, screenNodeId: 'screen_2' })).result.status).toBe('completed');
    });

    it('a run that moves on after this check is refused by the engine, 409', async () => {
        const h = makeHarness();
        const runId = await startPaused(h, WIZARD.name);
        h.engine.resume.mockImplementationOnce(async () => ({ success: false, code: 'RESUME_IN_PROGRESS', error: 'moved on' }));
        expect(await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' }, screenNodeId: 'screen_1' })))
            .toMatchObject({ code: 'RESUME_IN_PROGRESS', status: 409 });
    });

    it('an id that is not a non-empty string is refused 400 before the run is read', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        h.engine.getRun.mockClear();
        for (const id of ['', 7, null]) {
            for (const named of [{ screenNodeId: id }, { screenVisitId: id }]) {
                expect((await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: {}, ...named } as any))).status, JSON.stringify(named)).toBe(400);
            }
        }
        expect(h.engine.getRun).not.toHaveBeenCalled();
    });
});

describe('MCP resumeRun — values that name one showing of a screen (`screenVisitId`)', () => {
    it('sent twice, are not taken by the next screen with the same node id', async () => {
        const h = makeHarness({ actions: [{ ...WIZARD, target: 'alike_wizard' }] });
        const runId = await startPaused(h, WIZARD.name);
        const call = { values: { subject: 'Step one' }, screenNodeId: 'screen_1', screenVisitId: 'v1' };

        expect((await h.bridgeFor('u1').resumeRun(runId, call)).result).toMatchObject({ status: 'paused', screen: { nodeId: 'screen_1', visitId: 'v2' } });
        expect(h.engine.resume).toHaveBeenLastCalledWith(runId, { variables: call.values, screenNodeId: 'screen_1', screenVisitId: 'v1', ...RECORD_CHECK });

        expect(await refusalOf(h.bridgeFor('u1').resumeRun(runId, call))).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.engine.resume).toHaveBeenCalledTimes(1);

        expect((await h.bridgeFor('u1').resumeRun(runId, { ...call, screenVisitId: 'v2' })).result.status).toBe('completed');
    });
});

describe('MCP resumeRun — (b) a caller who may not resume is refused before the engine is asked', () => {
    it('ANOTHER user\'s run: 404, even for a caller who can read the record — and the run stays parked', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        // u2 can read lead_1 too, so only the ownership check is being tested.
        h.leads[0].owner = 'u2';
        const stranger = await refusalOf(h.bridgeFor('u2').resumeRun(runId, { values: { subject: 'hijack' } }));
        expect(stranger).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.tasks).toHaveLength(0);

        // Nothing was consumed: the run's own starter can still finish it.
        h.leads[0].owner = 'u1';
        await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'mine' } });
        expect(h.engine.tasks).toEqual([expect.objectContaining({ by: 'u1' })]);
    });

    it('a record the caller can no longer read: RECORD_NOT_FOUND / 404, run_action\'s own refusal', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        // The lead is reassigned after the run started; RLS now hides it from u1.
        h.leads[0].owner = 'u3';
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(h.engine.resume).not.toHaveBeenCalled();

        // The same answer run_action gives for that record, from the same caller.
        const viaRunAction = await refusalOf(h.bridgeFor('u1').runAction(SCHEDULE.name, { recordId: 'lead_1' }));
        expect(viaRunAction).toMatchObject({ code: refused.code, status: refused.status, message: refused.message });
    });

    it('a capability the caller does not hold: PERMISSION_DENIED / 403, with run_action\'s reason', async () => {
        const h = makeHarness();
        const runId = await startPaused(h, GATED.name, 'u1', { systemPermissions: ['crm.escalate'] });
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(refused.message).toMatch(/requires capability \[crm\.escalate\]/);
        expect(h.engine.resume).not.toHaveBeenCalled();

        // CONTROL — the same caller holding the capability resumes it.
        await h.bridgeFor('u1', ['crm.escalate']).resumeRun(runId, { values: { subject: 'x' } });
        expect(h.engine.tasks).toHaveLength(1);
    });

    it('a run whose only action is not exposed to AI: PERMISSION_DENIED / 403, even though it is the caller\'s own', async () => {
        const h = makeHarness();
        // Started from the console (the REST trigger door would do the same):
        // the caller's own run, on a flow only a console-only action targets.
        const started: any = await h.engine.execute('merge_lead', { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(started.runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(refused.message).toMatch(/is not exposed to AI/);
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('a run no flow action could have started: PERMISSION_DENIED / 403', async () => {
        const h = makeHarness();
        const started: any = await h.engine.execute('orphan_flow', { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(started.runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(refused.message).toMatch(/no flow action targets that flow/);
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('an action switched off since the run started: ACTION_DISABLED / 409', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        h.disable(SCHEDULE.name);
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'ACTION_DISABLED', status: 409 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('[#33690] a confirmation-gated action: ACTION_CONFIRMATION_REQUIRED / 428 with confirm and without it (no pending-confirmation service here), and the run stays paused', async () => {
        const h = makeHarness();
        // Started as the engine would have it: `run_action` itself hands a
        // gated call off now, so it starts no run to resume.
        // The run is the agent's own: it carries the agent's delegation.
        const started: any = await h.engine.execute(CONFIRMED.target, {
            userId: 'u1', object: OBJECT, record: { id: 'lead_1' },
            principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' }, performedBy: { clientId: 'client_a' },
        });
        for (const input of [{ values: { subject: 'x' } }, { values: { subject: 'x' }, confirm: true }]) {
            const refused = await refusalOf(h.bridgeFor('u1').resumeRun(started.runId, input));
            expect(refused, JSON.stringify(input)).toMatchObject({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
            expect(refused.details).toEqual({
                actionName: 'close_lead', objectName: OBJECT, confirmationMember: 'confirm', reason: 'no_confirmation_service',
            });
        }
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.tasks).toHaveLength(0);
    });

    it('a run paused on something other than a screen: 409, and the engine is not asked', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        h.engine.runs.get(runId)!.screens = null; // now waiting on, say, a timer `wait`
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, {}));
        expect(refused).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });
});

describe('[ADR-0151 D3 rule 3] MCP resumeRun — an AI service account does not confirm an action for itself', () => {
    /** An AI service account: an agent principal acting for itself. */
    const ACCOUNT_EC = { userId: 'bot_1', principalKind: 'agent', systemPermissions: [] as string[] };
    /** An OAuth-delegated agent: it acts for the person it names. */
    const DELEGATED_EC = {
        userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' },
        performedBy: { clientId: 'client_a' }, systemPermissions: [] as string[],
    };

    it('an account\'s resume of a confirmation-gated action is refused 428 with the confirmation member and without it: nothing resumed, no record read, no invocation row', async () => {
        const h = makeHarness({ audit: true });
        h.leads[0].owner = 'bot_1';
        const started: any = await h.engine.execute(CONFIRMED.target, { userId: 'bot_1', object: OBJECT, record: { id: 'lead_1' } });
        for (const input of [{ values: { subject: 'x' }, confirm: true }, { values: { subject: 'x' } }]) {
            const refused = await refusalOf(h.bridgeAs(ACCOUNT_EC).resumeRun(started.runId, input));
            expect(refused, JSON.stringify(input)).toMatchObject({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
            expect(refused.details).toEqual({
                actionName: CONFIRMED.name, objectName: OBJECT, confirmationMember: 'confirm', reason: 'service_account',
            });
            expect(refused.message).not.toMatch(/retry/i);
        }
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.runs.get(started.runId)?.status).toBe('paused');
        expect(h.ql.find).not.toHaveBeenCalled();
        expect(h.invocations).toHaveLength(0);
        expect(h.engine.tasks).toHaveLength(0);
    });

    it('CONTROL: an account resumes a run of an action that declares no confirmation, as before', async () => {
        const h = makeHarness({ audit: true });
        h.leads[0].owner = 'bot_1';
        const started: any = await h.engine.execute(SCHEDULE.target, { userId: 'bot_1', object: OBJECT, record: { id: 'lead_1' } });
        const done = await h.bridgeAs(ACCOUNT_EC).resumeRun(started.runId, { values: { subject: 'x' } });
        expect(done).toMatchObject({ ok: true, action: SCHEDULE.name });
        expect(h.engine.tasks).toEqual([expect.objectContaining({ by: 'bot_1' })]);
        expect(h.invocations).toHaveLength(1);
    });

    it('[#33690] a delegated agent is not an account: its gated resume reaches the hand-off step (no service here: reason no_confirmation_service), with the member and without it', async () => {
        const h = makeHarness();
        // The run is the agent's own: it carries the agent's delegation.
        const started: any = await h.engine.execute(CONFIRMED.target, {
            userId: 'u1', object: OBJECT, record: { id: 'lead_1' },
            principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' }, performedBy: { clientId: 'client_a' },
        });
        for (const input of [{ values: { subject: 'x' } }, { values: { subject: 'x' }, confirm: true }]) {
            const refused = await refusalOf(h.bridgeAs(DELEGATED_EC).resumeRun(started.runId, input));
            expect(refused).toMatchObject({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
            expect(refused.details?.reason).toBe('no_confirmation_service');
        }
        expect(h.engine.tasks).toHaveLength(0);
    });
});

describe('[#27681] MCP resumeRun — on a sys_* object, the same per-action gate as run_action', () => {
    const SYS_OBJECT = 'sys_probe_lead';

    it('a run of a flagged (`ai.exposed`) flow action resumes and completes', async () => {
        const h = makeHarness({ objectName: SYS_OBJECT, actions: [SCHEDULE, CONSOLE_ONLY] });
        const runId = await startPaused(h);
        const done = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } });
        expect(done).toMatchObject({ ok: true, action: SCHEDULE.name, objectName: SYS_OBJECT });
        expect(h.engine.resume).toHaveBeenCalledTimes(1);
    });

    it('a run of an UNFLAGGED one is refused with the system-object refusal (403), and the engine is not asked', async () => {
        const h = makeHarness({ objectName: SYS_OBJECT, actions: [SCHEDULE, CONSOLE_ONLY] });
        const started: any = await h.engine.execute('merge_lead', { userId: 'u1', object: SYS_OBJECT, record: { id: 'lead_1' } });
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(started.runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(refused.message).toMatch(/is on a system object \('sys_probe_lead'\) and is not exposed via MCP/);
        expect(h.engine.resume).not.toHaveBeenCalled();
    });
});

describe('MCP resumeRun — (c) an unknown runId', () => {
    it('is refused 404, with exactly the envelope another user\'s run gets', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);

        const unknown = await refusalOf(h.bridgeFor('u2').resumeRun('run_nope', { values: { subject: 'x' } }));
        const foreign = await refusalOf(h.bridgeFor('u2').resumeRun(runId, { values: { subject: 'x' } }));
        expect(unknown).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
        // The id is the only difference, so a caller cannot tell a run it did
        // not start from a run that does not exist.
        expect({ ...foreign, message: foreign.message.replace(runId, 'ID') })
            .toEqual({ ...unknown, message: unknown.message.replace('run_nope', 'ID') });

        // A FINISHED run of the caller's own answers the same way.
        await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'done' } });
        const finished = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'again' } }));
        expect({ ...finished, message: finished.message.replace(runId, 'ID') })
            .toEqual({ ...unknown, message: unknown.message.replace('run_nope', 'ID') });
        expect(h.engine.resume).toHaveBeenCalledTimes(1);
    });

    it('an automation service that cannot say who started a run is refused 501, fail-closed', async () => {
        const engine = makeEngine();
        delete (engine as any).getRun;
        const h = makeHarness({ engine });
        const runId = await startPaused(h);
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'NOT_IMPLEMENTED', status: 501 });
        expect(engine.resume).not.toHaveBeenCalled();
    });
});

describe('MCP resumeRun — (d) the engine\'s answers match the REST resume door, door against door', () => {
    // [#21724] The third column is the code BOTH doors must serve. Equality
    // alone held while both doors served the status-derived member
    // (`VALIDATION_ERROR` for the two 400s, `RESOURCE_NOT_FOUND` for the 404),
    // so each row now names the code as well.
    const ROWS: Array<[string, any, string]> = [
        ['PERMISSION_DENIED', { success: false, code: 'PERMISSION_DENIED', error: 'only its owning service may resume' }, 'PERMISSION_DENIED'],
        ['INVALID_SIGNAL', { success: false, code: 'INVALID_SIGNAL', error: 'reserved by the flow engine' }, 'INVALID_SIGNAL'],
        ['INVALID_SCREEN_INPUT', { success: false, code: 'INVALID_SCREEN_INPUT', error: 'Unknown screen field "nickname"' }, 'INVALID_SCREEN_INPUT'],
        ['RUN_NOT_FOUND', { success: false, code: 'RUN_NOT_FOUND', error: "Suspended node 'collect' no longer exists" }, 'RUN_NOT_FOUND'],
        ['STORE_UNAVAILABLE', { success: false, code: 'STORE_UNAVAILABLE' }, 'STORE_UNAVAILABLE'],
        ['RESUME_IN_PROGRESS', { success: false, code: 'RESUME_IN_PROGRESS', error: 'Run is already being resumed' }, 'RESUME_IN_PROGRESS'],
        ['RESUME_CHILD_PENDING', { success: false, code: 'RESUME_CHILD_PENDING', error: "Resume run 'run_child' instead" }, 'RESUME_CHILD_PENDING'],
        ['FLOW_FAILED (stranded)', {
            success: false, error: 'tail blew up', status: 'stranded',
            errorMessage: 'Please contact support', summary: { nodes: [] },
        }, 'FLOW_FAILED'],
        ['FLOW_FAILED (plain)', { success: false, error: 'node blew up' }, 'FLOW_FAILED'],
    ];

    for (const [label, engineResult, code] of ROWS) {
        it(`${label}: same code, status, message and details on both doors`, async () => {
            const h = makeHarness();
            const runId = await startPaused(h);
            h.engine.resume.mockResolvedValue(engineResult);

            const mcp = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
            const rest = await h.dispatcher.handleAutomation(
                `schedule_followup/runs/${runId}/resume`, 'POST', { inputs: { subject: 'x' } }, h.ctxFor('u1'),
            );
            expect(rest.response?.status).toBeGreaterThanOrEqual(400);
            expect(mcp.code).toBe(code);
            expect(mcp).toEqual({
                code: rest.response?.body?.error?.code,
                status: rest.response?.status,
                message: rest.response?.body?.error?.message,
                details: rest.response?.body?.error?.details,
            });
        });
    }
});

describe('MCP resumeRun — (e) the refusal a flow node met crosses the bridge as the REST door serves it (#24914)', () => {
    // Ruling B′ on #24914: the run's `innerRefusal` rides the FLOW_FAILED
    // details and its producer-marked `userMessage` the envelope's top level.
    // The bridge builds its error through the same `deps.error`, so both must
    // reach the thrown error exactly as the REST resume door answers them —
    // `details.innerRefusal` in `details`, `userMessage` as the error's own
    // `userMessage` field (the channel `declaredUserMessage` reads).
    const INNER = { code: 'UNIQUE_VIOLATION', message: "Duplicate record refused on 'crm_task'" };
    const USER_TEXT = 'A follow-up with this subject already exists.';

    it('innerRefusal and userMessage: same values on both doors, the message unchanged', async () => {
        const h = makeHarness();
        const runId = await startPaused(h);
        h.engine.resume.mockResolvedValue({
            success: false, status: 'stranded', error: "Node 'mk' failed: create_record(crm_task) failed: boom",
            innerRefusal: INNER, userMessage: USER_TEXT,
        });

        let thrown: any;
        try {
            await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } });
        } catch (err) {
            thrown = err;
        }
        const rest = await h.dispatcher.handleAutomation(
            `schedule_followup/runs/${runId}/resume`, 'POST', { inputs: { subject: 'x' } }, h.ctxFor('u1'),
        );

        expect(thrown?.code).toBe('FLOW_FAILED');
        expect(thrown?.status).toBe(400);
        expect(rest.response?.status).toBe(400);
        expect(thrown?.details?.innerRefusal).toEqual(INNER);
        expect(thrown?.details?.innerRefusal).toEqual(rest.response?.body?.error?.details?.innerRefusal);
        expect(thrown?.userMessage).toBe(USER_TEXT);
        expect(thrown?.userMessage).toBe(rest.response?.body?.error?.userMessage);
        expect(thrown?.message).toBe("Node 'mk' failed: create_record(crm_task) failed: boom");
    });
});

describe('[#25139] MCP resumeRun — the flow action that admits the run is read from the listing list_objects serves', () => {
    const VALUES = { subject: 'Call back' };

    it('where the metadata service holds no copy of the object, run_action starts the flow and resumeRun completes it from the merged listing', async () => {
        const h = makeHarness({ merged: 'listing' });
        const runId = await startPaused(h);
        const resumed = await h.bridgeFor('u1').resumeRun(runId, { values: VALUES });

        expect(resumed).toMatchObject({ ok: true, action: SCHEDULE.name, objectName: OBJECT, recordId: 'lead_1' });
        expect(h.engine.tasks).toHaveLength(1);
        expect(h.protocol.getMetaItems).toHaveBeenCalledWith({ type: 'object' });
        expect(h.metadata.listObjects).not.toHaveBeenCalled();
    });

    it('list_actions lists the object\'s flow actions from the same listing', async () => {
        const h = makeHarness({ merged: 'listing' });
        const names = ((await h.bridgeFor('u1').listActions()) as any[]).map((a) => a.name).sort();

        // Exposed to AI and permitted: GATED needs a capability u1 lacks, CONSOLE_ONLY is not exposed.
        expect(names).toEqual([CONFIRMED.name, WIZARD.name, SCHEDULE.name].sort());
        expect(h.metadata.listObjects).not.toHaveBeenCalled();
    });

    it('a merged listing that throws fails list_actions, run_action and resumeRun with its error, and the metadata service is not asked', async () => {
        const h = makeHarness({ merged: 'throws' });
        const bridge = h.bridgeFor('u1');
        const started = await h.engine.execute(SCHEDULE.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });

        await expect(bridge.listActions()).rejects.toThrow('merged listing unavailable');
        await expect(bridge.runAction(SCHEDULE.name, { recordId: 'lead_1' })).rejects.toThrow('merged listing unavailable');
        await expect(bridge.resumeRun(started.runId, { values: VALUES })).rejects.toThrow('merged listing unavailable');
        expect(h.metadata.listObjects).not.toHaveBeenCalled();
        expect(h.engine.resume).not.toHaveBeenCalled();
    });
});

describe('[#25297] MCP resumeRun — an object-less flow action is read from the merged action listing', () => {
    /** A flow action that names no object, as a package's top-level action ships it. */
    const DIGEST = {
        name: 'send_digest',
        label: 'Send digest',
        type: 'flow',
        target: 'send_digest',
        ai: { exposed: true, description: 'Send the daily digest; no record involved.' },
    };
    const VALUES = { subject: 'Daily digest' };

    it('where the metadata service\'s loaders hold none, run_action starts it and resumeRun completes it from the merged listing', async () => {
        const h = makeHarness({ merged: 'listing', standalone: [DIGEST] });
        const started = await h.bridgeFor('u1').runAction(DIGEST.name, {});
        expect(started.result.status).toBe('paused');
        const resumed = await h.bridgeFor('u1').resumeRun(started.result.runId, { values: VALUES });

        expect(resumed).toMatchObject({ ok: true, action: DIGEST.name });
        expect(h.engine.tasks).toHaveLength(1);
        expect(h.protocol.getMetaItems).toHaveBeenCalledWith({ type: 'action' });
        expect(h.metadata.loadMany).not.toHaveBeenCalled();
    });

    it('list_actions lists it from the same listing', async () => {
        const h = makeHarness({ merged: 'listing', standalone: [DIGEST] });
        const names = ((await h.bridgeFor('u1').listActions()) as any[]).map((a) => a.name);

        expect(names).toContain(DIGEST.name);
        expect(h.metadata.loadMany).not.toHaveBeenCalled();
    });

    it('a merged action listing that throws fails list_actions, run_action and resumeRun with its error, and the metadata service is not asked', async () => {
        const h = makeHarness({ merged: 'action-throws', standalone: [DIGEST] });
        const bridge = h.bridgeFor('u1');
        const started = await h.engine.execute(DIGEST.target, { userId: 'u1' });

        await expect(bridge.listActions()).rejects.toThrow('merged action listing unavailable');
        await expect(bridge.runAction(DIGEST.name, {})).rejects.toThrow('merged action listing unavailable');
        await expect(bridge.resumeRun(started.runId, { values: VALUES })).rejects.toThrow('merged action listing unavailable');
        expect(h.metadata.loadMany).not.toHaveBeenCalled();
        expect(h.engine.resume).not.toHaveBeenCalled();
    });
});

describe('[ADR-0106 D1] resume_run: a flow action the caller is not shown admits no run', () => {
    /** A screen flow action whose param binds the lead's `score`. */
    const SCORE = {
        name: 'score_lead',
        label: 'Score Lead',
        objectName: OBJECT,
        type: 'flow',
        target: 'score_lead',
        params: [{ field: 'score' }],
        ai: { exposed: true, description: 'Score this lead on the scale the sales team agreed.' },
    };
    const FIELDS = { name: { name: 'name', type: 'text' }, score: { name: 'score', type: 'number' } };

    it('a caller who can no longer read the field the action binds is answered as for a run no flow action could have started; the run stays parked', async () => {
        let readable = ['name', 'score'];
        const security = { getMetadataReadableFields: async () => readable };
        const engine = makeEngine();
        const shown = makeHarness({ engine, actions: [SCORE], fields: FIELDS, security });
        const runId = await startPaused(shown, SCORE.name);
        readable = ['name'];
        const withheld = await refusalOf(shown.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        // The same run, on a deployment that declares no action for its flow.
        const undeclared = makeHarness({ engine, actions: [], fields: FIELDS, security });
        expect(withheld).toEqual(await refusalOf(undeclared.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } })));
        expect(withheld).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(engine.resume).not.toHaveBeenCalled();
        expect(engine.runs.get(runId)?.status).toBe('paused');
    });

    it('a caller whose field visibility cannot be evaluated is refused 503 FIELD_VISIBILITY_UNRESOLVED, and the run stays parked', async () => {
        let sick = false;
        const security = {
            getMetadataReadableFields: async () => {
                if (sick) throw new Error('security service unavailable');
                return ['name', 'score'];
            },
        };
        const h = makeHarness({ actions: [SCORE], fields: FIELDS, security });
        const runId = await startPaused(h, SCORE.name);
        sick = true;
        const refused = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'x' } }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'FIELD_VISIBILITY_UNRESOLVED', status: 503 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('CONTROL — a caller who reads the field the action binds resumes the run as before', async () => {
        const security = { getMetadataReadableFields: async () => ['name', 'score'] };
        const h = makeHarness({ actions: [SCORE], fields: FIELDS, security });
        const runId = await startPaused(h, SCORE.name);
        const resumed = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } });
        expect(resumed.ok).toBe(true);
        expect(h.engine.tasks).toHaveLength(1);
    });
});

/**
 * [ADR-0150 D4, #31696] A run of a flow name two namespaces' packages hold
 * carries its slot key, `PACKAGE/NAME`. `resume_run` reads the run's flow as
 * that NAME, of that package, and admits a flow action targeting the name
 * whose target reaches the run's package from the action's own (as
 * `run_action` resolves it): the action that could have started this run.
 */
describe('MCP resumeRun — a run of a flow name two namespaces hold (ADR-0150 D4)', () => {
    const CRM = 'com.crm.pkg';
    const HR = 'com.hr.pkg';
    const holders = [CRM, HR];
    const registry = {
        packageScopedHoldersOf: (type: string, name: string) => (type === 'flow' && name === SCHEDULE.target ? holders : []),
        getPackageScopedItem: (type: string, name: string, packageId: string) =>
            (type === 'flow' && name === SCHEDULE.target && holders.includes(packageId) ? { name, _packageId: packageId } : undefined),
        getEnvironmentScopedItem: () => undefined,
        getPackage: (id: string) => ({ manifest: { id, namespace: id === CRM ? 'crm' : 'hr' }, source: 'code' }),
        getAllPackages: () => holders.map((id) => ({ manifest: { id, namespace: id === CRM ? 'crm' : 'hr' }, source: 'code' })),
    };
    /** A paused run of `pkg`'s `schedule_followup`, started by `u1` on `lead_1`, keyed as the engine keys it (or `key`). */
    const parkedRunOf = (h: ReturnType<typeof makeHarness>, pkg: string, key = `${pkg}/${SCHEDULE.target}`): string => {
        const runId = `run_${pkg}`;
        h.engine.runs.set(runId, {
            runId, flowName: key, status: 'paused',
            userId: 'u1', object: OBJECT, recordId: 'lead_1', screens: [SCREEN_1],
        });
        return runId;
    };

    it('P\'s paused run is resumed through P\'s own flow action, and completes once', async () => {
        const h = makeHarness({ actions: [SCHEDULE], objectPackage: CRM, registry });
        const runId = parkedRunOf(h, CRM);
        const resumed = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } });
        expect(resumed).toMatchObject({ ok: true, action: SCHEDULE.name, objectName: OBJECT, recordId: 'lead_1' });
        expect(h.engine.resume.mock.calls.map((c: unknown[]) => c[0])).toEqual([runId]);
        expect(h.engine.tasks).toHaveLength(1);
    });

    it('a run of ANOTHER package\'s slot is refused: no action of P\'s could have started it, and it stays parked', async () => {
        const h = makeHarness({ actions: [SCHEDULE], objectPackage: CRM, registry });
        const runId = parkedRunOf(h, HR);
        const refusal = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } }));
        expect(refusal.status).toBe(403);
        expect(refusal.message).toContain(`flow '${SCHEDULE.target}'`);
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.runs.get(runId)?.status).toBe('paused');
    });

    it('CONTROL — an action with no package reaches neither holder (its run_action refuses the name): refused, stays parked', async () => {
        const h = makeHarness({ actions: [SCHEDULE], registry });
        const runId = parkedRunOf(h, CRM);
        const refusal = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } }));
        expect(refusal.status).toBe(403);
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.runs.get(runId)?.status).toBe('paused');
    });

    /** The engine's slot entries, filing `filed`'s slots of the name under the bare name (the engine holds one slot: M1). */
    const slotted = (h: ReturnType<typeof makeHarness>, filed: string[]) => Object.assign(h.engine, {
        executeSlot: vi.fn(), getFlowSlot: vi.fn(), toggleFlowSlot: vi.fn(),
        flowSlotKey: (pkg: string, name: string) => (name === SCHEDULE.target && filed.includes(pkg) ? name : undefined),
    });

    it('[R3-B] a run under the bare name the engine files CRM\'s one slot under is CRM\'s: CRM\'s action resumes it, HR\'s does not', async () => {
        const crm = makeHarness({ actions: [SCHEDULE], objectPackage: CRM, registry });
        slotted(crm, [CRM]);
        const resumed = await crm.bridgeFor('u1').resumeRun(parkedRunOf(crm, CRM, SCHEDULE.target), { values: { subject: 'Call back' } });
        expect(resumed).toMatchObject({ ok: true, action: SCHEDULE.name });

        const hr = makeHarness({ actions: [SCHEDULE], objectPackage: HR, registry });
        slotted(hr, [CRM]);
        const runId = parkedRunOf(hr, CRM, SCHEDULE.target);
        expect((await refusalOf(hr.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } }))).status).toBe(403);
        expect(hr.engine.resume).not.toHaveBeenCalled();
    });

    /**
     * [ADR-0150 D3, #33386; seat ruling 6884403301, amendments 3 and 4] CRM
     * disabled: a run filed under CRM's slot key is no served holder's. CRM's
     * own action reaches no flow (a disabled caller's own holding answers
     * none), so it cannot resume CRM's run; HR's action reaches HR's flow,
     * never CRM's run. HR's run is still resumed through HR's own action.
     */
    const withCrmDisabled = {
        ...registry,
        isPackageDisabled: (id: string) => id === CRM,
        // The registry's served read: a disabled package holds no name, but the caller's own holding stays.
        packageScopedHoldersOf: (type: string, name: string, caller?: string | null, read?: { includeDisabledPackages?: boolean }) =>
            registry.packageScopedHoldersOf(type, name).filter((id) => read?.includeDisabledPackages === true || id === caller || id !== CRM),
    };
    it('[#33386] CRM disabled: CRM\'s paused run is resumed by no action (FROM: CRM\'s own action resumed it), and stays parked', async () => {
        for (const objectPackage of [CRM, HR]) {
            const h = makeHarness({ actions: [SCHEDULE], objectPackage, registry: withCrmDisabled });
            const runId = parkedRunOf(h, CRM);
            const refusal = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } }));
            expect(refusal.status, objectPackage).toBe(403);
            expect([h.engine.resume.mock.calls.length, h.engine.runs.get(runId)?.status], objectPackage).toEqual([0, 'paused']);
        }
    });

    it('[#33386] CONTROL — CRM disabled: HR\'s paused run is resumed through HR\'s own action, as before', async () => {
        const h = makeHarness({ actions: [SCHEDULE], objectPackage: HR, registry: withCrmDisabled });
        const runId = parkedRunOf(h, HR);
        const resumed = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } });
        expect(resumed).toMatchObject({ ok: true, action: SCHEDULE.name });
        expect(h.engine.resume.mock.calls.map((c: unknown[]) => c[0])).toEqual([runId]);
    });

    it('[#33386] CRM disabled: HR\'s paused run is resumed through a package-less action and through BOTH\'s (depends on CRM and HR) (FROM: 403, the name answered two holders)', async () => {
        const BOTH = 'com.both.pkg';
        const manifestOf = (id: string) => (id === BOTH
            ? { id, namespace: 'both', dependencies: { [CRM]: '^1.0.0', [HR]: '^1.0.0' } }
            : { id, namespace: id === CRM ? 'crm' : 'hr' });
        const withBoth = {
            ...withCrmDisabled,
            getPackage: (id: string) => ({ manifest: manifestOf(id), source: 'code' }),
            getAllPackages: () => [CRM, HR, BOTH].map((id) => ({ manifest: manifestOf(id), source: 'code' })),
        };
        for (const objectPackage of [undefined, BOTH]) {
            const h = makeHarness({ actions: [SCHEDULE], ...(objectPackage ? { objectPackage } : {}), registry: withBoth });
            const runId = parkedRunOf(h, HR);
            const resumed = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } });
            expect(resumed, String(objectPackage)).toMatchObject({ ok: true, action: SCHEDULE.name });
            expect(h.engine.resume.mock.calls.map((c: unknown[]) => c[0]), String(objectPackage)).toEqual([runId]);
        }
    });

    for (const [filed, what] of [[[], 'no holder\'s slot'], [[CRM, HR], 'both holders\' slots (CONTROL)']] as const) {
        it(`[R3-B] a run under a key ${what} is filed under is refused 409 naming every holder, and stays parked`, async () => {
            const h = makeHarness({ actions: [SCHEDULE], objectPackage: CRM, registry });
            slotted(h, [...filed]);
            const runId = parkedRunOf(h, CRM, SCHEDULE.target);
            const refusal = await refusalOf(h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'Call back' } }));
            expect([refusal.status, refusal.message.includes(CRM) && refusal.message.includes(HR)]).toEqual([409, true]);
            expect([h.engine.resume.mock.calls.length, h.engine.runs.get(runId)?.status]).toEqual([0, 'paused']);
        });
    }
});

describe('[ADR-0090 D10] MCP resumeRun — a delegated agent resumes only a run that carries its own delegation', () => {
    /** An OAuth-delegated agent (client `client_a`) acting for u1, on its scope ceiling. */
    const agentFor = (userId: string, clientId = 'client_a') => ({
        userId,
        principalKind: 'agent',
        onBehalfOf: { userId, principalKind: 'human' },
        performedBy: { clientId },
        oauthScopes: ['data:read', 'data:write'],
        permissions: ['agent_ceiling'],
        positions: [],
        systemPermissions: [] as string[],
    });
    /** A run started for u1 with a stated context: the context a resumed segment would run on. */
    const parked = (h: ReturnType<typeof makeHarness>, ctx: Record<string, unknown>) =>
        h.engine.execute(SCHEDULE.target, { object: OBJECT, record: { id: 'lead_1' }, ...ctx }) as Promise<any>;
    const delegation = (userId: string, clientId?: string) => ({
        principalKind: 'agent', onBehalfOf: { userId, principalKind: 'human' },
        ...(clientId ? { performedBy: { clientId } } : {}), permissions: ['agent_ceiling'], positions: [],
    });

    it('a run the person started herself: refused PERMISSION_DENIED / 403 before the engine is asked, and the run stays parked for her', async () => {
        const h = makeHarness({ audit: true });
        const runId = await startPaused(h); // u1's own run_action
        const rowsBefore = h.invocations.length;
        const refused = await refusalOf(h.bridgeAs(agentFor('u1')).resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(h.engine.resume).not.toHaveBeenCalled();
        expect(h.engine.runs.get(runId)?.status).toBe('paused');
        expect(h.invocations).toHaveLength(rowsBefore);
        expect(h.engine.tasks).toHaveLength(0);

        // CONTROL: the person resumes her own run.
        const done = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'mine' } });
        expect(done).toMatchObject({ ok: true, action: SCHEDULE.name });
        expect(h.engine.tasks).toEqual([expect.objectContaining({ by: 'u1' })]);
    });

    it('a run the agent started through run_action carries its delegation and ceiling, and the same agent resumes it', async () => {
        const h = makeHarness();
        const started = await h.bridgeAs(agentFor('u1')).runAction(SCHEDULE.name, { recordId: 'lead_1' });
        expect(started.result.status).toBe('paused');
        const runId = started.result.runId as string;
        // What the resumed segment runs on: the delegation, its client, the ceiling.
        expect(h.engine.runs.get(runId)?.ctx).toMatchObject(delegation('u1', 'client_a'));
        const done = await h.bridgeAs(agentFor('u1')).resumeRun(runId, { values: { subject: 'x' } });
        expect(done).toMatchObject({ ok: true, action: SCHEDULE.name });
        expect(h.engine.resume).toHaveBeenCalledTimes(1);
    });

    for (const [what, ctx] of [
        ['another agent client for the same person', { userId: 'u1', ...delegation('u1', 'client_b') }],
        ['a delegation that names no agent client', { userId: 'u1', ...delegation('u1') }],
        ['a delegation for a different delegator', { userId: 'u1', ...delegation('u2', 'client_a') }],
        ['no delegation: an AI service account\'s context', { userId: 'u1', principalKind: 'agent' }],
        ['no delegation: a system run for the person', { userId: 'u1', isSystem: true }],
    ] as const) {
        it(`a run carrying ${what}: refused PERMISSION_DENIED / 403, and the run stays parked`, async () => {
            const h = makeHarness();
            const started = await parked(h, ctx);
            const refused = await refusalOf(h.bridgeAs(agentFor('u1')).resumeRun(started.runId, { values: { subject: 'x' } }));
            expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
            expect([h.engine.resume.mock.calls.length, h.engine.runs.get(started.runId)?.status]).toEqual([0, 'paused']);
        });
    }

    it('an engine that cannot say what a run carries: the delegated caller is refused, the person is not', async () => {
        const h = makeHarness();
        delete (h.engine as any).suspendedRunDelegation;
        const started = await parked(h, { userId: 'u1', ...delegation('u1', 'client_a') });
        const refused = await refusalOf(h.bridgeAs(agentFor('u1')).resumeRun(started.runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(h.engine.resume).not.toHaveBeenCalled();
        await h.bridgeFor('u1').resumeRun(started.runId, { values: { subject: 'x' } });
        expect(h.engine.resume).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: an AI service account resumes its own run, as before', async () => {
        const h = makeHarness();
        h.leads[0].owner = 'bot_1';
        const started = await parked(h, { userId: 'bot_1', principalKind: 'agent' });
        const done = await h.bridgeAs({ userId: 'bot_1', principalKind: 'agent', systemPermissions: [] }).resumeRun(started.runId, { values: { subject: 'x' } });
        expect(done).toMatchObject({ ok: true });
    });
});

describe('[ADR-0093 D8.1] MCP resumeRun — who continues a run of an organization is a member of it', () => {
    /** u1's bridge, u1 being a member of `memberOf`. */
    const bridge = (h: ReturnType<typeof makeHarness>, memberOf: string[], extra: Record<string, unknown> = {}) =>
        h.bridgeAs({ userId: 'u1', systemPermissions: [], accessible_org_ids: memberOf, ...extra });
    const parkedIn = async (organization: (() => Promise<unknown>) | undefined) => {
        const h = makeHarness();
        (h.engine as any).suspendedRunOrganization = organization && vi.fn(organization);
        const started = await h.bridgeFor('u1').runAction(SCHEDULE.name, { recordId: 'lead_1' });
        return { h, runId: started.result.runId as string };
    };
    const inA = async () => ({ organizationId: 'org_a' });

    for (const [who, memberOf, organization] of [
        ['a member of no organization', [], inA],
        ['a member of another organization', ['org_b'], inA],
        ['a member, on a service that cannot say a run\'s organization', ['org_a'], undefined],
    ] as const) {
        it(`${who} is answered as for a run id that does not exist, and the run stays parked`, async () => {
            const { h, runId } = await parkedIn(organization);
            const caller = bridge(h, [...memberOf]);
            const refused = await refusalOf(caller.resumeRun(runId, { values: { subject: 'x' } }));
            const missing = await refusalOf(caller.resumeRun('run_none', { values: { subject: 'x' } }));
            expect({ code: refused.code, status: refused.status, message: refused.message.replace(runId, 'ID') })
                .toEqual({ code: missing.code, status: missing.status, message: missing.message.replace('run_none', 'ID') });
            expect([h.engine.resume.mock.calls.length, h.engine.runs.get(runId)?.status]).toEqual([0, 'paused']);
        });
    }

    it('a member, when the run\'s organization cannot be read, is told that the store is unavailable, and the run stays parked', async () => {
        const { h, runId } = await parkedIn(async () => { throw new Error('store down'); });
        const refused = await refusalOf(bridge(h, ['org_a']).resumeRun(runId, { values: { subject: 'x' } }));
        expect(refused).toMatchObject({ code: 'STORE_UNAVAILABLE', status: 503 });
        expect([h.engine.resume.mock.calls.length, h.engine.runs.get(runId)?.status]).toEqual([0, 'paused']);
    });

    it('CONTROL: a current member, and a platform administrator, resume the run they started', async () => {
        for (const [memberOf, extra] of [[['org_a'], {}], [[], { posture: 'PLATFORM_ADMIN' }]] as const) {
            const { h, runId } = await parkedIn(inA);
            const done = await bridge(h, [...memberOf], extra).resumeRun(runId, { values: { subject: 'x' } });
            expect(done).toMatchObject({ ok: true, action: SCHEDULE.name });
        }
    });
});

describe('MCP resumeRun — a run that shows no screen and only needs to be continued', () => {
    /** u1's run, restored after the flow it called had ended: no screen, and values are not used. */
    async function ready(organization?: string) {
        // Nobody here holds the operator's read grant on runs.
        const h = makeHarness({ security: { explain: async () => ({ allowed: false }) } });
        const runId = await startPaused(h);
        h.engine.runs.get(runId)!.screens = null;
        const isSuspendedRunReadyToContinue = vi.fn(async (id: string) => h.engine.runs.get(id)?.status === 'paused');
        Object.assign(h.engine, { isSuspendedRunReadyToContinue });
        if (organization) Object.assign(h.engine, { suspendedRunOrganization: async () => ({ organizationId: organization }) });
        h.engine.resume.mockImplementation(async (id: string, signal: any) => {
            h.engine.runs.get(id)!.status = 'completed';
            const variables = Object.keys(signal?.variables ?? {});
            return { success: true, status: 'completed', durationMs: 1, ...(variables.length ? { unusedAnswer: { variables } } : {}) };
        });
        return { h, runId, isSuspendedRunReadyToContinue };
    }

    it('is continued with the session that admitted the caller', async () => {
        const { h, runId } = await ready();
        await h.bridgeAs(bySession('ses_1')).resumeRun(runId, {});
        expect(admittedSessionOf(h.engine.resume.mock.calls[0]![1])?.sessionId).toBe('ses_1');
    });

    it('goes on with nothing sent', async () => {
        const { h, runId } = await ready();
        const done = await h.bridgeFor('u1').resumeRun(runId, {});
        expect(done).toMatchObject({ ok: true, result: { status: 'completed' } });
        expect(done.result).not.toHaveProperty('unusedAnswer');
    });

    it('sent values, goes on and hands the agent the names that were not used', async () => {
        const { h, runId } = await ready();
        const done = await h.bridgeFor('u1').resumeRun(runId, { values: { subject: 'changed' } });
        expect(done).toMatchObject({ ok: true, result: { status: 'completed', unusedAnswer: { variables: ['subject'] } } });
    });

    // The access checks of the REST door for the same caller, before the run is said to be ready or not.
    for (const [who, organization, caller] of [
        ['another person', undefined, { userId: 'u2', systemPermissions: [] }],
        ['a caller with no user', undefined, { systemPermissions: [] }],
        ['its starter, no longer a member of its organization', 'org_a', { userId: 'u1', systemPermissions: [], accessible_org_ids: ['org_b'] }],
    ] as const) {
        it(`${who} is refused on both doors, and the run stays parked`, async () => {
            const { h, runId, isSuspendedRunReadyToContinue } = await ready(organization);
            const executionContext = { ...caller };
            const mcp = await refusalOf(h.bridgeAs(executionContext).resumeRun(runId, {}));
            expect(mcp).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
            expect(isSuspendedRunReadyToContinue).not.toHaveBeenCalled();
            const rest = await h.dispatcher.handleAutomation(
                `schedule_followup/runs/${runId}/resume`, 'POST', {}, { request: {}, environmentId: 'platform', executionContext } as any,
            );
            expect([401, 403, 404]).toContain(rest.response?.status);
            expect(h.engine.resume).not.toHaveBeenCalled();
            expect(h.engine.runs.get(runId)?.status).toBe('paused');
        });
    }

    it('its starter, who can no longer read the record it is about, is refused, and the run stays parked', async () => {
        const { h, runId } = await ready();
        h.leads[0]!.owner = 'u2';
        expect(await refusalOf(h.bridgeFor('u1').resumeRun(runId, {}))).toMatchObject({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('a store that cannot say whether the run is ready refuses as unavailable, and the run stays parked', async () => {
        const { h, runId, isSuspendedRunReadyToContinue } = await ready();
        isSuspendedRunReadyToContinue.mockRejectedValue(Object.assign(new Error('The store cannot be read'), { code: 'STORE_UNAVAILABLE', status: 503 }));
        expect(await refusalOf(h.bridgeFor('u1').resumeRun(runId, {}))).toMatchObject({ code: 'STORE_UNAVAILABLE', status: 503 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });

    it('a run that waits for something else is still refused 409', async () => {
        const { h, runId, isSuspendedRunReadyToContinue } = await ready();
        isSuspendedRunReadyToContinue.mockResolvedValue(false);
        expect(await refusalOf(h.bridgeFor('u1').resumeRun(runId, {}))).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.engine.resume).not.toHaveBeenCalled();
    });
});
