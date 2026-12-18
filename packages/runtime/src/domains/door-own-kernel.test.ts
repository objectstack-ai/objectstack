// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A dispatcher door reads its service only from the request's own kernel.
 *
 * On a host whose `kernel-resolver` places a request on a kernel of its own,
 * every lookup a door makes through {@link DomainHandlerDeps} reads that kernel
 * alone, with or without an environment id: a slot the request kernel lacks is
 * the door's absent-service answer, never the host kernel's service. A posture
 * a door reads is the request kernel's. On a host with one kernel nothing
 * changes: its scoped lookup is the request's own.
 *
 * What this pins:
 *  1. per door family, each slot the family reads, through every kernel-reading
 *     member (`resolveService`, `resolveServiceOrLoud`, `classifyServiceOrLoud`,
 *     `getObjectQL`) on a two-kernel fixture: host has it, request kernel
 *     lacks it ⇒ not served; request kernel has it ⇒ the request kernel's;
 *  2. three doors driven through their real handlers: the host's member is
 *     never called and the door gives its absent-service answer;
 *  3. a posture is read off the request kernel even when the host has one;
 *  4. what stays: one-kernel and scoped-factory hosts, and the HTTP transport slot;
 *  5. identity is judged with one `auth` per request: the identity step, the
 *     authentication gate and the signing door read the same one, a request
 *     kernel that registers none is judged by the host kernel's, one that fails
 *     is an outage, and the call sites that cross kernels are exactly two;
 *  6. the net: every function member of the deps object, found rather than
 *     listed, is called on the fixture, and the host kernel is asked for no
 *     slot outside a short allow-list — so a member added later that reads the
 *     host fails here.
 */

import { describe, it, expect, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
// Paid during collection, not inside a case's clock: the dispatcher reaches
// `standalone-stack.ts`, whose dynamic `@objectstack/metadata` import would
// otherwise load inside the first case that gets that far (check:test-source-alias).
import '@objectstack/metadata';

import { ObjectKernel, ServiceLifecycle } from '@objectstack/core';
import { KNOWLEDGE_SOURCE_ADMISSION_SERVICE } from '@objectstack/metadata-core';
import { SHARE_LINK_SERVICE } from '@objectstack/spec/contracts';

import { HttpDispatcher } from '../http-dispatcher.js';
import type { HttpProtocolContext } from '../http-dispatcher.js';
import type { DomainHandlerDeps } from '../domain-handler-registry.js';
import { handleSecurityRequest } from './security.js';
import { handleNotificationRequest } from './notifications.js';
import { handleShareLinksRequest } from './share-links.js';
import { handleKeysRequest } from './keys.js';

const ENV_ID = 'env_request';

/** No graceful-shutdown handlers: one kernel per case would otherwise pile up process listeners. */
const bareKernel = (): ObjectKernel => new ObjectKernel({ gracefulShutdown: false, skipSystemValidation: true });

const depsOf = (d: HttpDispatcher): DomainHandlerDeps => (d as any).domainDeps;

/** The tag of a value {@link tagged} built, read off a slot's contract type without erasing it. */
const tagOf = (value: unknown): string | undefined => (value as { __tag?: string } | null | undefined)?.__tag;

/** A value tagged with the kernel that registered it; `registry` makes it pass `getObjectQL`'s shape check. */
const tagged = (tag: string) => ({ __tag: tag, registry: {} });

/** A `kernel-resolver`-shaped placement: a host kernel, and the request's own kernel. */
function twoKernels(hostServices: Record<string, unknown>, ownServices: Record<string, unknown> = {}) {
    const host = bareKernel();
    for (const [name, value] of Object.entries(hostServices)) host.registerService(name, value);
    const own = bareKernel();
    for (const [name, value] of Object.entries(ownServices)) own.registerService(name, value);
    const dispatcher = new HttpDispatcher(host as never);
    const context = {
        kernel: own,
        environmentId: ENV_ID,
        executionContext: { userId: 'u_1', isSystem: false, positions: ['admin'], permissions: [] },
    } as unknown as HttpProtocolContext;
    return { dispatcher, deps: depsOf(dispatcher), context, host, own };
}

/** Each door family, and the slots its lookups name. */
const FAMILIES: Array<{ family: string; slots: string[] }> = [
    { family: 'actions', slots: ['metadata', 'objectql'] },
    { family: 'automation', slots: ['protocol', 'objectql', 'metadata'] },
    { family: 'keys', slots: ['objectql', 'tenancy', 'auth'] },
    { family: 'activation-gate', slots: ['tenancy'] },
    { family: 'mcp-authoring', slots: ['protocol', 'automation', 'objectql'] },
    {
        family: 'mcp',
        slots: ['mcp', 'auth', 'metadata', 'protocol', 'security', 'objectql', 'record-context',
            'analytics', 'knowledge', 'i18n', 'file-attachments', 'external-datasource'],
    },
    { family: 'meta', slots: ['metadata'] },
    { family: 'notifications', slots: ['notification'] },
    { family: 'security', slots: ['security'] },
    { family: 'share-links', slots: [SHARE_LINK_SERVICE, 'objectql'] },
    { family: 'knowledge', slots: [KNOWLEDGE_SOURCE_ADMISSION_SERVICE] },
];

describe('a dispatcher door reads its service only from the request\'s own kernel', () => {
    for (const { family, slots } of FAMILIES) {
        for (const slot of slots) {
            it(`${family}: '${slot}' absent from the request kernel is not served by the host kernel's`, async () => {
                const { deps, context } = twoKernels({ [slot]: tagged('host') });

                expect(await deps.resolveService(context, slot, ENV_ID)).toBeUndefined();
                expect(await deps.resolveServiceOrLoud(context, slot, ENV_ID)).toBeUndefined();
                const classified = await deps.classifyServiceOrLoud!(context, slot, ENV_ID);
                expect(classified.outcome).not.toBe('resolved');
                if (slot === 'objectql') expect(await deps.getObjectQL(context, ENV_ID)).toBeNull();
            });

            it(`${family}: '${slot}' on the request kernel is the request kernel's`, async () => {
                const { deps, context } = twoKernels({ [slot]: tagged('host') }, { [slot]: tagged('own') });

                expect((await deps.resolveService(context, slot, ENV_ID))?.__tag).toBe('own');
                expect((await deps.resolveServiceOrLoud(context, slot, ENV_ID))?.__tag).toBe('own');
                const classified = await deps.classifyServiceOrLoud!(context, slot, ENV_ID);
                expect(classified.outcome === 'resolved' ? tagOf(classified.value) : classified.outcome).toBe('own');
                if (slot === 'objectql') expect(tagOf(await deps.getObjectQL(context, ENV_ID))).toBe('own');
            });
        }
    }

    it('a host-only scoped factory is not served to a request with a kernel of its own', async () => {
        const host = bareKernel();
        const factory = vi.fn((_ctx: unknown, scopeId?: string) => tagged(`host-scoped:${scopeId}`));
        host.registerServiceFactory('security', factory, ServiceLifecycle.SCOPED);
        const dispatcher = new HttpDispatcher(host as never);
        const context = { kernel: bareKernel(), environmentId: ENV_ID } as unknown as HttpProtocolContext;
        const deps = depsOf(dispatcher);

        expect(await deps.resolveService(context, 'security', ENV_ID)).toBeUndefined();
        expect(await deps.resolveServiceOrLoud(context, 'security', ENV_ID)).toBeUndefined();
        expect(factory).not.toHaveBeenCalled();
    });
});

describe('a door driven through its handler is never served by the host kernel\'s member', () => {
    it('security: answers 503 and the host kernel\'s member is never called', async () => {
        const hostMember = vi.fn(async () => []);
        const { deps, context } = twoKernels({ security: { listAudienceBindingSuggestions: hostMember } });

        const result = await handleSecurityRequest(deps, '/suggested-bindings', 'GET', undefined, {}, context);

        expect(result.response?.status).toBe(503);
        expect(hostMember).not.toHaveBeenCalled();
    });

    it('notifications: answers 501 NOT_IMPLEMENTED and the host kernel\'s service is never called', async () => {
        const listInbox = vi.fn(async () => ({ items: [], total: 0 }));
        const { deps, context } = twoKernels({ notification: { send: vi.fn(), sendBatch: vi.fn(), listInbox } });

        const result = await handleNotificationRequest(deps, '/inbox', 'GET', undefined, {}, context);

        expect(result.response?.status).toBe(501);
        expect(result.response?.body?.error?.code).toBe('NOT_IMPLEMENTED');
        expect(listInbox).not.toHaveBeenCalled();
    });

    it('share-links: answers 501 NOT_IMPLEMENTED and the host kernel\'s service is never called', async () => {
        const listLinks = vi.fn(async () => []);
        const { deps, context } = twoKernels({
            [SHARE_LINK_SERVICE]: { createLink: vi.fn(), listLinks, revokeLink: vi.fn(), resolveToken: vi.fn() },
        });

        const result = await handleShareLinksRequest(deps, '/', 'GET', undefined, { object: 'crm_lead', recordId: 'r_1' }, context);

        expect(result.response?.status).toBe(501);
        expect(result.response?.body?.error?.code).toBe('NOT_IMPLEMENTED');
        expect(listLinks).not.toHaveBeenCalled();
    });
});

describe('a posture a door reads is the request kernel\'s', () => {
    it('a posture slot both kernels register is read off the request kernel', async () => {
        const { deps, context } = twoKernels({ tenancy: tagged('host') }, { tenancy: tagged('own') });

        expect((await deps.resolveServiceOrLoud(context, 'tenancy', ENV_ID))?.__tag).toBe('own');
    });

    it('a host scoped factory for a posture slot does not answer before the request kernel', async () => {
        const host = bareKernel();
        host.registerServiceFactory('tenancy', () => tagged('host-scoped'), ServiceLifecycle.SCOPED);
        const own = bareKernel();
        own.registerService('tenancy', tagged('own'));
        const dispatcher = new HttpDispatcher(host as never);
        const context = { kernel: own, environmentId: ENV_ID } as unknown as HttpProtocolContext;

        expect((await depsOf(dispatcher).resolveServiceOrLoud(context, 'tenancy', ENV_ID))?.__tag).toBe('own');
    });
});

describe('what reads as before', () => {
    it('a host with one kernel: its own services answer, with or without an environment id', async () => {
        const host = bareKernel();
        host.registerService('security', tagged('host'));
        const dispatcher = new HttpDispatcher(host as never);
        const deps = depsOf(dispatcher);

        expect(tagOf(await deps.resolveService({} as HttpProtocolContext, 'security', ENV_ID))).toBe('host');
        expect((await deps.resolveServiceOrLoud({ kernel: host } as unknown as HttpProtocolContext, 'security', ENV_ID))?.__tag).toBe('host');
    });

    it('a host with one kernel: its scoped factory answers for the scope, and a miss in scope stays told apart', async () => {
        const host = bareKernel();
        host.registerServiceFactory('knowledge', (_ctx: unknown, scopeId?: string) =>
            scopeId === ENV_ID ? tagged(`scoped:${scopeId}`) : undefined, ServiceLifecycle.SCOPED);
        const dispatcher = new HttpDispatcher(host as never);
        const deps = depsOf(dispatcher);
        const context = { environmentId: ENV_ID } as unknown as HttpProtocolContext;

        expect((await deps.resolveService(context, 'knowledge', ENV_ID))?.__tag).toBe(`scoped:${ENV_ID}`);
        expect((await deps.classifyServiceOrLoud!(context, 'knowledge', 'env_other')).outcome).toBe('no-instance-in-scope');
    });

    it('the HTTP transport slot is the host\'s: a tenant kernel owns no socket', async () => {
        const { deps, context } = twoKernels({ 'http.server': tagged('host') });

        expect(tagOf(await deps.resolveService(context, 'http.server', ENV_ID))).toBe('host');
    });
});

/**
 * The host kernel reads a deps member may make for a request placed on a
 * kernel of its own, and nothing else: the identity `auth`, and the host's
 * single-environment default, which is dispatcher-lifetime state the host
 * registers (never a request's service). The transport slot is read through
 * `resolveService` and is the net's positive control.
 */
const HOST_READS_ALLOWED: Record<string, readonly string[]> = {
    resolveIdentityAuth: ['auth'],
    getDefaultEnvironmentId: ['default-project'],
};

/** A host kernel that records every slot name it is asked for, through every accessor. */
function recordingHost(services: Record<string, unknown>) {
    const asked: string[] = [];
    const read = (name: string) => {
        asked.push(name);
        if (name in services) return services[name];
        throw Object.assign(new Error(`Service '${name}' not found`), { code: 'SERVICE_NOT_FOUND' });
    };
    const kernel = {
        getState: () => 'running',
        getService: (name: string) => read(name),
        getServiceAsync: async (name: string) => read(name),
        context: { getService: (name: string) => read(name) },
    };
    return { kernel, asked };
}

const MFA_REQUIRED = { code: 'MFA_REQUIRED', message: 'Multi-factor authentication is required.' };

/** An `auth` whose session API admits the user named in `x-user`; `held` users carry the policy's answer. */
function sessionAuth(gateActive: boolean, held: string[] = []) {
    const getSession = vi.fn(async ({ headers }: { headers: Headers }) => {
        const id = headers.get('x-user');
        if (!id) return null;
        return { user: { id, ...(held.includes(id) ? { authGate: MFA_REQUIRED } : {}) }, session: { userId: id } };
    });
    return {
        getSession,
        service: {
            isAuthGateActive: () => gateActive,
            api: { getSession },
            resolveApiKeyLifecyclePolicy: vi.fn(async () => ({ defaultExpiryDays: 90, maxExpiryDays: 365, inactivityDays: 0 })),
        },
    };
}

/**
 * A `kernel-resolver` host whose host kernel records what it is asked for, and
 * a request the resolver places on a kernel of its own (`ownServices`).
 */
function placedRequest(hostServices: Record<string, unknown>, ownServices: Record<string, unknown> = {}, user = 'u_1') {
    const { kernel: host, asked } = recordingHost(hostServices);
    const own = bareKernel();
    for (const [name, value] of Object.entries(ownServices)) own.registerService(name, value);
    const kernelResolver = {
        resolveKernel: async (context: HttpProtocolContext) => {
            context.environmentId = ENV_ID;
            return own;
        },
    };
    const dispatcher = new HttpDispatcher(host as never, undefined, { kernelResolver } as never);
    // What the dispatcher reads off its host at construction is its own; a request's reads start here.
    asked.length = 0;
    const context = { request: { method: 'GET', headers: { 'x-user': user } } } as unknown as HttpProtocolContext;
    return { dispatcher, context, asked, own };
}

const outage = { code: 'SERVICE_UNAVAILABLE', status: 503 };

/**
 * The one reach that crosses kernels, beside the transport slot: the `auth`
 * a request's identity is judged with. A request kernel that registers no
 * `auth` is judged by the host kernel's; every other identity read (the
 * posture, settings, the data engine) is the request kernel's alone; and a
 * request kernel `auth` that is registered and fails is an outage, never
 * answered by the host. The same `auth` answers the identity step, the
 * authentication gate and the signing door, so a key is signed under the
 * policy it is admitted under.
 */
describe('identity is judged with one auth per request', () => {
    it('identity step: a request kernel with no auth is judged by the host kernel\'s, and nothing else is read off the host', async () => {
        const hostAuth = sessionAuth(false);
        const { dispatcher, context, asked } = placedRequest({
            auth: hostAuth.service, tenancy: tagged('host'), settings: tagged('host'), objectql: tagged('host'),
        });

        await dispatcher.resolveRequestScope(context, '/data/crm_lead');

        expect(hostAuth.getSession).toHaveBeenCalled();
        expect(context.executionContext?.userId).toBe('u_1');
        expect([...new Set(asked)]).toEqual(['auth']);
    });

    it('identity step: a request kernel auth answers, and the host kernel\'s is never read', async () => {
        const hostAuth = sessionAuth(false);
        const ownAuth = sessionAuth(false);
        const { dispatcher, context, asked } = placedRequest({ auth: hostAuth.service }, { auth: ownAuth.service });

        await dispatcher.resolveRequestScope(context, '/data/crm_lead');

        expect(ownAuth.getSession).toHaveBeenCalled();
        expect(hostAuth.getSession).not.toHaveBeenCalled();
        expect(asked).not.toContain('auth');
    });

    it('identity step: a request kernel auth that is registered and fails is an outage, never answered by the host', async () => {
        const hostAuth = sessionAuth(false);
        const { dispatcher, context, own } = placedRequest({ auth: hostAuth.service });
        own.registerServiceFactory('auth', () => { throw new Error('auth store unreachable'); });

        await expect(dispatcher.resolveRequestScope(context, '/data/crm_lead')).rejects.toMatchObject(outage);
        expect(hostAuth.getSession).not.toHaveBeenCalled();
    });

    it('authentication gate: a request kernel with no auth is gated by the host kernel\'s policy', async () => {
        const hostAuth = sessionAuth(true, ['u_held']);
        const { dispatcher, context } = placedRequest({ auth: hostAuth.service }, {}, 'u_held');
        await dispatcher.resolveRequestScope(context, '/data/crm_lead');
        context.admission = undefined;

        const gated = await (dispatcher as any).enforceAuthGate(context, '/data/crm_lead', 'GET');

        expect(gated?.status).toBe(403);
        expect(gated?.body?.error?.code).toBe(MFA_REQUIRED.code);
    });

    it('authentication gate: a request kernel auth decides, and the host kernel\'s policy is never asked', async () => {
        const hostAuth = sessionAuth(true, ['u_held']);
        const ownAuth = sessionAuth(false);
        const { dispatcher, context } = placedRequest({ auth: hostAuth.service }, { auth: ownAuth.service }, 'u_held');
        await dispatcher.resolveRequestScope(context, '/data/crm_lead');
        context.admission = undefined;

        expect(await (dispatcher as any).enforceAuthGate(context, '/data/crm_lead', 'GET')).toBeNull();
        expect(hostAuth.getSession).not.toHaveBeenCalled();
    });

    it('authentication gate: a request kernel auth that is registered and fails is an outage', async () => {
        const hostAuth = sessionAuth(true, ['u_held']);
        const { dispatcher, context, own } = placedRequest({ auth: hostAuth.service }, {}, 'u_held');
        own.registerServiceFactory('auth', () => { throw new Error('auth store unreachable'); });
        context.kernel = own;
        context.environmentId = ENV_ID;

        await expect((dispatcher as any).enforceAuthGate(context, '/data/crm_lead', 'GET')).rejects.toMatchObject(outage);
        expect(hostAuth.getSession).not.toHaveBeenCalled();
    });

    describe('signing door: a key is signed under the policy it is admitted under', () => {
        function signingFixture() {
            const hostAuth = sessionAuth(false);
            const insert = vi.fn(async () => ({ id: 'key_1' }));
            const { deps, context } = twoKernels(
                { auth: hostAuth.service, tenancy: tagged('host') },
                { objectql: { registry: {}, insert, find: vi.fn(async () => []) } },
            );
            (context as { admission?: unknown }).admission = { credential: 'session' };
            // The caller's own session, which the door asks again once the row is written.
            (context as { request?: unknown }).request = { headers: { 'x-user': 'u_1' } };
            return { deps, context, insert, hostAuth };
        }

        it('a request kernel with no auth: a life beyond the admitting policy\'s ceiling is refused, nothing is minted', async () => {
            const { deps, context, insert } = signingFixture();
            const tenYears = new Date(Date.now() + 3650 * 86_400_000).toISOString();

            const result = await handleKeysRequest(deps, 'POST', { name: 'ci', expires_at: tenYears }, context);

            expect(result.response?.status).toBe(400);
            expect(result.response?.body?.error?.code).toBe('API_KEY_EXPIRY_TOO_LONG');
            expect(insert).not.toHaveBeenCalled();
        });

        it('a request kernel with no auth: a key that names no life is signed with the admitting policy\'s default life', async () => {
            const { deps, context, insert } = signingFixture();
            const before = Date.now();

            const result = await handleKeysRequest(deps, 'POST', { name: 'ci' }, context);

            expect(result.response?.status).toBe(201);
            const expiresAt = Date.parse(String(result.response?.body?.data?.expires_at));
            expect(expiresAt).toBeGreaterThanOrEqual(before + 90 * 86_400_000);
            expect(expiresAt).toBeLessThanOrEqual(Date.now() + 90 * 86_400_000);
            expect(insert).toHaveBeenCalledTimes(1);
        });

        it('a request kernel auth that is registered and fails is an outage, and nothing is minted', async () => {
            const { deps, context, insert } = signingFixture();
            (context as unknown as { kernel: ObjectKernel }).kernel.registerServiceFactory('auth', () => { throw new Error('auth store unreachable'); });

            await expect(handleKeysRequest(deps, 'POST', { name: 'ci' }, context)).rejects.toMatchObject(outage);
            expect(insert).not.toHaveBeenCalled();
        });
    });

    it('a request kernel auth registered with no instance in the request\'s scope reads as a miss: the host kernel\'s answers', async () => {
        const hostAuth = sessionAuth(false);
        const { dispatcher, context, own } = placedRequest({ auth: hostAuth.service });
        own.registerServiceFactory('auth', () => undefined, ServiceLifecycle.SCOPED);

        await dispatcher.resolveRequestScope(context, '/data/crm_lead');

        expect(hostAuth.getSession).toHaveBeenCalled();
        expect(context.executionContext?.userId).toBe('u_1');
    });

    it('environment membership: a session no credential admitted is read with the identity auth', async () => {
        const { dispatcher, context } = placedRequest({ auth: sessionAuth(false).service });
        const identity = vi.spyOn(dispatcher, 'resolveIdentityAuth');
        Object.assign(context, { environmentId: ENV_ID, kernel: bareKernel(), request: { method: 'GET', headers: {} } });

        expect(await (dispatcher as any).judgeEnvironmentMembership(context)).toBeNull();
        expect(identity).toHaveBeenCalledWith(context);
    });

    it('the call sites that cross kernels are exactly the identity auth and the transport slot', () => {
        const root = fileURLToPath(new URL('..', import.meta.url));
        const sites: string[] = [];
        const walk = (dir: string): void => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const path = join(dir, entry.name);
                if (entry.isDirectory()) { walk(path); continue; }
                if (!entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
                for (const line of readFileSync(path, 'utf8').split('\n')) {
                    const code = line.trim();
                    if (code.startsWith('*') || code.startsWith('/*') || code.startsWith('//')) continue;
                    if (!code.includes(`'host-fallback'`)) continue;
                    if (/^type ServiceReach\b/.test(code) || /reach === 'host-fallback'/.test(code)) continue;
                    sites.push(`${relative(root, path)}: ${code}`);
                }
            }
        };
        walk(root);

        expect(sites).toEqual([
            "http-dispatcher.ts: name === HOST_TRANSPORT_SLOT ? 'host-fallback' : 'own-kernel'),",
            "http-dispatcher.ts: return this.resolveService(kernel, 'auth', context.environmentId, 'host-fallback');",
        ]);
    });
});

/**
 * A host with one kernel, and a request no resolver placed, read the identity
 * `auth` exactly as before: a lookup that faults answers no service, so the
 * request resolves with no caller and is not an outage. The signing door,
 * which answered a failing lookup as the outage on every host, still does.
 */
describe('identity on a host with one kernel reads as before', () => {
    function oneKernel(register: (host: ObjectKernel) => void, resolver?: { resolveKernel: () => Promise<undefined> }) {
        const host = bareKernel();
        register(host);
        const dispatcher = new HttpDispatcher(host as never, undefined, (resolver ? { kernelResolver: resolver } : {}) as never);
        const context = { request: { method: 'GET', headers: { 'x-user': 'u_1' } } } as unknown as HttpProtocolContext;
        return { dispatcher, context };
    }
    const throwingAuth = (host: ObjectKernel) => host.registerServiceFactory('auth', () => { throw new Error('auth store unreachable'); });
    const scopedAuth = (host: ObjectKernel) => host.registerServiceFactory('auth', () => sessionAuth(true, ['u_1']).service, ServiceLifecycle.SCOPED);

    for (const [shape, register, resolver] of [
        ['an auth factory that throws', throwingAuth, undefined],
        ['a scoped auth reached by a request with no environment', scopedAuth, undefined],
        ['an auth factory that throws, on a resolver host that placed nothing', throwingAuth, { resolveKernel: async () => undefined }],
    ] as const) {
        it(`${shape}: the request resolves with no caller, and the authentication gate does not refuse it`, async () => {
            const { dispatcher, context } = oneKernel(register, resolver);

            await dispatcher.resolveRequestScope(context, '/data/crm_lead');

            expect(context.executionContext?.userId).toBeUndefined();
            expect(await (dispatcher as any).enforceAuthGate(context, '/data/crm_lead', 'GET')).toBeNull();
        });
    }

    it('signing door: an auth factory that throws is the outage, as before', async () => {
        const insert = vi.fn(async () => ({ id: 'key_1' }));
        const { dispatcher } = oneKernel((host) => {
            throwingAuth(host);
            host.registerService('objectql', { registry: {}, insert, find: vi.fn(async () => []) });
        });
        const context = {
            admission: { credential: 'session' },
            executionContext: { userId: 'u_1', isSystem: false, positions: [], permissions: [] },
        } as unknown as HttpProtocolContext;

        await expect(handleKeysRequest(depsOf(dispatcher), 'POST', { name: 'ci' }, context)).rejects.toMatchObject(outage);
        expect(insert).not.toHaveBeenCalled();
    });
});

/**
 * The net, found rather than listed: every function member of the deps object
 * a door is handed. Each is called on the two-kernel fixture with the probe
 * slot (in the arguments a lookup takes), and the host kernel records every
 * name it is asked for. A member that asks the host kernel for any slot outside
 * its short allow-list ({@link HOST_READS_ALLOWED}) for a
 * request placed on its own kernel — today's or one added later — fails here.
 * The transport slot is the declared exception and is the positive control:
 * the recorder sees it, so the net is capable of failing.
 */
describe('the net: no member of the deps object reads a slot off the host kernel', () => {

    it('every kernel-reading member reads the request kernel alone', async () => {
        const PROBE = 'probe_slot';
        const { kernel: host, asked } = recordingHost({ [PROBE]: tagged('host'), objectql: tagged('host'), 'http.server': tagged('host') });
        const dispatcher = new HttpDispatcher(host as never);
        const deps = depsOf(dispatcher) as unknown as Record<string, unknown>;
        const context = { kernel: bareKernel(), environmentId: ENV_ID } as unknown as HttpProtocolContext;
        asked.length = 0;

        const members = Object.entries(deps).filter(([, value]) => typeof value === 'function');
        expect(members.map(([name]) => name)).toEqual(expect.arrayContaining([
            'resolveService', 'resolveServiceOrLoud', 'classifyServiceOrLoud', 'getService', 'getObjectQL', 'getRequestKernelService',
            'resolveIdentityAuth',
        ]));
        for (const [name, member] of members) {
            asked.length = 0;
            const answers: unknown[] = [];
            for (const args of [[context, PROBE, ENV_ID], [context, PROBE], [context, ENV_ID]]) {
                try {
                    answers.push(await (member as (...a: unknown[]) => unknown)(...args));
                } catch {
                    // A member that refuses these arguments reads nothing.
                }
            }
            const allowed = HOST_READS_ALLOWED[name] ?? [];
            expect(asked.filter((n) => !allowed.includes(n)), `deps.${name} asked the host kernel for a slot outside its allow-list`).toEqual([]);
            expect(answers.some((a) => tagOf(a) === 'host'), `deps.${name} answered the host kernel's service`).toBe(false);
        }

        // Positive control: the declared exception is seen by the recorder.
        await (deps.resolveService as DomainHandlerDeps['resolveService'])(context, 'http.server', ENV_ID);
        expect(asked).toContain('http.server');
    });
});
