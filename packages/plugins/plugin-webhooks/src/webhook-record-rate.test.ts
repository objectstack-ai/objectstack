// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One webhook sends a bounded number of notices about one record in an hour,
 * and the next one is recorded with its reason instead of sent.
 *
 * On the real chain, because the count is over what is stored: `ObjectQL` on a
 * real `SqlDriver` → realtime → `AutoEnqueuer` → `MessagingService` →
 * `SqlHttpOutbox` → `HttpDispatcher`. The rows already sent are written
 * straight to the table, keyed as the enqueuer keys them.
 */

import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { IRealtimeService, RealtimeEventHandler, RealtimeEventPayload } from '@objectstack/spec/contracts';
import { HttpDelivery, HttpDispatcher, MessagingService, SqlHttpOutbox, type EnqueueHttpInput } from '@objectstack/service-messaging';
import { AutoEnqueuer } from './auto-enqueuer.js';
import { DeclaredWebhookSource, declaredWebhookRefId } from './declared-webhooks.js';
import { SysWebhook } from './sys-webhook.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';
import { WEBHOOK_RECORD_LIMIT } from './webhook-record-rate.js';

const SYSTEM = { context: { isSystem: true } };
const MINUTE = 60_000;

class InProcessRealtime implements IRealtimeService {
    private subs = new Map<string, { handler: RealtimeEventHandler; object?: string }>();
    async publish(event: RealtimeEventPayload): Promise<void> {
        for (const sub of this.subs.values()) if (!sub.object || sub.object === event.object) await sub.handler(event);
    }
    async subscribe(_channel: string, handler: RealtimeEventHandler, opts?: { object?: string }): Promise<string> {
        const id = randomUUID();
        this.subs.set(id, { handler, object: opts?.object });
        return id;
    }
    async unsubscribe(id: string): Promise<void> { this.subs.delete(id); }
}

const hook = (name: string) => ({
    name, object: 'probe_task', triggers: ['create', 'update', 'delete'], url: 'https://receiver.example/hook', method: 'POST',
});

let teardown: (() => Promise<void>) | undefined;
afterEach(async () => { await teardown?.(); teardown = undefined; });

/** The chain, with one stored `probe_task` and what the enqueuer did about its creation out of the way. */
async function boot(hooks = [hook('first')]) {
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
    const engine = new ObjectQL();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as never, 'test');
    engine.registry.registerObject(HttpDelivery as never, 'test');
    engine.registry.registerObject(SysWebhook as never, 'test');
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    const realtime = new InProcessRealtime();
    engine.setRealtimeService(realtime);
    const silent = { info() {}, warn() {}, error() {}, debug() {} };
    const outbox = new SqlHttpOutbox(engine as never, { partitionCount: 1 });
    const messaging = new MessagingService({ logger: silent as never });
    messaging.setHttpOutbox(outbox);
    const said: string[] = [];
    let writing = 0;
    const enqueuer = new AutoEnqueuer(engine as never, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
        refreshIntervalMs: 0,
        declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? hooks : []) }),
        logger: { ...silent, warn: (m: string) => { said.push(m); }, error: (m: string) => { said.push(m); } },
    });
    await enqueuer.start();
    teardown = async () => { await enqueuer.stop(); await driver.disconnect(); };

    const rows = async (where: Record<string, unknown> = {}) =>
        (await engine.find('sys_http_delivery', { where }, SYSTEM)) as Array<Record<string, any>>;
    /** The rows for the changes made since boot, once every one of `changes` has its row. */
    const settled = async (recordId: string, changes: number, name = 'first') => {
        const where = { dedup_key: { $contains: `:${recordId}:updated:` }, ref_id: declaredWebhookRefId(name), signature: null };
        for (let i = 0; i < 200; i++) {
            const found = await rows(where);
            if (found.length >= changes) return found;
            await new Promise((r) => setTimeout(r, 10));
        }
        throw new Error(`only ${(await rows(where)).length} of ${changes} changes have a delivery row`);
    };
    const create = async (): Promise<string> => {
        const { id } = (await engine.insert('probe_task', { title: 'seed' })) as { id: string };
        writing += 1;
        for (let i = 0; i < 200 && (await rows({ label: 'data.record.created' })).length < writing * hooks.length; i++) {
            await new Promise((r) => setTimeout(r, 10));
        }
        await driver.execute("update sys_http_delivery set status = 'success', attempts = 1");
        return id;
    };
    const change = (id: string, title: string) => engine.update('probe_task', { title }, { where: { id } });
    /**
     * `count` rows as this webhook's earlier notices about the record left them, `minutesAgo`.
     * Their `signature` is set only to keep them apart from the rows a test makes.
     */
    const earlier = async (recordId: string, count: number, minutesAgo: number, over: Record<string, unknown> = {}) => {
        const from = Date.now() - minutesAgo * MINUTE;
        const [{ organization_id }] = await rows({ label: 'data.record.created' });
        const stored = Array.from({ length: count }, (_, i) => {
            const at = new Date(from + i).toISOString();
            return {
                id: randomUUID(), source: 'webhook', ref_id: declaredWebhookRefId('first'), label: 'data.record.updated',
                dedup_key: `${declaredWebhookRefId('first')}:probe_task:${recordId}:updated:${at}`, organization_id,
                url: 'https://receiver.example/hook', payload_json: '{}', partition_key: 0, signature: 'earlier',
                status: 'success', attempts: 1, created_at: at, updated_at: at, ...over,
            };
        });
        const knex = (driver as unknown as { knex: { batchInsert(t: string, r: unknown[], n: number): Promise<unknown> } }).knex;
        await knex.batchInsert('sys_http_delivery', stored, 50);
    };
    return { engine, outbox, messaging, said, rows, settled, create, change, earlier };
}

const sent = (rows: Array<Record<string, any>>) => rows.filter((r) => r.status !== 'dead');
const refused = (rows: Array<Record<string, any>>) => rows.filter((r) => r.status === 'dead');

describe('the notices one webhook sends about one record', () => {
    it('are finite when every notice leads to another change of the record', async () => {
        const { outbox, rows, settled, create, change, earlier } = await boot();
        const id = await create();
        await earlier(id, WEBHOOK_RECORD_LIMIT - 3, 1);
        let requests = 0;
        const dispatcher = new HttpDispatcher({
            nodeId: 'n', outbox, partitionCount: 1,
            fetchImpl: (async () => {
                requests += 1;
                await change(id, `after ${requests}`);
                return new Response('ok');
            }) as never,
        });
        await change(id, 'by a person');
        // Ten rounds would show it going on: only three are left.
        for (let round = 1; round <= 10 && requests === round - 1; round++) {
            await settled(id, round);
            await dispatcher.tick();
        }
        expect(requests).toBe(3);
        const [last, ...more] = refused(await settled(id, 4));
        expect(more).toEqual([]);
        expect(last).toMatchObject({ status: 'dead', attempts: 0 });
        expect(await rows({ status: 'pending' })).toEqual([]);
    });

    it('past the limit are recorded with the reason, and cannot be redelivered', async () => {
        const { messaging, settled, create, change, earlier } = await boot();
        const id = await create();
        await earlier(id, WEBHOOK_RECORD_LIMIT, 59);
        await change(id, 'one more');
        const [row] = await settled(id, 1);
        expect(row).toMatchObject({ status: 'dead', attempts: 0, response_code: null });
        expect(row.error).toContain("webhook 'first'");
        expect(row.error).toContain(String(WEBHOOK_RECORD_LIMIT));
        await expect(messaging.redeliverHttp(row.id, {} as never)).rejects.toMatchObject({ code: 'DELIVERY_NEVER_SENT' });
    });

    it('start again once the earlier ones are older than the window', async () => {
        const { settled, create, change, earlier } = await boot();
        const id = await create();
        await earlier(id, WEBHOOK_RECORD_LIMIT, 61);
        await change(id, 'an hour later');
        expect((await settled(id, 1)).map((r) => r.status)).toEqual(['pending']);
    });

    it('do not hold back another record, another webhook or another kind of change', async () => {
        const { engine, rows, settled, create, change, earlier } = await boot([hook('first'), hook('second')]);
        const [id, other] = [await create(), await create()];
        await earlier(id, WEBHOOK_RECORD_LIMIT, 1);
        await change(id, 'full');
        await change(other, 'free');
        expect((await settled(id, 1)).map((r) => r.status)).toEqual(['dead']);
        expect((await settled(other, 1)).map((r) => r.status)).toEqual(['pending']);
        expect((await settled(id, 1, 'second')).map((r) => r.status)).toEqual(['pending']);
        await engine.delete('probe_task', { where: { id } });
        for (let i = 0; i < 200 && (await rows({ label: 'data.record.deleted' })).length < 2; i++) await new Promise((r) => setTimeout(r, 10));
        expect((await rows({ label: 'data.record.deleted' })).map((r) => r.status)).toEqual(['pending', 'pending']);
    });

    it('count only when they were sent: a recorded refusal does not', async () => {
        const { settled, create, change, earlier } = await boot();
        const id = await create();
        await earlier(id, WEBHOOK_RECORD_LIMIT - 1, 10);
        await earlier(id, 20, 5, { status: 'dead', attempts: 0 });
        await change(id, 'the last one that goes out');
        expect((await settled(id, 1)).map((r) => r.status)).toEqual(['pending']);
        await change(id, 'the first one that does not');
        expect(refused(await settled(id, 2))).toHaveLength(1);
    });

    it('go out when the count cannot be read, and the server log says so once', async () => {
        const { engine, said, settled, create, change } = await boot();
        const id = await create();
        const find = engine.find.bind(engine);
        engine.find = (async (object: string, query: any, options: any) => {
            if (object === 'sys_http_delivery' && query?.offset) throw new Error('unreadable');
            return find(object, query, options);
        }) as never;
        await change(id, 'a');
        await settled(id, 1);
        await change(id, 'b');
        expect(sent(await settled(id, 2))).toHaveLength(2);
        expect(said.filter((m) => m.includes('without the limit'))).toHaveLength(1);
    });
});
