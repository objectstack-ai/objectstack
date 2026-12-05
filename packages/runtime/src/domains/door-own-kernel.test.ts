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
 *  4. what stays: one-kernel and scoped-factory hosts, the HTTP transport slot,
 *     and the identity step's reach;
 *  5. the net: every function member of the deps object, found rather than
 *     listed, is called on the fixture, and the host kernel is never asked for
 *     the probe slot — so a member added later that reads the host fails here.
 */

import { describe, it, expect, vi } from 'vitest';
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

    it('notifications: the host kernel\'s inbox is never read', async () => {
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
    it('keys / activation-gate: `tenancy` is the request kernel\'s when the host also has one', async () => {
        const { deps, context } = twoKernels({ tenancy: tagged('host') }, { tenancy: tagged('own') });

        expect((await deps.resolveServiceOrLoud(context, 'tenancy', ENV_ID))?.__tag).toBe('own');
    });

    it('keys / activation-gate: a host `tenancy` scoped factory does not answer before the request kernel', async () => {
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

    it('the identity step reads the request kernel first, then the host kernel', async () => {
        const { dispatcher, own } = twoKernels({ auth: tagged('host'), tenancy: tagged('host') }, { tenancy: tagged('own') });
        const internals = dispatcher as any;

        expect((await internals.resolveService(own, 'auth', ENV_ID, 'host-fallback'))?.__tag).toBe('host');
        expect((await internals.resolveServiceOrLoud(own, 'tenancy', ENV_ID, 'host-fallback'))?.__tag).toBe('own');
    });
});

/**
 * The net, found rather than listed: every function member of the deps object
 * a door is handed. Each is called on the two-kernel fixture with the probe
 * slot (in the arguments a lookup takes), and the host kernel records every
 * name it is asked for. A member that reads a slot off the host kernel for a
 * request placed on its own kernel — today's or one added later — fails here.
 * The transport slot is the declared exception and is the positive control:
 * the recorder sees it, so the net is capable of failing.
 */
describe('the net: no member of the deps object reads a slot off the host kernel', () => {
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
        ]));
        for (const [name, member] of members) {
            const answers: unknown[] = [];
            for (const args of [[context, PROBE, ENV_ID], [context, PROBE], [context, ENV_ID]]) {
                try {
                    answers.push(await (member as (...a: unknown[]) => unknown)(...args));
                } catch {
                    // A member that refuses these arguments reads nothing.
                }
            }
            expect(asked.filter((n) => n === PROBE || n === 'objectql'), `deps.${name} asked the host kernel for a slot`).toEqual([]);
            expect(answers.some((a) => tagOf(a) === 'host'), `deps.${name} answered the host kernel's service`).toBe(false);
        }

        // Positive control: the declared exception is seen by the recorder.
        await (deps.resolveService as DomainHandlerDeps['resolveService'])(context, 'http.server', ENV_ID);
        expect(asked).toContain('http.server');
    });
});
