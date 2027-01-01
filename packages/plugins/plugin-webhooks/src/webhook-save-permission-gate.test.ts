// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Saving a webhook asks that the person can read everything it sends.
 *
 * A real `LiteKernel` boots the real plugin over a real `ObjectQL` on SQLite.
 * The security service is a stand-in that answers its two members per caller,
 * so these tests say when the gate asks, whom it asks about, and what each
 * answer does to the save. What the real service answers, over HTTP and for the
 * shipped administrators, is
 * `packages/qa/dogfood/test/webhook-save-permission.dogfood.test.ts`.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { LiteKernel, type Plugin, type PluginContext } from '@objectstack/core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { HttpDelivery } from '@objectstack/service-messaging';
import { SysWebhook } from './sys-webhook.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';
import { WebhookOutboxPlugin } from './webhook-outbox-plugin.js';

const SYSTEM = { context: { isSystem: true } } as any;
const field = (type: string, more: Record<string, unknown> = {}) => ({ type, label: type, ...more });
const OBJECTS = [
    { name: 'contact', label: 'Contact', fields: { title: field('text'), salary: field('number'), pin: field('text', { internal: true }) } },
    { name: 'invoice', label: 'Invoice', fields: { title: field('text') } },
    { name: 'sys_probe_log', label: 'Probe log', isSystem: true, fields: { title: field('text'), body: field('text', { requiredPermissions: ['probe.read'] }) } },
];

/** What a caller reads: whole objects by default, minus what a test takes away. */
interface Reads { records?: Record<string, boolean>; withheld?: Record<string, string[]>; unanswered?: string[] }
const EVERYTHING: Reads = {};

function row(overrides: Record<string, unknown> = {}) {
    return { name: 'crm_hook', object_name: 'contact', triggers: ['create'], url: 'https://receiver.example/hook', method: 'post', active: true, ...overrides };
}

const open: Array<() => Promise<void>> = [];
afterEach(async () => { while (open.length) await open.pop()?.(); });

async function boot(opts: { security?: (engine: ObjectQL) => unknown; unit?: boolean } = {}) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    for (const object of [HttpDelivery, SysWebhook, ...OBJECTS]) engine.registry.registerObject(object as any, 'test');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);

    // A datasource without transactions and row locks, as the plugin sees it.
    if (opts.unit === false) {
        engine.canRequireTransaction = () => false;
        engine.getDriverForObject = () => ({ supports: {} }) as any;
    }

    const reads = new Map<string, Reads>();
    const asked: Array<{ object: string; context: any }> = [];
    const standIn = {
        async canReadEveryRecord(object: string, context: any) {
            asked.push({ object, context });
            return reads.get(context?.userId)?.records?.[object] ?? reads.has(context?.userId);
        },
        async getQueryableFields(object: string, context: any) {
            const caller = reads.get(context?.userId);
            if (caller?.unanswered?.includes(object)) return undefined;
            const names = Object.keys((engine.getSchema(object) as any)?.fields ?? {});
            // An internal column is served to nobody, and a restricted one to its holders.
            return names.filter((name) => !['pin', 'body', ...(caller?.withheld?.[object] ?? [])].includes(name));
        },
    };

    const fixture: Plugin = {
        name: 'com.objectstack.service.messaging',
        type: 'standard',
        version: '1.0.0',
        init(ctx: PluginContext) {
            ctx.registerService('manifest', { register: () => {}, list: () => [] });
            ctx.registerService('objectql', engine);
            const security = opts.security ? opts.security(engine) : standIn;
            if (security) ctx.registerService('security', security);
        },
    };
    const kernel = new LiteKernel({ logger: { level: 'silent' } as any });
    kernel.use(fixture);
    kernel.use(new WebhookOutboxPlugin({ autoEnqueue: false }));
    await kernel.bootstrap();
    open.push(async () => { await kernel.shutdown(); await driver.disconnect(); });

    const as = (userId: string, can: Reads = EVERYTHING, more: Record<string, unknown> = {}) => {
        reads.set(userId, can);
        return { context: { userId, tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: ['webhook_editor'], ...more } } as any;
    };
    const stored = async () => (await engine.find('sys_webhook', {}, SYSTEM)) as any[];
    return { engine, driver, kernel, asked, as, stored };
}

const NO_RECORDS: Reads = { records: { contact: false } };
const refused = { status: 403, code: 'PERMISSION_DENIED', object: 'sys_webhook', field: 'object_name' };
const undecided = { status: 503, code: 'SERVICE_UNAVAILABLE', object: 'sys_webhook' };

describe('saving a webhook: the person can read everything the object holds', () => {
    it('a person who reads all of it saves, and the question carries their whole context', async () => {
        const { engine, asked, as, stored } = await boot();
        await engine.insert('sys_webhook', row(), as('u_all', EVERYTHING, { onBehalfOf: { userId: 'u_person' } }));
        expect(await stored()).toHaveLength(1);
        expect(asked.map((q) => q.object)).toEqual(['contact']);
        expect(asked[0].context).toMatchObject({ userId: 'u_all', permissions: ['webhook_editor'], onBehalfOf: { userId: 'u_person' } });
    });

    it('a person who does not read all records is refused, and told the object and who can save it', async () => {
        const { engine, as, stored } = await boot();
        const answer = await engine.insert('sys_webhook', row(), as('u_some', NO_RECORDS)).catch((e: unknown) => e);
        expect(answer).toMatchObject(refused);
        expect((answer as Error).message).toContain("'contact'");
        expect((answer as Error).message).toContain('all records');
        expect((answer as Error).message).toContain('platform administrator');
        expect(await stored()).toEqual([]);
    });

    it('a person short of a field is refused with the number, and never the name', async () => {
        const { engine, as, stored } = await boot();
        const answer = await engine.insert('sys_webhook', row(), as('u_fls', { withheld: { contact: ['salary'] } })).catch((e: unknown) => e);
        expect(answer).toMatchObject(refused);
        expect((answer as Error).message).toContain('1 of them');
        expect((answer as Error).message).not.toContain('salary');
        expect(await stored()).toEqual([]);
    });

    it('a field no delivery carries is not asked about', async () => {
        const { engine, as, stored } = await boot();
        await engine.insert('sys_webhook', row({ object_name: 'sys_probe_log' }), as('u_all'));
        expect((await stored()).map((r) => r.object_name)).toEqual(['sys_probe_log']);
    });

    it.each([['empty', null], ['an empty string', ''], ['a star', '*']])('no object (%s) is a question about every app object', async (_label, object_name) => {
        const { engine, asked, as, stored } = await boot();
        await engine.insert('sys_webhook', row({ object_name }), as('u_all'));
        const objects = [...new Set(asked.map((q) => q.object))].sort();
        expect(objects).toEqual(['contact', 'invoice']);
        const answer = await engine.insert('sys_webhook', row({ name: 'second', object_name }), as('u_one', { records: { invoice: false } })).catch((e: unknown) => e);
        expect(answer).toMatchObject(refused);
        // The objects the person falls short on are counted, not named.
        expect((answer as Error).message).toContain('1 of them');
        expect((answer as Error).message).not.toContain('invoice');
        expect(await stored()).toHaveLength(1);
    });
});

describe('which saves are asked', () => {
    async function withStoredRow(over: Record<string, unknown> = {}) {
        const booted = await boot();
        const created: any = await booted.engine.insert('sys_webhook', row(over), SYSTEM);
        const update = (data: Record<string, unknown>, who: any) =>
            booted.engine.update('sys_webhook', data, { where: { id: created.id }, ...who } as any);
        return { ...booted, id: created.id, update };
    }

    it('one that leaves the webhook switched off is not asked, and switching it on is', async () => {
        const { engine, asked, as, stored, update } = await withStoredRow();
        const some = as('u_some', NO_RECORDS);
        await update({ active: false }, some);
        await update({ url: 'https://receiver.example/other' }, some);
        await engine.insert('sys_webhook', row({ name: 'switched_off', active: false }), some);
        expect(asked).toEqual([]);
        await expect(update({ active: true }, some)).rejects.toMatchObject(refused);
        expect((await stored()).map((r) => Boolean(r.active))).toEqual([false, false]);
        await update({ active: true }, as('u_all'));
        expect((await stored()).filter((r) => r.active)).toHaveLength(1);
    });

    it.each([['by id', {}], ['over many rows', { multi: true }]])('an update that stores the row it was judged on is asked once (%s)', async (_label, options) => {
        const { engine, id, asked, as } = await withStoredRow();
        await engine.update('sys_webhook', { url: 'https://receiver.example/other' }, { where: { id }, ...options, ...as('u_all') } as any);
        expect(asked.map((q) => q.object)).toEqual(['contact']);
    });

    it('an update is judged as the row it leaves: a new address, and a new object', async () => {
        const { as, stored, update } = await withStoredRow({ object_name: 'invoice' });
        const some = as('u_some', NO_RECORDS);
        await update({ url: 'https://receiver.example/other' }, some);
        await expect(update({ object_name: 'contact' }, some)).rejects.toMatchObject(refused);
        expect((await stored())[0]).toMatchObject({ object_name: 'invoice', url: 'https://receiver.example/other' });
        await update({ object_name: 'contact' }, as('u_all'));
        await expect(update({ url: 'https://receiver.example/third' }, some)).rejects.toMatchObject(refused);
        expect((await stored())[0]).toMatchObject({ object_name: 'contact', url: 'https://receiver.example/other' });
    });

    it('a write over many rows is judged row by row, and one refusal stores none', async () => {
        const { engine, as, stored } = await withStoredRow({ object_name: 'invoice' });
        await engine.insert('sys_webhook', row({ name: 'on_contact' }), SYSTEM);
        const everyRow = (data: Record<string, unknown>, who: any) =>
            engine.update('sys_webhook', data, { where: { active: true }, multi: true, ...who } as any);
        const some = as('u_some', NO_RECORDS);
        await expect(everyRow({ url: 'https://receiver.example/other' }, some)).rejects.toMatchObject(refused);
        expect((await stored()).map((r) => r.url)).toEqual([row().url, row().url]);
        await everyRow({ url: 'https://receiver.example/other' }, as('u_all'));
        await everyRow({ active: false }, some);
        expect((await stored()).map((r) => [r.url, Boolean(r.active)])).toEqual(Array(2).fill(['https://receiver.example/other', false]));
    });

    it('the row stored is the row judged, whatever another hook changed on it', async () => {
        const { engine, as, stored } = await boot();
        engine.registerHook('beforeInsert', (ctx: any) => { ctx.input.data.object_name = 'contact'; }, { object: 'sys_webhook', packageId: 'app', priority: 900 } as any);
        await expect(engine.insert('sys_webhook', row({ object_name: 'invoice' }), as('u_some', NO_RECORDS))).rejects.toMatchObject(refused);
        expect(await stored()).toEqual([]);
    });

    it('a system write and a delete are not asked', async () => {
        const { engine, asked, as, stored, id, update } = await withStoredRow();
        await update({ url: 'https://receiver.example/other' }, SYSTEM);
        await engine.delete('sys_webhook', { where: { id }, ...as('u_some', NO_RECORDS) } as any);
        expect(await stored()).toEqual([]);
        expect(asked).toEqual([]);
    });
});

/** The row stored is made to differ from the row judged by a system write, from a hook that runs after the gate. */
describe('the row judged is the row stored', () => {
    const OFF_ON_INVOICE = { object_name: 'invoice', active: false };
    async function overlapping(other: Record<string, unknown>, opts: { unit?: boolean } = {}) {
        const booted = await boot(opts);
        const { id } = await booted.engine.insert('sys_webhook', row(OFF_ON_INVOICE), SYSTEM) as any;
        let landed = false;
        booted.engine.registerHook('beforeUpdate', async (ctx: any) => {
            if (landed || ctx.session?.isSystem) return;
            landed = true;
            await booted.engine.update('sys_webhook', { id, ...other }, SYSTEM);
        }, { object: 'sys_webhook', packageId: 'other-save', priority: 2_000_000 } as any);
        const now = async () => { const [r] = await booted.stored(); return { object_name: r.object_name, active: Boolean(r.active) }; };
        return { ...booted, id, now };
    }
    const byId = (id: string) => ({ where: { id } });
    const byPredicate = () => ({ where: { name: 'crm_hook' }, multi: true });

    it.each([['by id', byId], ['over many rows', byPredicate]])('the object stored is not the object judged (%s)', async (_label, which) => {
        const { engine, as, id, now } = await overlapping({ object_name: 'contact' });
        await expect(engine.update('sys_webhook', { active: true }, { ...which(id), ...as('u_some', NO_RECORDS) } as any)).rejects.toMatchObject(refused);
        // Taken back whole, with the other save, which ran in its transaction here.
        expect(await now()).toEqual(OFF_ON_INVOICE);
    });

    it.each([['by id', byId], ['over many rows', byPredicate]])('the switch stored is not the switch judged (%s)', async (_label, which) => {
        const { engine, as, id, now } = await overlapping({ active: true });
        await expect(engine.update('sys_webhook', { object_name: 'contact' }, { ...which(id), ...as('u_some', NO_RECORDS) } as any)).rejects.toMatchObject(refused);
        expect(await now()).toEqual(OFF_ON_INVOICE);
    });

    it('a person who reads all of the row stored saves it', async () => {
        const { engine, as, id, now, asked } = await overlapping({ object_name: 'contact' });
        await engine.update('sys_webhook', { active: true }, { ...byId(id), ...as('u_all') } as any);
        expect(await now()).toEqual({ object_name: 'contact', active: true });
        expect(asked.map((q) => q.object)).toEqual(['invoice', 'contact']);
    });

    it('with no transaction to take the update back, the webhook is left switched off', async () => {
        const { engine, as, id, now } = await overlapping({ object_name: 'contact' }, { unit: false });
        await expect(engine.update('sys_webhook', { active: true }, { ...byId(id), ...as('u_some', NO_RECORDS) } as any)).rejects.toMatchObject(refused);
        expect(await now()).toEqual({ object_name: 'contact', active: false });
    });

    it('an update by a condition writes only rows it was asked about', async () => {
        const { engine, driver, as, id, stored } = await overlapping({});
        const write = driver.updateMany.bind(driver);
        driver.updateMany = (async (object: string, ast: any, data: any, options: any) => {
            await driver.update(object, id, { name: 'comes_to_match' }, options);
            return write(object, ast, data, options);
        }) as any;
        await engine.update('sys_webhook', { active: true, object_name: 'contact' }, { where: { name: 'comes_to_match' }, multi: true, ...as('u_some', NO_RECORDS) } as any);
        expect((await stored()).map((r) => [r.object_name, Boolean(r.active)])).toEqual([['invoice', false]]);
    });

    it('on a store without row locks, a person changes webhooks by id, and by a condition only switches them off', async () => {
        const { engine, kernel, as, id, now } = await overlapping({}, { unit: false });
        const all = as('u_all');
        const byCondition = (data: Record<string, unknown>, where: Record<string, unknown>, who: any) =>
            engine.update('sys_webhook', data, { where, multi: true, ...who } as any);
        for (const where of [{ name: 'crm_hook' }, { name: 'matches_nothing' }]) {
            for (const data of [{ active: true }, { object_name: 'contact' }, { url: 'https://receiver.example/other' }]) {
                await expect(byCondition(data, where, all)).rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
            }
        }
        await engine.update('sys_webhook', { active: true }, { ...byId(id), ...all } as any);
        expect(await now()).toEqual({ object_name: 'invoice', active: true });
        await byCondition({ active: false }, { name: 'crm_hook' }, as('u_some', NO_RECORDS));
        expect((await now()).active).toBe(false);
        await byCondition({ active: true }, { name: 'crm_hook' }, SYSTEM);
        expect((await now()).active).toBe(true);
        await kernel.shutdown();
        await byCondition({ object_name: 'contact' }, { name: 'crm_hook' }, all);
        expect((await now()).object_name).toBe('contact');
    });

    it.each<[string, Record<string, unknown>]>([
        ['any `multi` the engine takes for one', { multi: 1, context: { userId: 'u_all', tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [] } }],
        ['a caller without a user id', { multi: true, context: { tenantId: DEFAULT_ORGANIZATION_ID, positions: ['guest'], permissions: [] } }],
    ])('on a store without row locks, an update by a condition is refused for %s', async (_label, options) => {
        const { engine, now } = await overlapping({}, { unit: false });
        await expect(engine.update('sys_webhook', { active: true }, { where: { name: 'matches_nothing' }, ...options } as any))
            .rejects.toMatchObject({ status: 403, code: 'PERMISSION_DENIED' });
        expect(await now()).toEqual(OFF_ON_INVOICE);
    });

    it('a caller that keeps its transaction after the refusal keeps the webhook switched off', async () => {
        const { engine, as, id, now } = await overlapping({ object_name: 'contact' });
        await engine.transaction(async (context: any) => {
            const who = as('u_some', NO_RECORDS);
            await expect(engine.update('sys_webhook', { active: true }, { ...byId(id), context: { ...context, ...who.context } } as any)).rejects.toMatchObject(refused);
        });
        expect((await now()).active).toBe(false);
    });
});

it('an object that does not exist is named as such, and nobody is sent to an administrator', async () => {
    const { engine, as, stored } = await boot();
    const answer = await engine.insert('sys_webhook', row({ object_name: 'contcat' }), as('u_any', { records: { contcat: false } })).catch((e: unknown) => e);
    expect(answer).toMatchObject(refused);
    expect((answer as Error).message).toContain("no object 'contcat'");
    expect((answer as Error).message).not.toContain('administrator');
    expect(await stored()).toEqual([]);
});

describe('a question that cannot be answered refuses the save', () => {
    const who = { context: { userId: 'u_all', tenantId: DEFAULT_ORGANIZATION_ID, positions: [], permissions: [] } } as any;
    it.each<[string, (engine: ObjectQL) => unknown]>([
        ['no security service', () => undefined],
        ['a service without the record answer', () => ({ getQueryableFields: async () => ['title'] })],
        ['a service without the field answer', () => ({ canReadEveryRecord: async () => true })],
        ['a service that throws', () => ({ canReadEveryRecord: async () => { throw new Error('store down'); }, getQueryableFields: async () => [] })],
        ['a service that knows no fields', () => ({ canReadEveryRecord: async () => true, getQueryableFields: async () => undefined })],
    ])('%s', async (_label, security) => {
        const { engine, stored } = await boot({ security });
        for (const object_name of ['contact', null]) {
            const answer = await engine.insert('sys_webhook', row({ object_name }), who).catch((e: unknown) => e);
            expect(answer).toMatchObject(undecided);
            expect((answer as Error).message).not.toContain('store down');
        }
        // Switched off it sends nothing, so nothing has to be decided.
        await engine.insert('sys_webhook', row({ active: false }), who);
        expect(await stored()).toHaveLength(1);
    });
});

it('is unbound when the plugin is destroyed', async () => {
    const { engine, kernel, as, stored } = await boot();
    await kernel.shutdown();
    await engine.insert('sys_webhook', row(), as('u_some', NO_RECORDS));
    expect(await stored()).toHaveLength(1);
});
