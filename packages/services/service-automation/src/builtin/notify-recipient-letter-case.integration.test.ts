// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47530] An address in a `notify` step names the user who holds it whatever
 * its letter case, by the one rule of `accountOfAddress` in `@objectstack/core`
 * (its table of cases is `account-by-address.test.ts` there).
 *
 * Over a real `ObjectQL` on `SqlDriver` (better-sqlite3) with two
 * organizations, and the real `MessagingService` with its inbox and email
 * channels: the step's own check of an address and the messaging service's
 * look-up of the recipient must name the same user.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysNotification } from '@objectstack/platform-objects';
import {
    InboxMessage,
    MessagingService,
    NotificationPreference,
    NotificationReceipt,
    NotificationTemplateStore,
    createEmailChannel,
    createInboxChannel,
    INBOX_OBJECT,
} from '@objectstack/service-messaging';
import { AutomationEngine } from '../engine.js';
import { registerNotifyNode } from './notify-node.js';

const SYSTEM = { context: { isSystem: true } } as const;

const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } },
};

/** Every account of the install, and the organization each is a member of. */
const ACCOUNTS = [
    { id: 'u_mail', email: 'mail@example.com', organization: 'org_1' },
    { id: 'u_elsewhere', email: 'elsewhere@example.com', organization: 'org_2' },
] as const;

const silentLogger: any = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
silentLogger.child = () => silentLogger;

let ql: ObjectQL | undefined;
afterEach(async () => {
    try { await ql?.destroy(); } catch { /* noop */ }
    ql = undefined;
});

async function boot() {
    ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, SYS_USER, SysMember, SysNotification, InboxMessage, NotificationReceipt, NotificationPreference]) {
        ql.registry.registerObject(def as any, '@objectstack/service-automation');
    }
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    for (const id of ['org_1', 'org_2']) await ql.insert('sys_organization', { id, name: id }, SYSTEM);
    for (const { id, email, organization } of ACCOUNTS) {
        await ql.insert('sys_user', { id, name: id, email }, SYSTEM);
        await ql.insert('sys_member', { id: `m_${id}`, user_id: id, organization_id: organization, role: 'member' }, SYSTEM);
    }
    const data = ql;
    const mailed: unknown[] = [];
    const messaging = new MessagingService({ logger: silentLogger, getData: () => data as any });
    messaging.registerChannel(createInboxChannel({ getData: () => data as any }));
    messaging.registerChannel(createEmailChannel({
        getEmail: () => ({ async send(input) { mailed.push(input.to); return { id: `mail_${mailed.length}` }; } }),
        getData: () => data as any,
        store: new NotificationTemplateStore({ getData: () => undefined }),
    }));
    const engine = new AutomationEngine(silentLogger);
    registerNotifyNode(engine, {
        logger: silentLogger,
        getService: (name: string) => (name === 'messaging' ? messaging : name === 'data' ? data : undefined),
    } as any);

    /** Runs a flow of `org_1` with one notify step, and answers what came of it. */
    return async (config: Record<string, unknown>, record?: Record<string, unknown>) => {
        engine.registerFlow('tell', {
            name: 'tell', label: 'Tell', type: 'autolaunched',
            nodes: [
                { id: 'start', type: 'start', label: 'Start' },
                { id: 'tell', type: 'notify', label: 'Tell', config: { title: 'Ready', ...config } },
                { id: 'end', type: 'end', label: 'End' },
            ],
            edges: [{ id: 'e1', source: 'start', target: 'tell' }, { id: 'e2', source: 'tell', target: 'end' }],
        } as any);
        const run = await engine.execute('tell', { tenantId: 'org_1', ...(record ? { object: 'crm_lead', record } : {}) } as any);
        const step = (await engine.listRuns('tell'))[0]?.steps.find((s) => s.nodeId === 'tell');
        const inbox = ((await data.find(INBOX_OBJECT, { fields: ['user_id'] }, SYSTEM)) ?? []).map((r: any) => r.user_id);
        return { success: run.success, message: step?.error?.message ?? '', inbox, mailed };
    };
}

const CEL = (source: string) => ({ dialect: 'cel', source });

describe('[#47530] an address in a notify step, spelled in another letter case', () => {
    it.each([
        ['as the account has it', 'mail@example.com'],
        ['in another letter case', 'Mail@Example.com'],
    ])('reaches the inbox of the user who holds it: %s', async (_label, address) => {
        const run = await boot();
        expect(await run({ recipients: [address] })).toMatchObject({ success: true, inbox: ['u_mail'] });
    });

    it('reaches both channels of a step that names inbox and email', async () => {
        const run = await boot();
        expect(await run({ recipients: ['Mail@Example.com'], channels: ['inbox', 'email'] }))
            .toEqual({ success: true, message: '', inbox: ['u_mail'], mailed: ['mail@example.com'] });
    });

    it('reads the accounts of a whole list at once: one read for the check, one for each of the two deliveries', async () => {
        const run = await boot();
        const engine = ql!;
        const find = engine.find.bind(engine);
        const asked: unknown[] = [];
        engine.find = (async (object: string, query: any, options: any) => {
            if (object === 'sys_user' && query?.where?.email !== undefined) asked.push(query.where.email);
            return find(object, query, options);
        }) as typeof engine.find;
        const out = await run({
            recipients: ['Mail@Example.com', 'nobody@example.com', 'elsewhere@example.com'], channels: ['inbox', 'email'],
        });
        expect(out).toMatchObject({ success: true, inbox: ['u_mail'] });
        expect(asked).toHaveLength(3);
    });

    it.each([['inbox'], ['email']])('names a user when an expression computes it, on %s', async (channel) => {
        const run = await boot();
        const out = await run({ recipients: CEL('record.owner_email'), channels: channel }, { id: 'l1', owner_email: 'Mail@Example.com' });
        expect(out).toMatchObject(channel === 'inbox'
            ? { success: true, inbox: ['u_mail'] }
            : { success: true, mailed: ['mail@example.com'] });
    });

    it('is mailed as written on a step that names email alone and no user holds it', async () => {
        const run = await boot();
        expect(await run({ recipients: ['Nobody@Example.com'], channels: 'email' }))
            .toEqual({ success: true, message: '', inbox: [], mailed: ['Nobody@Example.com'] });
    });

    it('gets one answer when no member of the organization holds it, whether or not another user of the install does', async () => {
        const answers: string[] = [];
        for (const address of ['Nobody@Example.com', 'Elsewhere@Example.com', 'elsewhere@example.com']) {
            const out = await (await boot())({ recipients: [address] });
            expect(out).toMatchObject({ success: false, inbox: [], mailed: [] });
            expect(out.message).toContain(`\`${address}\` (no member of organization 'org_1' holds that address)`);
            answers.push(out.message.split(address).join('ADDRESS'));
            await ql?.destroy();
        }
        expect(new Set(answers).size).toBe(1);
    });
});
