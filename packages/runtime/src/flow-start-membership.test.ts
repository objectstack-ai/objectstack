// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [Maintainer ruling, 2026-12-23] Who starts a flow by name is a member of an
 * organization: rule 0 of `flow-start-admission.ts`, at every door that starts
 * a flow by name for a person.
 *
 * Each door is driven with a scripted automation service holding three names (a
 * live flow, a disabled one, and one two packages hold) and none other, so the
 * pins are facts about the door: one refusal for every name, the service never
 * asked about the name, and nothing executed. The wire half, with each person's
 * own session, is the dogfood `flow-start-membership.dogfood.test.ts`; the
 * tool-record door's row is `tool-record-door.test.ts`, on its own harness.
 */

import { describe, it, expect, vi } from 'vitest';
import { ApiEndpointSchema, type ApiEndpoint } from '@objectstack/spec/api';
import type { ExecutionContext } from '@objectstack/spec/kernel';

// Paid at collection, not inside a case's clock (check:test-source-alias).
import '@objectstack/metadata';
import { dispatchAction } from './action-dispatch.js';
import { runAppEndpointStep, type AppEndpointExecutionInput } from './api-endpoint-step.js';
import { buildEndpointExecutionContext, executeEndpointTarget } from './endpoint-executor.js';
import { createEndpointRateLimiterRegistry } from './endpoint-policy.js';
import { flowStartRefusal, servesSignedInCallerAsGuest } from './flow-start-admission.js';
import { HttpDispatcher } from './http-dispatcher.js';

const LIVE = 'fsm_live';
const NAMES = { live: LIVE, unknown: 'fsm_unknown', disabled: 'fsm_disabled', 'held by two packages': 'fsm_shared' } as const;

const person = (memberOf: string[] | undefined, extra: Record<string, unknown> = {}) =>
    ({ userId: 'u1', positions: [], permissions: [], systemPermissions: [], ...(memberOf ? { accessible_org_ids: memberOf } : {}), ...extra }) as unknown as ExecutionContext;
const OUTSIDE = person([]);
const GUEST = { principalKind: 'guest', positions: ['guest'], isSystem: false } as unknown as ExecutionContext;
/** Who starts a flow as before: rule 0 bounds none of them. */
const ADMITTED: Array<[string, ExecutionContext]> = [
    ['a member', person(['org_a'], { tenantId: 'org_a' })],
    ['a member with no organization active', person(['org_a'])],
    ['a member of another organization only', person(['org_b'], { tenantId: 'org_b' })],
    ['a platform administrator who is a member of none', person([], { posture: 'PLATFORM_ADMIN' })],
    ['the system principal', { isSystem: true } as unknown as ExecutionContext],
    ['a context that carries no membership set', person(undefined)],
];

function scripted() {
    const execute = vi.fn(async (_name: string, _context: any) => ({ success: true, output: { done: true } }));
    const getFlow = vi.fn(async (name: string) => {
        if (name === NAMES['held by two packages']) {
            throw Object.assign(new Error('held by more than one package'), { code: 'RESOURCE_CONFLICT', status: 409 });
        }
        return name === LIVE || name === NAMES.disabled ? { name, type: 'api', status: name === LIVE ? 'active' : 'draft' } : null;
    });
    const service = { execute, getFlow };
    const actions = Object.values(NAMES).map((target) => ({ name: `run_${target}`, label: 'Run', objectName: 'fsm_item', type: 'flow', target }));
    const object = { name: 'fsm_item', label: 'Item', fields: {}, actions };
    const ql: any = {
        registry: { getObject: () => object, getItem: () => undefined, getPackage: () => undefined, getNamespaceAddressOwners: () => ['com.fsm'] },
        getSchema: () => object, find: vi.fn(async () => []), executeAction: vi.fn(), listRegisteredActions: () => [],
    };
    const metadata: any = {
        load: async () => null, loadDiagnosed: async () => ({ data: null, degraded: false, errors: [] }), loadMany: async () => [],
        listObjects: async () => [object], getObject: async () => object,
    };
    const services: Record<string, unknown> = { automation: service, objectql: ql, data: ql, metadata };
    const resolve = (name: string) => services[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    return { kernel, service, execute, getFlow };
}

const endpointFor = (target: string, authRequired: boolean): ApiEndpoint => ApiEndpointSchema.parse({
    name: 'fsm_start', path: '/api/v1/apps/fsm/start', method: 'POST', type: 'flow', target, authRequired,
    ...(authRequired ? {} : { rateLimit: { enabled: true, windowMs: 60_000, maxRequests: 2 } }),
});

type Answer = { status: number | undefined; code: unknown; message: unknown };
const read = (status: number | undefined, body: any): Answer => ({ status, code: body?.error?.code, message: body?.error?.message });

/** Every door that starts a flow by name, asked for `flow` as `ec`. */
const DOORS: Record<string, (h: ReturnType<typeof scripted>, flow: string, ec: ExecutionContext) => Promise<Answer>> = {
    'the trigger route': (h, flow, ec) => trigger(h, `/${flow}/trigger`, ec),
    'the legacy trigger route': (h, flow, ec) => trigger(h, `/trigger/${flow}`, ec),
    'the trigger route by namespace': (h, flow, ec) => trigger(h, `/fsm/${flow}/trigger`, ec),
    'the action door': async (h, flow, ec) => {
        const answer: any = await dispatchAction(h.kernel, {
            executionContext: ec as any, environmentId: 'platform', objectName: 'fsm_item', actionName: `run_${flow}`, params: {},
        } as never);
        return read(answer.status, answer.body);
    },
    'a declared endpoint that needs a sign-in': async (h, flow, ec) => {
        const answer = await executeEndpointTarget(buildEndpointExecutionContext({
            request: { method: 'POST', path: '/api/v1/apps/fsm/start', query: {}, headers: {}, body: {} },
            match: { endpoint: endpointFor(flow, true), params: {} }, executionContext: ec,
        }), { callData: vi.fn(), automationService: h.service });
        return read(answer.status, answer.body);
    },
};
async function trigger(h: ReturnType<typeof scripted>, path: string, ec: ExecutionContext): Promise<Answer> {
    const res: any = await new HttpDispatcher(h.kernel).handleAutomation(path, 'POST', {}, { request: {}, executionContext: ec } as any);
    return read(res.response?.status, res.response?.body);
}

describe('a person who is a member of no organization starts no flow by name', () => {
    it('one refusal at every door, for every name, before the name is looked up', async () => {
        const seen = new Set<string>();
        for (const [door, ask] of Object.entries(DOORS)) {
            for (const [kind, flow] of Object.entries(NAMES)) {
                const h = scripted();
                const answer = await ask(h, flow, OUTSIDE);
                expect({ status: answer.status, code: answer.code }, `${door}, a flow ${kind}`).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
                expect(h.getFlow, `${door}, a flow ${kind}`).not.toHaveBeenCalled();
                expect(h.execute, `${door}, a flow ${kind}`).not.toHaveBeenCalled();
                seen.add(String(answer.message));
            }
        }
        expect([...seen]).toHaveLength(1);
    });

    it('CONTROL: an unknown name is still a 404 to a member at the trigger routes and the endpoint, and no run', async () => {
        for (const door of ['the trigger route', 'the legacy trigger route', 'a declared endpoint that needs a sign-in']) {
            const h = scripted();
            expect((await DOORS[door](h, NAMES.unknown, ADMITTED[0][1])).status, door).toBe(404);
            expect(h.execute, door).not.toHaveBeenCalled();
        }
    });

    it.each(ADMITTED)('CONTROL: %s starts it at every door, as before', async (_who, ec) => {
        for (const door of ['the trigger route', 'the legacy trigger route', 'the action door', 'a declared endpoint that needs a sign-in']) {
            const h = scripted();
            const answer = await DOORS[door](h, LIVE, ec);
            expect(answer.status, `${door}: ${answer.message}`).toBe(200);
            expect(h.execute, door).toHaveBeenCalledTimes(1);
        }
    });

    it('the one check refuses it too, before it reads the definition', async () => {
        const h = scripted();
        const refusal = await flowStartRefusal(h.service, LIVE, OUTSIDE as never, { door: 'trigger', starts: () => ({}) } as never);
        expect(refusal).toMatchObject({ code: 'PERMISSION_DENIED', status: 403 });
        expect(h.getFlow).not.toHaveBeenCalled();
    });
});

describe('a declared endpoint that needs no sign-in serves such a person as the guest', () => {
    const limiter = () => createEndpointRateLimiterRegistry({ resolveCache: async () => undefined });
    const execution = (h: ReturnType<typeof scripted>, ec: ExecutionContext): AppEndpointExecutionInput => ({
        request: { method: 'POST', path: '/api/v1/apps/fsm/start', query: {}, headers: {}, body: { params: { colour: 'blue' } } },
        deps: { callData: vi.fn(), automationService: h.service } as never,
        executionContext: ec,
    });
    /** One request at the endpoint; `limiters` is shared by the requests of one test. */
    const post = async (
        h: ReturnType<typeof scripted>, ec: ExecutionContext,
        opts: { target?: string; authRequired?: boolean; asGuest?: 'resolves' | 'does not resolve' | 'omitted'; limiters?: ReturnType<typeof limiter> } = {},
    ) => {
        const { target = LIVE, authRequired = false, asGuest = 'resolves', limiters = limiter() } = opts;
        const principal = vi.fn(async () => (ec as any).userId as string | undefined);
        const membership = vi.fn(async () => ({ response: { status: 403, body: { success: false, error: { code: 'NOT_A_MEMBER' } } } }) as never);
        const answer = await runAppEndpointStep({
            method: 'POST', path: '/api/v1/apps/fsm/start', prefix: '/api/v1',
            metadataService: { matchEndpoint: async () => ({ endpoint: endpointFor(target, authRequired), params: {} }) } as never,
            policy: { headers: {}, remoteAddress: '10.0.0.7', limiters, resolvePrincipalId: principal } as never,
            membership: ec === OUTSIDE && !authRequired && asGuest === 'resolves' ? membership : undefined,
            execution: execution(h, ec),
            ...(asGuest === 'omitted' ? {} : {
                asGuest: async () => asGuest === 'resolves'
                    ? { policy: { headers: {}, remoteAddress: '10.0.0.7', limiters } as never, execution: execution(h, GUEST) }
                    : undefined,
            }),
        });
        return { answer, principal, membership, body: answer?.body as any };
    };

    it('the run is the guest\'s: nothing of the person is on it, and nothing about the person is asked', async () => {
        const h = scripted();
        const { answer, principal, membership } = await post(h, OUTSIDE);
        expect(answer?.status, JSON.stringify(answer?.body)).toBe(200);
        const guestRun = scripted();
        expect((await post(guestRun, GUEST)).answer?.status).toBe(200);
        // The very context a signed-out caller's run is handed.
        expect(h.execute.mock.calls[0][1]).toEqual(guestRun.execute.mock.calls[0][1]);
        expect(JSON.stringify(h.execute.mock.calls[0][1])).not.toContain('u1');
        expect(principal).not.toHaveBeenCalled();
        expect(membership).not.toHaveBeenCalled();
    });

    it('the rate limit is the address\'s, shared with the signed-out callers behind it', async () => {
        const h = scripted();
        const limiters = limiter();
        expect((await post(h, OUTSIDE, { limiters })).answer?.status).toBe(200);
        expect((await post(h, GUEST, { limiters })).answer?.status).toBe(200);
        expect((await post(h, OUTSIDE, { limiters })).answer?.status).toBe(429);
        expect(h.execute).toHaveBeenCalledTimes(2);
    });

    it.each(['omitted', 'does not resolve'] as const)('a guest that is %s leaves the caller as they are, and the start is refused', async (asGuest) => {
        const h = scripted();
        const { answer, body } = await post(h, OUTSIDE, { asGuest });
        expect([answer?.status, body?.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('an endpoint that needs a sign-in refuses them, and never asks for the guest', async () => {
        const h = scripted();
        const { answer, body } = await post(h, OUTSIDE, { authRequired: true });
        expect([answer?.status, body?.error?.code]).toEqual([403, 'PERMISSION_DENIED']);
        expect(h.execute).not.toHaveBeenCalled();
    });

    it('a member of any organization is themselves there', async () => {
        const h = scripted();
        expect((await post(h, ADMITTED[2][1])).answer?.status).toBe(200);
        expect(h.execute.mock.calls[0][1]).toMatchObject({ userId: 'u1' });
    });

    it('whom it serves so: a person outside every organization, at a flow endpoint that needs no sign-in, and nobody else', () => {
        const open = { type: 'flow', authRequired: false };
        expect(servesSignedInCallerAsGuest(open, OUTSIDE)).toBe(true);
        expect(servesSignedInCallerAsGuest({ type: 'flow', authRequired: true }, OUTSIDE)).toBe(false);
        expect(servesSignedInCallerAsGuest({ type: 'flow' }, OUTSIDE)).toBe(false);
        expect(servesSignedInCallerAsGuest({ type: 'object_operation', authRequired: false }, OUTSIDE)).toBe(false);
        // An AI service account is no person: it is refused, never served as a guest.
        expect(servesSignedInCallerAsGuest(open, person([], { principalKind: 'agent' }))).toBe(false);
        for (const [who, ec] of [...ADMITTED, ['a guest', GUEST] as const]) expect(servesSignedInCallerAsGuest(open, ec), who).toBe(false);
    });
});
