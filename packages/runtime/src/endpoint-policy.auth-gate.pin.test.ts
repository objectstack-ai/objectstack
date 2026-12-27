// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * ADR-0069 at the declared-endpoint fallback: a session the authentication
 * policy HOLDS (an expired password, enforced MFA not yet enrolled) is refused
 * before a declared endpoint runs, with REST's answer.
 *
 * ## What is pinned, and where
 *
 * The fallback is the dispatcher plugin's `setFallbackHandler` seam, reached
 * only by a request no registered route matched, so it never passes through
 * `HttpDispatcher.enforceAuthGate`. Its policy chain (`applyEndpointPolicies`)
 * now asks the gate, between the meter and `authRequired`, on a session read
 * that runs only while a gate feature is active (`readGatedSessionUser` in
 * `dispatcher-plugin.ts`). The first block boots that composition, a real
 * LiteKernel with the real Hono transport and the real dispatcher plugin, with
 * the services stubbed at the kernel boundary, and drives it over a socket:
 *
 *  - HELD: under both postures, every declared endpoint answers `403` with the
 *    gate's `code` and `message` and no `data`, and the target never ran (no
 *    engine read, no flow run). That holds on the write, and on an
 *    `authRequired: false` endpoint too: the target runs as the caller's
 *    context, so a public endpoint would otherwise read as the held user.
 *  - UN-HELD: the same grants, without a posture, are served exactly as before.
 *  - ALLOW-LISTED: a held session's `/health` read is the un-held answer.
 *  - OUTAGE: an active gate whose session read fails answers `503
 *    SERVICE_UNAVAILABLE`, and nothing runs, as REST answers the same window.
 *  - GATE OFF: with no gate feature active the posture is not read at all.
 *
 * ## The anti-bypass case (the second block)
 *
 * The gate is asked with NO request path, so the shared allow-list can grant
 * no exemption. The allow-list is anchored at a mount boundary (#16839), so
 * under the shipped prefix no declared path is allow-listed. A declared path
 * sits under the dispatcher prefix the HOST chooses, though, and a prefix that
 * lands on an allow-listed boundary (an `auth` segment) makes every declared
 * path under it allow-listed. The second block drives the step under such a
 * prefix, and first asserts that the path really is allow-listed, so the case
 * cannot pass vacuously. Handing the declared path to the allow-list makes it
 * red.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
// The dispatcher's reach loads `@objectstack/metadata` inside a function body
// (`standalone-stack.ts`); paid here, during collection, so no case's clocked
// window pays that first load (`check:test-source-alias`).
import '@objectstack/metadata';
import { LiteKernel, Plugin, PluginContext, isAuthGateAllowlisted, hashApiKey } from '@objectstack/core';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { ApiEndpointSchema, type ApiEndpoint } from '@objectstack/spec/api';
import type { ApiEndpointMatch, IHttpServer } from '@objectstack/spec/contracts';

import { createDispatcherPlugin } from './dispatcher-plugin.js';
import { runAppEndpointStep } from './api-endpoint-step.js';
import { createEndpointRateLimiterRegistry } from './endpoint-policy.js';

const PASSWORD_EXPIRED = { code: 'PASSWORD_EXPIRED', message: 'You must change your password before continuing.' };
const MFA_REQUIRED = {
    code: 'MFA_REQUIRED',
    message: 'Multi-factor authentication is required. Please set up an authenticator app to continue.',
};

/** The posture each test user's session carries. Same grants for all three. */
const POSTURES: Record<string, { code: string; message: string } | undefined> = {
    u_held_pw: PASSWORD_EXPIRED,
    u_held_mfa: MFA_REQUIRED,
    u_member: undefined,
};
const HELD = [
    { user: 'u_held_pw', gate: PASSWORD_EXPIRED },
    { user: 'u_held_mfa', gate: MFA_REQUIRED },
] as const;

const READ: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_tasks',
    path: '/api/v1/apps/showcase/tasks',
    method: 'GET',
    type: 'object_operation',
    target: 'showcase_task',
    objectParams: { object: 'showcase_task', operation: 'find' },
});
const WRITE: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_purge',
    path: '/api/v1/apps/showcase/inquiries/purge',
    method: 'POST',
    type: 'flow',
    target: 'showcase_inquiry_janitor',
});
const OPEN: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_open_tasks',
    path: '/api/v1/apps/showcase/open-tasks',
    method: 'GET',
    type: 'object_operation',
    target: 'showcase_task',
    objectParams: { object: 'showcase_task', operation: 'find' },
    authRequired: false,
});
/** The literal shape of the trap: an `auth` segment INSIDE a declared path. */
const AUTH_SEGMENT: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_auth_callback',
    path: '/api/v1/apps/showcase/auth/callback',
    method: 'GET',
    type: 'object_operation',
    target: 'showcase_task',
    objectParams: { object: 'showcase_task', operation: 'find' },
});
/**
 * [ADR-0151 D3 rule 3] Two public flow endpoints: one starts a flow that a
 * confirmation-gated action targets ({@link GATED_STARTER}), one a flow no
 * gated action targets. On `authRequired: false` an API key alone is served,
 * and the flow runs as the key's principal.
 */
const OPEN_GATED_FLOW: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_open_gated_flow',
    path: '/api/v1/apps/showcase/inquiries/escalate',
    method: 'POST',
    type: 'flow',
    target: 'showcase_inquiry_escalation',
    authRequired: false,
});
const OPEN_UNGATED_FLOW: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'gate_pin_open_ungated_flow',
    path: '/api/v1/apps/showcase/inquiries/tidy',
    method: 'POST',
    type: 'flow',
    target: 'showcase_inquiry_tidy',
    authRequired: false,
});
const DECLARED = [READ, WRITE, OPEN, AUTH_SEGMENT, OPEN_GATED_FLOW, OPEN_UNGATED_FLOW];

/** The standalone action that makes a start of the gated endpoint's flow confirmation-gated. */
const GATED_STARTER = {
    name: 'escalate_inquiry',
    type: 'flow',
    target: 'showcase_inquiry_escalation',
    ai: { exposed: true, requiresConfirmation: true },
};

/** [ADR-0109 A9 G-a] An action its package ships on an object, and the declared customization of it, which starts another flow. */
const STARTER_PACKAGE = 'com.showcase.inquiries';
const SHIPPED_STARTER = { ...GATED_STARTER, name: 'escalate_from_record', objectName: 'showcase_inquiry', _packageId: STARTER_PACKAGE };
const CUSTOMIZED_STARTER = { ...SHIPPED_STARTER, target: 'showcase_inquiry_other', overrides: { package: STARTER_PACKAGE } };

const TASK_ROWS = [{ id: 'tsk_1', name: 'gate-pin-row-marker', status: 'open' }];
const ADMIN_SET = {
    id: 'ps-admin',
    name: 'admin_full_access',
    object_permissions: { '*': { viewAllRecords: true, modifyAllRecords: true } },
};

/**
 * [#23287] An API key owned by `u_member`, and what the auth service's per-user
 * posture computation answers for its owner (`resolveUserAuthGates`).
 */
const API_KEY = 'osk_endpoint_policy_account_posture_pin';
const API_KEY_HASH = hashApiKey(API_KEY);
/** [ADR-0151 D3] A key of an AI service account (`sys_user.principal_kind: 'agent'`). */
const ACCOUNT_KEY = 'osk_endpoint_policy_service_account_pin';
const ACCOUNT_KEY_HASH = hashApiKey(ACCOUNT_KEY);

/** What the kernel-boundary stubs observed. */
const observed = {
    gateActive: true,
    keyOwnerPostures: [] as Array<{ code: string; message: string }>,
    /** When set, every session read fails (the outage case). */
    failReads: false,
    taskReads: 0,
    flowRuns: 0,
    /** The flows `execute` was asked to start, in order. */
    flowsStarted: [] as string[],
    /** How many times the standalone action listing was read. */
    actionListReads: 0,
    /** The standalone action listing throws. */
    failActionList: false,
    /** The protocol's merged action listing; while unset the host has none, and the metadata service's is read. */
    actionList: undefined as unknown[] | undefined,
};

function fakeMetadataPlugin(): Plugin {
    return {
        name: 'com.objectstack.test.gate-pin-metadata',
        version: '1.0.0',
        init: async (ctx: PluginContext) => {
            ctx.registerService('metadata', {
                list: async () => [],
                // [ADR-0151 D3 rule 3] The environment's standalone action items.
                loadMany: async (type: string) => {
                    if (type !== 'action') return [];
                    observed.actionListReads++;
                    if (observed.failActionList) throw new Error('action listing unavailable');
                    return [GATED_STARTER];
                },
                matchEndpoint: async (q: { path: string; method: string }): Promise<ApiEndpointMatch | undefined> => {
                    const hit = DECLARED.find(
                        (e) => e.path === q.path.replace(/\/$/, '') && e.method === q.method.toUpperCase(),
                    );
                    return hit ? { endpoint: hit, params: {} } : undefined;
                },
            });
        },
    };
}

function servicesPlugin(): Plugin {
    return {
        name: 'com.objectstack.test.gate-pin-services',
        version: '1.0.0',
        init: async (ctx: PluginContext) => {
            ctx.registerService('auth', {
                isAuthGateActive: () => observed.gateActive,
                api: {
                    async getSession({ headers }: { headers: Headers }) {
                        if (observed.failReads) throw new Error('session backend unavailable');
                        const uid = headers.get('x-test-user');
                        if (!uid) return null;
                        const authGate = POSTURES[uid];
                        return { user: { id: uid, ...(authGate ? { authGate } : {}) } };
                    },
                },
                async resolveUserAuthGates(userId: string) {
                    return userId === 'u_member' ? observed.keyOwnerPostures : [];
                },
            });
            ctx.registerService('objectql', {
                // [#23287] A registry, so the dispatcher's identity resolution
                // takes THIS engine (`getObjectQLService` keys on it) and the
                // shared key-admission seam can look the key up.
                registry: {
                    getObject: () => null,
                    getRegisteredTypes: () => [],
                    listItems: (type: string) => (type === 'action' && observed.actionList ? [SHIPPED_STARTER] : []),
                    getPackageOwnActions: (name: string, packageId: string) =>
                        name === SHIPPED_STARTER.name && packageId === STARTER_PACKAGE ? [SHIPPED_STARTER] : [],
                },
                async find(object: string, options: any) {
                    if (object === 'sys_api_key') {
                        if (options?.where?.key === ACCOUNT_KEY_HASH) {
                            return [{ id: 'key_bot', key: ACCOUNT_KEY_HASH, user_id: 'u_bot', revoked: false, scopes: '[]' }];
                        }
                        return options?.where?.key === API_KEY_HASH
                            ? [{ id: 'key_1', key: API_KEY_HASH, user_id: 'u_member', revoked: false, scopes: '[]' }]
                            : [];
                    }
                    // The key's owner exists: an API key authenticates only as an owner who exists.
                    if (object === 'sys_user') {
                        if (options?.where?.id === 'u_bot') return [{ id: 'u_bot', principal_kind: 'agent' }];
                        return options?.where?.id === 'u_member' ? [{ id: 'u_member' }] : [];
                    }
                    // Every caller is a member of an organization, as who starts a flow by name is.
                    if (object === 'sys_member' && options?.where?.user_id) {
                        return [{ id: 'm_1', user_id: options.where.user_id, organization_id: 'org_1', role: 'member' }];
                    }
                    if (object === 'sys_user_permission_set') {
                        const uid = options?.where?.user_id;
                        return uid in POSTURES
                            ? [{ user_id: uid, permission_set_id: 'ps-admin', permission_set: 'admin_full_access', organization_id: null }]
                            : [];
                    }
                    if (object === 'sys_permission_set') {
                        const ids: string[] = options?.where?.id?.$in ?? [];
                        return ids.includes('ps-admin') ? [ADMIN_SET] : [];
                    }
                    if (object === 'showcase_task') {
                        observed.taskReads++;
                        return TASK_ROWS;
                    }
                    return [];
                },
            });
            ctx.registerService('protocol', {
                get getMetaItems() {
                    const items = observed.actionList;
                    return items && (async ({ type }: { type: string }) => ({ type, items: type === 'action' ? items : [] }));
                },
            });
            ctx.registerService('automation', {
                async execute(flowName: string) {
                    observed.flowRuns++;
                    observed.flowsStarted.push(flowName);
                    return { runId: 'run_1', status: 'completed' };
                },
            });
        },
    };
}

async function shutdown(kernel: LiteKernel | undefined) {
    if (!kernel) return;
    await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
}

describe('ADR-0069 at the declared-endpoint fallback (real boot, real socket)', () => {
    let kernel: LiteKernel;
    let baseUrl: string;

    beforeAll(async () => {
        kernel = new LiteKernel();
        kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
        kernel.use(fakeMetadataPlugin());
        kernel.use(servicesPlugin());
        kernel.use(createDispatcherPlugin({ prefix: '/api/v1', securityHeaders: false }));
        await kernel.bootstrap();
        baseUrl = `http://127.0.0.1:${kernel.getService<IHttpServer>('http.server').getPort!()}`;
    }, 30_000);
    afterAll(() => shutdown(kernel), 30_000);

    beforeEach(() => {
        observed.gateActive = true;
        observed.keyOwnerPostures = [];
        observed.failReads = false;
        observed.taskReads = 0;
        observed.flowRuns = 0;
        observed.flowsStarted = [];
        observed.actionListReads = 0;
        observed.failActionList = false;
        observed.actionList = undefined;
    });

    function request(endpoint: ApiEndpoint, user?: string, extra: Record<string, string> = {}) {
        return fetch(`${baseUrl}${endpoint.path}`, {
            method: endpoint.method,
            headers: {
                ...extra,
                ...(user ? { 'x-test-user': user } : {}),
                ...(endpoint.method === 'POST' ? { 'content-type': 'application/json' } : {}),
            },
            ...(endpoint.method === 'POST' ? { body: JSON.stringify({ params: { olderThanDays: 30 } }) } : {}),
        });
    }

    for (const { user, gate } of HELD) {
        for (const endpoint of [READ, WRITE, OPEN, AUTH_SEGMENT]) {
            it(`HELD (${gate.code}): ${endpoint.method} ${endpoint.path} (authRequired: ${endpoint.authRequired}) is refused before the target runs`, async () => {
                const res = await request(endpoint, user);
                const text = await res.text();
                expect(res.status, text).toBe(403);
                const body = JSON.parse(text) as { success?: boolean; data?: unknown; error?: { code?: string; message?: string } };
                expect(body.success).toBe(false);
                expect(body.error?.code).toBe(gate.code);
                expect(body.error?.message).toBe(gate.message);
                expect(body).not.toHaveProperty('data');
                expect(text).not.toContain(TASK_ROWS[0]!.name);
                expect(observed.taskReads, 'the target read the store').toBe(0);
                expect(observed.flowRuns, 'the target ran the flow').toBe(0);
            });
        }
    }

    it('UN-HELD: the same grants without a posture are served on every endpoint, the write included', async () => {
        for (const endpoint of [READ, OPEN, AUTH_SEGMENT]) {
            const res = await request(endpoint, 'u_member');
            const text = await res.text();
            expect(res.status, `${endpoint.path}: ${text}`).toBe(200);
            expect(text).toContain(TASK_ROWS[0]!.name);
        }
        expect(observed.taskReads).toBe(3);
        const write = await request(WRITE, 'u_member');
        expect(write.status, await write.text()).toBe(200);
        expect(observed.flowRuns).toBe(1);
    });

    it('UN-HELD: an anonymous caller is answered as before (401 on the default authRequired, served on the public endpoint)', async () => {
        const denied = await request(READ);
        expect(denied.status).toBe(401);
        expect((await denied.json() as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
        const open = await request(OPEN);
        expect(open.status).toBe(200);
        expect(observed.taskReads).toBe(1);
    });

    it('ALLOW-LISTED: a held session reads the dispatcher\'s /health exactly as an un-held one does', async () => {
        expect(isAuthGateAllowlisted('/api/v1/health')).toBe(true);
        const held = await fetch(`${baseUrl}/api/v1/health`, { headers: { 'x-test-user': 'u_held_pw' } });
        const unheld = await fetch(`${baseUrl}/api/v1/health`, { headers: { 'x-test-user': 'u_member' } });
        expect(held.status).toBe(200);
        expect(held.status).toBe(unheld.status);
    });

    it('OUTAGE: an active gate whose session read fails answers 503 SERVICE_UNAVAILABLE, and nothing runs', async () => {
        observed.failReads = true;
        for (const endpoint of [OPEN, WRITE]) {
            const res = await request(endpoint, 'u_member');
            const text = await res.text();
            expect(res.status, text).toBe(503);
            const body = JSON.parse(text) as { success?: boolean; error?: { code?: string } };
            expect(body.success).toBe(false);
            expect(body.error?.code).toBe('SERVICE_UNAVAILABLE');
        }
        expect(observed.taskReads).toBe(0);
        expect(observed.flowRuns).toBe(0);
    });

    // [#23287 — ruling C′ item 3] A key-admitted request is judged by the KEY's
    // answer from the shared key-admission seam, never by a session beside it.
    it('API KEY (account scope): a key whose owner holds MFA_REQUIRED is refused 403 MFA_REQUIRED before the target runs', async () => {
        observed.keyOwnerPostures = [MFA_REQUIRED];
        for (const endpoint of [READ, OPEN]) {
            const res = await request(endpoint, undefined, { 'x-api-key': API_KEY });
            const text = await res.text();
            expect(res.status, text).toBe(403);
            const body = JSON.parse(text) as { error?: { code?: string; message?: string } };
            expect(body.error?.code).toBe('MFA_REQUIRED');
            expect(body.error?.message).toBe(MFA_REQUIRED.message);
        }
        expect(observed.taskReads).toBe(0);
    });

    // On the public endpoint: this fallback's `authRequired` floor keys on the
    // SESSION principal (`resolveSessionPrincipalId`), so a key alone meets the
    // default endpoint's 401 whatever its owner's standing. The public endpoint
    // runs as the key's principal, which is where the posture would bite.
    it('API KEY (credential scope): a key whose owner holds only PASSWORD_EXPIRED is served', async () => {
        observed.keyOwnerPostures = [PASSWORD_EXPIRED];
        const res = await request(OPEN, undefined, { 'x-api-key': API_KEY });
        expect(res.status, await res.text()).toBe(200);
        expect(observed.taskReads).toBe(1);
    });

    // [ADR-0151 D3 rule 3] The declared `type: 'flow'` endpoint is a door that
    // starts a flow by name, and an AI service account authenticates by key:
    // on the default `authRequired`, a key alone is refused before the
    // executor, so no key starts the endpoint's flow there. A public flow
    // endpoint serves a key, and judges an account's start there (below).
    it('API KEY alone: a flow endpoint on the default authRequired answers 401 UNAUTHENTICATED, and its flow never runs', async () => {
        const res = await request(WRITE, undefined, { 'x-api-key': API_KEY });
        const text = await res.text();
        expect(res.status, text).toBe(401);
        expect((JSON.parse(text) as { error?: { code?: string } }).error?.code).toBe('UNAUTHENTICATED');
        expect(observed.flowRuns, 'the endpoint ran its flow').toBe(0);
    });

    // [ADR-0151 D3 rule 3] An AI service account does not confirm an action for
    // itself, and the confirmation an action declares travels with what it
    // starts: a declared flow endpoint that an account's key reaches (a public
    // one) refuses the account a flow that a confirmation-gated action
    // targets, with the action door's own refusal, as the trigger routes do.
    describe('[ADR-0151 D3 rule 3] a declared flow endpoint does not start, for an AI service account, a flow that a confirmation-gated action targets', () => {
        it('the account is refused 428 ACTION_CONFIRMATION_REQUIRED naming the action, reason service_account, and the flow never runs', async () => {
            for (const extra of [{}, { confirm: true }]) {
                const res = await fetch(`${baseUrl}${OPEN_GATED_FLOW.path}`, {
                    method: 'POST',
                    headers: { 'x-api-key': ACCOUNT_KEY, 'content-type': 'application/json' },
                    body: JSON.stringify({ params: {}, ...extra }),
                });
                const text = await res.text();
                expect(res.status, text).toBe(428);
                const body = JSON.parse(text) as { error?: { code?: string; details?: Record<string, unknown> } };
                expect(body.error?.code).toBe('ACTION_CONFIRMATION_REQUIRED');
                expect(body.error?.details).toMatchObject({ actionName: GATED_STARTER.name, reason: 'service_account' });
            }
            expect(observed.flowRuns, 'the endpoint ran the gated flow for the account').toBe(0);
        });

        it('[ADR-0109 A9 G-a] the confirmation a package\'s action declares stays with its flow under a customization that starts another', async () => {
            observed.actionList = [CUSTOMIZED_STARTER];
            const res = await request(OPEN_GATED_FLOW, undefined, { 'x-api-key': ACCOUNT_KEY });
            const text = await res.text();
            expect(res.status, text).toBe(428);
            const body = JSON.parse(text) as { error?: { code?: string; details?: Record<string, unknown> } };
            expect(body.error?.code).toBe('ACTION_CONFIRMATION_REQUIRED');
            expect(body.error?.details).toMatchObject({ actionName: SHIPPED_STARTER.name, objectName: SHIPPED_STARTER.objectName, reason: 'service_account' });
            expect(observed.flowRuns, 'the endpoint ran the gated flow for the account').toBe(0);
        });

        it('the declarations cannot be read: the account is refused 503 SERVICE_UNAVAILABLE, and the flow never runs', async () => {
            observed.failActionList = true;
            const res = await request(OPEN_UNGATED_FLOW, undefined, { 'x-api-key': ACCOUNT_KEY });
            const text = await res.text();
            expect(res.status, text).toBe(503);
            expect((JSON.parse(text) as { error?: { code?: string } }).error?.code).toBe('SERVICE_UNAVAILABLE');
            expect(observed.flowRuns, 'the endpoint ran a flow it could not judge').toBe(0);
        });

        it('CONTROL: the account starts a flow no confirmation-gated action targets', async () => {
            const res = await request(OPEN_UNGATED_FLOW, undefined, { 'x-api-key': ACCOUNT_KEY });
            expect(res.status, await res.text()).toBe(200);
            expect(observed.flowsStarted).toEqual([OPEN_UNGATED_FLOW.target]);
        });

        it('CONTROL: a person\'s key and a person\'s session start the gated flow, and the declarations are not read for one', async () => {
            const byKey = await request(OPEN_GATED_FLOW, undefined, { 'x-api-key': API_KEY });
            expect(byKey.status, await byKey.text()).toBe(200);
            const bySession = await request(OPEN_GATED_FLOW, 'u_member');
            expect(bySession.status, await bySession.text()).toBe(200);
            expect(observed.flowsStarted).toEqual([OPEN_GATED_FLOW.target, OPEN_GATED_FLOW.target]);
            expect(observed.actionListReads).toBe(0);
        });
    });

    it('API KEY beside a held session: the key answers, the session is not asked', async () => {
        const res = await request(READ, 'u_held_mfa', { 'x-api-key': API_KEY });
        expect(res.status, await res.text()).toBe(200);
        expect(observed.taskReads).toBe(1);
    });

    it('GATE OFF: with no gate feature active the posture is never read, and the session is served', async () => {
        observed.gateActive = false;
        const res = await request(READ, 'u_held_pw');
        expect(res.status, await res.text()).toBe(200);
        expect(observed.taskReads).toBe(1);
    });
});

describe('ADR-0069 anti-bypass: no declared path reaches the allow-list', () => {
    /** A host prefix that lands on an allow-listed boundary (`…/auth/…`). */
    const HOST_PREFIX = '/api/v1/auth';
    const PATH = `${HOST_PREFIX}/apps/showcase/callback`;
    const ENDPOINT: ApiEndpoint = ApiEndpointSchema.parse({
        name: 'gate_pin_host_prefix',
        path: PATH,
        method: 'GET',
        type: 'object_operation',
        target: 'showcase_task',
        objectParams: { object: 'showcase_task', operation: 'find' },
    });

    async function step(path: string, endpoint: ApiEndpoint, prefix: string) {
        const callData = vi.fn(async () => ({ object: 'showcase_task', records: TASK_ROWS, total: 1 }));
        const answer = await runAppEndpointStep({
            method: 'GET',
            path,
            prefix,
            metadataService: { matchEndpoint: async () => ({ endpoint, params: {} }) },
            policy: {
                headers: {},
                resolvePrincipalId: async () => 'u_held_pw',
                resolveGatedSessionUser: async () => ({ id: 'u_held_pw', authGate: PASSWORD_EXPIRED }),
                limiters: createEndpointRateLimiterRegistry({ resolveCache: async () => undefined }),
            },
            execution: {
                request: { method: 'GET', path, query: {}, headers: {}, body: undefined },
                deps: { callData },
                executionContext: { userId: 'u_held_pw', isSystem: false, positions: [], permissions: [] } as any,
            },
        });
        return { answer, callData };
    }

    it('precondition: under this host prefix the declared path IS allow-listed, so the case is not vacuous', () => {
        expect(isAuthGateAllowlisted(PATH)).toBe(true);
        expect(isAuthGateAllowlisted(PATH, 'GET')).toBe(true);
    });

    it('a held session on that declared path is still refused 403 with the gate\'s code, and the target never runs', async () => {
        const { answer, callData } = await step(PATH, ENDPOINT, HOST_PREFIX);
        expect(answer?.status).toBe(403);
        expect((answer?.body as { error?: { code?: string } }).error?.code).toBe('PASSWORD_EXPIRED');
        expect(callData).not.toHaveBeenCalled();
    });

    it('the literal trap shape under the shipped prefix (an `auth` segment inside the declared path) is refused the same way', async () => {
        const { answer, callData } = await step(AUTH_SEGMENT.path, AUTH_SEGMENT, '/api/v1');
        expect(answer?.status).toBe(403);
        expect((answer?.body as { error?: { code?: string } }).error?.code).toBe('PASSWORD_EXPIRED');
        expect(callData).not.toHaveBeenCalled();
    });
});
