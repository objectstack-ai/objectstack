// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A declared endpoint judges who is calling with the `auth` of the kernel the
 * request was placed on.
 *
 * On a host whose `kernel-resolver` places a request on a kernel of its own,
 * the declarative-endpoint step reads the caller's session and asks the
 * authentication-policy gate off that kernel's `auth`, the same service the
 * identity step judged the request with, so "who is calling" has one answer
 * per request and a policy the environment declares holds on its endpoints.
 *
 * Real boot, real socket: a LiteKernel host with the real Hono transport and
 * the real dispatcher plugin, a stub `kernel-resolver`, and an environment
 * kernel carrying its own `metadata`, `automation`, `objectql` and `auth`. The
 * host kernel carries an `auth` of its own, which a request placed on the
 * environment kernel must never be judged by.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
// Paid during collection, not inside a case's clock (`check:test-source-alias`).
import '@objectstack/metadata';
import { LiteKernel, Plugin, PluginContext } from '@objectstack/core';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import { ApiEndpointSchema, type ApiEndpoint } from '@objectstack/spec/api';
import type { ApiEndpointMatch, IHttpServer } from '@objectstack/spec/contracts';

import { createDispatcherPlugin } from './dispatcher-plugin.js';

const PATH = '/api/v1/apps/showcase/identity-probe';
const FLOW = 'identity_probe_flow';
const ENV_ID = 'env-1';
const MFA_REQUIRED = {
    code: 'MFA_REQUIRED',
    message: 'Multi-factor authentication is required. Please set up an authenticator app to continue.',
};

const ENDPOINT: ApiEndpoint = ApiEndpointSchema.parse({
    name: 'identity_probe',
    path: PATH,
    method: 'GET',
    type: 'flow',
    target: FLOW,
    authRequired: true,
});

const observed = { flowRuns: 0, hostSessionReads: 0 };

/** A session API that admits the user named in one header, with the posture `postures` gives it. */
function sessionAuth(header: string, gateActive: boolean, postures: Record<string, typeof MFA_REQUIRED | undefined>, onRead?: () => void) {
    return {
        isAuthGateActive: () => gateActive,
        api: {
            async getSession({ headers }: { headers: Headers }) {
                onRead?.();
                const uid = headers.get(header);
                if (!uid) return null;
                const authGate = postures[uid];
                return { user: { id: uid, ...(authGate ? { authGate } : {}) }, session: { userId: uid } };
            },
        },
    };
}

/** The environment kernel: its own endpoint declaration, flow engine, data engine and `auth`. */
function makeEnvironmentKernel() {
    const services: Record<string, unknown> = {
        metadata: {
            list: async () => [],
            matchEndpoint: async (q: { path: string; method: string }): Promise<ApiEndpointMatch | undefined> =>
                q.path.replace(/\/$/, '') === ENDPOINT.path && q.method.toUpperCase() === ENDPOINT.method
                    ? { endpoint: ENDPOINT, params: {} }
                    : undefined,
        },
        automation: {
            execute: async (flow: string) => {
                observed.flowRuns++;
                return { servedBy: ENV_ID, flow };
            },
        },
        objectql: {
            registry: { getObject: () => null, getRegisteredTypes: () => [] },
            // Each caller is a member of an organization, as who starts a flow by name is.
            find: async (object: string, query: any) => (object === 'sys_member' && query?.where?.user_id
                ? [{ id: 'm_1', user_id: query.where.user_id, organization_id: 'org_1', role: 'member' }]
                : []),
        },
        // The environment's own `auth`: its policy gate is active, and `u_held` is held by it.
        auth: sessionAuth('x-env-user', true, { u_held: MFA_REQUIRED, u_env: undefined }),
    };
    const get = (name: string) => services[name] ?? null;
    return { getServiceAsync: async (name: string) => get(name), getService: get, context: { getService: get } };
}

const ENVIRONMENT = makeEnvironmentKernel();

/** The host kernel's `auth`: a session API of its own, with no policy gate. */
function hostAuthPlugin(): Plugin {
    return {
        name: 'com.objectstack.test.host-auth',
        version: '1.0.0',
        init: async (ctx: PluginContext) => {
            ctx.registerService('auth', sessionAuth('x-host-user', false, { u_host: undefined }, () => { observed.hostSessionReads++; }));
        },
    };
}

function resolverPlugin(): Plugin {
    return {
        name: 'com.objectstack.test.kernel-resolver',
        version: '1.0.0',
        init: async (ctx: PluginContext) => {
            ctx.registerService('kernel-resolver', {
                resolveKernel: async (context: any) => {
                    const envId = (context?.request?.headers ?? {})['x-environment-id'];
                    if (envId !== ENV_ID) return undefined;
                    context.environmentId = ENV_ID;
                    return ENVIRONMENT;
                },
            });
        },
    };
}

let kernel: LiteKernel | undefined;
let baseUrl = '';

beforeAll(async () => {
    kernel = new LiteKernel();
    kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
    kernel.use(hostAuthPlugin());
    kernel.use(resolverPlugin());
    kernel.use(createDispatcherPlugin({ prefix: '/api/v1', securityHeaders: false, enforceProjectMembership: false }));
    await kernel.bootstrap();
    baseUrl = `http://127.0.0.1:${kernel.getService<IHttpServer>('http.server').getPort!()}`;
}, 60_000);

afterAll(async () => {
    if (!kernel) return;
    await Promise.race([kernel.shutdown(), new Promise<void>((resolve) => setTimeout(resolve, 10_000))]);
}, 60_000);

beforeEach(() => {
    observed.flowRuns = 0;
    observed.hostSessionReads = 0;
});

const call = (headers: Record<string, string>) => fetch(`${baseUrl}${PATH}`, { headers: { 'x-environment-id': ENV_ID, ...headers } });

describe('a declared endpoint judges who is calling with the request kernel\'s auth', () => {
    it('a session only another kernel\'s auth knows is no caller: authRequired answers 401 and nothing runs', async () => {
        const res = await call({ 'x-host-user': 'u_host' });

        expect(res.status, await res.clone().text()).toBe(401);
        expect(observed.flowRuns).toBe(0);
        expect(observed.hostSessionReads).toBe(0);
    }, 60_000);

    it('a session the request kernel\'s policy holds is refused with that policy\'s answer, and nothing runs', async () => {
        const res = await call({ 'x-env-user': 'u_held' });
        const body = await res.json() as { error?: { code?: string; message?: string } };

        expect(res.status).toBe(403);
        expect(body.error?.code).toBe(MFA_REQUIRED.code);
        expect(body.error?.message).toBe(MFA_REQUIRED.message);
        expect(observed.flowRuns).toBe(0);
    }, 60_000);

    it('control: a session the request kernel\'s auth admits, not held, is served', async () => {
        const res = await call({ 'x-env-user': 'u_env' });

        expect(res.status, await res.clone().text()).toBe(200);
        expect(observed.flowRuns).toBe(1);
        expect(observed.hostSessionReads).toBe(0);
    }, 60_000);
});
