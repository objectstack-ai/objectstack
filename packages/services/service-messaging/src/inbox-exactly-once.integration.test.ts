// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45146] One notification makes one inbox message for a person, also when two
 * servers attempt its delivery.
 *
 * A claim is a visibility timeout: when a batch outlasts it, another server
 * takes the rows and sends them, and the first server is still sending. The
 * rows here are the shipped objects over the real `ObjectQL`, the real SQL
 * outbox and the real inbox channel, so the UNIQUE index that decides is the
 * one that ships. Each server has its own partition lock, which is what a
 * lock that has expired, or an in-process one, amounts to.
 *
 * ## The overlap is forced, not timed
 *
 * The first inbox insert of server A is the slow one: before it returns, the
 * clock passes the claim's end and server B runs a whole tick. B gets a bounded
 * real wait and not a promise to be done, because it may be waiting for A: on
 * PostgreSQL for the receipt key A's transaction holds, on SQLite for the one
 * connection.
 *
 * ## The dialect axis
 *
 * Every case runs on SQLite, and on PostgreSQL where `OS_TEST_POSTGRES_URL` is
 * set, in a schema of its own; a named skip otherwise. No CI job provisions
 * that variable for this package, so the PostgreSQL cells do not run in CI; the
 * change that landed them carries its local PostgreSQL run.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { IDataEngine } from '@objectstack/spec/contracts';
import { NotificationDispatcher } from './dispatcher.js';
import { createInboxChannel, INBOX_OBJECT, RECEIPT_OBJECT } from './inbox-channel.js';
import { DELIVERY_OBJECT, SqlNotificationOutbox } from './sql-outbox.js';
import { InboxMessage } from './objects/inbox-message.object.js';
import { NotificationDelivery } from './objects/notification-delivery.object.js';
import { NotificationReceipt } from './objects/notification-receipt.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const PG_URL = process.env.OS_TEST_POSTGRES_URL;
const SYS = { context: { isSystem: true } } as const;
const CLAIM_TTL = 5_000;
const USER = 'usr_ann';

const cleanups: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const clean of cleanups.splice(0).reverse()) await clean(); });

async function openDriver(dialect: 'sqlite' | 'postgres'): Promise<SqlDriver> {
    if (dialect === 'sqlite') {
        const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
        await driver.connect();
        cleanups.push(() => driver.disconnect());
        return driver;
    }
    const schema = `inbox_once_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
    const admin = new SqlDriver({ client: 'pg', connection: PG_URL! });
    await admin.connect();
    await admin.execute(`CREATE SCHEMA ${schema}`);
    const driver = new SqlDriver({ client: 'pg', connection: PG_URL!, searchPath: [schema], pool: { min: 0, max: 6 } });
    await driver.connect();
    cleanups.push(async () => {
        await driver.disconnect();
        await admin.execute(`DROP SCHEMA ${schema} CASCADE`);
        await admin.disconnect();
    });
    return driver;
}

/** `ql` as one server's inbox channel reaches it, `onInsert` run around each insert. */
function observed(ql: ObjectQL, onInsert: (object: string, insert: () => Promise<any>, context: any) => Promise<any>): IDataEngine {
    return new Proxy(ql as any, {
        get(target, key) {
            const member = target[key];
            if (typeof member !== 'function') return member;
            if (key !== 'insert') return member.bind(target);
            return (object: string, row: unknown, options: any) =>
                onInsert(object, () => member.call(target, object, row, options), options.context);
        },
    }) as IDataEngine;
}

async function boot(dialect: 'sqlite' | 'postgres') {
    const ql = new ObjectQL();
    ql.registerDriver(await openDriver(dialect), true);
    for (const object of [NotificationDelivery, InboxMessage, NotificationReceipt]) {
        ql.registry.registerObject(object as any, '@objectstack/service-messaging');
    }
    await installDefaultOrganization(ql as any);

    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 24, 9, 0) });
    cleanups.push(() => { vi.useRealTimers(); });

    const outbox = new SqlNotificationOutbox(ql as unknown as IDataEngine, { partitionCount: 1 });
    const warnings: string[] = [];
    const server = (nodeId: string, data: IDataEngine = ql as unknown as IDataEngine) => {
        const inbox = createInboxChannel({ getData: () => data });
        return new NotificationDispatcher({
            nodeId,
            outbox,
            channels: { getChannel: (id) => (id === 'inbox' ? inbox : undefined) },
            channelContext: { logger: { info() {}, warn: (m: string) => { warnings.push(m); }, error() {} } } as any,
            claimTtlMs: CLAIM_TTL,
            partitionCount: 1,
        });
    };
    return {
        ql,
        outbox,
        warnings,
        server,
        enqueue: (notificationId: string, extra: Record<string, unknown> = {}) => outbox.enqueue({
            notificationId, recipientId: USER, channel: 'inbox', organizationId: DEFAULT_ORGANIZATION_ID,
            payload: { title: notificationId }, ...extra,
        } as any),
        /** The delivery is attempted again: its claim ended before its ack. */
        async reopen(where: Record<string, unknown> = {}) {
            await ql.update(DELIVERY_OBJECT, { status: 'pending', attempts: 0 }, { where: { status: 'success', ...where }, multi: true, ...SYS } as any);
        },
        messages: async () => (await ql.find(INBOX_OBJECT, {}, SYS)).map((m: any) => m.notification_id).sort(),
        receipts: async () => (await ql.find(RECEIPT_OBJECT, {}, SYS)).map((r: any) => [r.notification_id, r.state]).sort(),
        deliveries: async () => (await ql.find(DELIVERY_OBJECT, {}, SYS)).map((d: any) => d.status).sort(),
    };
}

for (const dialect of ['sqlite', 'postgres'] as const) {
    describe.skipIf(dialect === 'postgres' && !PG_URL)(`one inbox message per notification and person (${dialect})`, () => {
        /** Server A's first inbox insert outlasts the claim while server B runs a tick. */
        async function overlap(rig: Awaited<ReturnType<typeof boot>>) {
            const b = rig.server('b');
            // B is another process: its tick must not run inside A's transaction.
            const outsideA = AsyncLocalStorage.snapshot();
            let bTick: Promise<unknown> | undefined;
            const a = rig.server('a', observed(rig.ql, async (object, insert) => {
                const created = await insert();
                if (object === INBOX_OBJECT && !bTick) {
                    vi.setSystemTime(Date.now() + CLAIM_TTL + 1);
                    bTick = outsideA(() => b.tick());
                    await Promise.race([bTick, new Promise((resolve) => setTimeout(resolve, 300))]);
                }
                return created;
            }));
            await a.tick();
            await bTick;
            // Whatever either server left behind: one more tick each, past any claim.
            vi.setSystemTime(Date.now() + CLAIM_TTL + 1);
            await b.tick();
            await a.tick();
        }

        it('a batch that outlasts its claim is written once by the two servers', async () => {
            const rig = await boot(dialect);
            for (const n of ['n1', 'n2', 'n3']) await rig.enqueue(n);

            await overlap(rig);

            expect(await rig.messages()).toEqual(['n1', 'n2', 'n3']);
            expect(await rig.receipts()).toEqual([['n1', 'delivered'], ['n2', 'delivered'], ['n3', 'delivered']]);
            expect(await rig.deliveries()).toEqual(['success', 'success', 'success']);
        });

        it('a digest whose send outlasts its claim is written once by the two servers', async () => {
            const rig = await boot(dialect);
            for (const n of ['n1', 'n2', 'n3']) {
                await rig.enqueue(n, { digestKey: `${USER}|inbox|w`, notBefore: Date.now() });
                vi.setSystemTime(Date.now() + 10);
            }

            await overlap(rig);

            expect(await rig.messages()).toHaveLength(1);
            expect(await rig.receipts()).toHaveLength(1);
            expect(await rig.deliveries()).toEqual(['success', 'success', 'success']);
        });

        it('a second attempt ends as success, and a message already read stays read', async () => {
            const rig = await boot(dialect);
            await rig.enqueue('n1');
            await rig.server('a').tick();
            await rig.ql.update(RECEIPT_OBJECT, { state: 'read' }, { where: { notification_id: 'n1' }, multi: true, ...SYS } as any);
            await rig.reopen();

            await rig.server('b').tick();

            expect(await rig.deliveries()).toEqual(['success']);
            expect(await rig.messages()).toEqual(['n1']);
            expect(await rig.receipts()).toEqual([['n1', 'read']]);
        });

        it('a digest that a late notification has joined is sent, and one that lost a row is not', async () => {
            const rig = await boot(dialect);
            const digest = async (n: string) => {
                await rig.enqueue(n, { digestKey: `${USER}|inbox|w`, notBefore: Date.now() });
                vi.setSystemTime(Date.now() + 10);
            };
            await digest('n1');
            await digest('n2');
            await rig.server('a').tick();
            // n1's ack landed and n2's did not.
            await rig.reopen({ notification_id: 'n2' });
            await rig.server('b').tick();
            expect(await rig.messages()).toEqual(['n2']);

            await rig.reopen();
            await digest('n3');
            await rig.server('b').tick();
            expect(await rig.messages()).toEqual(['n2', 'n3']);
            expect(await rig.deliveries()).toEqual(['success', 'success', 'success']);
        });

        it('a message whose insert fails leaves no receipt, so the next attempt delivers it', async () => {
            const rig = await boot(dialect);
            await rig.enqueue('n1');
            await rig.server('a', observed(rig.ql, async (object, insert) => {
                const created = await insert();
                if (object === INBOX_OBJECT) throw new Error('connection reset');
                return created;
            })).tick();
            expect(await rig.messages()).toEqual([]);
            expect(await rig.receipts()).toEqual([]);

            vi.setSystemTime(Date.now() + 60 * 60_000);
            await rig.server('a').tick();

            expect(await rig.messages()).toEqual(['n1']);
            expect(await rig.receipts()).toEqual([['n1', 'delivered']]);
        });

        it('a receipt refused for any other reason does not cost the message', async () => {
            const rig = await boot(dialect);
            await rig.enqueue('n1');
            await rig.server('a', observed(rig.ql, async (object, insert, context) => {
                if (object !== RECEIPT_OBJECT) return insert();
                // A real refusal by the database, so PostgreSQL ends the transaction.
                return rig.ql.execute('INSERT INTO no_such_table VALUES (1)', { transaction: context.transaction });
            })).tick();

            expect(await rig.deliveries()).toEqual(['success']);
            expect(await rig.messages()).toEqual(['n1']);
            expect(await rig.receipts()).toEqual([]);
            expect(rig.warnings.join('\n')).toContain('inbox row stands');
        });
    });
}
