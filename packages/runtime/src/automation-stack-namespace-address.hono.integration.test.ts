// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0150 D5, ADR-0130 D4, #44415] A flow a `packages[]` stack holds itself is
 * reached at the namespace the stack declares, as a flow of an ordinary package
 * is reached at its package's: over a real Hono socket, reading a real registry
 * that the real `manifest` service filled.
 *
 * The stack's own id has no package record, so its namespace is in no namespace
 * table: the address answered `404`, or `409` where a package of the stack
 * shares the namespace. The bare address is unchanged: it answers while one
 * package holds the name, and is refused `409` naming both once two do.
 *
 * A name a PACKAGE of the namespace holds stays that package's there: the
 * stack's own item is reached only where none of them holds it.
 *
 * The automation engine and the `trigger-api` service are doubles that read
 * their holders off that registry; the real ones run in
 * `packages/qa/dogfood/test/stack-flow-namespace-address-44415.dogfood.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { LiteKernel, ObjectKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQLPlugin, type ObjectQL } from '@objectstack/objectql';
import { HonoServerPlugin } from '@objectstack/plugin-hono-server';
import type { IHttpServer } from '@objectstack/spec/contracts';
import '@objectstack/metadata';

import { createDispatcherPlugin } from './dispatcher-plugin.js';
import { HttpDispatcher } from './http-dispatcher.js';
import { dispatchToolRecord } from './tool-record-door.js';

const SUITE = 'com.acme.suite';
const BODY = 'com.acme.suite.core';
const OTHER = 'com.acme.other';
const NAME = 'welcome';
const BOOT_LIMIT = 60_000;

const flow = (label: string, name = NAME) => ({
    name, label, type: 'autolaunched', status: 'active',
    nodes: [{ id: 'start', type: 'start', label: 'Start' }], edges: [],
});
const manifestOf = (id: string, namespace: string | undefined, extra: Record<string, unknown> = {}) => ({
    id, name: id.split('.').pop(), version: '1.0.0', type: 'app', ...(namespace ? { namespace } : {}), ...extra,
});
const other = (namespace = 'other', extra: Record<string, unknown> = {}) =>
    ({ packages: [{ manifest: manifestOf(OTHER, namespace, { flows: [flow('other flow')], ...extra }) }] });
const connector = (tag: string) => ({ name: 'crm_api', label: `${tag} API`, type: 'api', description: `${tag} API`, enabled: false });
/** A tool record of the other package, bound to that package's flow. */
const TOOL = { name: 'send_welcome', label: 'Send welcome', description: 'Sends it', parameters: {}, binding: { type: 'flow', name: NAME }, _packageId: OTHER };

/** A stack holding a flow of its own beside its one package. */
const suite = (opts: { namespace?: string; bodyNamespace?: string; bodyId?: string; body?: Record<string, unknown>; flows?: unknown[]; connectors?: unknown[] } = {}) => {
    const { namespace, bodyNamespace = 'core', bodyId = BODY, body = {}, flows = [flow('suite flow')], connectors = [] } = { namespace: 'suite', ...opts };
    const manifest = manifestOf(SUITE, namespace);
    return { ...manifest, manifest, packages: [{ manifest: manifestOf(bodyId, bodyNamespace, body) }], flows, connectors };
};

/** What the doors ran, as `LABEL` of the flow each served. */
let ran: string[] = [];

/** An automation engine that holds each registered flow in its holder's slot, as the real one does. */
function engineOver(registry: ObjectQL['registry']) {
    const holdersOf = (name: string) => registry.packageScopedHoldersOf('flow', name, null, { includeDisabledPackages: true });
    const labelOf = (packageId: string, name: string) => registry.getPackageScopedItem<{ label: string }>('flow', name, packageId)?.label ?? '';
    const one = (name: string) => (holdersOf(name).length === 1 ? holdersOf(name)[0] : undefined);
    const run = (label: string) => { ran.push(label); return { success: true, output: {} }; };
    return {
        handlerReady: true,
        getFlow: async (name: string) => { const id = one(name); return id === undefined ? null : { name, label: labelOf(id, name) }; },
        execute: async (name: string) => run(labelOf(one(name) ?? '', name)),
        listRunsPage: async () => ({ runs: [], hasMore: false }),
        flowSlotKey: (packageId: string | null, name: string) =>
            (packageId !== null && holdersOf(name).includes(packageId) ? (one(name) ? name : `${packageId}/${name}`) : undefined),
        getFlowSlot: (packageId: string, name: string) => ({ name, label: labelOf(packageId, name) }),
        executeSlot: async (packageId: string, name: string) => run(labelOf(packageId, name)),
        toggleFlow: async (name: string, enabled: boolean) => { ran.push(`${labelOf(one(name) ?? '', name)} ${enabled ? 'on' : 'off'}`); },
        toggleFlowSlot: async (packageId: string, name: string, enabled: boolean) => { ran.push(`${labelOf(packageId, name)} ${enabled ? 'on' : 'off'}`); },
        getConnectorConnection: async (request: { connector: string; package?: string }) => { ran.push(`connection ${[request.package, request.connector].filter(Boolean).join('/')}`); return { connector: request.connector, status: 'not_connected' }; },
        packagedFlowOwner: one,
        inboundHookSlot: (name: string, address?: { namespaceOwners: readonly string[] }) => {
            if (holdersOf(name).length < 2) return undefined;
            const owner = holdersOf(name).filter((id) => address?.namespaceOwners.includes(id));
            return owner.length === 1 && !registry.isPackageDisabled(owner[0]) ? { status: 'served', key: `${owner[0]}/${name}` } : { status: 'unadmitted' };
        },
    };
}

const kernels: Array<{ shutdown(): Promise<void> }> = [];
afterEach(async () => {
    ran = [];
    for (const kernel of kernels.splice(0).reverse()) await kernel.shutdown().catch(() => {});
});

/** A server over `artifacts`, registered before the boot settles; `install` registers one on the running server. */
async function serve(...artifacts: unknown[]) {
    const engine = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
    kernels.push(engine);
    await engine.use(new ObjectQLPlugin());
    await engine.use({
        name: 'com.acme.composition', version: '1.0.0', dependencies: ['com.objectstack.engine.objectql'],
        init: async (ctx: PluginContext) => {
            const door = ctx.getService<{ register(m: unknown): unknown }>('manifest');
            for (const artifact of artifacts) await door.register(artifact);
        },
    } as Plugin);
    await engine.bootstrap();
    const registry = engine.getService<ObjectQL>('objectql').registry;

    const kernel = new LiteKernel();
    kernels.push(kernel);
    kernel.use({
        name: 'com.acme.services', version: '1.0.0',
        init: async (ctx: PluginContext) => {
            ctx.registerService('objectql', {
                registry, executeAction: async () => undefined,
                // [#43185] The signed-in caller is a member of an organization, as who starts a flow by name is.
                find: async (object: string, query: any) => (object === 'sys_member' && query?.where?.user_id
                    ? [{ id: 'm_1', user_id: query.where.user_id, organization_id: 'org_1', role: 'member' }]
                    : []),
            });
            ctx.registerService('protocol', {
                resolveCallerPackageAddress: () => ({ kind: 'package', packageId: OTHER }),
                getMetaItemForExecution: async () => ({ item: TOOL }),
            });
            ctx.registerService('automation', engineOver(registry));
            ctx.registerService('auth', { api: { getSession: async () => ({ user: { id: 'u_suite' } }) } });
            ctx.registerService('trigger-api', {
                handleInboundHook: async (_request: Request, hook: { flowName: string }) => { ran.push(`hook ${hook.flowName}`); return new Response('{}', { status: 202 }); },
                handleInboundSlotHook: async (_request: Request, hook: { key: string }) => { ran.push(`hook ${hook.key}`); return new Response('{}', { status: 202 }); },
            });
        },
    } as Plugin);
    kernel.use(new HonoServerPlugin({ port: 0, cors: false }));
    kernel.use(createDispatcherPlugin({ prefix: '/api/v1', securityHeaders: false }));
    await kernel.bootstrap();
    const port = kernel.getService<IHttpServer>('http.server').getPort!();
    const dispatcher = new HttpDispatcher(kernel as never);

    /** `STATUS`, the refusal's candidates when there are any, and what ran. */
    const trigger = async (path: string) => {
        ran = [];
        const res = await fetch(`http://127.0.0.1:${port}/api/v1/automation${path}`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ params: {} }),
        });
        const body = await res.json() as { error?: { details?: { candidates?: Array<{ packageId?: string }> } } };
        const candidates = body.error?.details?.candidates?.map((c) => c.packageId);
        return [res.status, ...(candidates ? [candidates] : []), ran];
    };
    /** The hosted inbound-hook route: a kernel's own dispatcher, asked as its host asks it. */
    const hook = async (path: string) => {
        ran = [];
        const request = new Request(`http://host/api/v1/automation/hooks${path}`, { method: 'POST', body: '{}' });
        const answer = await dispatcher.dispatch('POST', `/automation/hooks${path}`, {}, {}, { request } as never);
        return [(answer.result as Response).status, ran];
    };
    /** A door asked as an administrator. */
    const ask = async (method: string, path: string, body: unknown = {}) => {
        ran = [];
        const answer = await dispatcher.handleAutomation(path, method, body,
            { request: {}, executionContext: { userId: 'u_suite', systemPermissions: ['manage_connector_connections', 'manage_metadata', 'manage_platform_settings'] } } as never, {});
        return [answer.response?.status, ran];
    };
    /** The connection door's status read. */
    const connection = (path: string) => ask('GET', `/connectors${path}/connection`);
    const toggle = (path: string, enabled: boolean) => ask('POST', `${path}/toggle`, { enabled });
    /** The label of the flow `path` reads. */
    const label = async (path: string) => (await dispatcher.handleAutomation(path, 'GET', {}, { request: {}, executionContext: { userId: 'u_suite', systemPermissions: ['manage_metadata'] } } as never, {}))
        .response?.body?.data?.label;
    /** The tool record of the other package, run from a host's own door. */
    const tool = async () => {
        ran = [];
        const answer = await dispatchToolRecord(kernel as never, { toolName: TOOL.name, callerPackageId: OTHER, confirm: true, executionContext: { userId: 'u_suite', systemPermissions: [] } } as never);
        return [answer.status, ran];
    };
    return { registry, trigger, hook, connection, toggle, label, tool, install: async (artifact: unknown) => { await (engine.getService('manifest') as { register(m: unknown): unknown }).register(artifact); } };
}

const SUITE_RAN = [200, ['suite flow']];

describe('[#44415] a flow the stack itself holds, at the stack\'s namespace address', () => {
    it('is reached before another package holds the name, once one is installed, and from a boot that finds both, in either order', async () => {
        const live = await serve(suite());
        for (const path of [`/suite/${NAME}/trigger`, `/trigger/suite/${NAME}`, `/${NAME}/trigger`]) {
            expect(await live.trigger(path), path).toEqual(SUITE_RAN);
        }
        expect(await live.hook(`/suite/${NAME}/h1`)).toEqual([202, [`hook ${NAME}`]]);
        await live.install(other());

        for (const server of [live, await serve(suite(), other()), await serve(other(), suite())]) {
            expect(await server.trigger(`/suite/${NAME}/trigger`)).toEqual(SUITE_RAN);
            expect(await server.trigger(`/trigger/suite/${NAME}`)).toEqual(SUITE_RAN);
            expect(await server.trigger(`/other/${NAME}/trigger`)).toEqual([200, ['other flow']]);
            expect(await server.hook(`/suite/${NAME}/h1`)).toEqual([202, [`hook ${SUITE}/${NAME}`]]);
            // The bare name and the environment's address name neither.
            const [status, candidates, none] = await server.trigger(`/${NAME}/trigger`);
            expect([status, [...candidates as string[]].sort(), none]).toEqual([409, [OTHER, SUITE], []]);
            expect((await server.trigger(`/_env/${NAME}/trigger`))[0]).toBe(409);
        }
    }, BOOT_LIMIT);

    it('is reached at a namespace the stack shares with one of its packages, also with that package disabled', async () => {
        const { registry, trigger } = await serve(suite({ bodyNamespace: 'suite' }), other());
        expect(await trigger(`/suite/${NAME}/trigger`)).toEqual(SUITE_RAN);
        registry.disablePackage(BODY);
        expect(await trigger(`/suite/${NAME}/trigger`)).toEqual(SUITE_RAN);
    }, BOOT_LIMIT);

    it('a name one of the stack\'s packages declares too is that package\'s flow, and the shared namespace reaches it', async () => {
        const { registry, trigger } = await serve(suite({ bodyNamespace: 'suite', body: { flows: [flow('core flow')] } }));
        expect(registry.packageScopedHoldersOf('flow', NAME)).toEqual([BODY]);
        expect(await trigger(`/suite/${NAME}/trigger`)).toEqual([200, ['core flow']]);
    }, BOOT_LIMIT);

    it('another package of the same namespace holding the name is refused at a live install, and the stack\'s flow keeps its address', async () => {
        const live = await serve(suite());
        await expect(live.install(other('suite'))).rejects.toMatchObject({ code: 'NAMESPACE_CONFLICT', status: 422 });
        expect(await live.trigger(`/suite/${NAME}/trigger`)).toEqual(SUITE_RAN);
    }, BOOT_LIMIT);

    // Every answer in this case is the one the doors gave before a stack's own items had an address.
    it('a boot that finds the name in another package of the same namespace: every door serves that package\'s, and none while it is disabled', async () => {
        const artifacts = [other('suite', { connectors: [connector('other')] }), suite({ connectors: [connector('suite')] })];
        for (const server of [await serve(...artifacts), await serve(...[...artifacts].reverse())]) {
            const { registry, trigger, hook, connection, toggle, label, tool } = server;
            const expectOthers = async () => {
                expect(await label(`/suite/${NAME}`)).toBe('other flow');
                expect(await trigger(`/suite/${NAME}/trigger`)).toEqual([200, ['other flow']]);
                expect(await trigger(`/trigger/suite/${NAME}`)).toEqual([200, ['other flow']]);
                expect(await toggle(`/suite/${NAME}`, false)).toEqual([200, ['other flow off']]);
                expect(await hook(`/suite/${NAME}/h1`)).toEqual([202, [`hook ${OTHER}/${NAME}`]]);
                expect(await connection('/suite/crm_api')).toEqual([200, [`connection ${OTHER}/crm_api`]]);
                expect(await tool()).toEqual([200, ['other flow']]);
            };
            await expectOthers();
            // Disabled: the address is still that package's, and it serves nothing.
            registry.disablePackage(OTHER);
            expect(await trigger(`/suite/${NAME}/trigger`)).toEqual([409, [SUITE], []]);
            expect(await toggle(`/suite/${NAME}`, false)).toEqual([409, []]);
            expect(await hook(`/suite/${NAME}/h1`)).toEqual([401, []]);
            expect(await connection('/suite/crm_api')).toEqual([409, []]);
            registry.enablePackage(OTHER);
            await expectOthers();
        }
    }, BOOT_LIMIT);

    it('another package of the same namespace that holds other names leaves the stack its own, item by item', async () => {
        const { trigger, hook, connection } = await serve(
            other('suite', { flows: [flow('other bye', 'bye')], connectors: [connector('other')] }),
            suite({ connectors: [{ ...connector('suite'), name: 'suite_api' }] }),
        );
        expect(await trigger(`/suite/${NAME}/trigger`)).toEqual(SUITE_RAN);
        expect(await hook(`/suite/${NAME}/h1`)).toEqual([202, [`hook ${NAME}`]]);
        expect(await connection('/suite/suite_api')).toEqual([200, ['connection suite_api']]);
        expect(await trigger('/suite/bye/trigger')).toEqual([200, ['other bye']]);
        expect(await connection('/suite/crm_api')).toEqual([200, ['connection crm_api']]);
    }, BOOT_LIMIT);

    it('the on/off switch reaches the stack\'s own flow at its address, alone and beside another namespace\'s flow of the name', async () => {
        const { toggle, install } = await serve(suite());
        expect(await toggle(`/suite/${NAME}`, false)).toEqual([200, ['suite flow off']]);
        await install(other());
        expect(await toggle(`/suite/${NAME}`, true)).toEqual([200, ['suite flow on']]);
        expect(await toggle(`/other/${NAME}`, false)).toEqual([200, ['other flow off']]);
        expect(await toggle(`/${NAME}`, false)).toEqual([409, []]);
    }, BOOT_LIMIT);

    it('a stack whose id names one of its packages: that package\'s namespace is the address', async () => {
        const { trigger } = await serve(suite({ bodyId: SUITE }));
        expect(await trigger(`/core/${NAME}/trigger`)).toEqual(SUITE_RAN);
        expect((await trigger(`/suite/${NAME}/trigger`))[0]).toBe(404);
    }, BOOT_LIMIT);

    it('the connection door reads the same address: a connector the stack itself holds', async () => {
        const { connection } = await serve(suite({ connectors: [{ name: 'suite_api', label: 'Suite API', type: 'api', description: 'The suite\'s API', enabled: false }] }));
        expect(await connection('/suite/suite_api')).toEqual([200, ['connection suite_api']]);
        expect(await connection('/core/suite_api')).toEqual([409, []]);
    }, BOOT_LIMIT);

    it('CONTROL: a stack with no namespace has no address; one that holds no such flow reaches none, and never the other package\'s', async () => {
        const none = await serve(suite({ namespace: undefined }));
        expect((await none.trigger(`/suite/${NAME}/trigger`))[0]).toBe(404);
        expect(await none.trigger(`/${NAME}/trigger`)).toEqual(SUITE_RAN);
        const empty = await serve(suite({ flows: [] }));
        expect(await empty.trigger(`/suite/${NAME}/trigger`)).toEqual([404, []]);
        await empty.install(other());
        expect(await empty.trigger(`/suite/${NAME}/trigger`)).toEqual([409, [OTHER], []]);
        expect(await empty.trigger(`/${NAME}/trigger`)).toEqual([200, ['other flow']]);
    }, BOOT_LIMIT);

    it('CONTROL: a flow named like the stack\'s namespace keeps its bare doors', async () => {
        const { trigger } = await serve(suite({ flows: [flow('namesake', 'suite')] }));
        expect(await trigger('/suite/trigger')).toEqual([200, ['namesake']]);
        expect(await trigger('/trigger/suite')).toEqual([200, ['namesake']]);
    }, BOOT_LIMIT);
});
