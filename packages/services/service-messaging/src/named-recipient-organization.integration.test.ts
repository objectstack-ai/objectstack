// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * An in-app message reaches members of its own organization only (ADR-0131,
 * the organization wall): a recipient an emit names directly — a user id, a
 * `user:` id or an email address — is resolved in the emitting organization.
 *
 * Over a real `ObjectQL` on `SqlDriver` (better-sqlite3) holding two
 * organizations and a real `MessagingService` with the inbox channel:
 *
 *  - a named user who is a member of the emitting organization gets the
 *    message, on the inline fan-out and through the outbox;
 *  - a named user who is not a member of it gets nothing, in each spelling;
 *  - an address no user holds is kept as it was named, so a channel that
 *    addresses it (email) still can — it names no one's inbox.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysMember, SysNotification } from '@objectstack/platform-objects';
import type { ExecutionContext } from '@objectstack/spec/kernel';
import { MessagingService } from './messaging-service.js';
import { createInboxChannel, INBOX_OBJECT } from './inbox-channel.js';
import { SqlNotificationOutbox, DELIVERY_OBJECT } from './sql-outbox.js';
import { InboxMessage, NotificationDelivery, NotificationPreference, NotificationReceipt } from './objects/index.js';

const SYSTEM = { context: { isSystem: true } as ExecutionContext };

// Declared as the platform declares them: better-auth owns both tables, so the
// registration injects no organization column.
const SYS_ORGANIZATION = { name: 'sys_organization', label: 'Organization', managedBy: 'better-auth', fields: { name: { type: 'text', label: 'Name' } } };
const SYS_USER = {
    name: 'sys_user', label: 'User', managedBy: 'better-auth',
    fields: { name: { type: 'text', label: 'Name' }, email: { type: 'text', label: 'Email' } },
};

const silentLogger: any = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} };
silentLogger.child = () => silentLogger;

let engine: ObjectQL | undefined;

afterEach(async () => {
    try { await engine?.destroy(); } catch { /* noop */ }
    engine = undefined;
});

/** `u_inside` is a member of org_a; `u_outside` of org_b only, when org_b exists. */
async function boot(organizations: readonly string[] = ['org_a', 'org_b']): Promise<ObjectQL> {
    const ql = new ObjectQL();
    ql.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await ql.init();
    for (const def of [SYS_ORGANIZATION, SYS_USER, SysMember, SysNotification, InboxMessage, NotificationReceipt, NotificationDelivery, NotificationPreference]) {
        ql.registry.registerObject(def as any, '@objectstack/service-messaging');
    }
    await ql.syncSchemas();
    ql.setTenancyPostureProvider(() => 'single');
    for (const id of organizations) await ql.insert('sys_organization', { id, name: id }, SYSTEM);
    for (const id of ['u_inside', 'u_outside']) {
        await ql.insert('sys_user', { id, name: id, email: `${id}@example.test` }, SYSTEM);
    }
    await ql.insert('sys_member', { id: 'm1', user_id: 'u_inside', organization_id: 'org_a', role: 'member' }, SYSTEM);
    if (organizations.includes('org_b')) {
        await ql.insert('sys_member', { id: 'm2', user_id: 'u_outside', organization_id: 'org_b', role: 'member' }, SYSTEM);
    }
    engine = ql;
    return ql;
}

function inline(ql: ObjectQL): MessagingService {
    const messaging = new MessagingService({ logger: silentLogger, getData: () => ql as any });
    messaging.registerChannel(createInboxChannel({ getData: () => ql as any }));
    return messaging;
}

async function inboxOwners(ql: ObjectQL): Promise<string[]> {
    const rows = (await ql.find(INBOX_OBJECT, { fields: ['user_id'] }, SYSTEM)) ?? [];
    return rows.map((r: Record<string, unknown>) => String(r.user_id)).sort();
}

const MESSAGE = { topic: 'notify', organizationId: 'org_a', channels: ['inbox'], payload: { title: 'Hello', body: 'A message.' } };

describe('an in-app message reaches members of its own organization only', () => {
    it('a named member of the emitting organization gets the message', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, audience: ['u_inside'] });

        expect(result.delivered).toBe(1);
        expect(await inboxOwners(ql)).toEqual(['u_inside']);
    });

    it('a named user outside the emitting organization gets nothing, by id and by user: id', async () => {
        const ql = await boot();
        for (const audience of [['u_outside'], ['user:u_outside']]) {
            const result = await inline(ql).emit({ ...MESSAGE, audience });
            expect(result.deliveries).toEqual([]);
        }
        expect(await inboxOwners(ql)).toEqual([]);
    });

    it('a named user outside the emitting organization gets nothing by email: the address is kept as one no user holds', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, audience: ['u_outside@example.test'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['u_outside@example.test']);
        expect(await inboxOwners(ql)).not.toContain('u_outside');
    });

    it('a named member is reached by email as by id', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, audience: ['u_inside@example.test'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['u_inside']);
        expect(await inboxOwners(ql)).toEqual(['u_inside']);
    });

    it('one audience naming both reaches the member alone', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, audience: ['u_outside', 'u_inside', 'user:u_outside'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['u_inside']);
        expect(await inboxOwners(ql)).toEqual(['u_inside']);
    });

    it('the same audience from the other organization reaches that organization\'s member alone', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, organizationId: 'org_b', audience: ['u_outside', 'u_inside'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['u_outside']);
        expect(await inboxOwners(ql)).toEqual(['u_outside']);
    });

    it('an emit naming no organization resolves named recipients in the organization that owns it', async () => {
        // `single` with one organization: the engine stamps the sole one on
        // the event row (ADR-0131 D9), and the named recipients resolve there.
        const ql = await boot(['org_a']);
        const { organizationId: _none, ...unowned } = MESSAGE;
        const result = await inline(ql).emit({ ...unowned, audience: ['u_outside', 'u_inside'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['u_inside']);
        expect(await inboxOwners(ql)).toEqual(['u_inside']);
    });

    it('through the outbox: a delivery row is written for the member and none for the outsider', async () => {
        const ql = await boot();
        const outbox = new SqlNotificationOutbox(ql as any, { partitionCount: 1 });
        const messaging = new MessagingService({ logger: silentLogger, getData: () => ql as any, outbox });
        messaging.registerChannel(createInboxChannel({ getData: () => ql as any }));

        const result = await messaging.emit({ ...MESSAGE, audience: ['u_outside', 'u_inside'] });

        expect(result.enqueued).toBe(1);
        const rows = (await ql.find(DELIVERY_OBJECT, { fields: ['recipient_id'] }, SYSTEM)) ?? [];
        expect(rows.map((r: Record<string, unknown>) => r.recipient_id)).toEqual(['u_inside']);
    });

    it('an address no user holds is kept as named, and lands in no user\'s inbox', async () => {
        const ql = await boot();
        const result = await inline(ql).emit({ ...MESSAGE, audience: ['nobody@example.test'] });

        expect(result.deliveries.map((d) => d.recipient)).toEqual(['nobody@example.test']);
        expect((await inboxOwners(ql)).filter((id) => id.startsWith('u_'))).toEqual([]);
    });
});
