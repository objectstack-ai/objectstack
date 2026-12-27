// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#43631] Duplicating a package that has outbound webhooks, on the real
 * composition and through the HTTP doors: a record created in the copy sends
 * nothing until somebody switches the copied webhook on, the answer names that
 * webhook in `notes`, and the original keeps sending as it did.
 *
 * What is asserted is the delivery the plugin's own dispatcher enqueues
 * (`sys_http_delivery`), never a request that left. Each case makes its own
 * packages, so none depends on another's.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import crmStack from '@objectstack/example-crm';
import { WebhookOutboxPlugin } from '@objectstack/plugin-webhooks';
import { MessagingServicePlugin } from '@objectstack/service-messaging';
import { bootStack, type VerifyStack } from '@objectstack/verify';

const CASE_LIMIT = 60_000;
/** The stop waits for the delivery in flight, which waits for `hooks.example` to fail to resolve. */
const STOP_LIMIT = 120_000;
const SYSTEM = { isSystem: true, positions: [], permissions: [] };
const URL = 'https://hooks.example/desk';

/** The realtime service the engine publishes to and the webhook dispatcher subscribes through. */
function realtimePlugin() {
    const subs = new Map<string, { handler: (event: any) => unknown; object?: string }>();
    let n = 0;
    const bus = {
        async publish(event: any) {
            for (const s of subs.values()) if (!s.object || s.object === event.object) await s.handler(event);
        },
        async subscribe(_channel: string, handler: (event: any) => unknown, opts?: { object?: string }) {
            subs.set(`s-${++n}`, { handler, ...(opts?.object ? { object: opts.object } : {}) });
            return `s-${n}`;
        },
        async unsubscribe(id: string) {
            subs.delete(id);
        },
    };
    return { name: 'dogfood.hand-realtime', version: '0.0.0', init: async (ctx: any) => { ctx.registerService('realtime', bus); } };
}

describe('duplicating a package with outbound webhooks', () => {
    let stack: VerifyStack;
    let admin: string;
    let engine: any;

    beforeAll(async () => {
        stack = await bootStack(crmStack as never, {
            extraPlugins: [realtimePlugin(), new MessagingServicePlugin(), new WebhookOutboxPlugin()],
        });
        admin = await stack.signIn();
        engine = await stack.kernel.getServiceAsync('objectql');
    }, 180_000);

    afterAll(async () => {
        await stack?.stop();
    }, STOP_LIMIT);

    const send = async (method: string, path: string, body?: unknown): Promise<any> => {
        const res = await stack.apiAs(admin, method, path, body as never);
        return { status: res.status, body: await res.json() };
    };
    const ok = async (method: string, path: string, body?: unknown): Promise<any> => {
        const answered = await send(method, path, body);
        expect(answered.status, `${method} ${path}: ${JSON.stringify(answered.body)}`).toBeLessThan(300);
        return answered.body.data ?? answered.body;
    };
    const hookBody = (ns: string, name: string, more: Record<string, unknown> = {}) => ({
        name, label: `Tell the desk (${name})`, object: `${ns}_ticket`, triggers: ['create'], url: `${URL}/${name}`, ...more,
    });
    const saveHook = (ns: string, name: string, more?: Record<string, unknown>) =>
        ok('PUT', `/meta/webhook/${name}?package=com.dogfood.${ns}`, hookBody(ns, name, more));
    const storedHook = async (ns: string, name: string) =>
        (await ok('GET', `/meta/webhook/${name}?package=com.dogfood.${ns}`)).item;

    /** A writable package `com.dogfood.<ns>` with an object and the webhooks named. */
    async function packageWith(ns: string, hooks: Record<string, Record<string, unknown>>): Promise<string> {
        const id = `com.dogfood.${ns}`;
        await ok('POST', '/packages', { id, name: 'Desk', namespace: ns, version: '1.0.0', type: 'app' });
        await ok('PUT', `/meta/object/${ns}_ticket?package=${id}`, {
            name: `${ns}_ticket`, label: 'Ticket', sharingModel: 'public_read_write',
            fields: { subject: { type: 'text', label: 'Subject', required: true } },
        });
        for (const [name, more] of Object.entries(hooks)) await saveHook(ns, name, more);
        return id;
    }
    const duplicate = (source: string, ns: string) =>
        ok('POST', `/packages/${source}/duplicate`, { targetPackageId: `com.dogfood.${ns}` });

    /** Creates one ticket in `<ns>` and answers the webhooks it enqueued a delivery for. */
    async function sentFor(ns: string): Promise<string[]> {
        // The dispatcher reads its subscriptions once a minute; read them now.
        await ((await stack.kernel.getServiceAsync('webhook.autoEnqueuer')) as any).refresh();
        const read = async (): Promise<any[]> => engine.find('sys_http_delivery', { where: { source: 'webhook' }, limit: 500, context: SYSTEM });
        const before = new Set((await read()).map((d) => d.id));
        await ok('POST', `/data/${ns}_ticket`, { subject: 'Printer' });
        for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 10));
        return (await read()).filter((d) => !before.has(d.id)).map((d) => String(d.ref_id)).sort();
    }

    it('sends nothing for the copy, names its webhook in `notes`, and leaves the original sending', async () => {
        const source = await packageWith('wha', { wha_hook: {} });
        const original = await storedHook('wha', 'wha_hook');
        expect(await sentFor('wha')).toEqual(['declared:com.dogfood.wha/wha_hook']);

        const answer = await duplicate(source, 'whb');
        expect(answer, JSON.stringify(answer)).toMatchObject({ success: true, failedCount: 0, failed: [] });
        expect(await sentFor('whb'), 'a record of the copy is sent nowhere').toEqual([]);
        expect(answer.copied).toContainEqual({ type: 'webhook', name: 'whb_hook' });
        expect(answer.notes).toEqual([
            { type: 'webhook', name: 'whb_hook', label: 'Tell the desk (wha_hook)', code: 'webhook_switched_off' },
        ]);
        expect(await storedHook('whb', 'whb_hook')).toMatchObject({ isActive: false, url: `${URL}/wha_hook` });

        expect(await storedHook('wha', 'wha_hook'), 'the original is as it was').toEqual(original);
        expect(await sentFor('wha')).toEqual(['declared:com.dogfood.wha/wha_hook']);
    }, CASE_LIMIT);

    it('sends for the copy once somebody switches its webhook on, by saving it or by its own switch', async () => {
        const source = await packageWith('whc', { whc_saved: {}, whc_switched: {} });
        await duplicate(source, 'whd');
        expect(await sentFor('whd')).toEqual([]);
        await saveHook('whd', 'whd_saved', { isActive: true });
        expect(await sentFor('whd')).toEqual(['declared:com.dogfood.whd/whd_saved']);
        await ok('POST', '/security/_activation/webhook/whd_switched?package=com.dogfood.whd', { enabled: true });
        expect(await sentFor('whd')).toEqual(['declared:com.dogfood.whd/whd_saved', 'declared:com.dogfood.whd/whd_switched']);
    }, CASE_LIMIT);

    it('is not switched on by the original\'s own switch, also where both keep one name', async () => {
        // A name without the package's prefix is not renamed, so the copy's webhook has the original's name.
        const source = await packageWith('whe', { tell_desk: { isActive: false } });
        await ok('POST', '/security/_activation/webhook/tell_desk', { enabled: true });
        expect(await sentFor('whe')).toEqual(['declared:com.dogfood.whe/tell_desk']);

        const answer = await duplicate(source, 'whf');
        expect(answer.copied).toContainEqual({ type: 'webhook', name: 'tell_desk' });
        // Its own text already said off: nothing was changed in it, so nothing is noted.
        expect(answer).not.toHaveProperty('notes');
        expect(await sentFor('whf')).toEqual([]);
        expect(await sentFor('whe')).toEqual(['declared:com.dogfood.whe/tell_desk']);
    }, CASE_LIMIT);
});
