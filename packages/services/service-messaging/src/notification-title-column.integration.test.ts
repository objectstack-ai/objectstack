// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * Setup → Delivery Log and Setup → Notification Events show each
 * notification's TITLE, so two notifications that share a topic are told apart.
 *
 * Every flow step that names no topic sends under `notify`, and the title lived
 * only inside each row's JSON `payload`, which no list can show as a column.
 * Both objects now carry `title`, a text formula over that payload. Pinned on a
 * real `ObjectQL` over `SqlDriver`, through `MessagingService.emit` and
 * `SqlNotificationOutbox`:
 *
 *  1. both lists lead with the column, every view of them, and so does the
 *     phone card, whose body takes a list's first columns;
 *  2. the event's title and its deliveries' title are the title `emit` sent
 *     with, and the topic where it was sent without one;
 *  3. the formula stores no column, so a row written before it shows a title too.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { SysNotification, SysUser } from '@objectstack/platform-objects';
import { MessagingService, NOTIFICATION_EVENT_OBJECT } from './messaging-service.js';
import { SqlNotificationOutbox, DELIVERY_OBJECT } from './sql-outbox.js';
import type { MessagingChannel } from './channel.js';
import { NotificationDelivery, NotificationPreference } from './objects/index.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization, installMemberships } from './default-organization.testkit.js';

const SYS = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as any;
const silent: any = { debug() {}, info() {}, warn() {}, error() {}, fatal() {}, child() { return silent; } };

const columnsOf = (object: unknown, view: string): string[] => (object as any).listViews[view].columns;

describe('both lists show the title', () => {
    it.each([
        ['Delivery Log', NotificationDelivery, 'recent'],
        ['Notification Events', SysNotification, 'recent'],
        ['Notification Events by topic', SysNotification, 'by_topic'],
    ])('%s leads with it, and keeps the topic', (_name, object, view) => {
        expect(columnsOf(object, view)[0]).toBe('title');
        expect(columnsOf(object, view)).toContain('topic');
        expect((object as any).highlightFields[0]).toBe('title');
    });
});

describe('the title is the one the notification was sent with', () => {
    let ql: ObjectQL;
    let driver: SqlDriver;
    let userId: string;
    let messaging: MessagingService;

    beforeAll(async () => {
        driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        ql = new ObjectQL({ logger: silent });
        ql.registerDriver(driver, true);
        await ql.init();
        for (const def of [SysUser, SysNotification, NotificationDelivery, NotificationPreference]) {
            ql.registry.registerObject(def as any, '@objectstack/service-messaging');
        }
        await ql.syncSchemas();
        await installDefaultOrganization(ql as any);
        userId = String((await ql.insert('sys_user', { name: 'Ada', email: 'ada@example.com' }, SYS)).id);
        await installMemberships(ql as any, [userId]);
        messaging = new MessagingService({
            logger: silent,
            getData: () => ql as any,
            outbox: new SqlNotificationOutbox(ql as any, { partitionCount: 1 }),
        });
        messaging.registerChannel({ id: 'inbox', send: async () => { throw new Error('the enqueue path never sends'); } } as MessagingChannel);
    });

    afterAll(async () => {
        try { await ql?.destroy(); } catch { /* noop */ }
    });

    async function titlesOf(payload: Record<string, unknown> | undefined): Promise<{ event: unknown; delivery: unknown }> {
        const { notificationId } = await messaging.emit({ topic: 'notify', audience: [userId], channels: ['inbox'], ...(payload ? { payload } : {}) });
        // `payload` is not asked for: the list's own projection names no `payload` either.
        const event = await ql.findOne(NOTIFICATION_EVENT_OBJECT, { where: { id: notificationId }, fields: ['id', 'title'] }, SYS);
        const delivery = await ql.findOne(DELIVERY_OBJECT, { where: { notification_id: notificationId }, fields: ['id', 'title'] }, SYS);
        return { event: (event as any).title, delivery: (delivery as any).title };
    }

    it('two notifications under one topic read as two titles', async () => {
        expect(await titlesOf({ title: '访客已到访', body: '…' })).toEqual({ event: '访客已到访', delivery: '访客已到访' });
        expect(await titlesOf({ title: 'Badge printed' })).toEqual({ event: 'Badge printed', delivery: 'Badge printed' });
        // A producer's number is sent as its text, and the event reads it the same way.
        expect(await titlesOf({ title: 5 })).toEqual({ event: '5', delivery: '5' });
    });

    it.each([
        ['no payload', undefined],
        ['a payload with no title', { body: 'x' }],
        ['a blank title', { title: '' }],
        ['a null title', { title: null }],
    ])('%s: the topic, which is what the recipient reads', async (_name, payload) => {
        expect(await titlesOf(payload as any)).toEqual({ event: 'notify', delivery: 'notify' });
    });

    it('stores no column', async () => {
        for (const table of [NOTIFICATION_EVENT_OBJECT, DELIVERY_OBJECT]) {
            expect(Object.keys(await driver.getKnex()(table).columnInfo()), table).not.toContain('title');
        }
    });
});
