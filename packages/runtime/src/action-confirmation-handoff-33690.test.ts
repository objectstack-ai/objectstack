// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33690] The MCP `run_action` and `resume_run` doors under the amended
 * confirmation contract (`AI_ACTION_CONFIRMATION_CAPABILITY`,
 * `@objectstack/spec/contracts`; ADR-0011, the note on confirmation).
 *
 * On an action whose author declared `ai.requiresConfirmation: true`, the
 * caller's own `confirm: true` never runs it. The call is handed to the
 * host's pending-confirmation service (`IActionConfirmationService`,
 * registered under `ACTION_CONFIRMATION_SERVICE`) and answered
 * `status: 'pending_confirmation'` with the service's pending id; with no
 * service registered it is refused `428 ACTION_CONFIRMATION_REQUIRED`,
 * `details.reason: 'no_confirmation_service'`. An AI service account keeps its
 * ADR-0151 D3 rule 3 refusal (`reason: 'service_account'`), and is never
 * handed off.
 *
 * The real bridge (`buildMcpBridge`, through `HttpDispatcher`) is driven
 * against a kernel double, so every pin reads what the door made the engine
 * and the service double do, not only what it answered. The acceptance is
 * the card's: the same request sent N times executes 0 times, and every
 * attempt is held with a pending id.
 *
 * [#34209] The MCP tools no longer forward a `confirm` member: `run_action`
 * and `resume_run` REFUSE a call that carries it at their closed input
 * (maintainer ruling 6909355256), pinned in `@objectstack/mcp`'s
 * `mcp-action-confirmation-handoff-33690.test.ts`, which this package does not
 * depend on. So the primary pins here send the request the tool now forwards,
 * with no member. The bridge's input type still admits the member, and the
 * loops marked "below the tool" keep sending it: a bridge caller that is not
 * the tool still gets nothing for it (defense in depth).
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { describe, it, expect, vi } from 'vitest';

import { ACTION_CONFIRMATION_SERVICE, AI_ACTION_CONFIRMATION_MEMBER, RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';
import type { ActionConfirmationHandOff } from '@objectstack/spec/contracts';
import { ANONYMOUS_DENY_CODE } from '@objectstack/core';

import { HttpDispatcher } from './http-dispatcher.js';
import { actionConfirmationElicitSubject, actionConfirmationRefusal } from './action-execution.js';
import { dispatchAction, dispatchActionResume } from './action-dispatch.js';

/** The record check the door puts on a signal that supplies a variable (`resume-record-admission.test.ts` pins what it answers). */
const RECORD_CHECK = { [RESUME_SUPPLIED_ADMISSION]: expect.any(Function), [Symbol.for('objectstack.core.valueSuppliedBy')]: expect.any(Array) };

const OBJECT = 'crm_lead';

/** Author-gated script action. */
const GATED = {
    name: 'archive_lead', label: 'Archive Lead', objectName: OBJECT, type: 'script', target: 'archive_lead_impl',
    params: [{ name: 'note', type: 'text' }],
    ai: { exposed: true, description: 'Archive a lead.', requiresConfirmation: true },
};
/** Author-gated flow action whose flow opens on a screen. */
const GATED_FLOW = {
    name: 'close_lead', label: 'Close Lead', objectName: OBJECT, type: 'flow', target: 'close_lead',
    ai: { exposed: true, description: 'Close this lead for good.', requiresConfirmation: true },
};
/** Author-gated declarative update. */
const GATED_UPDATE = {
    name: 'mark_lost', label: 'Mark Lost', objectName: OBJECT, operation: 'update', patch: { status: 'lost' },
    ai: { exposed: true, description: 'Mark a lead lost.', requiresConfirmation: true },
};
/** Ungated (and destructive-looking): the heuristic gates nothing. */
const PLAIN = {
    name: 'touch_lead', label: 'Touch Lead', objectName: OBJECT, type: 'script', target: 'touch_lead_impl', mode: 'delete',
    ai: { exposed: true, description: 'Touch a lead.' },
};

const SCREEN = { nodeId: 'screen_1', title: 'Reason', fields: [{ name: 'reason', label: 'Reason', type: 'text', required: true }] };
/** [#34515] The second screen of a two-screen wizard: it collects a field of the same name. */
const SCREEN_2 = { nodeId: 'screen_2', title: 'Final sign-off', fields: [{ name: 'reason', label: 'Reason', type: 'text', required: true }] };

const PERSON = { userId: 'u1', systemPermissions: [] as string[] };
const DELEGATED = { userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' }, systemPermissions: [] as string[] };
const ACCOUNT = { userId: 'bot_1', principalKind: 'agent', systemPermissions: [] as string[] };

/** The host's pending-confirmation service double: records every hand-off, runs nothing. */
function makeConfirmationService() {
    let n = 0;
    return { submit: vi.fn(async (_handOff: unknown, _ec: unknown) => ({ pendingId: `pa_${++n}` })) };
}

function makeHarness(opts: { service?: unknown; audit?: unknown; screens?: ReadonlyArray<typeof SCREEN> } = {}) {
    // [#34515] The screens the flow walks, in order: one by default; a wizard has two.
    const screens = opts.screens ?? [SCREEN];
    const leads = [
        { id: 'lead_1', owner: 'u1', name: 'Ada', status: 'open' },
        { id: 'lead_2', owner: 'u2', name: 'Grace', status: 'open' },
    ];
    const runs = new Map<string, { flowName: string; userId?: string; recordId?: string; status: string; screen: number }>();
    let r = 0;
    const automation = {
        getFlow: vi.fn(async (name: string) => ({ name })),
        execute: vi.fn(async (flowName: string, ctx: any) => {
            const runId = `run_${++r}`;
            runs.set(runId, { flowName, userId: ctx?.userId, recordId: ctx?.record?.id, status: 'paused', screen: 0 });
            return { success: true, status: 'paused', runId, durationMs: 1, screen: screens[0] };
        }),
        getRun: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            return run ? {
                id: runId, flowName: run.flowName, status: run.status, startedAt: '2026-11-15T00:00:00.000Z',
                trigger: { type: 'manual', userId: run.userId, object: OBJECT, recordId: run.recordId }, steps: [],
            } : null;
        }),
        getSuspendedScreen: vi.fn(async (runId: string) => {
            const run = runs.get(runId);
            return run?.status === 'paused' ? screens[run.screen] : null;
        }),
        // A resume submits the current screen and moves the run on to the next
        // one, still `paused` under the same run id, or completes it after the last.
        resume: vi.fn(async (runId: string, _signal?: { variables?: Record<string, unknown> }) => {
            const run = runs.get(runId)!;
            run.screen += 1;
            if (run.screen < screens.length) {
                return { success: true, status: 'paused', runId, durationMs: 1, screen: screens[run.screen] };
            }
            run.status = 'completed';
            return { success: true, status: 'completed', output: {}, durationMs: 1 };
        }),
    };
    // `nameField` names the record's title, which an elicitation carries (#33712).
    const object = { name: OBJECT, label: 'Lead', nameField: 'name', fields: { status: { type: 'text' }, name: { type: 'text' } }, actions: [GATED, GATED_FLOW, GATED_UPDATE, PLAIN] };
    const ql: any = {
        executeAction: vi.fn(async () => ({ ran: 'script' })),
        registry: { getObject: () => object, getItem: () => undefined },
        getSchema: () => object,
        listRegisteredActions: () => [
            { objectName: OBJECT, actionName: 'archive_lead_impl' },
            { objectName: OBJECT, actionName: 'touch_lead_impl' },
        ],
        // Row-level security: a caller reads only its own leads.
        find: vi.fn(async (_o: string, q: any) => {
            const caller = q?.context?.userId;
            return leads.filter((l) => l.owner === caller && (q?.where?.id === undefined || l.id === q.where.id));
        }),
        // No write verb: nothing here may write. A declarative update that
        // reached the write would throw on the missing `update`, and the pins
        // read that no write was attempted.
        update: undefined,
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => ({ data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => [object]),
        getObject: vi.fn(async () => object),
    };
    const services: Record<string, unknown> = {
        objectql: ql, data: ql, metadata, automation,
        ...(opts.service ? { [ACTION_CONFIRMATION_SERVICE]: opts.service } : {}),
        // [#34386] The audit slot's invocation writer, when a pin reads the row.
        ...(opts.audit ? { audit: opts.audit } : {}),
    };
    const resolve = (name: string) => services[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    const dispatcher = new HttpDispatcher(kernel);
    const bridgeAs = (executionContext: Record<string, unknown>) =>
        (dispatcher as any).buildMcpBridge({ request: {}, environmentId: 'platform', executionContext });
    const viaRest = async (ec: unknown, action: string, recordId: string, body: unknown = {}) => {
        const res: any = await dispatcher.handleActions(`/${OBJECT}/${action}/${recordId}`, 'POST', body, {
            request: {}, environmentId: 'platform', executionContext: ec,
        } as any);
        return res.response as { status: number; body: any };
    };
    const viaHost = (ec: unknown, action: string, extra: Record<string, unknown> = {}) =>
        dispatchAction(kernel, { executionContext: ec as any, environmentId: 'platform', objectName: OBJECT, actionName: action, ...extra } as any);
    // [#34386] The host's resume door: the approval leg of a handed-off resume_run.
    const resumeAsHost = (ec: unknown, extra: Record<string, unknown>) =>
        dispatchActionResume(kernel, { executionContext: ec as any, environmentId: 'platform', ...extra } as any);
    return { ql, automation, runs, leads, bridgeAs, viaRest, viaHost, resumeAsHost };
}

async function refusalOf(p: Promise<unknown>): Promise<{ code: unknown; status: unknown; message: string; details?: any }> {
    try {
        await p;
    } catch (err: any) {
        return { code: err?.code, status: err?.status, message: String(err?.message), details: err?.details };
    }
    throw new Error('expected the call to be refused, and it resolved');
}

const N = 5;

describe('[#33690] run_action: a declared-gated action is handed to the person, never run on the caller\'s confirm', () => {
    it(`the same request, sent ${N} times, executes 0 times and is held ${N} times with a pending id`, async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const bridge = h.bridgeAs(PERSON);

        const answers: any[] = [];
        for (let i = 0; i < N; i++) {
            answers.push(await bridge.runAction(GATED.name, {
                recordId: 'lead_1', params: { note: 'stale' },
            }));
        }

        expect(h.ql.executeAction).not.toHaveBeenCalled();
        expect(service.submit).toHaveBeenCalledTimes(N);
        expect(answers.map((a) => a.pendingId)).toEqual(Array.from({ length: N }, (_, i) => `pa_${i + 1}`));
        for (const answer of answers) {
            expect(answer).toMatchObject({ status: 'pending_confirmation', actionName: GATED.name, objectName: OBJECT });
            expect(typeof answer.message).toBe('string');
            expect(answer.message).toContain(answer.pendingId);
            // A success, not a refusal, and nothing of the run_action envelope.
            expect(answer).not.toHaveProperty('ok');
            expect(answer).not.toHaveProperty('result');
        }
        // The hand-off is the contract's shape: the call, for the person it runs as.
        const [handOff, ec] = service.submit.mock.calls[0] as [any, any];
        expect(handOff).toEqual({
            actionName: GATED.name, objectName: OBJECT, recordId: 'lead_1', params: { note: 'stale' }, door: 'mcp',
        });
        expect(ec.userId).toBe('u1');
    });

    it('below the tool: a bridge caller passing the member is held all the same: the member is not read', async () => {
        for (const extra of [{}, { [AI_ACTION_CONFIRMATION_MEMBER]: false }, { [AI_ACTION_CONFIRMATION_MEMBER]: true }]) {
            const service = makeConfirmationService();
            const h = makeHarness({ service });
            const answer = await h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1', ...extra });
            expect(answer, JSON.stringify(extra)).toMatchObject({ status: 'pending_confirmation', pendingId: 'pa_1' });
            expect(h.ql.executeAction).not.toHaveBeenCalled();
        }
    });

    it('a delegated agent (acting for a person) is handed off too, for that person', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const answer = await h.bridgeAs(DELEGATED).runAction(GATED.name, { recordId: 'lead_1' });
        expect(answer).toMatchObject({ status: 'pending_confirmation' });
        expect(h.ql.executeAction).not.toHaveBeenCalled();
        expect((service.submit.mock.calls[0] as any[])[1].onBehalfOf.userId).toBe('u1');
    });

    it('a gated FLOW action starts no run, and a gated declarative update writes nothing', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const bridge = h.bridgeAs(PERSON);

        const flow = await bridge.runAction(GATED_FLOW.name, { recordId: 'lead_1' });
        expect(flow).toMatchObject({ status: 'pending_confirmation', actionName: GATED_FLOW.name });
        expect(h.automation.execute).not.toHaveBeenCalled();

        const update = await bridge.runAction(GATED_UPDATE.name, { recordId: 'lead_1' });
        expect(update).toMatchObject({ status: 'pending_confirmation', actionName: GATED_UPDATE.name });
    });

    it('a record the caller cannot read is refused 404 before anyone is asked: no hand-off, nothing run', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });

        const refused = await refusalOf(h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_2' }));

        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('no service registered: refused 428 ACTION_CONFIRMATION_REQUIRED, reason no_confirmation_service (below the tool: with the member too)', async () => {
        for (const extra of [{}, { [AI_ACTION_CONFIRMATION_MEMBER]: true }]) {
            const h = makeHarness();
            const refused = await refusalOf(h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1', ...extra }));
            expect({ code: refused.code, status: refused.status }, JSON.stringify(extra)).toEqual({
                code: 'ACTION_CONFIRMATION_REQUIRED', status: 428,
            });
            expect(refused.details).toEqual({
                actionName: GATED.name, objectName: OBJECT, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
                reason: 'no_confirmation_service',
            });
            // No retry is prescribed: no request this caller sends runs it here.
            expect(refused.message).not.toContain(`'${AI_ACTION_CONFIRMATION_MEMBER}': true`);
            expect(refused.message).toContain('in the app');
            expect(h.ql.executeAction).not.toHaveBeenCalled();
        }
    });

    it('a service that answers no pending id is a fault, never a hand-off: thrown, and nothing run', async () => {
        const service = { submit: vi.fn(async () => ({})) };
        const h = makeHarness({ service });
        const thrown: any = await h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1' }).catch((e: unknown) => e);
        expect(thrown).toBeInstanceOf(Error);
        expect(String(thrown.message)).toContain('pendingId');
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('[ADR-0151 D3 rule 3] an AI service account is refused, never handed off: reason service_account (below the tool: with the member too)', async () => {
        for (const extra of [{}, { [AI_ACTION_CONFIRMATION_MEMBER]: true }]) {
            const service = makeConfirmationService();
            const h = makeHarness({ service });
            const refused = await refusalOf(h.bridgeAs(ACCOUNT).runAction(GATED.name, { recordId: 'lead_1', ...extra }));
            expect({ code: refused.code, status: refused.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
            expect(refused.details).toEqual({
                actionName: GATED.name, objectName: OBJECT, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
                reason: 'service_account',
            });
            expect(refused.message).toContain('An AI service account does not confirm an action for itself');
            expect(service.submit).not.toHaveBeenCalled();
            expect(h.ql.executeAction).not.toHaveBeenCalled();
            // Refused before the subject load, as before: nothing was read.
            expect(h.ql.find).not.toHaveBeenCalled();
        }
    });

    it('CONTROL: an action that declares no confirmation runs at once, and nobody is asked', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const answer = await h.bridgeAs(PERSON).runAction(PLAIN.name, { recordId: 'lead_1' });
        expect(answer).toMatchObject({ ok: true, action: PLAIN.name });
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
        expect(service.submit).not.toHaveBeenCalled();
    });
});

describe('[#33690] resume_run: a resume of a gated action is handed off carrying its run', () => {
    async function pausedRun(h: ReturnType<typeof makeHarness>): Promise<string> {
        // Started as the run_action door would have before the hand-off existed:
        // the engine's run, owned by `u1`, paused on its screen.
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        h.automation.execute.mockClear();
        return started.runId;
    }

    it(`a resume sent ${N} times resumes 0 times; each call is held with a pending id carrying its run and values`, async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const runId = await pausedRun(h);

        for (let i = 0; i < N; i++) {
            const answer = await h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'dup' } });
            expect(answer).toMatchObject({ status: 'pending_confirmation', pendingId: `pa_${i + 1}`, actionName: GATED_FLOW.name, objectName: OBJECT });
        }

        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(runId)?.status).toBe('paused');
        expect(service.submit).toHaveBeenCalledTimes(N);
        // The parked run rides the hand-off, so approving it resumes THAT run.
        expect((service.submit.mock.calls[0] as any[])[0]).toEqual({
            actionName: GATED_FLOW.name, objectName: OBJECT, recordId: 'lead_1', params: {}, door: 'mcp',
            // [#34515] ...with the screen its values were given for.
            run: { runId, values: { reason: 'dup' }, screenNodeId: SCREEN.nodeId },
        });
    });

    it('no service registered: refused 428, reason no_confirmation_service, and the run stays paused', async () => {
        const h = makeHarness();
        const runId = await pausedRun(h);
        const refused = await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'x' } }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
        expect(refused.details).toMatchObject({ actionName: GATED_FLOW.name, objectName: OBJECT, reason: 'no_confirmation_service' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(runId)?.status).toBe('paused');
    });

    it('[ADR-0151 D3 rule 3] an AI service account\'s resume is refused, reason service_account, never handed off', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'bot_1', object: OBJECT, record: { id: 'lead_1' } });
        const refused = await refusalOf(h.bridgeAs(ACCOUNT).resumeRun(started.runId, { values: { reason: 'x' } }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
        expect(refused.details).toMatchObject({ reason: 'service_account' });
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.automation.resume).not.toHaveBeenCalled();
    });
});

describe('[#33690] CONTROL: the doors outside the amendment keep the member gate', () => {
    it('REST /actions stays outside the gate for a person: the gated action runs, and nobody is asked', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const res = await h.viaRest(PERSON, GATED.name, 'lead_1');
        expect(res.status).toBe(200);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
        expect(service.submit).not.toHaveBeenCalled();
    });

    it('a host door under the `ai` posture still reads the member: refused without it, run with it, never handed off', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const refused: any = await h.viaHost(PERSON, GATED.name, { recordId: 'lead_1', posture: 'ai' });
        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 428, code: 'ACTION_CONFIRMATION_REQUIRED' });
        expect(h.ql.executeAction).not.toHaveBeenCalled();
        const ran: any = await h.viaHost(PERSON, GATED.name, { recordId: 'lead_1', posture: 'ai', confirm: true });
        expect(ran.status).toBe(200);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
        expect(service.submit).not.toHaveBeenCalled();
    });

    it('[ADR-0151 D3 rule 3] REST /actions refuses an AI service account, now naming reason service_account', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const res = await h.viaRest(ACCOUNT, GATED.name, 'lead_1', { [AI_ACTION_CONFIRMATION_MEMBER]: true });
        expect({ status: res.status, code: res.body?.error?.code }).toEqual({ status: 428, code: 'ACTION_CONFIRMATION_REQUIRED' });
        expect(res.body?.error?.details).toMatchObject({ reason: 'service_account' });
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('the member gate a host door asks still admits a person\'s confirm: true and refuses without it (no reason)', () => {
        expect(actionConfirmationRefusal({} as any, GATED, { [AI_ACTION_CONFIRMATION_MEMBER]: true }, OBJECT, PERSON)).toBeUndefined();
        const refused = actionConfirmationRefusal({} as any, GATED, {}, OBJECT, PERSON);
        expect({ code: refused?.code, status: refused?.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
        expect(refused?.details).not.toHaveProperty('reason');
    });
});

/**
 * [#33712] Step 1 of the amended contract: where the MCP door holds the
 * person's client (`door.elicitConfirmation`, passed by the tool only when the
 * client advertised `elicitation`), the person is asked there, after the same
 * gates the hand-off asks, and never for an AI service account. `accept` runs
 * the call once; `decline`, `cancel` and `timed_out` refuse it with their
 * contract reasons; nothing is handed off on any answer.
 */
type ElicitAnswer = 'accept' | 'decline' | 'cancel' | 'timed_out';
function makeElicitor(...answers: Array<ElicitAnswer | Error>) {
    const queue = [...answers];
    return vi.fn(async (_subject: Record<string, unknown>) => {
        const next = queue.shift() ?? 'cancel';
        if (next instanceof Error) throw next;
        return next;
    });
}

describe('[#33712] run_action: a client that can be elicited is asked in place, and its answer stands', () => {
    it('accept: the call dispatches exactly once, as any admitted call, and nothing is handed off', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const elicitConfirmation = makeElicitor('accept');

        const answer = await h.bridgeAs(PERSON).runAction(
            GATED.name, { recordId: 'lead_1', params: { note: 'stale' } }, { elicitConfirmation },
        );

        expect(answer).toMatchObject({ ok: true, action: GATED.name, objectName: OBJECT, recordId: 'lead_1' });
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
        expect(service.submit).not.toHaveBeenCalled();
        // The question names the action, the object and the record: its id, and
        // its title, which the caller-scope subject load read.
        expect(elicitConfirmation).toHaveBeenCalledTimes(1);
        expect(elicitConfirmation.mock.calls[0][0]).toEqual({
            actionName: GATED.name, actionLabel: GATED.label, objectName: OBJECT, recordId: 'lead_1', recordTitle: 'Ada',
        });
    });

    it('an accept covers that one call: the next call is asked again', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = makeElicitor('accept', 'decline');
        const bridge = h.bridgeAs(PERSON);
        await bridge.runAction(GATED.name, { recordId: 'lead_1' }, { elicitConfirmation });
        const refused = await refusalOf(bridge.runAction(GATED.name, { recordId: 'lead_1' }, { elicitConfirmation }));
        expect(refused.details).toMatchObject({ reason: 'declined' });
        expect(elicitConfirmation).toHaveBeenCalledTimes(2);
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
    });

    for (const [answer, reason] of [
        ['decline', 'declined'],
        ['cancel', 'cancelled'],
        ['timed_out', 'timed_out'],
    ] as const) {
        it(`${answer}: refused 428 ACTION_CONFIRMATION_REQUIRED, reason ${reason}; nothing runs and nothing is handed off`, async () => {
            const service = makeConfirmationService();
            const h = makeHarness({ service });
            const refused = await refusalOf(h.bridgeAs(PERSON).runAction(
                GATED.name, { recordId: 'lead_1', [AI_ACTION_CONFIRMATION_MEMBER]: true }, { elicitConfirmation: makeElicitor(answer) },
            ));
            expect({ code: refused.code, status: refused.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
            expect(refused.details).toEqual({
                actionName: GATED.name, objectName: OBJECT, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER, reason,
            });
            expect(h.ql.executeAction).not.toHaveBeenCalled();
            expect(service.submit).not.toHaveBeenCalled();
        });
    }

    it('an elicitor that fails reads as a dismissal: reason cancelled, nothing runs', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const refused = await refusalOf(h.bridgeAs(PERSON).runAction(
            GATED.name, { recordId: 'lead_1' }, { elicitConfirmation: makeElicitor(new Error('connection closed')) },
        ));
        expect(refused.details).toMatchObject({ reason: 'cancelled' });
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('[ADR-0151 D3 rule 3] an AI service account is refused before anyone is asked: reason service_account', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = makeElicitor('accept');
        const refused = await refusalOf(h.bridgeAs(ACCOUNT).runAction(GATED.name, { recordId: 'lead_1' }, { elicitConfirmation }));
        expect(refused.details).toMatchObject({ reason: 'service_account' });
        expect(elicitConfirmation).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('a record the caller cannot read is refused 404 before anyone is asked', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = makeElicitor('accept');
        const refused = await refusalOf(h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_2' }, { elicitConfirmation }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(elicitConfirmation).not.toHaveBeenCalled();
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('CONTROL: an action that declares no confirmation runs at once, and nobody is asked', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = makeElicitor('decline');
        const answer = await h.bridgeAs(PERSON).runAction(PLAIN.name, { recordId: 'lead_1' }, { elicitConfirmation });
        expect(answer).toMatchObject({ ok: true, action: PLAIN.name });
        expect(elicitConfirmation).not.toHaveBeenCalled();
    });
});

describe('[#33712] resume_run: a client that can be elicited is asked in place for the run\'s action', () => {
    async function pausedRun(h: ReturnType<typeof makeHarness>): Promise<string> {
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        h.automation.execute.mockClear();
        return started.runId;
    }

    it('accept: the run resumes with the call\'s values, and nothing is handed off', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const runId = await pausedRun(h);
        const elicitConfirmation = makeElicitor('accept');

        const answer = await h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'done' } }, { elicitConfirmation });

        expect(answer).toMatchObject({ ok: true, action: GATED_FLOW.name, objectName: OBJECT });
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
        // Bound to the screen the person was asked about, for the engine too.
        expect(h.automation.resume.mock.calls[0]).toEqual([runId, { variables: { reason: 'done' }, screenNodeId: SCREEN.nodeId, ...RECORD_CHECK }]);
        expect(service.submit).not.toHaveBeenCalled();
        expect(elicitConfirmation.mock.calls[0][0]).toMatchObject({ actionName: GATED_FLOW.name, objectName: OBJECT, recordId: 'lead_1' });
    });

    it('decline: refused, reason declined, and the run stays paused', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const runId = await pausedRun(h);
        const refused = await refusalOf(h.bridgeAs(PERSON).resumeRun(
            runId, { values: { reason: 'done' } }, { elicitConfirmation: makeElicitor('decline') },
        ));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
        expect(refused.details).toMatchObject({ actionName: GATED_FLOW.name, objectName: OBJECT, reason: 'declined' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(runId)?.status).toBe('paused');
        expect(service.submit).not.toHaveBeenCalled();
    });

    it('[ADR-0151 D3 rule 3] an AI service account\'s resume is refused before anyone is asked', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'bot_1', object: OBJECT, record: { id: 'lead_1' } });
        const elicitConfirmation = makeElicitor('accept');
        const refused = await refusalOf(h.bridgeAs(ACCOUNT).resumeRun(started.runId, { values: { reason: 'x' } }, { elicitConfirmation }));
        expect(refused.details).toMatchObject({ reason: 'service_account' });
        expect(elicitConfirmation).not.toHaveBeenCalled();
        expect(h.automation.resume).not.toHaveBeenCalled();
    });
});

describe('[#33712] run_action: an elicited accept dispatches on a read taken after the answer', () => {
    it('a record the caller can no longer read when they answer is refused, and nothing runs', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = vi.fn(async () => {
            h.leads[0] = { ...h.leads[0], owner: 'u2' };
            return 'accept' as const;
        });
        const refused = await refusalOf(h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1' }, { elicitConfirmation }));
        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'RECORD_NOT_FOUND', status: 404 });
        expect(elicitConfirmation).toHaveBeenCalledTimes(1);
        expect(h.ql.executeAction).not.toHaveBeenCalled();
    });

    it('a record that changed while the question was open reaches the action as it is now', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const elicitConfirmation = vi.fn(async () => {
            h.leads[0] = { ...h.leads[0], name: 'Ada Lovelace' };
            return 'accept' as const;
        });
        await h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1' }, { elicitConfirmation });
        expect(h.ql.executeAction).toHaveBeenCalledTimes(1);
        const actionContext: any = (h.ql.executeAction.mock.calls[0] as any[])[2];
        expect(actionContext.record).toMatchObject({ id: 'lead_1', name: 'Ada Lovelace' });
    });
});

describe('[#33712] the question names the record by the title its read served', () => {
    const SCHEMA = {
        name: OBJECT, nameField: 'display_title',
        fields: {
            name: { name: 'name', type: 'text' },
            display_title: { name: 'display_title', type: 'formula', expression: { dialect: 'cel', source: 'record.name + " (lead)"' } },
        },
    };

    it('the served value under the title pointer, as served', () => {
        const subject = actionConfirmationElicitSubject(GATED, GATED.name, OBJECT, 'lead_1', SCHEMA, { id: 'lead_1', name: 'Ada', display_title: 'Served Title' });
        expect(subject.recordTitle).toBe('Served Title');
    });

    it('a row the read served without its title has none: the title is never re-derived from the row', () => {
        const subject = actionConfirmationElicitSubject(GATED, GATED.name, OBJECT, 'lead_1', SCHEMA, { id: 'lead_1', name: 'Ada' });
        expect(subject).not.toHaveProperty('recordTitle');
        expect(subject.recordId).toBe('lead_1');
    });
});

/**
 * [#34386] The approval leg of a handed-off `resume_run`: the host's approve
 * door calls `dispatchActionResume` with the run and values the hand-off
 * carried, as the approving person, and their confirmation. It asks
 * `resume_run`'s gates again as that person and resumes THAT parked run once;
 * it never starts a new run and never hands off again.
 */
describe('[#34386] dispatchActionResume: approving a handed-off resume_run resumes that run as the approver', () => {
    /** A run owned by u1, paused on its screen, handed off by its resume_run call. */
    async function handedOffResume(h: ReturnType<typeof makeHarness>, service: ReturnType<typeof makeConfirmationService>) {
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        h.automation.execute.mockClear();
        const pending = await h.bridgeAs(PERSON).resumeRun(started.runId, { values: { reason: 'approved later' } });
        expect(pending).toMatchObject({ status: 'pending_confirmation' });
        const handOff = (service.submit.mock.calls[0] as any[])[0];
        service.submit.mockClear();
        return handOff.run as { runId: string; values: Record<string, unknown> };
    }

    it('the approving person resumes THAT parked run once, with the values the hand-off carried', async () => {
        const service = makeConfirmationService();
        const audit = { recordActionInvocation: vi.fn(async (_event: unknown) => undefined) };
        const h = makeHarness({ service, audit });
        const run = await handedOffResume(h, service);

        const answer: any = await h.resumeAsHost(PERSON, { runId: run.runId, values: run.values, confirm: true });

        expect(answer.status).toBe(200);
        expect(answer.body).toMatchObject({
            success: true,
            data: { ok: true, action: GATED_FLOW.name, objectName: OBJECT, recordId: 'lead_1', result: { status: 'completed' } },
        });
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
        expect(h.automation.resume.mock.calls[0]).toEqual([run.runId, { variables: { reason: 'approved later' }, ...RECORD_CHECK }]);
        expect(h.runs.get(run.runId)?.status).toBe('completed');
        // Never a new run, and never handed off again.
        expect(h.automation.execute).not.toHaveBeenCalled();
        expect(service.submit).not.toHaveBeenCalled();
        // One invocation row, as the host action door writes it: no surface,
        // because the call came through neither REST nor MCP.
        expect(audit.recordActionInvocation).toHaveBeenCalledTimes(1);
        const event = audit.recordActionInvocation.mock.calls[0][0] as any;
        expect(event).toMatchObject({
            actionName: GATED_FLOW.name, objectName: OBJECT, recordId: 'lead_1', branch: 'flow', runId: run.runId, outcome: 'succeeded',
        });
        expect(event.context.userId).toBe('u1');
        expect(event.context).not.toHaveProperty('surface');
    });

    it('another person is refused with the one not-found answer, and the run stays parked', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const run = await handedOffResume(h, service);

        const refused: any = await h.resumeAsHost({ userId: 'u2', systemPermissions: [] }, { runId: run.runId, values: run.values, confirm: true });

        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
        expect(refused.body.error.message).toContain('Only the user whose call started a run can resume it');
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(run.runId)?.status).toBe('paused');
    });

    it('a run that is no longer parked is refused: a run the first approval completed is not resumed again', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const run = await handedOffResume(h, service);

        const first: any = await h.resumeAsHost(PERSON, { runId: run.runId, values: run.values, confirm: true });
        const second: any = await h.resumeAsHost(PERSON, { runId: run.runId, values: run.values, confirm: true });

        expect(first.status).toBe(200);
        expect({ status: second.status, code: second.body?.error?.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
    });

    it('without the person\'s confirmation a gated resume is refused 428 (the member gate), never handed off again', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const run = await handedOffResume(h, service);

        for (const extra of [{}, { [AI_ACTION_CONFIRMATION_MEMBER]: false }]) {
            const refused: any = await h.resumeAsHost(PERSON, { runId: run.runId, values: run.values, ...extra });
            expect({ status: refused.status, code: refused.body?.error?.code }, JSON.stringify(extra)).toEqual({
                status: 428, code: 'ACTION_CONFIRMATION_REQUIRED',
            });
            // The member gate's refusal: no contract reason.
            expect(refused.body.error.details).toEqual({
                actionName: GATED_FLOW.name, objectName: OBJECT, confirmationMember: AI_ACTION_CONFIRMATION_MEMBER,
            });
        }
        expect(service.submit).not.toHaveBeenCalled();
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(run.runId)?.status).toBe('paused');
    });

    it('[ADR-0151 D3 rule 3] an AI service account is refused whatever it carries, reason service_account', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'bot_1', object: OBJECT, record: { id: 'lead_1' } });

        const refused: any = await h.resumeAsHost(ACCOUNT, { runId: started.runId, values: { reason: 'x' }, confirm: true });

        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 428, code: 'ACTION_CONFIRMATION_REQUIRED' });
        expect(refused.body.error.details).toMatchObject({ reason: 'service_account' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(service.submit).not.toHaveBeenCalled();
    });

    it('the subject record is read again as the approver: one they can no longer read is refused 404, nothing resumes', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const run = await handedOffResume(h, service);
        h.leads[0] = { ...h.leads[0], owner: 'u2' };

        const refused: any = await h.resumeAsHost(PERSON, { runId: run.runId, values: run.values, confirm: true });

        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 404, code: 'RECORD_NOT_FOUND' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(h.runs.get(run.runId)?.status).toBe('paused');
    });

    it('an anonymous caller is refused 401 before anything is read', async () => {
        const h = makeHarness({ service: makeConfirmationService() });
        const refused: any = await h.resumeAsHost({}, { runId: 'run_1', confirm: true });
        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 401, code: ANONYMOUS_DENY_CODE });
        expect(h.automation.getRun).not.toHaveBeenCalled();
    });
});

/**
 * [#34515] An approval is bound to the screen it was given on. A multi-screen
 * wizard stays `paused` under the same run id as it moves from screen to
 * screen, so without the binding a second resume of the same hand-off (a
 * retried approval, a second `resume_run` call's item, or an item approved
 * after the person advanced the wizard in the app) submitted the first
 * screen's values to the next screen, as the approver. The hand-off now names
 * the screen (`run.screenNodeId`), the host passes it back to
 * `dispatchActionResume`, and step 5 refuses a run on another screen
 * `409 RESOURCE_CONFLICT`, leaving it where it is.
 */
describe('[#34515] a resume approval is bound to the screen it was given on', () => {
    const WIZARD = [SCREEN, SCREEN_2];
    async function pausedWizard(h: ReturnType<typeof makeHarness>): Promise<string> {
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        h.automation.execute.mockClear();
        return started.runId;
    }
    async function handOffOf(h: ReturnType<typeof makeHarness>, service: ReturnType<typeof makeConfirmationService>, runId: string, reason: string) {
        const pending = await h.bridgeAs(PERSON).resumeRun(runId, { values: { reason } });
        expect(pending).toMatchObject({ status: 'pending_confirmation' });
        return ((service.submit.mock.calls.at(-1) as any[])[0]).run as HandedOffRun;
    }
    type HandedOffRun = NonNullable<ActionConfirmationHandOff['run']>;
    const approve = (h: ReturnType<typeof makeHarness>, run: HandedOffRun) =>
        h.resumeAsHost(PERSON, { ...run, confirm: true }) as Promise<any>;
    const screenOf = async (h: ReturnType<typeof makeHarness>, runId: string) => ((await h.automation.getSuspendedScreen(runId)) as any)?.nodeId ?? null;

    it('the same hand-off approved twice: the first resumes its screen, the second is refused 409 and the run stays on the next screen', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service, screens: WIZARD });
        const runId = await pausedWizard(h);
        const run = await handOffOf(h, service, runId, 'for step 1');
        expect(run.screenNodeId).toBe(SCREEN.nodeId);

        const first = await approve(h, run);
        expect(first.status).toBe(200);
        expect(first.body.data.result).toMatchObject({ status: 'paused', screen: { nodeId: SCREEN_2.nodeId } });

        const second = await approve(h, run);
        expect({ status: second.status, code: second.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(second.body.error.message).toContain(`Run '${runId}' has moved on`);
        // Resumed once, by the first approval: the second submitted nothing.
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
        expect(h.runs.get(runId)?.status).toBe('paused');
        expect(await screenOf(h, runId)).toBe(SCREEN_2.nodeId);
    });

    it('two resume_run calls, two items: approving the second after the first is refused 409', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service, screens: WIZARD });
        const runId = await pausedWizard(h);
        const one = await handOffOf(h, service, runId, 'call 1');
        const two = await handOffOf(h, service, runId, 'call 2');
        expect([one.screenNodeId, two.screenNodeId]).toEqual([SCREEN.nodeId, SCREEN.nodeId]);

        expect((await approve(h, one)).status).toBe(200);
        const refused = await approve(h, two);

        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(h.automation.resume).toHaveBeenCalledTimes(1);
        expect(await screenOf(h, runId)).toBe(SCREEN_2.nodeId);
    });

    it('an item approved after the person advanced the wizard in the app is refused 409, and the run is not touched', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service, screens: WIZARD });
        const runId = await pausedWizard(h);
        const run = await handOffOf(h, service, runId, 'agent, for step 1');
        await h.automation.resume(runId, { variables: { reason: 'typed in the app' } });
        h.automation.resume.mockClear();

        const refused = await approve(h, run);

        expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(await screenOf(h, runId)).toBe(SCREEN_2.nodeId);
    });

    it('an elicited person who accepts after the wizard moved on meanwhile: refused 409, nothing resumes', async () => {
        const h = makeHarness({ service: makeConfirmationService(), screens: WIZARD });
        const runId = await pausedWizard(h);
        // While the person is being asked, the wizard is advanced in the app.
        const elicitConfirmation = vi.fn(async () => {
            await h.automation.resume(runId, { variables: { reason: 'typed in the app' } });
            return 'accept' as const;
        });
        h.automation.resume.mockClear();

        const refused = await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'agent' } }, { elicitConfirmation }));

        expect({ code: refused.code, status: refused.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.automation.resume).toHaveBeenCalledTimes(1); // the app's, not the agent's
        expect(await screenOf(h, runId)).toBe(SCREEN_2.nodeId);
    });

    it('an elicited person is held to the one showing they were asked about, where the next screen has the same node id', async () => {
        const h = makeHarness({ service: makeConfirmationService(), screens: [{ ...SCREEN, visitId: 'v1' }, { ...SCREEN, visitId: 'v2' }] as any });
        const runId = await pausedWizard(h);
        const elicitConfirmation = vi.fn(async () => {
            await h.automation.resume(runId, { variables: { reason: 'typed in the app' } });
            return 'accept' as const;
        });
        h.automation.resume.mockClear();

        // The call names no showing: the door binds the answer to the one it asked about.
        expect(await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'agent' } }, { elicitConfirmation })))
            .toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(h.automation.resume).toHaveBeenCalledTimes(1); // the app's, not the agent's
    });

    describe('where the next form has the same node id (a flow and the flow it calls, a loop)', () => {
        const TWINS = [{ ...SCREEN, visitId: 'v1' }, { ...SCREEN, visitId: 'v2' }];
        const showingOf = async (h: ReturnType<typeof makeHarness>, runId: string) => ((await h.automation.getSuspendedScreen(runId)) as any)?.visitId ?? null;

        // Bound to the showing the call was handed off on, whether the call named it or not.
        it.each([
            ['named the showing', { screenNodeId: SCREEN.nodeId, screenVisitId: 'v1' }],
            ['named no screen', {}],
        ])('a hand-off whose call %s, approved twice: the second is refused 409 and the next form stays unanswered', async (_call, named) => {
            const service = makeConfirmationService();
            const h = makeHarness({ service, screens: TWINS });
            const runId = await pausedWizard(h);
            expect(await h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'for form 1' }, ...named })).toMatchObject({ status: 'pending_confirmation' });
            const { run } = (service.submit.mock.calls[0] as any[])[0] as { run: HandedOffRun };
            expect(run).toEqual({ runId, values: { reason: 'for form 1' }, screenNodeId: SCREEN.nodeId, screenVisitId: 'v1' });

            expect((await approve(h, run)).body.data.result).toMatchObject({ status: 'paused', screen: { visitId: 'v2' } });
            expect((h.automation.resume.mock.calls[0] as any[])[1]).toMatchObject({ screenNodeId: SCREEN.nodeId, screenVisitId: 'v1' });

            const second = await approve(h, run);
            expect({ status: second.status, code: second.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(h.automation.resume).toHaveBeenCalledTimes(1);
            expect(h.runs.get(runId)?.status).toBe('paused');
            expect(await showingOf(h, runId)).toBe('v2');
        });

        it('an approval that passes no showing is held to the node id alone, as before', async () => {
            const service = makeConfirmationService();
            const h = makeHarness({ service, screens: TWINS });
            const runId = await pausedWizard(h);
            const { screenVisitId: _dropped, ...run } = await handOffOf(h, service, runId, 'for form 1');

            expect((await approve(h, run)).status).toBe(200);
            expect((await approve(h, run)).body.data.result).toMatchObject({ status: 'completed' });
            for (const [, signal] of h.automation.resume.mock.calls) expect(signal).not.toHaveProperty('screenVisitId');
        });
    });

    it('a call whose own values are for a screen the run has left is refused 409 before anyone is asked', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service, screens: WIZARD });
        const runId = await pausedWizard(h);
        await h.automation.resume(runId, { variables: { reason: 'typed in the app' } });
        h.automation.resume.mockClear();
        const elicitConfirmation = makeElicitor('accept');
        const late = { values: { reason: 'agent' }, screenNodeId: SCREEN.nodeId };

        for (const door of [undefined, { elicitConfirmation }]) {
            expect(await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, late, door))).toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
        }
        expect(service.submit).not.toHaveBeenCalled();
        expect(elicitConfirmation).not.toHaveBeenCalled();
        expect(h.automation.resume).not.toHaveBeenCalled();
        expect(await screenOf(h, runId)).toBe(SCREEN_2.nodeId);
    });

    describe('given for a run that shows no screen and only needs to be continued', () => {
        /** Hides the run's screen until it is said to have moved on to it. */
        async function readyRun() {
            const service = makeConfirmationService();
            const h = makeHarness({ service, screens: WIZARD });
            const runId = await pausedWizard(h);
            const at = { screen: false };
            const read = h.automation.getSuspendedScreen.getMockImplementation()!;
            h.automation.getSuspendedScreen.mockImplementation(async (id: string) => (at.screen ? read(id) : null) as any);
            // The form the call first showed, as the engine keeps it with the pause; a batch keeps none.
            const kept = { screen: SCREEN.nodeId as string | undefined, visit: undefined as string | undefined };
            Object.assign(h.automation, {
                isSuspendedRunReadyToContinue: async (_id: string, named?: string, visit?: string) =>
                    !at.screen && (named === undefined || named === kept.screen) && (visit === undefined || (kept.visit ?? visit) === visit),
            });
            h.automation.resume.mockImplementation(async () => ({ success: true, status: 'completed' }) as any);
            return { service, h, runId, at, kept };
        }

        it('continues it once approved, and names no screen to the engine', async () => {
            const { service, h, runId } = await readyRun();
            const run = await handOffOf(h, service, runId, 'x');
            const answer = await approve(h, run);
            expect(answer).toMatchObject({ status: 200 });
            expect(h.automation.resume).toHaveBeenCalledTimes(1);
            expect((h.automation.resume.mock.calls[0] as any[])[1]).not.toHaveProperty('screenNodeId');
        });

        it.each(['no screen', 'the screen it showed before'])('given on %s, is refused 409 when the run reaches a step between the check and the resume', async (on) => {
            const { service, h, runId, at } = await readyRun();
            // The engine asks this of the step a resume takes, before it consumes the pause.
            h.automation.resume.mockImplementation(async (_id: string, signal: any) => {
                await signal[RESUME_SUPPLIED_ADMISSION]({ nodeId: SCREEN_2.nodeId, screen: SCREEN_2, variables: {}, output: {} });
                return { success: true, status: 'completed' } as any;
            });
            at.screen = on !== 'no screen';
            const run = await handOffOf(h, service, runId, 'x');
            at.screen = false;
            const late = await approve(h, run);
            expect({ status: late.status, code: late.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(late.body.error.message).toContain(`is now paused at step '${SCREEN_2.nodeId}'`);
        });

        it('is refused 409 once the run has reached a screen, handed off or asked in place', async () => {
            const { service, h, runId, at } = await readyRun();
            const run = await handOffOf(h, service, runId, 'x');
            at.screen = true;
            const late = await approve(h, run);
            expect({ status: late.status, code: late.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(late.body.error.message).toContain('given to continue it while it showed no screen');

            at.screen = false;
            const elicitConfirmation = vi.fn(async () => { at.screen = true; return 'accept' as const; });
            expect(await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, { values: {} }, { elicitConfirmation })))
                .toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
            expect(h.automation.resume).not.toHaveBeenCalled();
        });

        it('an approval given on the screen it showed before continues it, and names that screen to the engine', async () => {
            const { service, h, runId, at } = await readyRun();
            h.automation.resume.mockImplementation(async () => ({ success: true, unusedAnswer: { variables: ['reason'] } }) as any);
            at.screen = true;
            const run = await handOffOf(h, service, runId, 'x');
            at.screen = false;
            const answer = await approve(h, run);
            expect(answer.status).toBe(200);
            expect(answer.body.data.result).toMatchObject({ success: true, unusedAnswer: { variables: ['reason'] } });
            expect((h.automation.resume.mock.calls[0] as any[])[1]).toHaveProperty('screenNodeId', 'screen_1');
        });

        it.each([
            ['on a later form of the called flow', SCREEN_2.nodeId],
            ['for another run that showed no screen', '(no screen of run run_other)'],
        ])('an approval given %s does not continue it', async (_given, screenNodeId) => {
            const { service, h, runId } = await readyRun();
            const run = await handOffOf(h, service, runId, 'x');
            const refused = await approve(h, { ...run, screenNodeId });
            expect({ status: refused.status, code: refused.body?.error?.code }).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(refused.body.error.message).toContain(`only needs to be continued, and this approval was given for screen '${screenNodeId}'`);
            expect(h.automation.resume).not.toHaveBeenCalled();
        });

        it('an approval of an earlier form with the same node id is refused 409, one of the form it holds continues it', async () => {
            const { service, h, runId, kept } = await readyRun();
            const { runId: id, values } = await handOffOf(h, service, runId, 'x');
            kept.visit = 'v2';
            for (const bound of [{ screenNodeId: SCREEN.nodeId, screenVisitId: 'v1' }, { screenVisitId: 'v1' }]) {
                const refused = await approve(h, { runId: id, values, ...bound });
                expect({ status: refused.status, code: refused.body?.error?.code }, JSON.stringify(bound)).toEqual({ status: 409, code: 'RESOURCE_CONFLICT' });
                expect(refused.body.error.message).toContain('this approval was given for');
            }
            expect(h.automation.resume).not.toHaveBeenCalled();
            expect((await approve(h, { runId: id, values, screenNodeId: SCREEN.nodeId, screenVisitId: 'v2' })).status).toBe(200);
        });

        it('a restored batch refuses every named screen, and before anyone is asked', async () => {
            const { service, h, runId, at, kept } = await readyRun();
            at.screen = true;
            const run = await handOffOf(h, service, runId, 'x');
            at.screen = false;
            kept.screen = undefined;
            expect((await approve(h, run)).status).toBe(409);

            service.submit.mockClear();
            const elicitConfirmation = makeElicitor('accept');
            for (const door of [undefined, { elicitConfirmation }]) {
                expect(await refusalOf(h.bridgeAs(PERSON).resumeRun(runId, { values: { reason: 'x' }, screenNodeId: SCREEN.nodeId }, door)))
                    .toMatchObject({ code: 'RESOURCE_CONFLICT', status: 409 });
            }
            expect(service.submit).not.toHaveBeenCalled();
            expect(elicitConfirmation).not.toHaveBeenCalled();
            expect(h.automation.resume).not.toHaveBeenCalled();
        });
    });

    it('a screenNodeId or a screenVisitId that is not a non-empty string is refused 400 before anything is read', async () => {
        const h = makeHarness({ service: makeConfirmationService(), screens: WIZARD });
        for (const named of ['', 7].flatMap((id) => [{ screenNodeId: id }, { screenVisitId: id }])) {
            const refused: any = await h.resumeAsHost(PERSON, { runId: 'run_1', ...named, confirm: true });
            expect(refused.status, JSON.stringify(named)).toBe(400);
            // In the host's words: what it passed, not what an agent answers.
            expect(refused.body.error.message).toContain(`dispatchActionResume's \`${Object.keys(named)[0]}\``);
        }
        expect(h.automation.getRun).not.toHaveBeenCalled();
    });

    it('CONTROL: a single-screen flow approved with its screen resumes and completes', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        const runId = await pausedWizard(h);
        const run = await handOffOf(h, service, runId, 'only screen');

        const answer = await approve(h, run);

        expect(answer.status).toBe(200);
        expect(answer.body.data.result).toMatchObject({ status: 'completed' });
        expect(h.runs.get(runId)?.status).toBe('completed');
    });

    it('CONTROL (widening): an approval that passes no screen resumes the run\'s current screen, as before', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service, screens: WIZARD });
        const runId = await pausedWizard(h);
        const run = await handOffOf(h, service, runId, 'no binding');

        const first: any = await h.resumeAsHost(PERSON, { runId, values: run.values, confirm: true });
        const second: any = await h.resumeAsHost(PERSON, { runId, values: run.values, confirm: true });

        expect([first.status, second.status]).toEqual([200, 200]);
        expect(h.runs.get(runId)?.status).toBe('completed');
    });
});

/**
 * [#34325] The `no_confirmation_service` refusal names the route that works on
 * the door that asked. Every door: a person performs it in the app, and the
 * caller makes no such change through another tool (an agent that read only
 * "in the app" completed the change with a raw record update). The stdio door
 * for a client without `elicitation` (no door, and the fourth argument
 * `facts.elicitsCapableClients`, set by `@objectstack/mcp`'s
 * `actionCallDoorFor`) also names a client that supports confirmation
 * (step 3); the Streamable HTTP door, which asks no client and passes
 * neither, does not, since that sentence would be false there. The
 * envelope is unchanged: same code, status and details on both doors.
 */
describe('[#34325] the no_confirmation_service refusal names the route that works on the door that asked', () => {
    const IN_APP = 'a person performs it in the app: do not make the same change with another tool.';
    const CLIENT = 'A client that supports confirmation (MCP elicitation) is asked in place on this server';
    const STDIO_NO_ELICITATION = { elicitsCapableClients: true } as const;

    async function pausedRun(h: ReturnType<typeof makeHarness>): Promise<string> {
        const started: any = await h.automation.execute(GATED_FLOW.target, { userId: 'u1', object: OBJECT, record: { id: 'lead_1' } });
        return started.runId;
    }

    /** Each tool's no-service refusal through the real bridge, with the facts the tool would pass after an undefined door (or neither). */
    async function refusedAt(tool: 'run_action' | 'resume_run', facts: Record<string, unknown> | undefined) {
        const h = makeHarness();
        const bridge = h.bridgeAs(PERSON);
        const args: unknown[] = tool === 'run_action'
            ? [GATED.name, { recordId: 'lead_1' }]
            : [await pausedRun(h), { values: { reason: 'x' } }];
        if (facts) args.push(undefined, facts);
        const refused = await refusalOf(tool === 'run_action' ? bridge.runAction(...args) : bridge.resumeRun(...args));
        expect({ code: refused.code, status: refused.status }, tool).toEqual({ code: 'ACTION_CONFIRMATION_REQUIRED', status: 428 });
        expect(refused.details?.reason, tool).toBe('no_confirmation_service');
        expect(h.ql.executeAction).not.toHaveBeenCalled();
        expect(h.automation.resume).not.toHaveBeenCalled();
        return refused;
    }

    for (const tool of ['run_action', 'resume_run'] as const) {
        it(`stdio, a client without elicitation (${tool}): names a client that supports confirmation, then the app, and no other tool`, async () => {
            const refused = await refusedAt(tool, STDIO_NO_ELICITATION);
            expect(refused.message).toContain(`${CLIENT}: use one to confirm it here. Otherwise ${IN_APP}`);
        });

        it(`Streamable HTTP, no door (${tool}): the app and no other tool, never the client sentence`, async () => {
            const refused = await refusedAt(tool, undefined);
            expect(refused.message).toContain(`does not count. A${IN_APP.slice(1)}`);
            expect(refused.message).not.toContain('supports confirmation');
            expect(refused.message).not.toContain('elicitation');
        });

        it(`no new response field (${tool}): both doors answer the same details`, async () => {
            const stdio = await refusedAt(tool, STDIO_NO_ELICITATION);
            const http = await refusedAt(tool, undefined);
            expect(stdio.details).toEqual(http.details);
        });
    }

    it('CONTROL: the door fact is never handed to the host\'s service (the hand-off is the contract\'s shape)', async () => {
        const service = makeConfirmationService();
        const h = makeHarness({ service });
        await h.bridgeAs(PERSON).runAction(GATED.name, { recordId: 'lead_1' }, undefined, STDIO_NO_ELICITATION);
        expect((service.submit.mock.calls[0] as any[])[0]).toEqual({
            actionName: GATED.name, objectName: OBJECT, recordId: 'lead_1', params: {}, door: 'mcp',
        });
    });
});
