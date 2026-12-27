// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0093 D8.1] Whoever gets an organization's notices is a member of it,
 * asked again at the two places a notice waits after the emit judged its
 * recipient (`named-recipient-organization.integration.test.ts`): the outbox,
 * where a delivery waits for a retry, quiet hours or a digest window, and the
 * inbox, where the row waits for its reader.
 *
 * Over a real `ObjectQL` on `SqlDriver` (better-sqlite3), the SQL outbox, the
 * real dispatcher and `RecipientResolver`:
 *
 *  - a queued delivery to a person who has left is sent on no channel and ends
 *    `suppressed` with a plain reason, alone and in a digest;
 *  - one membership read per claimed batch, and none for a batch that names no
 *    organization;
 *  - an unreadable membership neither sends nor drops: the delivery is sent
 *    once the read answers, and no attempt was spent on it;
 *  - the data door serves a person the inbox rows and receipts of the
 *    organizations they are in, and marking read is bounded the same way.
 */

import { describe, it, expect, afterEach, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysNotification } from '@objectstack/platform-objects';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import type { MessagingChannel } from './channel.js';
import { DEPARTED_RECIPIENT_REASON, NotificationDispatcher } from './dispatcher.js';
import { INBOX_OBJECT, RECEIPT_OBJECT } from './inbox-channel.js';
import { installInboxOrganizationReadGate } from './inbox-organization-read-gate.js';
import { MessagingService } from './messaging-service.js';
import { RecipientResolver } from './recipient-resolver.js';
import { SqlNotificationOutbox, DELIVERY_OBJECT } from './sql-outbox.js';
import { InboxMessage, NotificationDelivery, NotificationPreference, NotificationReceipt } from './objects/index.js';

type Row = Record<string, any>;
const SYSTEM = { context: { isSystem: true } as ExecutionContext };
const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } },
};

const drivers = new WeakMap<ObjectQL, SqlDriver>();
const knexOf = (ql: ObjectQL): any => (drivers.get(ql) as any).knex;

let engine: ObjectQL | undefined;
afterEach(async () => {
    vi.useRealTimers();
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** `u_stays` and `u_leaves` are users; `members` holds the `sys_member` rows, `[user, organization]`. */
async function boot(members: ReadonlyArray<readonly [string, string]>, opts: { withoutMembers?: boolean } = {}): Promise<ObjectQL> {
    const ql = new ObjectQL();
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    drivers.set(ql, driver);
    ql.registerDriver(driver, true);
    await ql.init();
    for (const def of [
        SYS_ORGANIZATION, SYS_USER, ...(opts.withoutMembers ? [] : [SysMember]),
        SysNotification, InboxMessage, NotificationReceipt, NotificationDelivery, NotificationPreference,
    ]) ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    await ql.syncSchemas();
    // The organization column was nullable before a row had to name one.
    for (const table of [INBOX_OBJECT, RECEIPT_OBJECT, DELIVERY_OBJECT]) {
        await (driver as any).knex.schema.alterTable(table, (t: any) => t.setNullable('organization_id'));
    }
    ql.setTenancyPostureProvider(() => 'single');
    for (const id of ['org_a', 'org_b']) await ql.insert('sys_organization', { id, name: id }, SYSTEM);
    for (const id of ['u_stays', 'u_leaves']) await ql.insert('sys_user', { id, name: id, email: `${id}@example.test` }, SYSTEM);
    for (const [user_id, organization_id] of members) {
        await ql.insert('sys_member', { id: `m_${user_id}_${organization_id}`, user_id, organization_id, role: 'member' }, SYSTEM);
    }
    engine = ql;
    return ql;
}

/** Leave the row `id` of `object` naming no organization, as a database of an earlier release may hold one. */
const unown = (ql: ObjectQL, object: string, id: string) => knexOf(ql)(object).where({ id }).update({ organization_id: null });

const CLAIM_TTL = 60_000;

/** The outbox, one recording channel per id, and a dispatcher ticked by hand on a movable clock. */
function delivery(ql: ObjectQL, reads: { fail?: boolean } = {}) {
    const sent: Array<{ channel: string; recipient: string; title: string }> = [];
    const membershipReads: Row[] = [];
    const warnings: string[] = [];
    const data = new Proxy(ql as any, {
        get(target, key) {
            if (key !== 'find') return typeof target[key] === 'function' ? target[key].bind(target) : target[key];
            return async (object: string, query: Row, options: unknown) => {
                if (object === 'sys_member') {
                    // The one-person reads are the standing's, asked only of a person found outside.
                    if (Array.isArray(query?.where?.user_id?.$in)) membershipReads.push(query);
                    if (reads.fail) throw new Error('store down');
                }
                return target.find(object, query, options);
            };
        },
    });
    const channel = (id: string): MessagingChannel => ({
        id,
        async send(_ctx, { notification, recipient }) {
            sent.push({ channel: id, recipient, title: notification.title });
            return { ok: true };
        },
    });
    const channels = ['inbox', 'email', 'slack'].map(channel);
    const outbox = new SqlNotificationOutbox(ql as any, { partitionCount: 1 });
    const dispatcher = new NotificationDispatcher({
        nodeId: 'node-test', outbox, partitionCount: 1, intervalMs: 10_000, claimTtlMs: CLAIM_TTL,
        channels: { getChannel: (id) => channels.find((c) => c.id === id) },
        channelContext: { logger: { info() {}, warn() {}, error() {} } } as never,
        recipients: new RecipientResolver({ getData: () => data, logger: { warn: (m) => warnings.push(String(m)) } }),
    });
    let n = 0;
    const enqueue = async (recipientId: string, organizationId: string | undefined, over: Row = {}) => {
        const id = await outbox.enqueue({
            notificationId: `n${++n}`, recipientId, channel: 'email', topic: 'approval.requested',
            payload: { title: `to ${recipientId} of ${organizationId ?? 'none'}` },
            organizationId: organizationId ?? 'org_a', ...over,
        } as never);
        if (!organizationId) await unown(ql, DELIVERY_OBJECT, id);
    };
    const rows = async (): Promise<Row[]> => ql.find(DELIVERY_OBJECT, { orderBy: [{ field: 'notification_id', order: 'asc' }] } as never, SYSTEM) as never;
    return { sent, membershipReads, warnings, dispatcher, enqueue, rows };
}

describe('a queued delivery is sent to a current member of the organization it names', () => {
    it('one whose recipient has left goes out on no channel, ends `suppressed` with the reason, and is not tried again', async () => {
        const ql = await boot([['u_stays', 'org_a'], ['u_leaves', 'org_b']]);
        const d = delivery(ql);
        for (const channel of ['email', 'slack', 'inbox']) await d.enqueue('u_leaves', 'org_a', { channel });
        await d.enqueue('u_stays', 'org_a');

        await d.dispatcher.tick();
        await d.dispatcher.tick();

        expect(d.sent).toEqual([{ channel: 'email', recipient: 'u_stays', title: 'to u_stays of org_a' }]);
        const rows = await d.rows();
        expect(rows.map((r) => [r.recipient_id, r.status])).toEqual([
            ['u_leaves', 'suppressed'], ['u_leaves', 'suppressed'], ['u_leaves', 'suppressed'], ['u_stays', 'success'],
        ]);
        for (const row of rows.filter((r) => r.status === 'suppressed')) expect(row.error).toBe(DEPARTED_RECIPIENT_REASON);
        expect(d.membershipReads, 'one membership read for the batch').toHaveLength(1);
    });

    it('in a digest, the notices of the organization they left are not in the message', async () => {
        const ql = await boot([['u_stays', 'org_a'], ['u_leaves', 'org_b']]);
        const d = delivery(ql);
        const digestKey = 'u_leaves|email|w1';
        await d.enqueue('u_leaves', 'org_a', { digestKey });
        await d.enqueue('u_leaves', 'org_b', { digestKey });
        await d.enqueue('u_leaves', 'org_a', { digestKey });

        await d.dispatcher.tick();

        expect(d.sent).toEqual([{ channel: 'email', recipient: 'u_leaves', title: 'to u_leaves of org_b' }]);
        expect((await d.rows()).map((r) => r.status)).toEqual(['suppressed', 'success', 'suppressed']);
        expect(d.membershipReads).toHaveLength(1);
    });

    it('kept as they are: a delivery naming no organization, and a recipient that is no user', async () => {
        const ql = await boot([['u_stays', 'org_a']]);
        const d = delivery(ql);
        await d.enqueue('u_leaves', undefined);
        await d.dispatcher.tick();
        expect(d.membershipReads, 'a batch naming no organization reads no membership').toEqual([]);
        await d.enqueue('partner@elsewhere.test', 'org_a');
        await d.enqueue('+15550100', 'org_a');
        await d.dispatcher.tick();
        expect(d.sent.map((s) => s.recipient).sort()).toEqual(['+15550100', 'partner@elsewhere.test', 'u_leaves']);
        expect(d.membershipReads).toHaveLength(1);
    });

    it.each([
        ['no `sys_member` object', { withoutMembers: true }],
        ['no membership of any organization', {}],
    ] as const)('kept as they are: a deployment that keeps no memberships (%s)', async (_what, opts) => {
        const ql = await boot([], opts);
        const d = delivery(ql);
        await d.enqueue('u_leaves', 'org_a');
        await d.dispatcher.tick();
        expect(d.sent.map((s) => s.recipient)).toEqual(['u_leaves']);
        expect((await d.rows()).map((r) => r.status)).toEqual(['success']);
    });

    it('an organization whose last member left has no member, so nobody is sent its notices', async () => {
        const ql = await boot([['u_stays', 'org_b']]);
        const d = delivery(ql);
        await d.enqueue('u_leaves', 'org_a');
        await d.dispatcher.tick();
        expect(d.sent).toEqual([]);
        expect((await d.rows()).map((r) => r.status)).toEqual(['suppressed']);
    });

    it('a membership that cannot be read neither sends nor drops: no attempt is spent, and it goes out once the read answers', async () => {
        const ql = await boot([['u_stays', 'org_a']]);
        const reads = { fail: true };
        const d = delivery(ql, reads);
        await d.enqueue('u_stays', 'org_a');
        await d.enqueue('u_leaves', undefined);

        await d.dispatcher.tick();
        expect(d.sent.map((s) => s.recipient), 'a delivery naming no organization is not held').toEqual(['u_leaves']);
        expect((await d.rows()).find((r) => r.recipient_id === 'u_stays')).toMatchObject({ status: 'in_flight', attempts: 0 });
        expect(d.warnings.join('\n')).toContain('could not be read');

        reads.fail = false;
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + CLAIM_TTL + 1 }); // past the claim's timeout
        await d.dispatcher.tick();
        expect(d.sent.map((s) => s.recipient).sort()).toEqual(['u_leaves', 'u_stays']);
        expect((await d.rows()).find((r) => r.recipient_id === 'u_stays')).toMatchObject({ status: 'success', attempts: 1 });
    });
});

/** The context a request of `u_leaves` carries: a member of `memberOf`. */
const reader = (memberOf: string[] | undefined, extra: Row = {}): ExecutionContext =>
    ({ userId: 'u_leaves', positions: [], permissions: [], isSystem: false, ...(memberOf ? { accessible_org_ids: memberOf } : {}), ...extra }) as never;

describe('the data door serves a person the inbox rows of the organizations they are a member of', () => {
    async function inbox(): Promise<ObjectQL> {
        const ql = await boot([['u_stays', 'org_a'], ['u_leaves', 'org_b']]);
        expect(installInboxOrganizationReadGate(ql as never)).toBe(true);
        for (const org of ['org_a', 'org_b', null]) {
            const id = org ?? 'none';
            await ql.insert(INBOX_OBJECT, { id: `msg_${id}`, user_id: 'u_leaves', notification_id: `n_${id}`, title: id, organization_id: org ?? 'org_a' }, SYSTEM);
            await ql.insert(RECEIPT_OBJECT, { id: `rcp_${id}`, user_id: 'u_leaves', notification_id: `n_${id}`, channel: 'inbox', state: 'delivered', organization_id: org ?? 'org_a' }, SYSTEM);
            if (org) continue;
            await unown(ql, INBOX_OBJECT, `msg_${id}`);
            await unown(ql, RECEIPT_OBJECT, `rcp_${id}`);
        }
        return ql;
    }
    /** What `context` is served of `object`, by list, by id, by count and by aggregate. */
    async function served(ql: ObjectQL, object: string, prefix: string, context: ExecutionContext) {
        const listed = (await ql.find(object, { fields: ['id'] } as never, { context }) as Row[]).map((r) => String(r.id).replace(prefix, '')).sort();
        const byId: string[] = [];
        for (const id of ['none', 'org_a', 'org_b']) {
            if (await ql.findOne(object, { where: { id: `${prefix}${id}` } } as never, { context })) byId.push(id);
        }
        const groups = await ql.aggregate(object, {
            groupBy: ['user_id'], aggregations: [{ function: 'count', alias: 'n' }], context,
        } as never) as Row[];
        const counted = await ql.count(object, { context } as never);
        expect([byId, counted, Number(groups[0]?.n ?? 0)], 'every read answers alike').toEqual([listed, listed.length, listed.length]);
        return listed;
    }

    it.each([
        ['a member of another organization', reader(['org_b']), ['none', 'org_b']],
        ['a member of both', reader(['org_a', 'org_b']), ['none', 'org_a', 'org_b']],
        ['a member of no organization', reader([]), []],
        ['a platform administrator', reader([], { posture: 'PLATFORM_ADMIN' }), ['none', 'org_a', 'org_b']],
        ['a context that carries no membership set', reader(undefined), ['none', 'org_a', 'org_b']],
        ['the system', { isSystem: true } as ExecutionContext, ['none', 'org_a', 'org_b']],
    ] as const)('%s', async (_who, context, expected) => {
        const ql = await inbox();
        expect(await served(ql, INBOX_OBJECT, 'msg_', context)).toEqual(expected);
        expect(await served(ql, RECEIPT_OBJECT, 'rcp_', context)).toEqual(expected);
    });

    it('marking read is bounded as the list is: a notice of another organization is one they were never sent', async () => {
        const ql = await inbox();
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as never, getData: () => ql as never });
        const states = async () => Object.fromEntries((await ql.find(RECEIPT_OBJECT, {} as never, SYSTEM) as Row[]).map((r) => [String(r.id), r.state]));
        const all = ['n_org_a', 'n_org_b', 'n_none'];

        expect(await messaging.markRead('u_leaves', ['n_org_a'], { organizations: ['org_b'] })).toEqual({ success: true, readCount: 0 });
        expect(await states()).toEqual({ rcp_org_a: 'delivered', rcp_org_b: 'delivered', rcp_none: 'delivered' });
        expect(await messaging.markAllRead('u_leaves', { organizations: ['org_b'] })).toEqual({ success: true, readCount: 2 });
        expect(await states()).toEqual({ rcp_org_a: 'delivered', rcp_org_b: 'read', rcp_none: 'read' });
        // The plugin-facing pair reads the bound off its caller.
        expect(await messaging.markReadAsCaller(reader(['org_b']), all)).toEqual({ success: true, readCount: 2 });
        expect(await messaging.markAllReadAsCaller(reader(['org_a']))).toEqual({ success: true, readCount: 1 });
        // No receipt yet: the delivery check is bounded too, so none is written.
        await ql.insert('sys_notification', { id: 'n_org_a', topic: 'notify', organization_id: 'org_a' }, SYSTEM);
        await ql.delete(RECEIPT_OBJECT, { where: { id: 'rcp_org_a' }, ...SYSTEM } as never);
        expect(await messaging.markRead('u_leaves', ['n_org_a'], { organizations: ['org_b'] })).toEqual({ success: true, readCount: 0 });
        expect(await messaging.markRead('u_leaves', ['n_org_a'])).toEqual({ success: true, readCount: 1 });
    });
});
