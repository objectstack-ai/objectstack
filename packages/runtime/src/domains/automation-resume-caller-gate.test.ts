// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #19987 — `POST /automation/:name/runs/:runId/resume` is gated to the run's
 * own trigger identity, OR the `sys_automation_run` read grant as an operator
 * override: the shape the maintainer ruled for the READ twin
 * (`GET /:name/runs/:runId/screen`, Option B), applied to the write.
 *
 * ## What was measured before the gate
 *
 * The arm validated the body's shape and closed key set and then called
 * `automationService.resume(runId, signal)`. It read no identity at all. So a
 * caller with valid auth and another user's run id — `u2` on a run whose
 * `getRun().trigger.userId` is `u1` — was answered 200 and `resume` ran. The
 * resumed run then continues under the context STORED on the run, so a
 * `runAs: 'user'` flow's downstream data nodes run as the user who started it,
 * with values the stranger submitted. The read twin on the same pause already
 * refused that stranger: one pause, two doors, two answers.
 *
 * ## The four rows the ruling names, plus the non-denials
 *
 *  1. stranger with valid auth + run id ⇒ denied (403 `PERMISSION_DENIED`,
 *     the read twin's code and status), and `resume` is NOT called;
 *  2. the triggering user ⇒ admitted, with NO grant at all (the over-block
 *     guard: gating on the grant alone refuses the user the flow paused for);
 *  3. a holder of `sys_automation_run` read ⇒ admitted (the operator override);
 *  4. a node-authorized non-starter ⇒ never refused by this gate. Measured:
 *     `resumeAuthority` is the closed enum `'any' | 'service'` and names no
 *     person. `'any'` (`screen`, `wait`, `map`, `subflow`) authorizes no
 *     specific caller, so the gate applies. `'service'` (`approval`,
 *     `approval_revise`, and every undeclared type) is refused by the ENGINE
 *     to every caller of this door, because the service marker is a symbol a
 *     JSON body cannot carry; an approver decides through `ApprovalService`,
 *     which resumes in process and never enters this handler. So no caller
 *     this door admitted before is a caller the node names, and the rows
 *     below pin that the node gate still answers, unchanged, behind this one.
 *
 * ## One predicate, two doors
 *
 * The read twin and this door ask ONE question (`automation.ts`,
 * `pausedRunStanding`). The parity table at the foot of this file
 * drives both doors with the same caller, run and security posture and
 * requires the same verdict from each.
 */

import { describe, it, expect, vi } from 'vitest';
import { RESUME_OPERATOR_ADMISSION, RESUME_SUPPLIED_ADMISSION } from '@objectstack/spec/contracts';
// Paid at collection, not inside a case's clock: the dispatcher's reach loads it lazily.
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import { pausedRunMembership } from '../paused-run-organization-admission.js';
import { flowSlotView } from '../flow-slot-view.js';
import { AUTOMATION_RUN_OBJECT } from './automation.js';

/** What the door hands every resume: whether this caller is an operator, asked only by a timed wait. */
const OPERATOR_CHECK = { [RESUME_OPERATOR_ADMISSION]: expect.any(Function) };
/** The record check the door puts on a signal that supplies a variable (`resume-record-admission.test.ts` pins what it answers). */
const RECORD_CHECK = { ...OPERATOR_CHECK, [RESUME_SUPPLIED_ADMISSION]: expect.any(Function), [Symbol.for('objectstack.core.valueSuppliedBy')]: expect.any(Array) };

/** The run as the engine records it (`buildRunTrigger`): started by `u1`. */
const PAUSED_RUN = {
    id: 'run_1',
    flowName: 'flow_a',
    status: 'paused',
    trigger: { type: 'manual', userId: 'u1' },
    steps: [{ nodeId: 'ask', nodeType: 'screen', status: 'paused' }],
} as const;

/** The screen the run is parked on, for the read-twin parity rows. */
const SCREEN = { nodeId: 'ask', title: 'Confirm', fields: [{ name: 'note', type: 'text', required: false }] };

const RESUME_PATH = 'flow_a/runs/run_1/resume';
const SCREEN_PATH = 'flow_a/runs/run_1/screen';

/** The requirement both refusals state, word for word. */
const REQUIREMENT = `requires being the identity that triggered the run, or read access to '${AUTOMATION_RUN_OBJECT}'.`;

/** One `explain` call, as the gate makes it. */
interface ExplainCall {
    request: { object: string; operation: string; userId?: string };
    context: unknown;
}

interface Harness {
    dispatcher: HttpDispatcher;
    getRun: ReturnType<typeof vi.fn>;
    resume: ReturnType<typeof vi.fn>;
    explainCalls: ExplainCall[];
}

interface Options {
    /** What `getRun` answers — `null` is "no such run". */
    run?: unknown;
    /** Omit `getRun`: a service that cannot say who triggered a run. */
    withoutGetRun?: boolean;
    /** What `getSuspendedScreen` answers; defaults to {@link SCREEN}. */
    screen?: unknown;
    /** What `resume` answers. */
    result?: unknown;
    /** [ADR-0090 D10] What `suspendedRunDelegation` answers; omitted, the service has no such member. */
    delegation?: unknown;
    /** [ADR-0093 D8.1] What `suspendedRunOrganization` answers, an `Error` to throw; omitted, the service has no such member. */
    organization?: unknown;
    /** The posture the `tenancy` service answers; omitted, there is no such service. */
    posture?: string;
}

/**
 * `security` is the deployment's security posture: `'granting'` / `'refusing'`
 * are a service that answers, `'throwing'` one whose answer cannot be
 * computed, `'partial'` one that omits `explain`, `'absent'` a deployment with
 * no `plugin-security` at all.
 */
function makeDispatcher(
    security: 'granting' | 'refusing' | 'throwing' | 'partial' | 'absent',
    options: Options = {},
): Harness {
    const explainCalls: ExplainCall[] = [];
    const getRun = vi.fn(async () => ('run' in options ? options.run : PAUSED_RUN) as unknown);
    const resume = vi.fn(async () => ('result' in options ? options.result : { success: true, status: 'completed' }) as unknown);

    const explain = async (
        request: ExplainCall['request'],
        context: unknown,
    ): Promise<{ allowed: boolean; object: string; operation: string }> => {
        explainCalls.push({ request, context });
        if (security === 'throwing') throw new Error('permission subsystem unavailable');
        return { allowed: security === 'granting', object: request.object, operation: request.operation };
    };

    const automation: Record<string, unknown> = {
        handlerReady: true,
        resume,
        getSuspendedScreen: async () => ('screen' in options ? options.screen : SCREEN),
        getFlow: async (name: string) => ({ name, nodes: [] }),
    };
    if (!options.withoutGetRun) automation.getRun = getRun;
    if ('delegation' in options) automation.suspendedRunDelegation = async () => options.delegation;
    if ('organization' in options) {
        automation.suspendedRunOrganization = async () => {
            if (options.organization instanceof Error) throw options.organization;
            return options.organization;
        };
    }

    const services: Record<string, unknown> = { automation, ...(options.posture ? { tenancy: { posture: options.posture } } : {}) };
    if (security === 'partial') {
        services.security = { getReadableFields: async () => undefined };
    } else if (security !== 'absent') {
        services.security = { explain };
    }

    const resolve = (name: string): unknown => services[name];
    const kernel = {
        getService: resolve,
        getServiceAsync: async (name: string) => resolve(name),
        context: { getService: resolve },
    };
    return { dispatcher: new HttpDispatcher(kernel as never), getRun, resume, explainCalls };
}

/** The run's own starter — `PAUSED_RUN.trigger.userId`. */
const STARTER = (): HttpProtocolContext =>
    ({ request: {}, executionContext: { userId: 'u1', positions: ['sales_rep'] } } as HttpProtocolContext);

/** The card's caller: valid auth, another user's run id. */
const STRANGER = (): HttpProtocolContext =>
    ({ request: {}, executionContext: { userId: 'u2', positions: ['intern'] } } as HttpProtocolContext);

/** A platform-internal caller. */
const SYSTEM_CTX = (): HttpProtocolContext =>
    ({ request: {}, executionContext: { userId: 'usr_system', isSystem: true } } as HttpProtocolContext);

/** The semantic error code, from wherever the envelope parks it. */
const codeOf = (response: unknown): unknown => {
    const r = response as any;
    return r?.body?.error?.code ?? r?.body?.error?.details?.code;
};
const statusOf = (response: unknown): unknown => (response as any)?.status;
const messageOf = (response: unknown): unknown => (response as any)?.body?.error?.message;
const textOf = (response: unknown): string => JSON.stringify((response as any)?.body ?? response);

const resumeAs = (h: Harness, ctx: HttpProtocolContext, body: unknown = { inputs: { note: 'from caller' } }, path = RESUME_PATH) =>
    h.dispatcher.handleAutomation(path, 'POST', body, ctx, undefined);

describe('#19987 — the resume door admits the run\'s starter, or the run-state grant', () => {
    describe('row 1 — stranger with valid auth + run id ⇒ denied', () => {
        it('refuses with PERMISSION_DENIED AND 403 (ADR-0112, both halves), and resume is NOT called', async () => {
            const h = makeDispatcher('refusing');
            const { response } = await resumeAs(h, STRANGER());

            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            // The half that makes it a security fix: nothing reached the
            // engine, so the pause is not consumed and no data node ran under
            // the starter's stored context.
            expect(h.resume).not.toHaveBeenCalled();
        });

        it('states the read twin\'s requirement word for word, under this door\'s own verb', async () => {
            const h = makeDispatcher('refusing');
            const { response } = await resumeAs(h, STRANGER());

            expect(messageOf(response)).toBe(`Resuming a paused run ${REQUIREMENT}`);
        });

        it('answers nothing about the caller\'s authorization topology (#7450)', async () => {
            const h = makeDispatcher('refusing');
            const { response } = await resumeAs(h, STRANGER());

            const body = textOf(response);
            expect(body).not.toContain('intern');
            expect(body).not.toContain('u2');
            // It names what would admit a caller, both halves, and not whose
            // run it is.
            expect(body).not.toContain('u1');
            expect(body).toContain(AUTOMATION_RUN_OBJECT);
            expect(body).toContain('triggered the run');
        });

        it('refuses a run whose trigger carries NO userId rather than matching on absence', async () => {
            // A schedule-triggered run records no `trigger.userId`. A check
            // written as `run.trigger?.userId === ec.userId` over two
            // undefineds would admit everyone on exactly these runs.
            const h = makeDispatcher('refusing', { run: { ...PAUSED_RUN, trigger: { type: 'schedule' } } });
            const { response } = await resumeAs(h, STRANGER());

            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            expect(h.resume).not.toHaveBeenCalled();
        });

        it('fails CLOSED on a run the service cannot resolve — an unresolved identity is not a match', async () => {
            // `getRun` answers null for an unknown id, and ALSO for a run that
            // is parked and resumable when its durable read degrades (the
            // engine logs that and returns null) or when the in-memory ring
            // evicted its entry with no store configured. A gate that let a
            // null through to `resume` would be open in exactly those states.
            const h = makeDispatcher('refusing', { run: null });
            const { response } = await resumeAs(h, STRANGER());

            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            expect(h.resume).not.toHaveBeenCalled();
        });

        it('treats a getRun THROW as unresolved, even for the real starter', async () => {
            const h = makeDispatcher('refusing');
            h.getRun.mockRejectedValueOnce(new Error('run store unreachable'));
            const { response } = await resumeAs(h, STARTER());

            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            expect(h.resume).not.toHaveBeenCalled();
        });

        it('refuses on a service that cannot say who triggered a run, unless the grant admits', async () => {
            const denied = makeDispatcher('refusing', { withoutGetRun: true });
            const refusal = await resumeAs(denied, STARTER());
            expect(codeOf(refusal.response)).toBe('PERMISSION_DENIED');
            expect(statusOf(refusal.response)).toBe(403);
            expect(denied.resume).not.toHaveBeenCalled();

            const granted = makeDispatcher('granting', { withoutGetRun: true });
            const admitted = await resumeAs(granted, STRANGER());
            expect(statusOf(admitted.response)).toBe(200);
            expect(granted.resume).toHaveBeenCalledTimes(1);
        });

        it('still refuses the stranger while the permission subsystem is DOWN', async () => {
            const h = makeDispatcher('throwing');
            const { response } = await resumeAs(h, STRANGER());

            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            expect(h.resume).not.toHaveBeenCalled();
        });
    });

    describe('whether the caller is an operator goes to the engine with the signal', () => {
        it.each([
            ['the starter without the run-state grant', 'refusing', STARTER, false],
            ['the starter while the permission subsystem is down', 'throwing', STARTER, false],
            ['the starter who holds the grant', 'granting', STARTER, true],
            ['a reader of run state who did not start the run', 'granting', STRANGER, true],
            ['a platform-internal caller', 'refusing', SYSTEM_CTX, true],
        ] as const)('%s: %s, answered only when the engine asks', async (_who, grant, caller, operator) => {
            const h = makeDispatcher(grant);
            const { response } = await resumeAs(h, caller(), {});

            expect(statusOf(response)).toBe(200);
            const signal = (h.resume.mock.calls as unknown[][])[0]?.[1] as Record<symbol, () => Promise<boolean>>;
            if (caller === STARTER) expect(h.explainCalls).toHaveLength(0);
            expect(await signal[RESUME_OPERATOR_ADMISSION]()).toBe(operator);
        });

        it('a body cannot carry the answer itself', async () => {
            const h = makeDispatcher('refusing');
            await expect(resumeAs(h, STARTER(), { 'objectstack.automation.resume.operatorAdmission': true }))
                .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
            expect(h.resume).not.toHaveBeenCalled();
        });
    });

    describe('row 2 — the triggering user is admitted (the OVER-BLOCK guard)', () => {
        it('resumes for the starter with NO grant at all, forwarding the signal field by field', async () => {
            // `'refusing'` is load-bearing: this caller is refused the grant
            // exactly like the stranger. Gate on the grant alone and this case
            // goes red while every denial case stays green.
            const h = makeDispatcher('refusing');
            const { response } = await resumeAs(h, STARTER());

            expect(statusOf(response)).toBe(200);
            expect(h.resume).toHaveBeenCalledTimes(1);
            expect(h.resume).toHaveBeenCalledWith('run_1', { variables: { note: 'from caller' }, ...RECORD_CHECK });
        });

        it('reads the identity off THIS run, and does not consult the grant once it matches', async () => {
            const h = makeDispatcher('refusing');
            await resumeAs(h, STARTER());

            expect(h.getRun).toHaveBeenCalledWith('run_1');
            expect(h.explainCalls).toHaveLength(0);
        });

        it('still admits the starter when the permission subsystem is DOWN', async () => {
            const h = makeDispatcher('throwing');
            const { response } = await resumeAs(h, STARTER());

            expect(statusOf(response)).toBe(200);
            expect(h.resume).toHaveBeenCalledTimes(1);
        });
    });

    describe('row 3 — a holder of the `sys_automation_run` read grant is admitted', () => {
        it('resumes for an operator who did NOT start the run', async () => {
            const h = makeDispatcher('granting');
            const { response } = await resumeAs(h, STRANGER());

            expect(statusOf(response)).toBe(200);
            expect(h.resume).toHaveBeenCalledTimes(1);
        });

        it('asks for `read` on sys_automation_run with the caller\'s own context — the #7900 question', async () => {
            const h = makeDispatcher('granting');
            await resumeAs(h, STRANGER());

            expect(h.explainCalls).toHaveLength(1);
            expect(h.explainCalls[0]!.request.object).toBe(AUTOMATION_RUN_OBJECT);
            expect(h.explainCalls[0]!.request.operation).toBe('read');
            expect(h.explainCalls[0]!.request.userId).toBeUndefined();
            expect(h.explainCalls[0]!.context).toMatchObject({ userId: 'u2' });
        });
    });

    describe('row 4 — the node gate still answers behind this one, unchanged', () => {
        it('an admitted starter on a service-owned pause still gets the ENGINE\'s own 403, word for word', async () => {
            // `resumeAuthority: 'service'` (an approval) is the engine's
            // refusal, not this gate's: the starter passes this gate and the
            // engine answers exactly what it answered before.
            const engineRefusal = "Run 'run_1' is paused at an 'approval' node, which only its owning service may resume";
            const h = makeDispatcher('refusing', {
                result: { success: false, code: 'PERMISSION_DENIED', error: engineRefusal },
            });
            const { response } = await resumeAs(h, STARTER(), { branchLabel: 'approve' });

            expect(h.resume).toHaveBeenCalledTimes(1);
            expect(codeOf(response)).toBe('PERMISSION_DENIED');
            expect(statusOf(response)).toBe(403);
            expect(messageOf(response)).toBe(engineRefusal);
        });

        it('lets a SYSTEM context through without asking anything', async () => {
            const h = makeDispatcher('refusing', { run: null });
            const { response } = await resumeAs(h, SYSTEM_CTX());

            expect(statusOf(response)).toBe(200);
            expect(h.resume).toHaveBeenCalledTimes(1);
            // The gate reads nothing for a system context. The one `getRun` is
            // the #25820 scope check (does the path's flow own the run?), which
            // holds for every caller and runs after this gate.
            expect(h.getRun).toHaveBeenCalledTimes(1);
            expect(h.explainCalls).toHaveLength(0);
        });
    });

    describe('the answers that do not move for a caller the gate admits', () => {
        it('the starter on a FINISHED run still gets the engine\'s own 404 RUN_NOT_FOUND answer', async () => {
            const notFound = "No suspended run 'run_1'";
            const h = makeDispatcher('refusing', {
                run: { ...PAUSED_RUN, status: 'completed' },
                result: { success: false, code: 'RUN_NOT_FOUND', error: notFound },
            });
            const { response } = await resumeAs(h, STARTER());

            expect(h.resume).toHaveBeenCalledTimes(1);
            expect(statusOf(response)).toBe(404);
            expect(messageOf(response)).toBe(notFound);
        });

        it('a grant holder on an UNKNOWN run id still gets the engine\'s own 404', async () => {
            const notFound = "No suspended run 'run_missing'";
            const h = makeDispatcher('granting', {
                run: null,
                result: { success: false, code: 'RUN_NOT_FOUND', error: notFound },
            });
            const { response } = await resumeAs(h, STRANGER(), { inputs: {} }, 'flow_a/runs/run_missing/resume');

            expect(h.resume).toHaveBeenCalledWith('run_missing', { variables: {}, ...OPERATOR_CHECK });
            expect(statusOf(response)).toBe(404);
            expect(messageOf(response)).toBe(notFound);
        });

        it('a malformed body is still refused VALIDATION_FAILED before the gate, for every caller', async () => {
            // The body checks read nothing about the run, so they stay first:
            // every 400 is byte-identical to before, and the gate's lookup is
            // spent only on a request the engine would otherwise receive. The
            // refusal is THROWN as the duck-typed validation failure both
            // dispatcher error exits map to 400 (#3918), as it always was.
            for (const ctx of [STRANGER, STARTER]) {
                const h = makeDispatcher('refusing');
                await expect(resumeAs(h, ctx(), { values: { note: 'x' } }))
                    .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });

                expect(h.getRun).not.toHaveBeenCalled();
                expect(h.explainCalls).toHaveLength(0);
                expect(h.resume).not.toHaveBeenCalled();
            }
        });

        it('still refuses an ANONYMOUS caller at the #5519 floor, ahead of this gate', async () => {
            const h = makeDispatcher('granting');
            const { response } = await resumeAs(h, { request: {}, executionContext: {} } as HttpProtocolContext);

            expect(codeOf(response)).toBe('UNAUTHENTICATED');
            expect(statusOf(response)).toBe(401);
            expect(h.explainCalls).toHaveLength(0);
            expect(h.resume).not.toHaveBeenCalled();
        });

        it('serves the resume where no security service exists at all, or one omits `explain`', async () => {
            // No `plugin-security` ⇒ `/data/sys_automation_run` is itself
            // ungated, so the override half admits, exactly as on the read twin.
            for (const posture of ['absent', 'partial'] as const) {
                const h = makeDispatcher(posture);
                const { response } = await resumeAs(h, STRANGER());

                expect(statusOf(response), posture).toBe(200);
                expect(h.resume, posture).toHaveBeenCalledTimes(1);
            }
        });
    });

    describe('one predicate, two doors — the read twin and this door agree', () => {
        const CALLERS = [
            ['the starter', STARTER],
            ['a stranger', STRANGER],
            ['a system context', SYSTEM_CTX],
        ] as const;
        const POSTURES = ['granting', 'refusing', 'throwing', 'partial', 'absent'] as const;
        const RUNS = [
            ['a run started by u1', PAUSED_RUN],
            ['a run with no trigger identity', { ...PAUSED_RUN, trigger: { type: 'schedule' } }],
        ] as const;

        for (const [callerLabel, ctx] of CALLERS) {
            for (const posture of POSTURES) {
                for (const [runLabel, run] of RUNS) {
                    it(`${callerLabel} · security ${posture} · ${runLabel}`, async () => {
                        const read = makeDispatcher(posture, { run });
                        const screen = await read.dispatcher.handleAutomation(SCREEN_PATH, 'GET', undefined, ctx(), undefined);

                        const write = makeDispatcher(posture, { run });
                        const resumed = await resumeAs(write, ctx());

                        const readAdmitted = statusOf(screen.response) === 200;
                        const writeAdmitted = statusOf(resumed.response) === 200;
                        expect(writeAdmitted).toBe(readAdmitted);
                        expect(write.resume).toHaveBeenCalledTimes(writeAdmitted ? 1 : 0);
                        if (!readAdmitted) {
                            // One envelope: the same code and status on both doors,
                            // and the same requirement sentence after each verb.
                            expect(codeOf(resumed.response)).toBe(codeOf(screen.response));
                            expect(statusOf(resumed.response)).toBe(statusOf(screen.response));
                            expect(String(messageOf(screen.response)).endsWith(REQUIREMENT)).toBe(true);
                            expect(String(messageOf(resumed.response)).endsWith(REQUIREMENT)).toBe(true);
                        }
                    });
                }
            }
        }
    });
});

describe('[ADR-0090 D10] the resume door — a delegated agent resumes only a run that carries its own delegation', () => {
    /** An OAuth-delegated agent (client `client_a`) acting for u1, the run's starter. */
    const AGENT = (clientId = 'client_a'): HttpProtocolContext =>
        ({
            request: {},
            executionContext: {
                userId: 'u1', principalKind: 'agent', onBehalfOf: { userId: 'u1', principalKind: 'human' },
                performedBy: { clientId }, permissions: ['agent_ceiling'], positions: [],
            },
        } as unknown as HttpProtocolContext);
    const OWN = { onBehalfOf: { userId: 'u1', principalKind: 'human' }, clientId: 'client_a' };

    for (const [what, delegation, security] of [
        ['a run the person started herself', {}, 'refusing'],
        ['a run the person started herself, even with the run-state grant', {}, 'granting'],
        ['a run another agent client started for her', { ...OWN, clientId: 'client_b' }, 'refusing'],
        ['a run carrying a delegation for a different delegator', { ...OWN, onBehalfOf: { userId: 'u2', principalKind: 'human' } }, 'granting'],
        ['a run that is no longer suspended', null, 'refusing'],
    ] as const) {
        it(`${what}: refused PERMISSION_DENIED / 403, and resume is NOT called`, async () => {
            const h = makeDispatcher(security, { delegation });
            const { response } = await resumeAs(h, AGENT());
            expect([codeOf(response), statusOf(response)]).toEqual(['PERMISSION_DENIED', 403]);
            expect(h.resume).not.toHaveBeenCalled();
        });
    }

    it('a service that cannot say what the run carries: the delegated caller is refused', async () => {
        const h = makeDispatcher('granting');
        const { response } = await resumeAs(h, AGENT());
        expect([codeOf(response), statusOf(response)]).toEqual(['PERMISSION_DENIED', 403]);
        expect(h.resume).not.toHaveBeenCalled();
    });

    it('the run the same agent started for the same person: admitted, resume called', async () => {
        const h = makeDispatcher('refusing', { delegation: OWN });
        await resumeAs(h, AGENT());
        expect(h.resume).toHaveBeenCalledTimes(1);
    });

    it('CONTROL: the person resumes her own run, and a system context resumes, with no delegation read', async () => {
        for (const ctx of [STARTER(), SYSTEM_CTX()]) {
            const h = makeDispatcher('refusing', { delegation: OWN });
            await resumeAs(h, ctx);
            expect(h.resume).toHaveBeenCalledTimes(1);
        }
    });
});

describe('[ADR-0093 D8.1] who continues a paused run of an organization, or reads its screen, is a member of it', () => {
    const IN_A = { organizationId: 'org_a' };
    const OF_NONE = { organizationId: null };
    /** The run's own starter, a member of `memberOf`. */
    const starter = (memberOf: string[], extra: Record<string, unknown> = {}): HttpProtocolContext =>
        ({ request: {}, executionContext: { userId: 'u1', positions: [], accessible_org_ids: memberOf, ...extra } } as unknown as HttpProtocolContext);
    const answers = async (security: 'granting' | 'refusing', organization: unknown, ctx: () => HttpProtocolContext) => {
        const read = makeDispatcher(security, { organization });
        const screen = await read.dispatcher.handleAutomation(SCREEN_PATH, 'GET', undefined, ctx(), undefined);
        const write = makeDispatcher(security, { organization });
        const resumed = await resumeAs(write, ctx());
        expect(write.resume).toHaveBeenCalledTimes(statusOf(resumed.response) === 200 ? 1 : 0);
        return { screen: screen.response, resumed: resumed.response, resume: write.resume };
    };

    for (const [who, organization, ctx] of [
        ['the starter, a member of no organization', IN_A, () => starter([])],
        ['the starter, a member of another organization', IN_A, () => starter(['org_b'])],
        ['the starter, a member of another organization and active in it', IN_A, () => starter(['org_b'], { tenantId: 'org_b' })],
        ['a member of no organization, on a run that names none', OF_NONE, () => starter([])],
    ] as const) {
        // The run-state grant is the door's other half; it is no membership either.
        for (const security of ['refusing', 'granting'] as const) {
            it(`${who} · the run-state grant ${security}: both doors answer as for an id nobody holds, and nothing is resumed`, async () => {
                const { screen, resumed } = await answers(security, organization, ctx);
                // An id nobody holds: no screen, no paused run, and the engine knows no suspension under it.
                const nobody = () => makeDispatcher(security, {
                    organization: null, run: null, screen: null,
                    result: { success: false, code: 'RUN_NOT_FOUND', error: `No suspended run 'run_1'` },
                });
                const noScreen = (await nobody().dispatcher.handleAutomation(SCREEN_PATH, 'GET', undefined, ctx(), undefined)).response;
                const noRun = (await resumeAs(nobody(), ctx())).response;
                expect([textOf(screen), statusOf(screen)]).toEqual([textOf(noScreen), 404]);
                expect([textOf(resumed), statusOf(resumed)]).toEqual([textOf(noRun), security === 'granting' ? 404 : 403]);
                if (security === 'refusing') expect(messageOf(resumed)).toBe(`Resuming a paused run ${REQUIREMENT}`);
            });
        }
    }

    it('a run whose organization cannot be read: the refusal\'s cause is in the log, and not in the answer', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const { resumed } = await answers('granting', new Error('store down'), () => starter(['org_a']));
        expect(textOf(resumed)).not.toContain('store down');
        expect(warn.mock.calls.filter(([, meta]) => (meta as { error?: string } | undefined)?.error === 'store down')).toHaveLength(2);
        warn.mockRestore();
    });

    it.each(['refusing', 'granting'] as const)('a run whose organization cannot be read, the run-state grant %s: both doors answer 503, and nothing is resumed', async (security) => {
        const { screen, resumed } = await answers(security, new Error('store down'), () => starter(['org_a']));
        expect([codeOf(screen), statusOf(screen)]).toEqual(['STORE_UNAVAILABLE', 503]);
        expect([codeOf(resumed), statusOf(resumed)]).toEqual(['STORE_UNAVAILABLE', 503]);
    });

    it('CONTROL — a member of the run\'s organization who did not start it is still refused 403 at both doors', async () => {
        const { screen, resumed } = await answers('refusing', IN_A, () => starter(['org_a'], { userId: 'u2' }));
        expect([statusOf(screen), statusOf(resumed)]).toEqual([403, 403]);
    });

    for (const [who, organization, ctx] of [
        ['a current member who started it', IN_A, () => starter(['org_b', 'org_a'])],
        ['a member of some organization, on a run that names none', OF_NONE, () => starter(['org_b'])],
        ['a platform administrator who started it', IN_A, () => starter([], { posture: 'PLATFORM_ADMIN' })],
        ['a system context', IN_A, SYSTEM_CTX],
        ['a context that carries no membership set', IN_A, STARTER],
    ] as const) {
        it(`CONTROL — ${who}: both doors serve`, async () => {
            const { screen, resumed } = await answers('refusing', organization, ctx);
            expect([statusOf(screen), statusOf(resumed)]).toEqual([200, 200]);
        });
    }

    describe('the grant reaches the runs of the organization it is resolved for', () => {
        /** `userId`, a member of both organizations and active in `tenantId`. */
        const inBoth = (userId: string, tenantId: string) => (): HttpProtocolContext =>
            ({ request: {}, executionContext: { userId, positions: [], tenantId, accessible_org_ids: ['org_a', 'org_b'] } } as unknown as HttpProtocolContext);
        const under = async (posture: string, security: 'granting' | 'refusing', organization: unknown, ctx: () => HttpProtocolContext) => {
            const h = () => makeDispatcher(security, { organization, posture });
            const screen = await h().dispatcher.handleAutomation(SCREEN_PATH, 'GET', undefined, ctx(), undefined);
            const write = h();
            const resumed = await resumeAs(write, ctx());
            expect(write.resume).toHaveBeenCalledTimes(statusOf(resumed.response) === 200 ? 1 : 0);
            return [statusOf(screen.response), statusOf(resumed.response)];
        };

        it.each([
            ['isolated', IN_A, 'org_a', 200],
            // Not reached: the run read's own answer for it.
            ['isolated', IN_A, 'org_b', 404],
            ['isolated', OF_NONE, 'org_a', 404],
            ['single', IN_A, 'org_b', 200],
            ['single', OF_NONE, 'org_b', 200],
        ] as const)('%s, a run of %j, a grant holder active in %s: %d at both doors', async (posture, organization, active, status) => {
            expect(await under(posture, 'granting', organization, inBoth('u2', active))).toEqual([status, status]);
        });

        it('the starter needs the membership alone, whichever organization is active and with no grant', async () => {
            for (const active of ['org_a', 'org_b']) {
                for (const security of ['refusing', 'granting'] as const) {
                    expect(await under('isolated', security, IN_A, inBoth('u1', active))).toEqual([200, 200]);
                }
            }
        });

        it.each([['org_a', true], ['org_b', false]] as const)('the starter who holds the grant and is active in %s is an operator of the run of org_a: %s', async (active, operator) => {
            const h = makeDispatcher('granting', { organization: IN_A, posture: 'isolated' });
            await resumeAs(h, inBoth('u1', active)(), {});
            const signal = (h.resume.mock.calls as unknown[][])[0]?.[1] as Record<symbol, () => Promise<boolean>>;
            expect(await signal[RESUME_OPERATOR_ADMISSION]()).toBe(operator);
        });

        it('an id no paused run answers to keeps the engine\'s own answer for a grant holder', async () => {
            const h = makeDispatcher('granting', { organization: null, posture: 'isolated', run: null });
            await resumeAs(h, inBoth('u2', 'org_b')());
            expect(h.resume).toHaveBeenCalledTimes(1);
        });
    });

    it('a service that cannot say a run\'s organization: nobody the rule bounds is admitted; the system and a platform administrator are', async () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        for (const memberOf of [['org_a'], []]) {
            warn.mockClear();
            const h = makeDispatcher('granting');
            expect(statusOf((await resumeAs(h, starter(memberOf))).response)).toBe(403);
            expect(h.resume).not.toHaveBeenCalled();
            const screen = await h.dispatcher.handleAutomation(SCREEN_PATH, 'GET', undefined, starter(memberOf), undefined);
            expect([codeOf(screen.response), statusOf(screen.response)]).toEqual(['PERMISSION_DENIED', 403]);
            // The log names the missing member, once for the service and not once per request.
            const named = warn.mock.calls.filter(([message]) => String(message).includes('does not implement suspendedRunOrganization'));
            expect(named).toHaveLength(1);
        }
        // An addressed flow asks through a view built per request: still once for the service behind them.
        warn.mockClear();
        const service = { executeSlot: vi.fn(), getFlowSlot: vi.fn(), toggleFlowSlot: vi.fn(), flowSlotKey: vi.fn() };
        for (let i = 0; i < 2; i++) {
            const view = flowSlotView(service, 'com.example.a', 'ask');
            expect(view).toBeDefined();
            expect(await pausedRunMembership(view, 'run_1', starter(['org_a']).executionContext)).toBe('unreadable');
        }
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
        for (const ctx of [SYSTEM_CTX(), starter([], { posture: 'PLATFORM_ADMIN' })]) {
            expect(statusOf((await resumeAs(makeDispatcher('refusing'), ctx)).response)).toBe(200);
        }
    });
});
