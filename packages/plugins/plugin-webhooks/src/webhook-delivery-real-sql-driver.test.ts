// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#24835] An insert and a by-id update, on a REAL `SqlDriver` under a REAL
 * `ObjectQL` engine, with an active declared webhook, each store one
 * `sys_http_delivery` row whose `payload_json` is plain JSON.
 *
 * ## Why the whole chain on a real driver
 *
 * The loss this pins was invisible to every fake in this package. The driver's
 * `update()` used to stamp `updated_at` into the CALLER'S patch object, and
 * ObjectQL publishes that same object as `DataEvent.changes`. On PostgreSQL and
 * MySQL the stamp is a knex `Raw` holding the client, its pool and a Node
 * `Timeout`, so the outbox's `JSON.stringify(payload)` threw and no delivery
 * row was written for ANY record update — the record write still answered 200
 * and the webhook still read active. A fake driver never stamps, and a fake
 * outbox never serialises, so only this composition can see it:
 * `ObjectQL` → `SqlDriver` → realtime → `AutoEnqueuer` →
 * `MessagingService.enqueueHttp` → `SqlHttpOutbox` → `sys_http_delivery`.
 *
 * SQLite here. On SQLite the stamp was an ISO string, so the row WAS written,
 * and the assertion that would have caught the PG/MySQL loss is the plain-JSON
 * round trip below. The same body was run against a throwaway local
 * PostgreSQL 16 cluster when this landed (before: 1 row, the update lost;
 * after: 2 rows); no live-PG lane runs on pull requests, so that run is not
 * committed.
 */

import { describe, expect, it, vi } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import type { IRealtimeService, RealtimeEventHandler, RealtimeEventPayload } from '@objectstack/spec/contracts';
import { HttpDelivery, MessagingService, SqlHttpOutbox, type EnqueueHttpInput } from '@objectstack/service-messaging';
import { AutoEnqueuer, WEBHOOK_DEDUP_DIGEST_PREFIX, webhookDedupKey } from './auto-enqueuer.js';
import { DeclaredWebhookSource, declaredWebhookRefId } from './declared-webhooks.js';
import { SysWebhook, SysHttpDeliveryWebhookLink } from './sys-webhook.object.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { context: { isSystem: true } };

function driverUnderTest(): SqlDriver {
    return new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
}

class FakeRealtime implements IRealtimeService {
    private subs = new Map<string, { handler: RealtimeEventHandler; opts?: any }>();
    private n = 0;
    async publish(event: RealtimeEventPayload): Promise<void> {
        for (const sub of this.subs.values()) {
            if (sub.opts?.object && event.object !== sub.opts.object) continue;
            await sub.handler(event);
        }
    }
    async subscribe(_channel: string, handler: any, opts?: any): Promise<string> {
        const id = `s-${++this.n}`;
        this.subs.set(id, { handler, opts });
        return id;
    }
    async unsubscribe(id: string): Promise<void> { this.subs.delete(id); }
}

/** A declared webhook, as `defineStack({ webhooks })` would author it — active by default. */
const DECLARED = {
    name: 'probe_task_changed',
    object: 'probe_task',
    triggers: ['create', 'update'],
    url: 'https://receiver.invalid/hook',
    method: 'POST',
};

/** True when `value` is made only of what JSON can carry. */
function isPlainJson(value: unknown): boolean {
    if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return true;
    if (Array.isArray(value)) return value.every(isPlainJson);
    if (typeof value !== 'object') return false;
    if (Object.getPrototypeOf(value) !== Object.prototype) return false;
    return Object.values(value as Record<string, unknown>).every(isPlainJson);
}

async function waitFor(check: () => Promise<boolean>, ms = 3000): Promise<void> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await check()) return;
        await new Promise((r) => setTimeout(r, 25));
    }
}

describe('#24835 — a webhook delivery is stored for an update on a real SqlDriver', () => {
    it('an insert and a by-id update each store one delivery row whose payload_json is plain JSON', async () => {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        // A real `single` install's Default Organization: the system writes below
        // derive it (ADR-0131 D9), as a fresh NOT NULL tenant column requires (D1).
        await installDefaultOrganization(engine);

        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const lost: string[] = [];
        const logger = {
            info() {}, debug() {},
            warn: (m: string) => { lost.push(m); },
            error: (m: string) => { lost.push(m); },
        };
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? [DECLARED] : []) }),
            logger,
        });
        const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];

        try {
            await enqueuer.start();
            const created: any = await engine.insert('probe_task', { title: 'seed' });
            await waitFor(async () => (await deliveries()).length >= 1);
            const patch = { title: 'webhook probe' };
            await engine.update('probe_task', patch, { where: { id: created.id } });
            await waitFor(async () => (await deliveries()).length >= 2);

            const rows = await deliveries();
            expect(rows.map((r) => r.label).sort()).toEqual(['data.record.created', 'data.record.updated']);
            for (const row of rows) {
                expect(row.ref_id).toBe(declaredWebhookRefId('probe_task_changed'));
                expect(typeof row.payload_json).toBe('string');
                const parsed = JSON.parse(row.payload_json);
                expect(isPlainJson(parsed)).toBe(true);
                expect(JSON.stringify(parsed)).toBe(row.payload_json);
                expect(parsed).toMatchObject({ object: 'probe_task', recordId: created.id });
            }
            const updated = JSON.parse(rows.find((r) => r.label === 'data.record.updated').payload_json);
            expect(updated.action).toBe('updated');
            expect(updated.changes.title).toBe('webhook probe');
            expect(lost).toEqual([]);
        } finally {
            await enqueuer.stop();
            await driver.disconnect();
        }
    });
});

// [#31699 round 2, R2-C, epic red line 3] A declared webhook's reference names
// its package, `declared:PKG/NAME`. Every name whose `declared:NAME` fitted the
// old `ref_id` cap (128) still delivers: the cap is the longest package id plus
// such a name (384), and a dedup key past its index-bound cap (191) is a
// fixed-length digest. Measured: the dedup key binds first. This probe event's
// id is `probe_task:<uuid>:created:<ISO timestamp>`, so `declared:NAME:<event>`
// passed 191 from a name of about 100 characters on, below the 119 the
// reference allowed.
describe('#31699 — a declared webhook name at the old 128 boundary, one holder, is delivered on a real SqlDriver', () => {
    const PKG = 'com.acme.boundary';
    /** The longest name whose `declared:NAME` fitted the old cap: 128 - `declared:`. */
    const LONG = `probe_${'x'.repeat(113)}`;

    async function deliveriesFor(name: string) {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const lost: string[] = [];
        const logger = { info() {}, debug() {}, warn: (m: string) => { lost.push(m); }, error: (m: string) => { lost.push(m); } };
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const declared = { ...DECLARED, name, _packageId: PKG };
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? [declared] : []) }),
            logger,
        });
        const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
        try {
            await enqueuer.start();
            await engine.insert('probe_task', { title: 'seed' });
            await waitFor(async () => (await deliveries()).length >= 1 || lost.length > 0);
            return { rows: await deliveries(), lost };
        } finally {
            await enqueuer.stop();
            await driver.disconnect();
        }
    }

    it('[FROM lost TO delivered] its package-scoped reference is stored whole, and its dedup key past 191 is the digest', async () => {
        expect(`declared:${LONG}`).toHaveLength(128);
        const { rows, lost } = await deliveriesFor(LONG);
        expect(lost).toEqual([]);
        expect(rows.map((r) => r.ref_id)).toEqual([declaredWebhookRefId(LONG, PKG)]);
        expect(rows[0].ref_id.length).toBeGreaterThan(128);
        expect(rows[0].dedup_key).toMatch(new RegExp(`^${WEBHOOK_DEDUP_DIGEST_PREFIX}[0-9a-f]{64}$`));
    });

    it('CONTROL — a short name keeps the plain `<reference>:<event>` dedup key', async () => {
        const { rows, lost } = await deliveriesFor(DECLARED.name);
        expect(lost).toEqual([]);
        expect(rows.map((r) => r.ref_id)).toEqual([declaredWebhookRefId(DECLARED.name, PKG)]);
        expect(rows[0].dedup_key.startsWith(`${declaredWebhookRefId(DECLARED.name, PKG)}:probe_task:`)).toBe(true);
    });

    it('the dedup key on both sides of the cap: 191 characters stay as they are, 192 are digested, the same input to the same key', () => {
        const at = webhookDedupKey('declared:x', 'e'.repeat(191 - 'declared:x:'.length));
        expect(at).toHaveLength(191);
        expect(at.startsWith('declared:x:')).toBe(true);
        const past = webhookDedupKey('declared:x', 'e'.repeat(192 - 'declared:x:'.length));
        expect(past).toMatch(new RegExp(`^${WEBHOOK_DEDUP_DIGEST_PREFIX}[0-9a-f]{64}$`));
        expect(webhookDedupKey('declared:x', 'e'.repeat(192 - 'declared:x:'.length))).toBe(past);
        expect(webhookDedupKey('declared:y', 'e'.repeat(192 - 'declared:y:'.length))).not.toBe(past);
    });
});

// [#39423] A webhook an administrator saves with no Definition — the first-time
// shape the Setup form now allows — is a working webhook. The row is written
// through the engine's validator (the gate that used to answer `required` for
// the empty textarea), read back with no definition, and turned into a
// delivery by the real enqueuer, whose row parser reads the absent value as
// `{}`. The delivery's stored `status` is the raw value the outbox writes: the
// select that labels it in Setup changes the display only.
describe('#39423 — a webhook saved with no definition delivers on a real SqlDriver', () => {
    it('the row saves without definition_json, and a record event stores one pending delivery for it', async () => {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const lost: string[] = [];
        const logger = { info() {}, debug() {}, warn: (m: string) => { lost.push(m); }, error: (m: string) => { lost.push(m); } };
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: () => [] }),
            logger,
        });
        const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
        try {
            const webhook: any = await engine.insert('sys_webhook', {
                name: 'erp_push',
                object_name: 'probe_task',
                triggers: ['create'],
                url: 'https://receiver.invalid/erp',
                method: 'post',
                active: true,
            });
            const stored: any = await engine.findOne('sys_webhook', { where: { id: webhook.id } }, SYSTEM);
            expect(stored.name).toBe('erp_push');
            expect(stored.definition_json ?? null).toBeNull();

            await enqueuer.start();
            await engine.insert('probe_task', { title: 'repair order' });
            await waitFor(async () => (await deliveries()).length >= 1 || lost.length > 0);

            expect(lost).toEqual([]);
            const rows = await deliveries();
            expect(rows.map((r) => [r.ref_id, r.label, r.status])).toEqual([[webhook.id, 'data.record.created', 'pending']]);
        } finally {
            await enqueuer.stop();
            await driver.disconnect();
        }
    });
});

// The row a bulk change that names no organization leaves for an organization's
// webhook: its dedup key is the organization, the object and the clock hour, so the
// unique index on the store holds "one an hour" for every process on it.
describe('a bulk change that names no organization, two enqueuers on one real store', () => {
    it('one row in the hour from both, a second one in the next hour, and no line in the log for the hour already taken', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-05-24T10:20:00.000Z'));
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const said: string[] = [];
        const say = (m: string) => { said.push(m); };
        const processes = [0, 1].map(() => {
            const realtime = new FakeRealtime();
            const messaging = new MessagingService({ logger: { info() {}, warn: say, error: say, debug() {} } as any });
            messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
            return {
                realtime,
                enqueuer: new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
                    refreshIntervalMs: 0,
                    logger: { info() {}, debug() {}, warn: say, error: say },
                }),
            };
        });
        const rows = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
        const sweep = async (n: number, id: string) => {
            await processes[n]!.realtime.publish({
                type: 'data.records.updated',
                object: 'probe_task',
                payload: { id, type: 'data.records.updated', object: 'probe_task', matched: 40, timestamp: new Date().toISOString() },
                timestamp: new Date().toISOString(),
            });
            // `stop()` waits for the writes; here a moment is enough for the store in memory.
            await new Promise((resolve) => setTimeout(resolve, 50));
        };
        try {
            const { id }: any = await engine.insert('sys_webhook', {
                name: 'erp_push', object_name: 'probe_task', triggers: ['bulk_update'],
                url: 'https://receiver.invalid/erp', method: 'post', active: true,
            });
            const webhook: any = await engine.findOne('sys_webhook', { where: { id } }, SYSTEM);
            expect(webhook.organization_id).toBeTruthy();
            for (const { enqueuer } of processes) await enqueuer.start();

            await sweep(0, 'event-1');
            // Each process says once that the webhook is not sent such a change.
            expect(said).toHaveLength(1);
            await sweep(1, 'event-2');
            await sweep(1, 'event-3');
            expect(await rows()).toHaveLength(1);
            expect(said).toHaveLength(2);
            expect(said.every((line) => line.includes('names no organization'))).toBe(true);

            vi.setSystemTime(new Date('2026-05-24T11:00:00.000Z'));
            await sweep(1, 'event-4');
            await sweep(0, 'event-5');
            const stored = await rows();
            expect(stored.map((r) => [r.dedup_key, r.status, r.attempts]).sort()).toEqual([
                [`bulk-without-organization:${webhook.organization_id}:probe_task:2026-05-24T10`, 'dead', 0],
                [`bulk-without-organization:${webhook.organization_id}:probe_task:2026-05-24T11`, 'dead', 0],
            ]);
            expect(stored.every((r) => r.organization_id)).toBe(true);
            expect(said).toHaveLength(2);
        } finally {
            vi.useRealTimers();
            for (const { enqueuer } of processes) await enqueuer.stop();
            await driver.disconnect();
        }
    });
});

// [#41930] The engine publishes `data.record.*` where the write runs, so inside
// its unit when one is open: the unit the write door opens for a
// metadata-bound blocking `after*` hook (#22782 — the stock showcase's REST
// by-id update), or a caller's `transaction()`. The fan-out ran the enqueuer in
// that async context, so its fire-and-forget outbox read took the unit's
// handle ambiently (ADR-0034) and ran its statement after the unit committed:
// "Transaction query already complete", no delivery row, the event LOST. Every
// case above writes outside any unit, so none could see it.
//
// The driver here holds back each statement that carries a unit handle on the
// two tables the enqueuer touches, the latency a booted stack's middleware puts
// between taking a handle and running its statement. Measured before the fix:
// every case below logged the LOST line and stored no row for the in-unit
// event; with no hold-back the statement happens to win the race and the loss
// does not show.
describe('#41930 — a write published inside an open unit is delivered once the unit commits, on a real SqlDriver', () => {
    const HELD = new Set(['sys_http_delivery', 'sys_webhook']);

    function latencyDriver(): SqlDriver {
        const driver = driverUnderTest();
        for (const method of ['find', 'findOne', 'create'] as const) {
            const original = (driver as any)[method].bind(driver);
            (driver as any)[method] = async (object: string, ...rest: any[]) => {
                if (HELD.has(object) && rest[rest.length - 1]?.transaction) await new Promise((r) => setTimeout(r, 30));
                return original(object, ...rest);
            };
        }
        return driver;
    }

    async function harness(declared: Array<Record<string, unknown>>) {
        const driver = latencyDriver();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const lost: string[] = [];
        const logger = { info() {}, debug() {}, warn: (m: string) => { lost.push(m); }, error: (m: string) => { lost.push(m); } };
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? declared : []) }),
            logger,
        });
        const labels = async () => ((await engine.find('sys_http_delivery', {}, SYSTEM)) as any[]).map((r) => r.label).sort();
        await enqueuer.start();
        const close = async () => {
            await enqueuer.stop();
            await driver.disconnect();
        };
        return { engine, lost, labels, close };
    }

    const EVERY_VERB = { ...DECLARED, triggers: ['create', 'update', 'delete'] };

    it('[FROM lost TO delivered] a by-id update in the unit the write door opens for a blocking afterUpdate hook', async () => {
        const { engine, lost, labels, close } = await harness([EVERY_VERB]);
        try {
            // Metadata-bound, blocking, `onError` `abort` by default: the door
            // opens its own unit around the write (#22782).
            engine.registerHook('afterUpdate', async () => {}, {
                object: 'probe_task',
                meta: { name: 'probe_after_update', object: 'probe_task', events: ['afterUpdate'] } as any,
            });
            const created: any = await engine.insert('probe_task', { title: 'seed' });
            await waitFor(async () => (await labels()).length >= 1);
            await engine.update('probe_task', { title: 'changed' }, { where: { id: created.id } });
            await waitFor(async () => (await labels()).length >= 2 || lost.length > 0);

            expect(lost).toEqual([]);
            expect(await labels()).toEqual(['data.record.created', 'data.record.updated']);
        } finally {
            await close();
        }
    });

    it("[FROM lost TO delivered] an insert, update and delete inside a caller's transaction(), once it commits", async () => {
        const { engine, lost, labels, close } = await harness([EVERY_VERB]);
        try {
            await engine.transaction(async () => {
                const created: any = await engine.insert('probe_task', { title: 'seed' });
                await engine.update('probe_task', { title: 'changed' }, { where: { id: created.id } });
                await engine.delete('probe_task', { where: { id: created.id } });
            });
            await waitFor(async () => (await labels()).length >= 3 || lost.length > 0);

            expect(lost).toEqual([]);
            expect(await labels()).toEqual(['data.record.created', 'data.record.deleted', 'data.record.updated']);
        } finally {
            await close();
        }
    });

    it('a write whose unit rolls back is not delivered: the event announced a write that never happened', async () => {
        const { engine, lost, labels, close } = await harness([EVERY_VERB]);
        try {
            const created: any = await engine.insert('probe_task', { title: 'seed' });
            await waitFor(async () => (await labels()).length >= 1);
            await expect(
                engine.transaction(async () => {
                    await engine.update('probe_task', { title: 'rolled back' }, { where: { id: created.id } });
                    throw new Error('probe rollback');
                }),
            ).rejects.toThrow('probe rollback');
            // A later committed write proves the enqueuer is live, and gives a
            // dropped event the time to surface had it been queued.
            await engine.update('probe_task', { title: 'committed' }, { where: { id: created.id } });
            await waitFor(async () => (await labels()).length >= 2 || lost.length > 0);
            await new Promise((r) => setTimeout(r, 100));

            expect(lost).toEqual([]);
            expect(await labels()).toEqual(['data.record.created', 'data.record.updated']);
        } finally {
            await close();
        }
    });

    it('[FROM stale TO refreshed] a webhook row saved inside a transaction() arms the cache once it commits', async () => {
        const { engine, lost, labels, close } = await harness([]);
        try {
            await engine.transaction(async () => {
                await engine.insert('sys_webhook', {
                    name: 'erp_push',
                    object_name: 'probe_task',
                    triggers: ['create'],
                    url: 'https://receiver.invalid/erp',
                    method: 'post',
                    active: true,
                });
            });
            // The self-heal refresh reads `sys_webhook`; give it the hold-back.
            await new Promise((r) => setTimeout(r, 150));
            await engine.insert('probe_task', { title: 'after the webhook' });
            await waitFor(async () => (await labels()).length >= 1 || lost.length > 0);

            expect(lost).toEqual([]);
            expect(await labels()).toEqual(['data.record.created']);
        } finally {
            await close();
        }
    });
});

// [#40712] Each delivery of a STORED webhook carries a real lookup to its
// `sys_webhook` row (`sys_http_delivery.webhook_id`), the reference the
// webhook's record page derives its recent-deliveries list from. `ref_id`
// cannot key that list: it is polymorphic text, and a declared webhook's is
// its `declared:…` slot, which names no row. So the producer says which
// deliveries link (the stored rows), and the outbox writes it on every path:
// an ordinary enqueue, a parked delivery, a test send (`webhook-test-send.test.ts`).
describe('#40712 — a stored webhook\'s deliveries link to its row on a real SqlDriver', () => {
    async function harness() {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        // The plugin contributes the lookup to messaging's object, as its manifest does.
        engine.registry.registerObjectExtension(SysHttpDeliveryWebhookLink as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const lost: string[] = [];
        const logger = { info() {}, debug() {}, warn: (m: string) => { lost.push(m); }, error: (m: string) => { lost.push(m); } };
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? [DECLARED] : []) }),
            logger,
        });
        const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
        const close = async () => {
            await enqueuer.stop();
            await driver.disconnect();
        };
        return { engine, messaging, enqueuer, lost, deliveries, close };
    }

    async function insertWebhook(engine: ObjectQL): Promise<string> {
        const webhook: any = await engine.insert('sys_webhook', {
            name: 'erp_push',
            object_name: 'probe_task',
            triggers: ['create'],
            url: 'https://receiver.invalid/erp',
            method: 'post',
            active: true,
        });
        return webhook.id;
    }

    it('[FROM unlinked TO linked] a record event stores the stored webhook\'s id on its delivery, and none on a declared webhook\'s', async () => {
        const { engine, enqueuer, lost, deliveries, close } = await harness();
        try {
            const webhookId = await insertWebhook(engine);
            await enqueuer.start();
            await engine.insert('probe_task', { title: 'repair order' });
            await waitFor(async () => (await deliveries()).length >= 2 || lost.length > 0);

            expect(lost).toEqual([]);
            const rows = (await deliveries()).map((r) => [r.ref_id, r.webhook_id ?? null]).sort();
            expect(rows).toEqual([
                [declaredWebhookRefId(DECLARED.name), null],
                [webhookId, webhookId],
            ].sort());
            // The webhook's own list: the rows a related list keyed on the lookup reads.
            const linked = (await engine.find('sys_http_delivery', { where: { webhook_id: webhookId } }, SYSTEM)) as any[];
            expect(linked.map((r) => r.label)).toEqual(['data.record.created']);
        } finally {
            await close();
        }
    });

    it('a parked delivery (no credentials) is linked as well: the outbox writes the column on both insert paths', async () => {
        const { engine, messaging, close } = await harness();
        try {
            const webhookId = await insertWebhook(engine);
            const id = await messaging.enqueueHttp({
                source: 'webhook',
                refId: webhookId,
                webhookId,
                dedupKey: `${webhookId}:parked-probe`,
                label: 'data.record.created',
                url: 'https://receiver.invalid/erp',
                undeliverableReason: 'probe: the signing secret could not be resolved',
                payload: { probe: true },
            });
            const row: any = await engine.findOne('sys_http_delivery', { where: { id } }, SYSTEM);
            expect(row).toMatchObject({ status: 'dead', attempts: 0, webhook_id: webhookId });
        } finally {
            await close();
        }
    });

    it('deleting the webhook keeps its delivery history, unlinked (`set_null`)', async () => {
        const { engine, enqueuer, lost, deliveries, close } = await harness();
        try {
            const webhookId = await insertWebhook(engine);
            await enqueuer.start();
            await engine.insert('probe_task', { title: 'repair order' });
            await waitFor(async () => (await deliveries()).some((r) => r.webhook_id === webhookId) || lost.length > 0);
            expect(lost).toEqual([]);

            await engine.delete('sys_webhook', { where: { id: webhookId } });

            expect(await engine.findOne('sys_webhook', { where: { id: webhookId } }, SYSTEM)).toBeFalsy();
            const kept = (await deliveries()).filter((r) => r.ref_id === webhookId);
            expect(kept).toHaveLength(1);
            expect(kept[0].webhook_id ?? null).toBeNull();
        } finally {
            await close();
        }
    });
});

// [#40712] The recent-deliveries list on the webhook's record is the one the
// lookup derives (a child's reference field draws a related list on its
// parent unless it says `relatedList: false`): it points at THIS object, and
// each of its columns (event, status, time, response code) is a delivery field.
// The lookup is this plugin's extension of messaging's object, never a field
// messaging declares: messaging is mounted for every app and `sys_webhook`
// only where this plugin is, and a lookup into an object a deployment does not
// register made the audit plugin's activity-text guard refuse the platform
// admin every unpinned activity query (dogfood `activity-text-predicate`).
describe('#40712 — the delivery lookup draws a recent-deliveries list on the webhook record', () => {
    it('references sys_webhook, keeps its related list, and names only delivery fields as its columns', () => {
        expect(SysHttpDeliveryWebhookLink.extend).toBe(HttpDelivery.name);
        const field: any = SysHttpDeliveryWebhookLink.fields.webhook_id;
        expect(field).toMatchObject({ type: 'lookup', reference: SysWebhook.name, deleteBehavior: 'set_null', readonly: true });
        expect(field.relatedList).not.toBe(false);
        // [#41415] The FK's `relatedListColumns` retired in 19.1: the columns
        // are the parent entry's, beside its title.
        expect(field).not.toHaveProperty('relatedListColumns');
        expect(SysHttpDeliveryWebhookLink.indexes).toContainEqual({ fields: ['webhook_id'] });
        // The title and columns are the parent's: the webhook names the list, ahead of the others.
        const columns = ['event', 'status', 'response_code', 'attempts', 'updated_at'];
        expect((SysWebhook as any).relatedLists).toEqual([
            { list: 'sys_http_delivery.webhook_id', label: 'Recent deliveries', columns },
            '*',
        ]);
        for (const column of columns) expect(Object.keys((HttpDelivery as any).fields)).toContain(column);
    });

    it('the registered schema carries webhook_id only once the extension is registered', async () => {
        const engine = new ObjectQL();
        engine.registerDriver(driverUnderTest(), true);
        await engine.init();
        engine.registry.registerObject(HttpDelivery as any, 'test');
        expect((engine.getSchema('sys_http_delivery') as any)?.fields?.webhook_id).toBeUndefined();
        engine.registry.registerObject(SysWebhook as any, 'test');
        engine.registry.registerObjectExtension(SysHttpDeliveryWebhookLink as any, 'test');
        expect((engine.getSchema('sys_http_delivery') as any)?.fields?.webhook_id).toMatchObject({ type: 'lookup', reference: 'sys_webhook' });
    });
});

// [#40712] The outbox writes `webhook_id` only where the registered schema
// carries it: the column is plugin-webhooks' extension of messaging's object,
// so an engine without it (an app that never loads this plugin, or a
// composition that registers messaging's object alone) must still record the
// delivery, unlinked, rather than refuse it for an unknown field.
describe('#40712 — the outbox links a delivery only where the extension is registered, on a real SqlDriver', () => {
    async function outboxOn(withExtension: boolean) {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject(HttpDelivery as any, 'test');
        if (withExtension) {
            engine.registry.registerObject(SysWebhook as any, 'test');
            engine.registry.registerObjectExtension(SysHttpDeliveryWebhookLink as any, 'test');
        }
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const outbox = new SqlHttpOutbox(engine as any, { partitionCount: 1 });
        const input: EnqueueHttpInput = {
            source: 'webhook', refId: 'wh_1', webhookId: 'wh_1', dedupKey: 'evt_1',
            label: 'data.record.created', url: 'https://receiver.example/hook', payload: { ok: true },
        };
        return { engine, outbox, input, close: () => driver.disconnect() };
    }

    it('with no extension: an enqueue naming a webhook is accepted, and its row carries no link', async () => {
        const { engine, outbox, input, close } = await outboxOn(false);
        try {
            const id = await outbox.enqueue(input);
            const rows = (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
            expect(rows.map((r) => r.id)).toEqual([id]);
            expect(rows[0].ref_id).toBe('wh_1');
            expect(rows[0].webhook_id).toBeUndefined();
        } finally {
            await close();
        }
    });

    it('CONTROL — with the extension: the same enqueue links its row', async () => {
        const { engine, outbox, input, close } = await outboxOn(true);
        try {
            const id = await outbox.enqueue(input);
            const rows = (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
            expect(rows.map((r) => [r.id, r.webhook_id])).toEqual([[id, 'wh_1']]);
        } finally {
            await close();
        }
    });
});

// A delivery never triggers another delivery, on the real engine and outbox,
// for a webhook row stored with no write gate bound (one saved before the gate).
describe('a delivery never triggers another delivery on a real SqlDriver', () => {
    it.each([
        ['on the delivery object', 'sys_http_delivery', 0],
        ['on any object', null, 1],
    ])('a webhook stored %s: one record change stores only the deliveries it owes', async (_label, objectName, own) => {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        engine.registry.registerObject(HttpDelivery as any, 'test');
        engine.registry.registerObject(SysWebhook as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const deliveryEvents: string[] = [];
        await realtime.subscribe('probe', (e: RealtimeEventPayload) => { deliveryEvents.push(e.type); }, { object: 'sys_http_delivery' });
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        let enqueued = 0;
        const enqueuer = new AutoEnqueuer(engine as any, realtime, async (input: EnqueueHttpInput) => {
            if (++enqueued > 5) throw new Error('more deliveries than one record change owes');
            return messaging.enqueueHttp(input);
        }, {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? [DECLARED] : []) }),
        });
        try {
            await engine.insert('sys_webhook', {
                name: 'stored_before',
                object_name: objectName,
                triggers: ['create', 'update'],
                url: 'https://receiver.invalid/stored',
                method: 'post',
                active: true,
            }, SYSTEM);
            await enqueuer.start();
            await engine.insert('probe_task', { title: 'seed' });
            await waitFor(async () => enqueued >= 1 + own && deliveryEvents.length >= 1 + own);
            await new Promise((r) => setTimeout(r, 100));

            const rows = (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
            expect(deliveryEvents.length).toBeGreaterThanOrEqual(1);
            expect(enqueued).toBe(1 + own);
            expect(rows.map((r) => JSON.parse(r.payload_json).object)).toEqual(Array(1 + own).fill('probe_task'));
        } finally {
            await enqueuer.stop();
            await driver.disconnect();
        }
    });
});

describe('a webhook sends no column the platform restricts, and one without an object sends app records only', () => {
    it('stored and declared webhooks, on a real SqlDriver', async () => {
        const driver = driverUnderTest();
        const engine = new ObjectQL();
        engine.registerDriver(driver, true);
        await engine.init();
        engine.registry.registerObject({ name: 'probe_task', label: 'Probe Task', fields: { title: { type: 'text', label: 'Title' } } } as any, 'test');
        const log = {
            name: 'sys_probe_log', label: 'Probe Log', isSystem: true,
            fields: {
                subject: { type: 'text', label: 'Subject' },
                body: { type: 'textarea', label: 'Body', requiredPermissions: ['manage_platform_settings'] },
            },
        };
        // The platform restricts this one as a whole, so it is sent with no record part.
        const vault = {
            name: 'sys_probe_vault', label: 'Probe Vault', isSystem: true, requiredPermissions: ['manage_platform_settings'],
            fields: { subject: { type: 'text', label: 'Subject' } },
        };
        for (const object of [HttpDelivery, SysWebhook, log, vault]) engine.registry.registerObject(object as any, 'test');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        const realtime = new FakeRealtime();
        engine.setRealtimeService(realtime);
        const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
        messaging.setHttpOutbox(new SqlHttpOutbox(engine as any, { partitionCount: 1 }));
        const { object: _object, ...anyObject } = { ...DECLARED, name: 'declared_any' };
        const declared = [
            anyObject,
            { ...DECLARED, name: 'declared_log', object: 'sys_probe_log' },
            { ...DECLARED, name: 'declared_vault', object: 'sys_probe_vault' },
        ];
        const enqueuer = new AutoEnqueuer(engine as any, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), {
            refreshIntervalMs: 0,
            declaredWebhooks: new DeclaredWebhookSource(engine, { list: (type: string) => (type === 'webhook' ? declared : []) }),
        });
        try {
            const ids: Record<string, string> = {
                [declaredWebhookRefId('declared_any')]: 'declared, no object',
                [declaredWebhookRefId('declared_log')]: 'declared, names it',
                [declaredWebhookRefId('declared_vault')]: 'declared, names it',
            };
            for (const [name, object_name] of [['stored_any', null], ['stored_log', 'sys_probe_log'], ['stored_vault', 'sys_probe_vault']] as const) {
                const row: any = await engine.insert('sys_webhook', {
                    name, object_name, triggers: ['create', 'update'],
                    url: 'https://receiver.invalid/stored', method: 'post', active: true,
                }, SYSTEM);
                ids[row.id] = object_name ? 'stored, names it' : 'stored, no object';
            }
            await enqueuer.start();

            const entry: any = await engine.insert('sys_probe_log', { subject: 'Subject line', body: 'synthetic-7a1c' }, SYSTEM);
            await engine.update('sys_probe_log', { body: 'synthetic-9d2e' }, { where: { id: entry.id }, ...SYSTEM } as any);
            await engine.insert('sys_probe_vault', { subject: 'synthetic-3b5f' }, SYSTEM);
            await engine.insert('probe_task', { title: 'seed' }, SYSTEM);

            const deliveries = async () => (await engine.find('sys_http_delivery', {}, SYSTEM)) as any[];
            await waitFor(async () => (await deliveries()).length >= 8);
            await new Promise((r) => setTimeout(r, 100));

            const rows = await deliveries();
            expect(rows.map((r) => `${ids[r.ref_id]}: ${JSON.parse(r.payload_json).object} ${r.label}`).sort()).toEqual([
                'declared, names it: sys_probe_log data.record.created',
                'declared, names it: sys_probe_log data.record.updated',
                'declared, names it: sys_probe_vault data.record.created',
                'declared, no object: probe_task data.record.created',
                'stored, names it: sys_probe_log data.record.created',
                'stored, names it: sys_probe_log data.record.updated',
                'stored, names it: sys_probe_vault data.record.created',
                'stored, no object: probe_task data.record.created',
            ]);
            for (const row of rows) {
                expect(row.payload_json).not.toMatch(/synthetic-|"body"/);
                const body = JSON.parse(row.payload_json);
                if (body.object === 'sys_probe_log') expect(body.after).toMatchObject({ id: entry.id, subject: 'Subject line' });
                if (body.object === 'sys_probe_vault') expect(body).not.toHaveProperty('after');
            }
        } finally {
            await enqueuer.stop();
            await driver.disconnect();
        }
    });
});
