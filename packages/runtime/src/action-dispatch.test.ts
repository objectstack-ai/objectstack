// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The ONE admitted action sequence (`./action-dispatch.ts`), read through
 * every door that runs it: the REST `/actions` door
 * (`HttpDispatcher.handleActions`), a host's door (`dispatchAction`, the
 * published entry) and the MCP `run_action` bridge (`invokeBusinessAction`,
 * its throw read the way the MCP tool reads one: `actionsDoorAnswerOf`, with
 * a refusal's `details`).
 *
 * The groups:
 *
 *  1. `dispatchAction` answers what the REST door answers for the same call,
 *     byte for byte — a gated action and an elevated flow, refused and
 *     admitted (the card's "Done when"), an addressed call, and the
 *     anonymous floor. The `ai` posture adds exactly the AI door's rules,
 *     and answers the type refusal with the AI door's sentence.
 *  1b. On a two-kernel host, `dispatchAction` runs a call on the kernel the
 *     REST door's scoped path is served from, through the same placement
 *     step, and a failing resolver refuses it at both doors.
 *  1c. On a hosted environment kernel, a same-origin `type: 'api'` action's
 *     forward is placed in the environment the call ran in, through every
 *     door (REST and MCP placed only by a scoped URL on a shared origin
 *     included); an environment's own kernel, handed to `dispatchAction`, has
 *     no socket to forward through and is refused 503.
 *  2. The MCP refusals that change because the bridge now runs the REST
 *     door's sequence (the PR's "Served refusal codes that change"): each
 *     was refused before and stays refused; only the code, or the detail
 *     beside it, is the REST door's now.
 *  3. The AI-door rules that do NOT change, as controls.
 *  4. The rules that judge an AI service account at every door (ADR-0151):
 *     it confirms nothing for itself, and it runs a script or body action only
 *     where the action's author opted it into AI.
 *
 * Every service is scripted, so "never ran" is a fact about a spy.
 */

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { describe, it, expect, vi } from 'vitest';
import { actionsDoorAnswerOf } from '@objectstack/types';
import { assertEngineFindOnePredicate } from '@objectstack/objectql';

import { HttpDispatcher } from './http-dispatcher.js';
import { callData, invokeBusinessAction } from './action-execution.js';
import { dispatchAction, type ActionDispatchRequest } from './action-dispatch.js';

const OBJECT = 'ad_task';
const PACKAGE = 'com.qa.ad';
const NAMESPACE = 'ad';
const MEMBER_EC = { userId: 'user_1', systemPermissions: [] as string[] };
const HOLDER_EC = { userId: 'user_2', systemPermissions: ['manage_x'] };
const SYSTEM_EC = { isSystem: true };
const EXPOSED = { exposed: true, description: 'An action the dispatch pins read through every door.' };

interface RigOptions {
    automation?: false;
    flow?: { type: string; runAs?: string };
    flowFails?: boolean;
    /** The action names the installation switched off (ADR-0126 §8). */
    disabledActions?: string[];
    /** The object's package is disabled: the protocol refuses it `404 OBJECT_PACKAGE_DISABLED`. */
    packageDisabled?: boolean;
    /** The metadata plane reports a degraded read, or its object listing throws. */
    metaDegraded?: 'diagnosed' | 'listThrows';
    /** What a script action answers on this kernel, so a two-kernel host can tell which kernel ran it. */
    ranOn?: string;
    /** Services this kernel registers beside the rig's own (`kernel-resolver`, `auth`). */
    services?: Record<string, unknown>;
}

function makeRig(actions: any[], opts: RigOptions = {}) {
    const execute = vi.fn(async (_name: string, _ctx?: unknown) => (opts.flowFails
        ? { success: false, status: 'failed', error: 'the author says no', errorMessage: 'the author says no', output: {} }
        : { success: true, output: { ok: 1 } }));
    const getFlow = vi.fn(async (name: string) => ({ name, ...(opts.flow ?? { type: 'screen' }) }));
    const automation = opts.automation === false ? null : { execute, getFlow };
    const objectDef: any = { name: OBJECT, label: 'Task', actions, _packageId: PACKAGE };
    const schemaOf = (n: string) => (n === OBJECT ? objectDef : undefined);
    const executeAction = vi.fn(async () => ({ ran: opts.ranOn ?? 'script' }));
    const disabled = new Set(opts.disabledActions ?? []);
    const ql: any = {
        executeAction,
        getSchema: schemaOf,
        registry: {
            getObject: schemaOf,
            getItem: () => undefined,
            getNamespaceOwners: (ns: string) => (ns === NAMESPACE ? [PACKAGE] : []),
        },
        isActionEnabled: (name: string) => !disabled.has(name),
        describeDisabledAction: (name: string) => `The action '${name}' is turned off for this deployment.`,
        listRegisteredActions: () => actions.map((a) => ({ objectName: OBJECT, actionName: a.target ?? a.name })),
        find: vi.fn(async () => []),
        findOne: vi.fn(async (object: string, query: any) => { assertEngineFindOnePredicate(object, query); return null; }),
        insert: vi.fn(), update: vi.fn(), delete: vi.fn(),
    };
    const metadata: any = {
        load: vi.fn(async () => null),
        loadDiagnosed: vi.fn(async () => (opts.metaDegraded === 'diagnosed'
            ? { data: null, degraded: true, errors: ['meta backend down'] }
            : { data: null, degraded: false, errors: [] })),
        loadMany: vi.fn(async () => []),
        listObjects: vi.fn(async () => {
            if (opts.metaDegraded === 'listThrows') throw new Error('meta backend down');
            return opts.packageDisabled ? [] : [objectDef];
        }),
        getObject: vi.fn(async (n: string) => {
            if (opts.metaDegraded === 'listThrows') throw new Error('meta backend down');
            return schemaOf(n);
        }),
    };
    // A protocol only where the package is disabled: its by-name object read
    // refuses the object as `@objectstack/metadata-protocol` does, and its
    // merged listings omit it.
    const protocol: any = opts.packageDisabled
        ? {
            getMetaItem: vi.fn(async ({ type, name }: { type: string; name: string }) => {
                if (type === 'object' && name === OBJECT) {
                    throw Object.assign(new Error(`Object '${OBJECT}' belongs to a disabled package`), {
                        code: 'OBJECT_PACKAGE_DISABLED', status: 404, object: OBJECT,
                    });
                }
                return { item: null };
            }),
            getMetaItems: vi.fn(async () => ({ items: [] })),
        }
        : null;
    const rows: any[] = [];
    const audit = { recordActionInvocation: vi.fn(async (event: any) => { rows.push(event); }) };
    const resolve = (n: string): any =>
        n === 'objectql' || n === 'data' ? ql
            : n === 'metadata' ? metadata
                : n === 'automation' ? automation
                    : n === 'protocol' ? protocol
                        : n === 'audit' ? audit
                            : opts.services?.[n] ?? null;
    /** Every scope a service lookup on this kernel was asked under: the environment the call carries. */
    const scopes: string[] = [];
    const kernel: any = {
        getService: resolve,
        getServiceAsync: async (n: string, scopeId?: string) => { if (scopeId !== undefined) scopes.push(scopeId); return resolve(n); },
        context: { getService: resolve },
    };
    const dispatcher = new HttpDispatcher(kernel);
    const ran = () => executeAction.mock.calls.length + execute.mock.calls.length;

    const viaRest = async (ec: unknown, action: string, opts2: { ns?: string; body?: unknown; recordId?: string } = {}) => {
        const path = `${opts2.ns ? `/${opts2.ns}` : ''}/${OBJECT}/${action}${opts2.recordId ? `/${opts2.recordId}` : ''}`;
        const res: any = await dispatcher.handleActions(path, 'POST', opts2.body ?? {}, {
            request: {}, environmentId: 'platform', executionContext: ec,
        } as any);
        return res.response as { status: number; body: any; headers?: unknown };
    };

    const viaHost = (ec: unknown, action: string, extra: Partial<ActionDispatchRequest> = {}) =>
        dispatchAction(kernel, { executionContext: ec as any, environmentId: 'platform', objectName: OBJECT, actionName: action, ...extra });

    /** MCP `run_action`, read as the tool reads it: the door's reader, plus a refusal's `details`. */
    const viaMcp = async (ec: unknown, action: string, input: Record<string, unknown> = {}) => {
        const request: any = { request: {}, environmentId: 'platform', executionContext: ec };
        const deps: any = {
            resolveService: async (_ctx: any, name: string) =>
                (name === 'automation' ? automation : name === 'protocol' ? protocol : name === 'audit' ? audit : undefined),
            getObjectQL: async () => ql,
        };
        try {
            const answer = await invokeBusinessAction(deps, request, action, { objectName: OBJECT, ...input } as any, {
                driver: undefined, envId: 'platform', ec,
                getMeta: () => metadata,
                callData: (a, p, d, s, e) => callData(deps, request, a, p, d, s, e),
            });
            return { status: 200, answer };
        } catch (err) {
            const read = actionsDoorAnswerOf(err, OBJECT);
            const details = read.status < 500 ? (err as { details?: unknown }).details : undefined;
            return { status: read.status, code: read.code, message: read.message, ...(details !== undefined ? { details } : {}) };
        }
    };

    /** Every data read the rig's engine answered, the subject-record load included. */
    const reads = () => ql.find.mock.calls.length + ql.findOne.mock.calls.length;

    return { viaRest, viaHost, viaMcp, ran, reads, rows, kernel, scopes };
}

const gated = { name: 'gated_ping', label: 'Gated', type: 'script', target: 'gated_ping', requiredPermissions: ['manage_x'], ai: EXPOSED };
const flowAction = { name: 'start_flow', label: 'Start', type: 'flow', target: 'ad_flow', ai: EXPOSED };

describe('dispatchAction answers what the REST /actions door answers', () => {
    it('a gated action: refused 403 for a caller without the capability, run for its holder — the same answer at both doors', async () => {
        for (const ec of [MEMBER_EC, HOLDER_EC]) {
            const rest = makeRig([gated]);
            const host = makeRig([gated]);
            const restAnswer = await rest.viaRest(ec, 'gated_ping');
            const hostAnswer = await host.viaHost(ec, 'gated_ping');
            expect(hostAnswer).toEqual(restAnswer);
            expect(host.ran()).toBe(rest.ran());
        }
        const refused = await makeRig([gated]).viaHost(MEMBER_EC, 'gated_ping');
        expect(refused.status).toBe(403);
        expect(refused.body.error!.code).toBe('PERMISSION_DENIED');
        const admitted = await makeRig([gated]).viaHost(HOLDER_EC, 'gated_ping');
        expect(admitted).toMatchObject({ status: 200, body: { success: true, data: { ran: 'script' } } });
    });

    it('an elevated flow: a member may not start a runAs-system autolaunched flow, the system principal may — the same answer at both doors', async () => {
        const flow = { type: 'autolaunched', runAs: 'system' };
        const answers: number[] = [];
        for (const ec of [MEMBER_EC, SYSTEM_EC]) {
            const rest = makeRig([flowAction], { flow });
            const host = makeRig([flowAction], { flow });
            const restAnswer = await rest.viaRest(ec, 'start_flow');
            const hostAnswer = await host.viaHost(ec, 'start_flow');
            expect(hostAnswer).toEqual(restAnswer);
            expect(host.ran()).toBe(rest.ran());
            answers.push(hostAnswer.status);
        }
        expect(answers[0]).toBeGreaterThanOrEqual(400);
        expect(answers[1]).toBe(200);
    });

    it('an addressed call (`namespace`) answers what the addressed REST path answers; a namespace nobody installed is refused 404', async () => {
        const restAnswer = await makeRig([gated]).viaRest(HOLDER_EC, 'gated_ping', { ns: NAMESPACE });
        const hostAnswer = await makeRig([gated]).viaHost(HOLDER_EC, 'gated_ping', { namespace: NAMESPACE });
        expect(hostAnswer).toEqual(restAnswer);
        expect(hostAnswer.status).toBe(200);

        const rig = makeRig([gated]);
        const unknown = await rig.viaHost(HOLDER_EC, 'gated_ping', { namespace: 'nobody' });
        expect(unknown.status).toBe(404);
        expect(unknown.body.error!.code).toBe('RESOURCE_NOT_FOUND');
        expect(rig.ran()).toBe(0);
    });

    it('a posture that is neither rest nor ai is refused 400 VALIDATION_FAILED before anything resolves or runs', async () => {
        for (const posture of ['AI', 'mcp', '', 1]) {
            const rig = makeRig([gated]);
            const answer = await rig.viaHost(HOLDER_EC, 'gated_ping', { posture: posture as any });
            expect(answer.status).toBe(400);
            expect(answer.body.error!.code).toBe('VALIDATION_FAILED');
            expect((answer.body.error as any).details?.fields?.[0]).toMatchObject({ field: 'posture', code: 'invalid_option' });
            expect(rig.ran()).toBe(0);
            expect(rig.rows).toHaveLength(0);
        }
        // The two named postures and an absent one still run.
        for (const posture of ['rest', 'ai', undefined] as const) {
            expect((await makeRig([gated]).viaHost(HOLDER_EC, 'gated_ping', posture === undefined ? {} : { posture })).status).toBe(200);
        }
    });

    it('an anonymous caller is refused 401 before anything runs, as at the REST door', async () => {
        const rig = makeRig([gated]);
        const restAnswer = await makeRig([gated]).viaRest({}, 'gated_ping');
        const hostAnswer = await rig.viaHost({}, 'gated_ping');
        expect(hostAnswer).toEqual(restAnswer);
        expect(hostAnswer.status).toBe(401);
        expect(rig.ran()).toBe(0);
    });

    it('the record id and params travel as the REST body does: a non-object params bag is the same 400', async () => {
        const restAnswer = await makeRig([gated]).viaRest(HOLDER_EC, 'gated_ping', { body: { params: 'oops' } });
        const hostAnswer = await makeRig([gated]).viaHost(HOLDER_EC, 'gated_ping', { params: 'oops' as any });
        expect(hostAnswer).toEqual(restAnswer);
        expect(hostAnswer.status).toBe(400);
    });

    it('a host call writes one invocation row with no surface; the REST door names itself', async () => {
        const rig = makeRig([gated]);
        await rig.viaHost(HOLDER_EC, 'gated_ping');
        await rig.viaRest(HOLDER_EC, 'gated_ping');
        expect(rig.rows).toHaveLength(2);
        expect(rig.rows[0].context.surface).toBeUndefined();
        expect(rig.rows[0]).toMatchObject({ actionName: 'gated_ping', outcome: 'succeeded' });
        expect(rig.rows[1].context.surface).toBe('rest');
    });

    describe("the 'ai' posture adds exactly the AI door's rules", () => {
        const plain = { name: 'plain', label: 'Plain', type: 'script', target: 'plain' };
        const confirmed = { name: 'confirmed', label: 'Confirmed', type: 'script', target: 'confirmed', ai: { ...EXPOSED, requiresConfirmation: true } };

        it('an action its author never exposed to AI runs under rest and is refused under ai, as run_action refuses it', async () => {
            expect((await makeRig([plain]).viaHost(MEMBER_EC, 'plain')).status).toBe(200);
            const rig = makeRig([plain]);
            const ai = await rig.viaHost(MEMBER_EC, 'plain', { posture: 'ai' });
            const mcp = await makeRig([plain]).viaMcp(MEMBER_EC, 'plain');
            expect({ status: ai.status, code: ai.body.error!.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
            expect({ status: ai.status, code: ai.body.error!.code, message: ai.body.error!.message })
                .toEqual({ status: mcp.status, code: (mcp as any).code, message: (mcp as any).message });
            expect(rig.ran()).toBe(0);
        });

        it('confirmation: refused 428 without `confirm`, run with it', async () => {
            const rig = makeRig([confirmed]);
            const refused = await rig.viaHost(MEMBER_EC, 'confirmed', { posture: 'ai' });
            expect(refused.status).toBe(428);
            expect(refused.body.error!.code).toBe('ACTION_CONFIRMATION_REQUIRED');
            expect(rig.ran()).toBe(0);
            expect((await rig.viaHost(MEMBER_EC, 'confirmed', { posture: 'ai', confirm: true })).status).toBe(200);
            expect((await makeRig([confirmed]).viaHost(MEMBER_EC, 'confirmed')).status).toBe(200);
        });

        // The type refusal is the same 400 at the same point under both
        // postures; only its sentence is the door's. `rest` prescribes the
        // REST caller's next step (call the off-origin target, open the
        // client-side target); `ai` answers the AI door's own sentence, which
        // names no target, since an agent can do neither.
        it.each([
            ['a client-side (url) action', { name: 'go_url', label: 'Go', type: 'url', target: '/x/go', ai: EXPOSED }],
            ['an off-origin api action', { name: 'remote_ping', label: 'Remote', type: 'api', target: 'https://elsewhere.example/ping', method: 'POST', ai: EXPOSED }],
        ])('%s: 400 under both postures; rest names its target, ai answers the AI door\'s sentence without it', async (_label, action) => {
            const rig = makeRig([action]);
            const rest = await rig.viaHost(MEMBER_EC, action.name);
            const restDoor = await rig.viaRest(MEMBER_EC, action.name);
            const ai = await rig.viaHost(MEMBER_EC, action.name, { posture: 'ai' });

            expect({ status: rest.status, code: rest.body.error!.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
            expect(rest.body.error!.message).toBe(restDoor.body.error.message);
            expect(rest.body.error!.message).toContain(action.target);

            expect({ status: ai.status, code: ai.body.error!.code, message: ai.body.error!.message }).toEqual({
                status: 400,
                code: 'VALIDATION_ERROR',
                message: `Action '${action.name}' (type='${action.type}') cannot be invoked via MCP`,
            });
            expect(ai.body.error!.message).not.toContain(action.target);
            expect(rig.ran()).toBe(0);
        });
    });
});

/**
 * A multi-kernel host: the host's kernel registers the `kernel-resolver`
 * service, and environment A runs on its own kernel. The resolver keeps the
 * `KernelResolver` contract (`http-dispatcher.ts`): it reads the dispatcher's
 * scoped-URL hint (`urlEnvironmentId`), validates it, writes
 * `environmentId`, and answers that environment's kernel; a request it does
 * not place is served from the host kernel. Each kernel's script handler
 * answers its own name, so `data.ran` says which kernel ran the action.
 *
 * The REST door is the real `dispatch()` as the scoped mount calls it (the
 * unscoped route path, the environment on `request.params`), or on the
 * catch-all's scoped path; its caller is admitted by the environment kernel's
 * `auth` session. The host door is `dispatchAction` on the HOST kernel.
 */
describe('dispatchAction on a host with no kernel-resolver keeps the environment the host names', () => {
    const plain = { name: 'plain_ping', label: 'Plain', type: 'script', target: 'plain_ping', ai: EXPOSED };

    it('a named environmentId is the scope of the call\'s service lookups, as before placement existed; omitted, none is', async () => {
        const named = makeRig([plain]);
        const answer = await named.viaHost(MEMBER_EC, 'plain_ping', { environmentId: 'env_named' });
        expect({ status: answer.status, data: answer.body.data }).toEqual({ status: 200, data: { ran: 'script' } });
        expect(named.scopes.length).toBeGreaterThan(0);
        expect(new Set(named.scopes)).toEqual(new Set(['env_named']));

        const omitted = makeRig([plain]);
        expect((await omitted.viaHost(MEMBER_EC, 'plain_ping', { environmentId: undefined })).status).toBe(200);
        expect(omitted.scopes).not.toContain('env_named');
    });
});

describe('dispatchAction on a multi-kernel host runs on the environment\'s own kernel, as the REST door does', () => {
    const plain = { name: 'plain_ping', label: 'Plain', type: 'script', target: 'plain_ping', ai: EXPOSED };
    const auth = { api: { getSession: async () => ({ user: { id: MEMBER_EC.userId } }) } };
    const ENV_A = 'env_a';

    function twoKernelHost(resolve: (ctx: any, envKernel: unknown) => unknown) {
        const env = makeRig([plain], { ranOn: ENV_A, services: { auth } });
        const seen: Array<{ door: string; routePath: unknown; urlEnvironmentId: unknown; environmentId: unknown; placed: boolean }> = [];
        let door = '';
        const resolveKernel = vi.fn(async (ctx: any) => {
            const asked = { door, routePath: ctx.routePath, urlEnvironmentId: ctx.urlEnvironmentId, environmentId: ctx.environmentId };
            const kernel = resolve(ctx, env.kernel);
            seen.push({ ...asked, placed: kernel !== undefined });
            return kernel;
        });
        const host = makeRig([plain], { ranOn: 'host', services: { auth, 'kernel-resolver': { resolveKernel } } });
        const viaScopedRest = (environmentId: string) => {
            door = 'rest';
            return new HttpDispatcher(host.kernel).dispatch(
                'POST', `/environments/${environmentId}/actions/${OBJECT}/${plain.name}`, {}, {}, { request: { headers: {} } } as any,
            );
        };
        const viaMountedRest = (environmentId: string) => {
            door = 'rest';
            return new HttpDispatcher(host.kernel).dispatch(
                'POST', `/actions/${OBJECT}/${plain.name}`, {}, {}, { request: { headers: {}, params: { environmentId } } } as any,
            );
        };
        const viaHostCall = (call: Partial<ActionDispatchRequest>) => {
            door = 'host';
            return dispatchAction(host.kernel, { executionContext: MEMBER_EC as any, actionName: plain.name, ...call });
        };
        const viaHost = (environmentId: string) => viaHostCall({ environmentId, objectName: OBJECT });
        return { env, host, seen, viaScopedRest, viaMountedRest, viaHostCall, viaHost };
    }

    /** The contract's resolver: the scoped-URL hint names the environment. */
    const placesByHint = (ctx: any, envKernel: unknown) => {
        if (ctx.urlEnvironmentId !== ENV_A) return undefined;
        ctx.environmentId = ENV_A;
        return envKernel;
    };

    it('a call naming environment A runs on A\'s kernel through both doors, and the resolver is asked the same question', async () => {
        const h = twoKernelHost(placesByHint);

        const rest: any = (await h.viaMountedRest(ENV_A)).response;
        const host = await h.viaHost(ENV_A);
        const scoped: any = (await h.viaScopedRest(ENV_A)).response;

        expect({ status: rest.status, data: rest.body.data }).toEqual({ status: 200, data: { ran: ENV_A } });
        expect({ status: host.status, data: host.body.data }).toEqual({ status: rest.status, data: rest.body.data });
        expect({ status: scoped.status, data: scoped.body.data }).toEqual({ status: rest.status, data: rest.body.data });
        expect(h.host.ran()).toBe(0);
        expect(h.env.ran()).toBe(3);
        // The first question each door puts to the resolver is the same one:
        // the route path, the scoped-URL hint, and no environment written
        // before the resolver writes it.
        const first = (door: string) => {
            const { door: _d, ...hints } = h.seen.find((s) => s.door === door)!;
            return hints;
        };
        expect(first('host')).toEqual(first('rest'));
        expect(first('rest')).toEqual({ routePath: `/actions/${OBJECT}/${plain.name}`, urlEnvironmentId: ENV_A, environmentId: undefined, placed: true });
    });

    // The route path the host door builds cannot be steered by an object or
    // namespace name: with `environmentId` omitted, no environment hint
    // reaches the resolver whatever the names are, and the host kernel is
    // chosen exactly as for a plain name.
    it.each([
        ['an object named `environments`', { objectName: 'environments', actionName: ENV_A }],
        ['a namespace named `environments`', { namespace: 'environments', objectName: ENV_A }],
        ['an object name containing `/`', { objectName: `x/environments/${ENV_A}` }],
    ])('the route path the host door builds cannot be steered by %s', async (_label, call: Partial<ActionDispatchRequest>) => {
        const h = twoKernelHost(placesByHint);

        await h.viaHostCall({ objectName: OBJECT });
        const plainName = h.seen.splice(0);
        await h.viaHostCall(call);
        const named = h.seen.splice(0);

        const question = (asked: typeof plainName) => asked.map(({ urlEnvironmentId, environmentId, placed }) => ({ urlEnvironmentId, environmentId, placed }));
        expect(question(plainName)[0]).toEqual({ urlEnvironmentId: undefined, environmentId: undefined, placed: false });
        expect(question(named)).toEqual(question(plainName));
        expect(h.env.ran()).toBe(0);
    });

    it('an environment the resolver does not place is served from the host kernel at both doors', async () => {
        const h = twoKernelHost(placesByHint);

        const rest: any = (await h.viaScopedRest('env_b')).response;
        const host = await h.viaHost('env_b');

        expect({ status: rest.status, data: rest.body.data }).toEqual({ status: 200, data: { ran: 'host' } });
        expect({ status: host.status, data: host.body.data }).toEqual({ status: rest.status, data: rest.body.data });
        expect(h.env.ran()).toBe(0);
    });

    it('a resolver that fails refuses the call at both doors; nothing runs on the host kernel in its place', async () => {
        const fault = () => Object.assign(new Error(`Environment '${ENV_A}' is unavailable`), { status: 503, code: 'SERVICE_UNAVAILABLE' });
        const h = twoKernelHost(() => { throw fault(); });

        await expect(h.viaScopedRest(ENV_A)).rejects.toMatchObject({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        const host = await h.viaHost(ENV_A);

        expect({ status: host.status, code: host.body.error?.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(h.host.ran()).toBe(0);
        expect(h.env.ran()).toBe(0);
    });
});

/**
 * A HOSTED environment kernel (#32658): the host kernel owns the socket — its
 * `http.server` and the raw app behind it — and the `kernel-resolver`; the
 * environment's own kernel owns neither. The resolver is a hosting
 * distribution's strategy in miniature: the environment's bound hostname, else
 * the `X-Environment-Id` header, else the scoped-URL hint. The host's raw app
 * places every request it receives with that same resolver and serves the
 * probe target on the kernel it answers, where the caller's session is read: a
 * request the raw app places anywhere else reaches a kernel nobody signed in
 * to (the host kernel is a routing shell), and the target answers 401.
 *
 * The REST door is the real `dispatch()` on the host kernel, for a request
 * that arrived on the environment's hostname with the caller's session.
 */
describe('a same-origin api action on a hosted environment kernel forwards as the REST door forwards it', () => {
    const ENV_T = 'env_t';
    const TENANT_HOST = 'acme.example.test';
    /** The host's shared origin: no environment is bound to it, so only a scoped URL places a request. */
    const SHARED_HOST = 'shared.example.test';
    const SESSION = 'os.session=member';
    const probe = { name: 'probe_api', label: 'Probe', type: 'api', target: '/api/v1/probe/echo', method: 'POST', ai: EXPOSED };
    const auth = { api: { getSession: async () => ({ user: { id: MEMBER_EC.userId } }) } };

    function hostedEnvironment() {
        // The environment's MCP runtime: one `run_action` call over the
        // dispatcher's real bridge, its answer (or the throw, read as the MCP
        // tool reads it) written back as JSON.
        const mcp = {
            handleHttpRequest: async (_req: Request, opts: { bridge: any }) => {
                let answer: unknown;
                try {
                    answer = { ok: true, result: await opts.bridge.runAction(probe.name, { objectName: OBJECT }) };
                } catch (err) {
                    const read = actionsDoorAnswerOf(err, OBJECT);
                    answer = { ok: false, status: read.status, code: read.code };
                }
                return new Response(JSON.stringify(answer), { status: 200, headers: { 'content-type': 'application/json' } });
            },
        };
        const env = makeRig([probe], { services: { auth, mcp } });
        const place = (ctx: any) => {
            const headers = ctx.request?.headers ?? {};
            const named = headers.host === TENANT_HOST || headers['x-environment-id'] === ENV_T || ctx.urlEnvironmentId === ENV_T;
            if (!named) return undefined;
            ctx.environmentId = ENV_T;
            return env.kernel;
        };
        /** Every request the host's raw app received: its URL, its headers, and whether it was placed in the environment. */
        const forwards: Array<{ url: string; headers: Record<string, string>; placed: boolean }> = [];
        const request = async (url: string, init: RequestInit) => {
            const headers: Record<string, string> = { ...(init.headers as Record<string, string>), host: new URL(url).host };
            const placed = place({ request: { headers } }) === env.kernel;
            forwards.push({ url, headers, placed });
            const signedIn = placed && headers.cookie === SESSION;
            const body = signedIn
                ? { success: true, data: { echoed: JSON.parse(String(init.body ?? 'null')) } }
                : { success: false, error: { code: 'UNAUTHENTICATED', message: 'Authentication required' } };
            return new Response(JSON.stringify(body), { status: signedIn ? 200 : 401, headers: { 'content-type': 'application/json' } });
        };
        const host = makeRig([], {
            services: { 'kernel-resolver': { resolveKernel: async (ctx: any) => place(ctx) }, 'http.server': { getRawApp: () => ({ request }) } },
        });
        const viaRest = async () => ((await new HttpDispatcher(host.kernel).dispatch(
            'POST', `/actions/${OBJECT}/${probe.name}`, {}, {}, { request: { headers: { host: TENANT_HOST, cookie: SESSION } } } as any,
        )) as any).response as { status: number; body: any };
        const viaHost = (kernel: unknown, call: Partial<ActionDispatchRequest> = {}) => dispatchAction(kernel as any, {
            executionContext: MEMBER_EC as any, objectName: OBJECT, actionName: probe.name, credentialHeaders: { cookie: SESSION }, ...call,
        });
        /**
         * A request on the host's SHARED origin (no hostname binding), placed
         * only by its scoped URL `/environments/:env/…`, through the real
         * `dispatch()`: the REST action route, or the MCP endpoint's `run_action`.
         */
        const viaScoped = async (route: string, headers: Record<string, string> = {}) => ((await new HttpDispatcher(host.kernel).dispatch(
            'POST', `/environments/${ENV_T}${route}`, {}, {},
            { request: { method: 'POST', url: `/api/v1/environments/${ENV_T}${route}`, headers: { host: SHARED_HOST, cookie: SESSION, ...headers } } } as any,
        )) as any).response as { status: number; body: any };
        return { env, host, forwards, viaRest, viaHost, viaScoped };
    }

    // [#32887] The REST and MCP doors run the api arm on the dispatch request
    // itself: on a shared origin a request placed only by its scoped URL
    // carried no routing identity into its forward (no bound `Host`, no
    // environment header), so the raw app placed the forward nowhere and the
    // target answered the member 401.
    it('a REST call placed only by its scoped URL forwards into the environment it was placed in', async () => {
        const h = hostedEnvironment();

        const answer = await h.viaScoped(`/actions/${OBJECT}/${probe.name}`);

        expect({ status: answer.status, data: answer.body?.data }).toEqual({ status: 200, data: { echoed: {} } });
        expect(h.forwards.map((f) => ({ url: f.url, placed: f.placed, environment: f.headers['x-environment-id'] })))
            .toEqual([{ url: `http://${SHARED_HOST}${probe.target}`, placed: true, environment: ENV_T }]);
        expect(h.env.rows.map((r) => r.outcome)).toEqual(['succeeded']);
    });

    it('an MCP `run_action` placed only by its scoped URL forwards into the environment it was placed in', async () => {
        const h = hostedEnvironment();

        const answer = await h.viaScoped('/mcp');

        // The bridge's own answer wraps the forward's result (`{ ok, action, objectName, result }`).
        expect({ status: answer.status, ok: answer.body?.ok, result: answer.body?.result?.result })
            .toEqual({ status: 200, ok: true, result: { echoed: {} } });
        expect(h.forwards.map((f) => ({ url: f.url, placed: f.placed, environment: f.headers['x-environment-id'] })))
            .toEqual([{ url: `http://${SHARED_HOST}${probe.target}`, placed: true, environment: ENV_T }]);
    });

    it('the scoped forward names the environment the request was placed in, never the caller\'s environment header', async () => {
        const h = hostedEnvironment();

        // The rig's resolver places by the bound hostname, then the header,
        // then the scoped URL: a header naming another environment is not one
        // it places, so the URL places the call and the forward names ENV_T.
        const answer = await h.viaScoped(`/actions/${OBJECT}/${probe.name}`, { 'x-environment-id': 'env_elsewhere' });

        expect(answer.status).toBe(200);
        expect(h.forwards.map((f) => ({ placed: f.placed, environment: f.headers['x-environment-id'] })))
            .toEqual([{ placed: true, environment: ENV_T }]);
    });

    it('a call naming the environment on the host kernel forwards into that environment and answers what the REST door answers, with its invocation row', async () => {
        const h = hostedEnvironment();

        const rest = await h.viaRest();
        const restForward = h.forwards.splice(0);
        const host = await h.viaHost(h.host.kernel, { environmentId: ENV_T });
        const hostForward = h.forwards.splice(0);

        expect({ status: rest.status, data: rest.body.data }).toEqual({ status: 200, data: { echoed: {} } });
        expect({ status: host.status, data: host.body.data }).toEqual({ status: rest.status, data: rest.body.data });
        // Each door's forward reached the host's raw app once and was placed
        // in the environment the call ran in: the REST door's by the hostname
        // its request arrived on, the host door's by the environment header.
        expect(restForward.map((f) => f.placed)).toEqual([true]);
        expect(hostForward.map((f) => ({ placed: f.placed, environment: f.headers['x-environment-id'] })))
            .toEqual([{ placed: true, environment: ENV_T }]);
        // Both calls ran on the environment's kernel, and each wrote its row there.
        expect(h.env.rows.map((r) => r.outcome)).toEqual(['succeeded', 'succeeded']);
        expect(h.host.rows).toEqual([]);
    });

    it('the forward is placed where the call ran: an environment header among the credential headers does not move it', async () => {
        const h = hostedEnvironment();

        const host = await h.viaHost(h.host.kernel, {
            environmentId: ENV_T,
            credentialHeaders: { cookie: SESSION, 'X-Environment-Id': 'env_elsewhere' },
        });

        expect({ status: host.status, data: host.body.data }).toEqual({ status: 200, data: { echoed: {} } });
        expect(h.forwards.map((f) => ({ placed: f.placed, environment: f.headers['x-environment-id'] })))
            .toEqual([{ placed: true, environment: ENV_T }]);
    });

    it('an environment\'s own kernel cannot forward: the host door refuses 503 and nothing reaches the raw app', async () => {
        const h = hostedEnvironment();

        const answer = await h.viaHost(h.env.kernel, { environmentId: ENV_T });

        expect({ status: answer.status, code: answer.body.error?.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(answer.body.error?.message).toContain(probe.target);
        expect(h.forwards).toEqual([]);
    });

    // [#37273] The host door's sentence is the catalog's `_host` form, in the
    // language of the execution context the host hands in (its `locale`, then
    // `workspaceLocale`, then `en`); code and status are unchanged.
    it('[#37273] the host door\'s forward-unavailable 503 is in the caller\'s language; without a locale it keeps today\'s English', async () => {
        const h = hostedEnvironment();

        const zh = await h.viaHost(h.env.kernel, { environmentId: ENV_T, executionContext: { ...MEMBER_EC, locale: 'zh-CN' } as any });
        expect({ status: zh.status, code: zh.body.error?.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(zh.body.error?.message).toBe(
            `动作 '${probe.name}' 是同源的 \`type: 'api'\` 动作，本接口会在进程内将其转发到它的 \`target\`（'${probe.target}'），`
            + '但传给 dispatchAction 的内核未提供进程内请求通道（IHttpServer.getRawApp）。请把提供 HTTP 接口的内核传给 dispatchAction：'
            + '在多内核主机上，传入注册了 `kernel-resolver` 的内核，并带上本次调用的 `environmentId`（环境自身的内核不持有套接字）。'
            + '在单内核上，请运行实现了 getRawApp 的 HTTP 服务器插件。该动作不会绕过本接口执行。',
        );
        expect(zh.body.error?.userMessage).toBeUndefined();

        const en = await h.viaHost(h.env.kernel, { environmentId: ENV_T });
        expect({ status: en.status, code: en.body.error?.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
        expect(en.body.error?.message).toBe(
            `Action '${probe.name}' is a same-origin \`type: 'api'\` action whose \`target\` ('${probe.target}') this door forwards to in-process, `
            + 'but the kernel dispatchAction was handed exposes no in-process request path (IHttpServer.getRawApp). '
            + 'Pass dispatchAction the kernel your HTTP door is served from: on a multi-kernel host, the kernel that '
            + 'registers `kernel-resolver`, with the call\'s `environmentId` (an environment\'s own kernel owns no '
            + 'socket). On a single kernel, run an HTTP server plugin that implements getRawApp. The action is not '
            + 'dispatched around the door.',
        );
        expect(h.forwards).toEqual([]);
    });

    // Nothing placed the call in an environment, so there is nothing to route:
    // a single kernel (the named environment is the scope of the call's
    // lookups, not a placement), and a resolver that answers the control plane.
    it.each([
        ['a single kernel', {}],
        ['a resolver that places the call in the control plane', {
            'kernel-resolver': { resolveKernel: async (ctx: any) => { ctx.environmentId = 'platform'; return undefined; } },
        }],
    ])('on %s the forward carries no environment header', async (_label, services: Record<string, unknown>) => {
        const request = vi.fn(async (_url: string, _init: RequestInit) =>
            new Response(JSON.stringify({ success: true, data: { ok: 1 } }), { status: 200, headers: { 'content-type': 'application/json' } }));
        const single = makeRig([probe], { services: { ...services, 'http.server': { getRawApp: () => ({ request }) } } });

        const answer = await single.viaHost(MEMBER_EC, probe.name, { environmentId: 'env_named' });

        expect({ status: answer.status, data: answer.body.data }).toEqual({ status: 200, data: { ok: 1 } });
        expect(request).toHaveBeenCalledTimes(1);
        const [url, init] = request.mock.calls[0];
        expect(url).toBe(`http://localhost${probe.target}`);
        expect(Object.keys(init.headers as Record<string, string>)).not.toContain('x-environment-id');
    });
});

describe('MCP run_action: served refusal codes that change (the REST door\'s sequence, ai posture)', () => {
    it('C3 — an undeclared name on a named object: 404 RESOURCE_NOT_FOUND with the REST sentence (was 400 VALIDATION_ERROR)', async () => {
        const rig = makeRig([{ name: 'other', type: 'script', target: 'other', ai: EXPOSED }]);
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'missing');
        const rest = await makeRig([{ name: 'other', type: 'script', target: 'other', ai: EXPOSED }]).viaRest(MEMBER_EC, 'missing');
        expect({ status: mcp.status, code: mcp.code, message: mcp.message })
            .toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND', message: rest.body.error.message });
        // With no object named, the bridge has no route pair to name: the same 404.
        const bare: any = await rig.viaMcp(MEMBER_EC, 'missing', { objectName: undefined });
        expect({ status: bare.status, code: bare.code }).toEqual({ status: 404, code: 'RESOURCE_NOT_FOUND' });
        expect(rig.ran()).toBe(0);
    });

    it('C4 — a flow action with no automation service: 503 SERVICE_UNAVAILABLE (was 400)', async () => {
        const rig = makeRig([flowAction], { automation: false });
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'start_flow');
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 503, code: 'SERVICE_UNAVAILABLE' });
    });

    it('C5 — a url action whose caller lacks its capability: 403 PERMISSION_DENIED (was 400, the type check ran before D4)', async () => {
        const go = { name: 'go', type: 'url', target: '/x', requiredPermissions: ['manage_x'], ai: EXPOSED };
        const mcp: any = await makeRig([go]).viaMcp(MEMBER_EC, 'go');
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    });

    it('C5 family — a url action the installation switched off: 409 ACTION_DISABLED (was 400)', async () => {
        const go = { name: 'go_off', type: 'url', target: '/x', ai: EXPOSED };
        const mcp: any = await makeRig([go], { disabledActions: ['go_off'] }).viaMcp(MEMBER_EC, 'go_off');
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 409, code: 'ACTION_DISABLED' });
    });

    it('C6 family — a client-side action its author never exposed to AI: 403 PERMISSION_DENIED with the exposure sentence (the ai.exposed gate runs before the type check, whose refusal stays 400)', async () => {
        const modal = { name: 'open_modal', type: 'modal', target: 'm' };
        const rig = makeRig([modal]);
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'open_modal');
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(mcp.message).toMatch(/^Action 'open_modal' on 'ad_task' is not exposed to AI/);
        expect(rig.ran()).toBe(0);
    });

    it('C6 — an entitled url action: still 400 with the AI door\'s sentence, which names no target; the REST door prescribes its target', async () => {
        const go = { name: 'go2', type: 'url', target: '/x', ai: EXPOSED };
        const rig = makeRig([go]);
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'go2');
        const host = await rig.viaHost(MEMBER_EC, 'go2', { posture: 'ai' });
        const rest = await rig.viaRest(MEMBER_EC, 'go2');
        expect({ status: mcp.status, code: mcp.code, message: mcp.message })
            .toEqual({ status: 400, code: 'VALIDATION_ERROR', message: "Action 'go2' (type='url') cannot be invoked via MCP" });
        expect({ status: host.status, code: host.body.error!.code, message: host.body.error!.message })
            .toEqual({ status: mcp.status, code: mcp.code, message: mcp.message });
        expect({ status: rest.status, code: rest.body.error.code }).toEqual({ status: 400, code: 'VALIDATION_ERROR' });
        expect(rest.body.error.message).toMatch(/^Action 'go2' on 'ad_task' is `type: 'url'` — a client-side action/);
        expect(rig.ran()).toBe(0);
    });

    it('C7 — a flow run that failed: 400 FLOW_FAILED, now carrying the run details the REST door serves', async () => {
        const rig = makeRig([flowAction], { flowFails: true });
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'start_flow');
        const rest = await makeRig([flowAction], { flowFails: true }).viaRest(MEMBER_EC, 'start_flow');
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 400, code: 'FLOW_FAILED' });
        expect(rest.body.error.details).toBeDefined();
        expect(mcp.details).toEqual(rest.body.error.details);
    });

    it('R1 — an object whose package is disabled: 404 OBJECT_PACKAGE_DISABLED, bare and addressed (was 400 / 404 RESOURCE_NOT_FOUND)', async () => {
        const action = { name: 'ping', type: 'script', target: 'ping', ai: EXPOSED };
        const rig = makeRig([action], { packageDisabled: true });
        for (const input of [{}, { namespace: NAMESPACE }]) {
            const mcp: any = await rig.viaMcp(MEMBER_EC, 'ping', input);
            expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 404, code: 'OBJECT_PACKAGE_DISABLED' });
        }
        // The REST door's addressed arm asks before it resolves too: the
        // resolver's listing omits the object, and must not answer first.
        const addressed = await rig.viaRest(MEMBER_EC, 'ping', { ns: NAMESPACE });
        expect({ status: addressed.status, code: addressed.body.error.code }).toEqual({ status: 404, code: 'OBJECT_PACKAGE_DISABLED' });
        expect(rig.ran()).toBe(0);
    });
});

/**
 * The shared sequence's body checks and its degraded arm, read at MCP
 * `run_action` (seat review S1 on #32032). Measured on base c9246279 and on
 * this head with the same probe: only an ARRAY `params` changes (the one
 * narrowing); everything else answers as it did.
 */
describe('MCP run_action: the body checks and the degraded arm (base vs head)', () => {
    const ping = { name: 'ping', label: 'Ping', type: 'script', target: 'ping', ai: EXPOSED };

    it('NARROWING — an array `params` is refused 400 VALIDATION_FAILED and nothing runs (base spread it into numeric keys and ran)', async () => {
        const rig = makeRig([ping]);
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'ping', { params: ['x'] });
        expect({ status: mcp.status, code: mcp.code }).toEqual({ status: 400, code: 'VALIDATION_FAILED' });
        expect(mcp.message).toMatch(/`params` expected an object/);
        expect(rig.ran()).toBe(0);
    });

    it('unchanged — a string `params` is read as no params and the action runs, as on base', async () => {
        const rig = makeRig([ping]);
        const mcp: any = await rig.viaMcp(MEMBER_EC, 'ping', { params: 'oops' });
        expect(mcp.status).toBe(200);
        expect(rig.ran()).toBe(1);
    });

    it('unchanged — a non-string `recordId` (a number, an object) is read as a record-less call and runs, as on base', async () => {
        for (const recordId of [42, { id: 'r1' }]) {
            const rig = makeRig([ping]);
            const mcp: any = await rig.viaMcp(MEMBER_EC, 'ping', { recordId });
            expect(mcp).toEqual({ status: 200, answer: { ok: true, action: 'ping', objectName: OBJECT, result: { ran: 'script' } } });
            expect(rig.ran()).toBe(1);
        }
    });

    it('unchanged — no degraded 503 at MCP: a degraded metadata read still runs, and a listing that throws is refused 400 as on base', async () => {
        const diagnosed = makeRig([ping], { metaDegraded: 'diagnosed' });
        expect((await diagnosed.viaMcp(MEMBER_EC, 'ping')).status).toBe(200);
        const down = makeRig([ping], { metaDegraded: 'listThrows' });
        const mcp: any = await down.viaMcp(MEMBER_EC, 'ping');
        expect({ status: mcp.status, message: mcp.message }).toEqual({ status: 400, message: 'meta backend down' });
        expect(down.ran()).toBe(0);
    });
});

describe('MCP run_action: the AI-door rules that stay', () => {
    it('confirmation 428, ai.exposed 403 and the unbound-script 400, and REST runs all three', async () => {
        const confirmed = { name: 'gate', type: 'script', target: 'gate', ai: { ...EXPOSED, requiresConfirmation: true } };
        const plain = { name: 'plain', type: 'script', target: 'plain' };
        const unbound = { name: 'unbound', type: 'script', ai: EXPOSED };
        const cases: Array<[any, number, string]> = [
            [confirmed, 428, 'ACTION_CONFIRMATION_REQUIRED'],
            [plain, 403, 'PERMISSION_DENIED'],
            [unbound, 400, 'VALIDATION_ERROR'],
        ];
        for (const [action, status, code] of cases) {
            const rig = makeRig([action]);
            const mcp: any = await rig.viaMcp(MEMBER_EC, action.name);
            expect({ status: mcp.status, code: mcp.code }).toEqual({ status, code });
            expect(rig.ran()).toBe(0);
            expect((await makeRig([action]).viaRest(MEMBER_EC, action.name)).status).toBe(200);
        }
    });

    it('an admitted call answers the bridge\'s own shape', async () => {
        const ok = { name: 'ok', type: 'script', target: 'ok', ai: EXPOSED };
        const mcp: any = await makeRig([ok]).viaMcp(MEMBER_EC, 'ok');
        expect(mcp).toEqual({ status: 200, answer: { ok: true, action: 'ok', objectName: OBJECT, result: { ran: 'script' } } });
    });
});

describe('[ADR-0151 D3 rule 3] an AI service account does not confirm an action for itself, at every door', () => {
    /** An AI service account: an agent principal acting for itself. */
    const ACCOUNT_EC = { userId: 'bot_1', principalKind: 'agent', systemPermissions: [] as string[] };
    /** An OAuth-delegated agent: it acts for the person it names. */
    const DELEGATED_EC = {
        userId: 'user_1', principalKind: 'agent', onBehalfOf: { userId: 'user_1', principalKind: 'human' }, systemPermissions: [] as string[],
    };
    const confirmed = { name: 'confirmed', label: 'Confirmed', type: 'script', target: 'confirmed', ai: { ...EXPOSED, requiresConfirmation: true } };
    const declaresNone = { name: 'undeclared', label: 'Undeclared', type: 'script', target: 'undeclared', ai: EXPOSED };
    const declaresFalse = { name: 'declared_safe', label: 'Declared safe', type: 'script', target: 'declared_safe', ai: { ...EXPOSED, requiresConfirmation: false } };
    const CODE = 'ACTION_CONFIRMATION_REQUIRED';

    it('REST /actions refuses an account with the confirmation member and without it: 428, nothing run, no record read, no invocation row', async () => {
        for (const body of [{ recordId: 'r1' }, { recordId: 'r1', confirm: true }]) {
            const rig = makeRig([confirmed]);
            const answer = await rig.viaRest(ACCOUNT_EC, 'confirmed', { body });
            expect({ status: answer.status, code: answer.body.error!.code }, JSON.stringify(body)).toEqual({ status: 428, code: CODE });
            expect(String(answer.body.error!.message)).not.toMatch(/retry/i);
            expect(rig.ran()).toBe(0);
            expect(rig.reads()).toBe(0);
            expect(rig.rows).toHaveLength(0);
        }
    });

    it('MCP run_action refuses an account with the confirmation member and without it: 428, nothing run, no record read, no invocation row', async () => {
        for (const input of [{ recordId: 'r1' }, { recordId: 'r1', confirm: true }]) {
            const rig = makeRig([confirmed]);
            const mcp: any = await rig.viaMcp(ACCOUNT_EC, 'confirmed', input);
            expect({ status: mcp.status, code: mcp.code }, JSON.stringify(input)).toEqual({ status: 428, code: CODE });
            expect(mcp.details).toEqual({ actionName: 'confirmed', objectName: OBJECT, confirmationMember: 'confirm', reason: 'service_account' });
            expect(String(mcp.message)).not.toMatch(/retry/i);
            expect(rig.ran()).toBe(0);
            expect(rig.reads()).toBe(0);
            expect(rig.rows).toHaveLength(0);
        }
    });

    it('a host door refuses an account under each posture, with the confirmation member and without it', async () => {
        for (const posture of ['rest', 'ai', undefined] as const) {
            for (const confirm of [true, undefined]) {
                const rig = makeRig([confirmed]);
                const answer = await rig.viaHost(ACCOUNT_EC, 'confirmed', {
                    recordId: 'r1',
                    ...(posture ? { posture } : {}),
                    ...(confirm ? { confirm } : {}),
                });
                expect({ status: answer.status, code: answer.body.error!.code }, `${posture} ${confirm}`).toEqual({ status: 428, code: CODE });
                expect(rig.ran()).toBe(0);
                expect(rig.reads()).toBe(0);
                expect(rig.rows).toHaveLength(0);
            }
        }
    });

    // [#33690] At MCP a person's own `confirm: true` never counts: the call is
    // handed to the host's pending-confirmation service, and this rig has none.
    it('CONTROL: a person is held at MCP with the confirmation member and without it, and runs with or without it at REST', async () => {
        for (const input of [{}, { confirm: true }]) {
            const mcp = makeRig([confirmed]);
            const refused: any = await mcp.viaMcp(MEMBER_EC, 'confirmed', input);
            expect({ status: refused.status, code: refused.code, reason: refused.details?.reason }, JSON.stringify(input))
                .toEqual({ status: 428, code: CODE, reason: 'no_confirmation_service' });
            expect(String(refused.message)).not.toMatch(/retry/i);
            expect(mcp.ran()).toBe(0);
        }
        for (const body of [{}, { confirm: true }]) {
            const rest = makeRig([confirmed]);
            expect((await rest.viaRest(MEMBER_EC, 'confirmed', { body })).status).toBe(200);
            expect(rest.ran()).toBe(1);
        }
        // The record read the account's refusals above never made is one this
        // rig counts: the same call from a person reads it.
        const read = makeRig([confirmed]);
        await read.viaRest(MEMBER_EC, 'confirmed', { body: { recordId: 'r1' } });
        expect(read.reads()).toBeGreaterThan(0);
    });

    it('CONTROL: a delegated agent runs at REST and is held for its person at MCP, the confirmation member or not', async () => {
        const rest = makeRig([confirmed]);
        expect((await rest.viaRest(DELEGATED_EC, 'confirmed')).status).toBe(200);
        expect(rest.ran()).toBe(1);
        for (const input of [{}, { confirm: true }]) {
            const mcp = makeRig([confirmed]);
            const refused: any = await mcp.viaMcp(DELEGATED_EC, 'confirmed', input);
            expect({ status: refused.status, code: refused.code, reason: refused.details?.reason }, JSON.stringify(input))
                .toEqual({ status: 428, code: CODE, reason: 'no_confirmation_service' });
            expect(mcp.ran()).toBe(0);
        }
    });

    it('CONTROL: an account runs an action that declares no confirmation, or `false`, at REST, MCP and a host door', async () => {
        for (const action of [declaresNone, declaresFalse]) {
            const rest = makeRig([action]);
            expect((await rest.viaRest(ACCOUNT_EC, action.name)).status, action.name).toBe(200);
            const mcp = makeRig([action]);
            expect((await mcp.viaMcp(ACCOUNT_EC, action.name)).status, action.name).toBe(200);
            const host = makeRig([action]);
            expect((await host.viaHost(ACCOUNT_EC, action.name, { posture: 'ai' })).status, action.name).toBe(200);
            expect(rest.ran() + mcp.ran() + host.ran()).toBe(3);
        }
    });
});

describe('[ADR-0151 Non-goals] an AI service account runs a script or body action only where its author opted it into AI, at every door', () => {
    const ACCOUNT_EC = { userId: 'bot_1', principalKind: 'agent', systemPermissions: [] as string[] };
    const DELEGATED_EC = {
        userId: 'user_1', principalKind: 'agent', onBehalfOf: { userId: 'user_1', principalKind: 'human' }, systemPermissions: [] as string[],
    };
    const body = { language: 'js', source: 'return 1;' };
    /** Each way a trusted body is declared: a bound handler, an inline body, and a declaration naming no type. */
    const FORMS: Array<[string, Record<string, unknown>]> = [
        ['a bound script', { type: 'script', target: 'run_it' }],
        ['an inline body', { type: 'script', body }],
        ['no declared type', { target: 'run_it' }],
    ];
    const actionOf = (form: Record<string, unknown>, ai?: unknown) => ({ name: 'run_it', label: 'Run it', ...form, ...(ai !== undefined ? { ai } : {}) });
    /** Every door, and the host door under each posture; each answers `{ status, code, message }`. This rig holds no row, so only a refused call names one. */
    const DOORS: Array<[string, (rig: ReturnType<typeof makeRig>, ec: unknown, input?: { recordId: string }) => Promise<{ status: number; code?: unknown; message?: unknown }>]> = [
        ['REST /actions', async (rig, ec, input) => {
            const { status, body: b } = await rig.viaRest(ec, 'run_it', { body: input });
            return { status, code: b.error?.code, message: b.error?.message };
        }],
        ...([undefined, 'rest', 'ai'] as const).map((posture) => [`host door, posture ${posture ?? 'absent'}`, async (rig: ReturnType<typeof makeRig>, ec: unknown, input?: { recordId: string }) => {
            const { status, body: b } = await rig.viaHost(ec, 'run_it', { ...input, ...(posture ? { posture } : {}) });
            return { status, code: b.error?.code, message: b.error?.message };
        }] as (typeof DOORS)[number]),
        ['MCP run_action', async (rig, ec, input) => {
            const { status, code, message } = await rig.viaMcp(ec, 'run_it', input) as any;
            return { status, code, message };
        }],
    ];

    for (const [form, declared] of FORMS) {
        it(`${form}: without the opt-in every door answers 403 PERMISSION_DENIED in the same words; nothing run, no record read, no invocation row`, async () => {
            for (const ai of [undefined, { ...EXPOSED, exposed: false }]) {
                const messages = new Set<unknown>();
                for (const [door, call] of DOORS) {
                    const rig = makeRig([actionOf(declared, ai)]);
                    const answer = await call(rig, ACCOUNT_EC, { recordId: 'r1' });
                    expect({ status: answer.status, code: answer.code }, door).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
                    messages.add(answer.message);
                    expect(rig.ran(), door).toBe(0);
                    expect(rig.reads(), door).toBe(0);
                    expect(rig.rows, door).toHaveLength(0);
                }
                expect(messages.size).toBe(1);
                // The refusal names the switch the author sets.
                expect(String([...messages][0])).toContain('exposed: true');
            }
        });

        it(`${form}: with the opt-in every door runs it`, async () => {
            for (const [door, call] of DOORS) {
                const rig = makeRig([actionOf(declared, EXPOSED)]);
                expect((await call(rig, ACCOUNT_EC)).status, door).toBe(200);
                expect(rig.ran(), door).toBe(1);
            }
        });
    }

    it('CONTROL: a person, a delegated agent and the system principal run an action with no opt-in under the `rest` rules, as before', async () => {
        for (const ec of [MEMBER_EC, DELEGATED_EC, SYSTEM_EC]) {
            for (const [door, call] of DOORS.filter(([name]) => name !== 'MCP run_action' && !name.endsWith(' ai'))) {
                const rig = makeRig([actionOf({ type: 'script', target: 'run_it' })]);
                expect((await call(rig, ec)).status, `${door} ${JSON.stringify(ec)}`).toBe(200);
                expect(rig.ran(), door).toBe(1);
            }
        }
    });

    it('CONTROL: what runs as the account is not asked the opt-in at REST: a flow that runs as the user starts, a declarative update and an api forward reach their own arm', async () => {
        const flow = makeRig([actionOf({ type: 'flow', target: 'ad_flow' })], { flow: { type: 'screen', runAs: 'user' } });
        expect((await flow.viaRest(ACCOUNT_EC, 'run_it')).status).toBe(200);
        expect(flow.ran()).toBe(1);
        // This rig has no row to update and no app to forward into, so each arm
        // answers for itself: never this rule's 403.
        for (const form of [{ type: 'script', operation: 'update', patch: { done: true } }, { type: 'api', target: '/api/v1/ad/ping', method: 'POST' }]) {
            const account = await makeRig([actionOf(form)]).viaRest(ACCOUNT_EC, 'run_it', { body: { recordId: 'r1' } });
            const person = await makeRig([actionOf(form)]).viaRest(MEMBER_EC, 'run_it', { body: { recordId: 'r1' } });
            expect(account.status, form.type).not.toBe(403);
            expect({ status: account.status, code: account.body.error?.code }, form.type)
                .toEqual({ status: person.status, code: person.body.error?.code });
        }
    });

    it('CONTROL: a client-side action keeps its own 400 for an account at REST', async () => {
        const rig = makeRig([actionOf({ type: 'url', target: '/somewhere' })]);
        expect((await rig.viaRest(ACCOUNT_EC, 'run_it')).status).toBe(400);
    });
});
