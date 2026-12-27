// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * A delivery row keeps the record-change chain it was enqueued in, and
 * everything the dispatcher does for that row runs in that chain: the claim,
 * the send and the ack. So the limit `@objectstack/service-automation` puts on
 * a chain counts the same through a delivery queue as without one.
 *
 * The status writes are observed on a REAL engine (`ObjectQL` + `SqlDriver`,
 * better-sqlite3 `:memory:`), by an `afterUpdate` hook: that is where a
 * record-change trigger sits, and what it reads is the scope the write ran in.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import {
    RECORD_CHANGE_CHAIN_WINDOW_MS,
    currentRecordChangeChain,
    runInRecordChangeChain,
    type RecordChangeChain,
} from '@objectstack/core';
import type { MessagingChannel } from './channel.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { NotificationDispatcher } from './dispatcher.js';
import { HttpDispatcher } from './http-dispatcher.js';
import type { IHttpOutbox } from './http-outbox.js';
import { MemoryHttpOutbox } from './memory-http-outbox.js';
import { MemoryNotificationOutbox } from './memory-outbox.js';
import { HttpDelivery } from './objects/http-delivery.object.js';
import { NotificationDelivery } from './objects/notification-delivery.object.js';
import type { INotificationOutbox } from './outbox.js';
import { SqlHttpOutbox } from './sql-http-outbox.js';
import { SqlNotificationOutbox } from './sql-outbox.js';

const TTL = 60_000;
const CLAIM = { nodeId: 'n', limit: 10, claimTtlMs: TTL };

const link = (depth: number, over: Partial<RecordChangeChain> = {}): RecordChangeChain =>
    ({ depth, flows: [`flow_${depth}`], at: Date.now(), ...over });

let engine: ObjectQL | undefined;
afterEach(async () => {
    try { await engine?.destroy(); } catch { /* already down */ }
    engine = undefined;
});

/** One status write, as a trigger on the object would see it. */
interface StatusWrite { readonly id: unknown; readonly status: unknown; readonly depth: number | undefined }

async function bootEngine(object: unknown, name: string): Promise<{ engine: ObjectQL; writes: StatusWrite[] }> {
    engine = new ObjectQL();
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(object as never, '@objectstack/service-messaging');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const writes: StatusWrite[] = [];
    engine.registerHook('afterUpdate', async (ctx: any) => {
        const row = ctx.result ?? {};
        writes.push({ id: row.id ?? ctx.input?.id, status: row.status, depth: currentRecordChangeChain()?.depth });
    }, { object: name });
    return { engine, writes };
}

const sqlNotifications = async () => {
    const booted = await bootEngine(NotificationDelivery, 'sys_notification_delivery');
    return { ...booted, outbox: new SqlNotificationOutbox(booted.engine as never, { partitionCount: 1 }) };
};
const sqlHttp = async () => {
    const booted = await bootEngine(HttpDelivery, 'sys_http_delivery');
    return { ...booted, outbox: new SqlHttpOutbox(booted.engine as never, { partitionCount: 1 }) };
};

const enqueueNotification = (
    outbox: INotificationOutbox, id: string, chain?: RecordChangeChain, digestKey?: string,
) => runInRecordChangeChain(chain, () => outbox.enqueue({
    notificationId: id, recipientId: 'u1', channel: 'inbox', payload: { title: id, body: '' }, digestKey,
}));
const enqueueHttp = (outbox: IHttpOutbox, id: string, chain?: RecordChangeChain) =>
    runInRecordChangeChain(chain, () => outbox.enqueue({
        source: 'flow', refId: 'r1', dedupKey: id, url: 'https://receiver.example/r1', payload: { id },
    }));

const notificationStores: Array<[string, () => Promise<INotificationOutbox>]> = [
    ['MemoryNotificationOutbox', async () => new MemoryNotificationOutbox(1)],
    ['SqlNotificationOutbox', async () => (await sqlNotifications()).outbox],
];
const httpStores: Array<[string, () => Promise<IHttpOutbox>]> = [
    ['MemoryHttpOutbox', async () => new MemoryHttpOutbox()],
    ['SqlHttpOutbox', async () => (await sqlHttp()).outbox],
];

describe.each(notificationStores)('%s: the chain on a notification delivery', (_name, create) => {
    /** Dispatch what is queued, and report the chain depth each send ran at. */
    async function dispatch(outbox: INotificationOutbox): Promise<Array<number | undefined>> {
        const sent: Array<number | undefined> = [];
        const channel = {
            id: 'inbox',
            async send() { sent.push(currentRecordChangeChain()?.depth); return { ok: true }; },
        } as unknown as MessagingChannel;
        await new NotificationDispatcher({
            nodeId: 'n', outbox, partitionCount: 1,
            channels: { getChannel: () => channel }, channelContext: {} as never,
        }).tick();
        return sent;
    }

    it('is handed back by claim() as it was at enqueue, and is absent outside every chain', async () => {
        const outbox = await create();
        const chain = link(3);
        const inside = await enqueueNotification(outbox, 'inside', chain);
        const outside = await enqueueNotification(outbox, 'outside');
        const claimed = await outbox.claim(CLAIM);
        expect(claimed.find((r) => r.id === inside)?.recordChangeChain).toEqual(chain);
        expect(claimed.find((r) => r.id === outside)?.recordChangeChain).toBeUndefined();
    });

    it('is the chain the send runs in, one row at a time', async () => {
        const outbox = await create();
        await enqueueNotification(outbox, 'a', link(3));
        await enqueueNotification(outbox, 'b');
        await enqueueNotification(outbox, 'c', link(7));
        expect((await dispatch(outbox)).sort()).toEqual([3, 7, undefined]);
    });

    it('no longer counts once its newest link is as old as the window', async () => {
        const outbox = await create();
        await enqueueNotification(outbox, 'a', link(3, { at: Date.now() - RECORD_CHANGE_CHAIN_WINDOW_MS + 400 }));
        await new Promise((resolve) => setTimeout(resolve, 500));
        expect(await dispatch(outbox)).toEqual([undefined]);
    });

    it('is the deepest one of the group for a digest', async () => {
        const outbox = await create();
        await enqueueNotification(outbox, 'a', link(3), 'k');
        await enqueueNotification(outbox, 'b', link(7), 'k');
        await enqueueNotification(outbox, 'c', undefined, 'k');
        expect(await dispatch(outbox)).toEqual([7]);
    });
});

describe.each(httpStores)('%s: the chain on an HTTP delivery', (_name, create) => {
    it('is handed back by claim(), and is the chain the call runs in', async () => {
        const outbox = await create();
        const chain = link(4);
        await enqueueHttp(outbox, 'a', chain);
        await enqueueHttp(outbox, 'b');
        const sent: Array<number | undefined> = [];
        await new HttpDispatcher({
            nodeId: 'n', outbox, partitionCount: 1,
            fetchImpl: (async () => {
                sent.push(currentRecordChangeChain()?.depth);
                return new Response('ok');
            }) as never,
        }).tick();
        expect(sent.sort()).toEqual([4, undefined]);
        const rows = await outbox.list();
        expect(rows.map((r) => r.recordChangeChain).filter(Boolean)).toEqual([chain]);
    });

    it('is replaced on redelivery by the chain of whoever asked for it', async () => {
        const outbox = await create();
        const id = await enqueueHttp(outbox, 'a', link(4));
        const finish = async () => {
            const [row] = await outbox.claim(CLAIM);
            await outbox.ack(id, { success: false, dead: true, error: 'x' } as never, row as never);
        };
        await finish();
        const byPerson = await outbox.redeliver(id, { tenantId: undefined });
        expect(byPerson.recordChangeChain).toBeUndefined();
        await finish();
        const byRun = await runInRecordChangeChain(link(9), () => outbox.redeliver(id, { tenantId: undefined }));
        expect(byRun.recordChangeChain?.depth).toBe(9);
    });
});

describe('the status writes of a delivery', () => {
    it('run in the chain of their own notification row: claim and ack', async () => {
        const { outbox, writes } = await sqlNotifications();
        const deep = await enqueueNotification(outbox, 'a', link(5));
        const none = await enqueueNotification(outbox, 'b');
        await new NotificationDispatcher({
            nodeId: 'n', outbox, partitionCount: 1,
            channels: { getChannel: () => undefined }, channelContext: {} as never,
        }).tick();
        const of = (id: string) => writes.filter((w) => w.id === id).map((w) => [w.status, w.depth]);
        expect(of(deep)).toEqual([['in_flight', 5], ['dead', 5]]);
        expect(of(none)).toEqual([['in_flight', undefined], ['dead', undefined]]);
    });

    it('run in the chain of their own row for every row of a digest', async () => {
        const { outbox, writes } = await sqlNotifications();
        const deep = await enqueueNotification(outbox, 'a', link(5), 'k');
        const none = await enqueueNotification(outbox, 'b', undefined, 'k');
        await new NotificationDispatcher({
            nodeId: 'n', outbox, partitionCount: 1,
            channels: { getChannel: () => ({ id: 'inbox', send: async () => ({ ok: true }) }) as never },
            channelContext: {} as never,
        }).tick();
        const of = (id: string) => writes.filter((w) => w.id === id).map((w) => [w.status, w.depth]);
        expect(of(deep)).toEqual([['in_flight', 5], ['success', 5]]);
        expect(of(none)).toEqual([['in_flight', undefined], ['success', undefined]]);
    });

    it('run in the chain of their own HTTP row: claim and ack', async () => {
        const { outbox, writes } = await sqlHttp();
        const deep = await enqueueHttp(outbox, 'a', link(5));
        const none = await enqueueHttp(outbox, 'b');
        await new HttpDispatcher({
            nodeId: 'n', outbox, partitionCount: 1, fetchImpl: (async () => new Response('ok')) as never,
        }).tick();
        const of = (id: string) => writes.filter((w) => w.id === id).map((w) => [w.status, w.depth]);
        expect(of(deep)).toEqual([['in_flight', 5], ['success', 5]]);
        expect(of(none)).toEqual([['in_flight', undefined], ['success', undefined]]);
    });

    it('claim a batch with one write per place in a chain, not one per row', async () => {
        const { outbox, engine: ql } = await sqlHttp();
        for (let i = 0; i < 4; i++) await enqueueHttp(outbox, `same_${i}`, link(5, { at: Date.now() - i }));
        for (let i = 0; i < 4; i++) await enqueueHttp(outbox, `none_${i}`);
        await enqueueHttp(outbox, 'deeper', link(6));
        let claimWrites = 0;
        const update = ql.update.bind(ql);
        ql.update = ((object: string, data: any, options: any) => {
            if (data.status === 'in_flight') claimWrites++;
            return update(object, data, options);
        }) as never;
        expect(await outbox.claim(CLAIM)).toHaveLength(9);
        expect(claimWrites).toBe(3);
    });
});
