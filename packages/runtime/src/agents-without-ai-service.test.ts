// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0078 · ADR-0164 D4] A deployment with no AI service names, once per
 * boot, every published agent that will not run on it; a deployment that has
 * one says nothing. The first describes pin the reading and the sentence on
 * doubles; the last boots a real kernel with the dispatcher plugin and an app
 * that ships agents.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQLPlugin } from '@objectstack/objectql';
import { AGENT_RUN_DISPATCHER_SERVICE } from '@objectstack/spec/contracts';
import { AppPlugin } from './app-plugin.js';
import { DefaultDatasourcePlugin } from './default-datasource-plugin.js';
import { createDispatcherPlugin } from './dispatcher-plugin.js';
import {
    announceAgentsWithoutAiService,
    deploymentRunsAgents,
    describeAgentsWithoutAiService,
    runnableAgents,
} from './agents-without-ai-service.js';
// Paid during collection, not inside a clocked case: `app-plugin.ts` loads it lazily.
import '@objectstack/metadata';

const ROUTES = [{ method: 'GET', path: '/api/v1/ai/agents' }];

/** A host holding `services`, whose kernel published `routes` (absent: none). */
function hostWith(services: Record<string, unknown>, routes?: unknown) {
    const warn = vi.fn();
    return {
        warn,
        lines: () => warn.mock.calls.map((call) => String(call[0])),
        host: {
            getService: ((name: string) => {
                if (name in services) return services[name];
                throw new Error(`[Kernel] Service '${name}' not found`);
            }) as never,
            getKernel: (() => ({
                ...(routes !== undefined ? { __aiRoutes: routes } : {}),
                getServiceAsync: async (name: string) => { throw new Error(`Service '${name}' not found`); },
            })) as never,
            logger: { warn },
        },
    };
}

describe('deploymentRunsAgents: the reading the AI routes answer 501 by, plus background runs', () => {
    it('no: nothing registered', async () => {
        expect(await deploymentRunsAgents(hostWith({}).host)).toBe(false);
    });

    it('yes: an AI service that published its routes', async () => {
        expect(await deploymentRunsAgents(hostWith({ ai: {} }, ROUTES).host)).toBe(true);
    });

    it('yes: a registered agent-run dispatcher, whatever the routes say', async () => {
        expect(await deploymentRunsAgents(hostWith({ ai: {}, [AGENT_RUN_DISPATCHER_SERVICE]: { dispatch() {} } }).host)).toBe(true);
    });

    it('no: an AI service mounted with its routes and its background runs off', async () => {
        expect(await deploymentRunsAgents(hostWith({ ai: {} }).host)).toBe(false);
    });

    it('no: a slot whose occupant declares it handles nothing', async () => {
        const stub = { __serviceInfo: { status: 'stub', handlerReady: false } };
        expect(await deploymentRunsAgents(hostWith({ ai: stub }, ROUTES).host)).toBe(false);
    });

    it('yes: an AI service behind an async factory, which the sync read refuses', async () => {
        const host = {
            getService: ((name: string) => { throw new Error(`Service '${name}' is async - use await`); }) as never,
            getKernel: (() => ({
                __aiRoutes: ROUTES,
                getServiceAsync: async (name: string) => { if (name === 'ai') return {}; throw new Error('not found'); },
            })) as never,
        };
        expect(await deploymentRunsAgents(host)).toBe(true);
    });

    it('yes: an AI service on a host that hands over no kernel is never reported missing', async () => {
        const { host } = hostWith({ ai: {} });
        expect(await deploymentRunsAgents({ getService: host.getService })).toBe(true);
    });
});

describe('the sentence and the agents it names', () => {
    it('reads a flat or wrapped entry, and leaves out one switched off or without a name', () => {
        expect(runnableAgents([
            { name: 'triage', _packageId: 'com.acme.desk' },
            { item: { name: 'summary', active: true } },
            { name: 'paused', active: false },
            { label: 'No name' },
            null,
        ])).toEqual([{ name: 'triage', packageId: 'com.acme.desk' }, { name: 'summary' }]);
    });

    it('names one agent, its package and the missing AI service', () => {
        const line = describeAgentsWithoutAiService([{ name: 'triage', packageId: 'com.acme.desk' }])!;
        expect(line).toContain("no AI service, so 1 AI agent will not run here: 'triage' (com.acme.desk).");
        expect(line).toContain('neither a test run nor a record change starts it.');
        expect(line).toContain('AI service: Provided by @objectstack/service-ai in ObjectOS Cloud/Enterprise');
    });

    it('names every agent, however many, and one held twice once', () => {
        const names = Array.from({ length: 12 }, (_, i) => `agent_${String(i).padStart(2, '0')}`);
        const line = describeAgentsWithoutAiService([...names, 'agent_00'].map((name) => ({ name })))!;
        expect(line).toContain('12 AI agents will not run here');
        for (const name of names) expect(line).toContain(`'${name}'`);
    });

    it('says nothing for no agent', () => {
        expect(describeAgentsWithoutAiService([])).toBeNull();
    });
});

describe('announceAgentsWithoutAiService', () => {
    const protocolWith = (read: () => Promise<unknown>) => ({ getMetaItemsForExecution: vi.fn(read) });

    it('reads no agent and says nothing where an AI service runs them', async () => {
        const protocol = protocolWith(async () => [{ name: 'triage' }]);
        const h = hostWith({ protocol, ai: {} }, ROUTES);
        await announceAgentsWithoutAiService(h.host);
        expect(protocol.getMetaItemsForExecution).not.toHaveBeenCalled();
        expect(h.lines()).toEqual([]);
    });

    it('says nothing with no agent, and nothing with no protocol service', async () => {
        const empty = hostWith({ protocol: protocolWith(async () => ({ items: [] })) });
        await announceAgentsWithoutAiService(empty.host);
        const none = hostWith({});
        await announceAgentsWithoutAiService(none.host);
        expect([...empty.lines(), ...none.lines()]).toEqual([]);
    });

    it('a listing that cannot be read is said, never thrown and never read as "no agents"', async () => {
        const h = hostWith({ protocol: protocolWith(async () => { throw new Error('store offline'); }) });
        await expect(announceAgentsWithoutAiService(h.host)).resolves.toBeUndefined();
        expect(h.lines()).toHaveLength(1);
        expect(h.lines()[0]).toContain('could not be read');
        expect(h.lines()[0]).toContain('store offline');
    });
});

describe('a real boot with the dispatcher plugin', () => {
    const kernels: ObjectKernel[] = [];
    afterEach(async () => {
        while (kernels.length) await kernels.pop()!.shutdown();
        vi.restoreAllMocks();
    });

    const agent = (name: string, extra: Record<string, unknown> = {}) => ({ name, label: name, instructions: 'Classify it.', ...extra });
    const APP = {
        manifest: { id: 'com.pin.desk', name: 'Desk', version: '1.0.0', namespace: 'pind', type: 'app' },
        objects: [{ name: 'pind_ticket', label: 'Ticket', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } }],
        agents: [agent('pind_triage'), agent('pind_paused', { active: false })],
    };
    /** Arrives during `kernel:ready`, as the marketplace ledger's packages do. */
    const RESTORED = {
        id: 'com.pin.restored', name: 'Restored', version: '1.0.0', namespace: 'pinr', type: 'app', agents: [agent('pinr_summary')],
    };

    async function boot(ai?: 'served'): Promise<string[]> {
        const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false } as never);
        kernels.push(kernel);
        const lines: string[] = [];
        await kernel.use({
            name: 'pin.host',
            version: '1.0.0',
            init: async (ctx) => {
                vi.spyOn(ctx.logger, 'warn').mockImplementation((message: string) => { lines.push(message); });
                if (ai) {
                    ctx.registerService('ai', {});
                    (ctx.getKernel() as unknown as { __aiRoutes: unknown }).__aiRoutes = [];
                }
                ctx.hook('kernel:ready', async () => {
                    await ctx.getService<{ register(m: unknown, o: unknown): Promise<void> }>('manifest')
                        .register(RESTORED, { source: 'marketplace' });
                });
            },
        });
        await kernel.use(new DefaultDatasourcePlugin({ driver: 'sqlite-wasm', config: { filename: ':memory:' } }));
        await kernel.use(new ObjectQLPlugin());
        await kernel.use(new AppPlugin(APP as never));
        await kernel.use(createDispatcherPlugin({ prefix: '/api/v1', securityHeaders: false }));
        await kernel.bootstrap();
        return lines.filter((line) => line.includes('AI service'));
    }

    it('with no AI service: one line, naming the app\'s agent and the restored package\'s, not the one switched off', async () => {
        const lines = await boot();
        expect(lines).toHaveLength(1);
        expect(lines[0]).toMatch(/^\[Dispatcher\] this deployment has no AI service, so 2 AI agents will not run here: /);
        expect(lines[0]).toContain("'pind_triage' (com.pin.desk)");
        expect(lines[0]).toContain("'pinr_summary' (com.pin.restored)");
        expect(lines[0]).not.toContain('pind_paused');
    });

    it('with an AI service: silent', async () => {
        expect(await boot('served')).toEqual([]);
    });
});
