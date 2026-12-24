// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44315] A webhook that names no trigger event cannot be switched on, on the
 * real composition and over HTTP. Saving one as active is refused `422`
 * (`webhook/without-triggers`); the activation switch answered `200` and the
 * webhook never sent. Both rows of the card: a webhook in a package made in the
 * environment, and one an installed app ships.
 *
 * The ledger (`sys_metadata_activation`) is read back, so a refusal that wrote
 * a row would fail here. Each case names its own webhooks.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 60_000;
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const RULE = 'webhook/without-triggers';
const shippedHook = (name: string, more: Record<string, unknown> = {}) => ({
    name, label: name, object: 'crm_lead', url: `https://hooks.example/${name}`, isActive: false, ...more,
});

describe('switching on a webhook that names no trigger', () => {
    let stack: VerifyStack;
    let admin: string;
    let engine: any;
    const app = String((crmStack as any).manifest.id);
    const namespace = String((crmStack as any).manifest.namespace);

    beforeAll(async () => {
        const webhooks = [shippedHook('crm_silent'), shippedHook('crm_heard', { triggers: ['create'] })];
        stack = await bootStack({ ...(crmStack as any), webhooks } as never, {
            extraPlugins: [new MessagingServicePlugin(), new WebhookOutboxPlugin()],
        });
        admin = await stack.signIn();
        engine = await stack.kernel.getServiceAsync('objectql');
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
    }, CASE_LIMIT);

    const send = async (method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(admin, method, path, body as never);
        const answered: any = await res.json();
        // The save door answers its refusal flat, the activation door under `error`.
        const { code, message, details } = typeof answered.error === 'object' ? answered.error
            : { code: answered.code, message: answered.error, details: { issues: answered.issues } };
        return { status: res.status, data: answered.data ?? answered, code, message, issues: details?.issues };
    };
    const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
        const answered = await send(method, path, body);
        expect(answered.status, `${method} ${path}: ${JSON.stringify(answered)}`).toBeLessThan(300);
        return answered.data;
    };
    const flip = (address: string, enabled: boolean) => send('POST', `/security/_activation/webhook/${address}`, { enabled });
    /** The switch of `name` as the ledger holds it: one `[package, active]` per row. */
    const ledgerOf = async (name: string): Promise<unknown[]> =>
        (await engine.find('sys_metadata_activation', { where: { metadata_type: 'webhook', name }, context: SYSTEM }))
            .map((r: any) => [r.package_id, Boolean(r.active)]);

    it('one in a package made here: refused as its save as active is, with the same finding, until it names an event', async () => {
        const id = 'com.dogfood.wsa';
        const address = `/meta/webhook/wsa_hook?package=${id}`;
        const body = { name: 'wsa_hook', label: 'Tell the desk', object: 'crm_lead', url: 'https://hooks.example/desk', isActive: false };
        await ok('POST', '/packages', { id, name: 'Desk', namespace: 'wsa', version: '1.0.0', type: 'app' });
        await ok('PUT', address, body);

        const save = await send('PUT', address, { ...body, isActive: true });
        expect([save.status, save.code]).toEqual([422, 'INVALID_METADATA']);
        expect(save.issues.map((i: any) => i.rule)).toEqual([RULE]);
        for (const door of ['wsa_hook', `wsa_hook?package=${id}`, 'wsa/wsa_hook']) {
            const refused = await flip(door, true);
            expect([refused.status, refused.code], door).toEqual([422, 'INVALID_METADATA']);
            expect(refused.issues, 'the save answers the same finding').toEqual(save.issues);
            expect(refused.message, 'it is edited here, so nobody is sent to an app').not.toContain(id);
        }
        expect(await ledgerOf('wsa_hook')).toEqual([]);

        expect((await flip('wsa_hook', false)).status).toBe(200);
        expect(await ledgerOf('wsa_hook')).toEqual([[id, false]]);
        expect((await flip('wsa_hook', true)).status, 'off, and still without a trigger').toBe(422);
        expect(await ledgerOf('wsa_hook')).toEqual([[id, false]]);

        // What the answer asks for, done: name an event, then switch it on.
        await ok('PUT', address, { ...body, triggers: ['create'] });
        expect((await flip('wsa_hook', true)).data).toMatchObject({ name: 'wsa_hook', enabled: true });
        expect(await ledgerOf('wsa_hook')).toEqual([[id, true]]);
    }, CASE_LIMIT);

    it('one an installed app ships: refused at each address, naming the app; the app\'s other webhook switches on', async () => {
        for (const door of ['crm_silent', `crm_silent?package=${app}`, `${namespace}/crm_silent`]) {
            const refused = await flip(door, true);
            expect([refused.status, refused.code], door).toEqual([422, 'INVALID_METADATA']);
            expect(refused.issues.map((i: any) => i.rule)).toEqual([RULE]);
            expect(refused.message, 'the trigger is missing in the app').toContain(app);
        }
        expect(await ledgerOf('crm_silent')).toEqual([]);
        expect((await flip('crm_silent', false)).status).toBe(200);
        expect(await ledgerOf('crm_silent')).toEqual([[app, false]]);

        expect((await flip('crm_heard', true)).status).toBe(200);
        expect(await ledgerOf('crm_heard')).toEqual([[app, true]]);
    }, CASE_LIMIT);
});
