// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Saving a webhook on an object whose events are never delivered is refused
 * `VALIDATION_ERROR` / 400 at every write door, by one engine hook.
 *
 * A real `LiteKernel` boots the real plugin over a real `ObjectQL` on SQLite,
 * so the binding is measured where the plugin makes it: a fixture plugin writes
 * from its own `start()`, where an app's seed runs, before `kernel:ready`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { LiteKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HttpDelivery } from '@objectstack/service-messaging';
import { SysWebhook } from './sys-webhook.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';

const SYSTEM = { context: { isSystem: true } };
const REFUSED = ['sys_http_delivery', 'sys_webhook'];

function row(overrides: Record<string, unknown> = {}) {
    return { name: 'crm_hook', object_name: 'contact', triggers: ['create'], url: 'https://receiver.example/hook', method: 'post', active: true, ...overrides };
}

const refusal = (target: string) => ({ code: 'VALIDATION_ERROR', status: 400, object: 'sys_webhook', field: 'object_name', target });

const open: Array<() => Promise<void>> = [];
afterEach(async () => { while (open.length) await open.pop()?.(); });

async function boot(opts: { lateEngine?: boolean; onStart?: (engine: ObjectQL) => Promise<void> } = {}) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(HttpDelivery as any, 'test');
    engine.registry.registerObject(SysWebhook as any, 'test');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    const fixture: Plugin = {
        name: 'com.objectstack.service.messaging',
        type: 'standard',
        version: '1.0.0',
        init(ctx: PluginContext) {
            ctx.registerService('manifest', { register: () => {}, list: () => [] });
            if (!opts.lateEngine) ctx.registerService('objectql', engine);
        },
        async start(ctx: PluginContext) {
            if (opts.lateEngine) ctx.registerService('objectql', engine);
            await opts.onStart?.(engine);
        },
    };
    const plugin = new WebhookOutboxPlugin({ autoEnqueue: false });
    const kernel = new LiteKernel({ logger: { level: 'silent' } as any });
    kernel.use(fixture);
    kernel.use(plugin);
    await kernel.bootstrap();
    open.push(async () => { await kernel.shutdown(); await driver.disconnect(); });
    const stored = async () => (await engine.find('sys_webhook', {}, SYSTEM)) as any[];
    return { engine, kernel, stored };
}

describe('sys_webhook target gate: a webhook on an object whose events are never delivered is refused', () => {
    it.each(REFUSED)('create on %s, by a caller and by the system', async (target) => {
        const { engine, stored } = await boot();
        await expect(engine.insert('sys_webhook', row({ object_name: target }))).rejects.toMatchObject(refusal(target));
        await expect(engine.insert('sys_webhook', row({ object_name: target }), SYSTEM as any)).rejects.toMatchObject(refusal(target));
        expect(await stored()).toEqual([]);
    });

    it.each(REFUSED)('an import batch carrying one row on %s', async (target) => {
        const { engine, stored } = await boot();
        // `skipAutomations` is how an import runs with automations switched off.
        const importing = { context: { isSystem: true, skipAutomations: true } } as any;
        await expect(engine.insert('sys_webhook', [row(), row({ name: 'second', object_name: target })] as any, importing))
            .rejects.toMatchObject(refusal(target));
        expect(await stored()).toEqual([]);
    });

    it.each(REFUSED)('update to %s, by id and by predicate', async (target) => {
        const { engine, stored } = await boot();
        const created: any = await engine.insert('sys_webhook', row(), SYSTEM as any);
        await expect(engine.update('sys_webhook', { object_name: target }, { where: { id: created.id }, ...SYSTEM } as any))
            .rejects.toMatchObject(refusal(target));
        await expect(engine.update('sys_webhook', { object_name: target }, { where: { active: true }, multi: true, ...SYSTEM } as any))
            .rejects.toMatchObject(refusal(target));
        expect((await stored()).map((r) => r.object_name)).toEqual(['contact']);
    });

    it.each(REFUSED)('a write on %s made while plugins start, where an app seed runs', async (target) => {
        let answered: unknown;
        const { stored } = await boot({
            onStart: async (engine) => {
                answered = await engine.insert('sys_webhook', row({ object_name: target }), SYSTEM as any).catch((e: unknown) => e);
            },
        });
        expect(answered).toMatchObject(refusal(target));
        expect(await stored()).toEqual([]);
    });

    it('an engine registered after init is gated from kernel:ready', async () => {
        const { engine } = await boot({ lateEngine: true });
        await expect(engine.insert('sys_webhook', row({ object_name: 'sys_http_delivery' }))).rejects.toMatchObject(refusal('sys_http_delivery'));
    });

    it.each([['a business object', 'contact'], ['any object', null], ['any object, as an empty string', '']])(
        'accepts %s', async (_label, object_name) => {
            const { engine, stored } = await boot();
            await engine.insert('sys_webhook', row({ object_name }));
            expect(await stored()).toHaveLength(1);
        },
    );

    it('a row saved before the gate can be switched off, moved and deleted', async () => {
        let id = '';
        const { engine, stored } = await boot({
            lateEngine: true,
            onStart: async (engine) => {
                id = ((await engine.insert('sys_webhook', row({ object_name: 'sys_http_delivery' }), SYSTEM as any)) as any).id;
            },
        });
        // The full record sent back names the object again, so it is refused.
        await expect(engine.update('sys_webhook', { ...row({ object_name: 'sys_http_delivery' }), active: false }, { where: { id }, ...SYSTEM } as any))
            .rejects.toMatchObject(refusal('sys_http_delivery'));
        await engine.update('sys_webhook', { active: false }, { where: { id }, ...SYSTEM } as any);
        expect((await stored())[0]).toMatchObject({ object_name: 'sys_http_delivery' });
        await engine.update('sys_webhook', { object_name: 'contact' }, { where: { id }, ...SYSTEM } as any);
        expect((await stored())[0]).toMatchObject({ object_name: 'contact' });
        await engine.delete('sys_webhook', { where: { id }, ...SYSTEM } as any);
        expect(await stored()).toEqual([]);
    });

    it('is unbound when the plugin is destroyed', async () => {
        const { engine, kernel, stored } = await boot();
        await kernel.shutdown();
        await engine.insert('sys_webhook', row({ object_name: 'sys_http_delivery' }), SYSTEM as any);
        expect(await stored()).toHaveLength(1);
    });
});
