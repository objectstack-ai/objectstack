// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// A `metadata:reloaded` event that names display metadata alone (a published
// dashboard) runs neither the flow re-sync nor the connector reconcile: both read
// their own types again, one network round after another on a remote store. Every
// other event runs both, a type nobody listed included.

import { DISPLAY_METADATA_TYPES, LiteKernel } from '@objectstack/core';
import type { Connector, ConnectorProviderFactory } from '@objectstack/spec/integration';
import { describe, expect, it } from 'vitest';

import type { AutomationEngine, FlowTrigger } from './engine.js';
import { AutomationServicePlugin } from './plugin.js';

const FLOW = {
    name: 'ticket_closed',
    label: 'Ticket closed',
    type: 'autolaunched',
    nodes: [
        { id: 'start', type: 'start', label: 'Start', config: { objectName: 'ticket', triggerType: 'record-after-update' } },
        { id: 'end', type: 'end', label: 'End' },
    ],
    edges: [{ id: 'e1', source: 'start', target: 'end' }],
};
const CONNECTOR = { name: 'billing', label: 'Billing', type: 'api', provider: 'fake', providerConfig: {} };

/** The plugin over a protocol whose `flow` and `connector` lists gain one item each after the boot. */
async function boot() {
    const served: Record<string, unknown[]> = { flow: [], connector: [] };
    const reads: string[] = [];
    const bound = new Set<string>();
    const trigger: FlowTrigger = {
        type: 'record_change',
        start: (binding) => { bound.add(binding.flowName); },
        stop: (name) => { bound.delete(name); },
    };
    const provider: ConnectorProviderFactory = (ctx) => ({
        def: {
            name: ctx.name, label: ctx.label, type: 'api', authentication: { type: 'none' }, actions: [{ key: 'ping', label: 'Ping' }],
        } as unknown as Connector,
        handlers: { ping: async () => ({ ok: true }) },
    });
    let ctx: any;
    const kernel = new LiteKernel({ logger: { level: 'silent' } } as never);
    kernel.use(new AutomationServicePlugin());
    kernel.use({
        name: 'test.harness',
        version: '1.0.0',
        dependencies: ['com.objectstack.service-automation'],
        async init(context: any) {
            ctx = context;
            context.registerService('objectql', { registry: { listItems: () => [] } });
            context.registerService('protocol', {
                getMetaItemsForExecution: async ({ type }: { type: string }) => {
                    reads.push(type);
                    return { items: served[type] ?? [] };
                },
            });
            context.getService('automation').registerTrigger(trigger);
            context.getService('automation').registerConnectorProvider('fake', provider);
        },
        async start() {},
    } as never);
    await kernel.bootstrap();
    await new Promise((resolve) => setTimeout(resolve, 0));
    served.flow = [FLOW];
    served.connector = [CONNECTOR];
    reads.length = 0;
    const engine = kernel.getService('automation') as AutomationEngine;
    return {
        kernel,
        reads,
        reload: (payload?: unknown) => ctx.trigger('metadata:reloaded', payload) as Promise<void>,
        live: () => ({ flow: bound.has(FLOW.name), connector: engine.getRegisteredConnectors().includes(CONNECTOR.name) }),
    };
}

describe('metadata:reloaded reaches the flow re-sync and the connector reconcile', () => {
    it.each<[string, unknown]>([
        ['a flow', { changed: ['flow/ticket_closed'] }],
        ['a connector', { changed: ['connector/billing'] }],
        ['an object', { changed: ['object/ticket'] }],
        ['an object extension', { changed: ['object_extension/ticket'] }],
        ['a translation', { changed: ['translation/fr'] }],
        ['a permission set', { changed: ['permission/support'] }],
        ['an app or a package entry', { changed: ['app/com.example.support'] }],
        ['a type nobody listed', { changed: ['some_new_type/x'] }],
        ['a display type beside a flow', { changed: ['dashboard/x', 'flow/ticket_closed'] }],
        ['a display type beside an artifact', { changed: ['dashboard/x'], metadata: {} }],
        ['no list of changes', {}],
        ['no payload', undefined],
    ])('for %s', async (_what, payload) => {
        const h = await boot();
        try {
            expect(h.live()).toEqual({ flow: false, connector: false });
            await h.reload(payload);
            expect(h.live()).toEqual({ flow: true, connector: true });
        } finally {
            await h.kernel.shutdown();
        }
    });

    it.each([...DISPLAY_METADATA_TYPES])('and reads nothing for a publish of a %s', async (type) => {
        const h = await boot();
        try {
            await h.reload({ changed: [`${type}/x`] });
            expect(h.reads).toEqual([]);
            expect(h.live()).toEqual({ flow: false, connector: false });
            // The next event of any other type still finds both.
            await h.reload({ changed: ['flow/ticket_closed'] });
            expect(h.live()).toEqual({ flow: true, connector: true });
        } finally {
            await h.kernel.shutdown();
        }
    });
});
