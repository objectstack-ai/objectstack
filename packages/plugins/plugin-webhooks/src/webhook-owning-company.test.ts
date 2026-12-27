// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44090] A webhook's body names the company the record belongs to
 * (`owning_company_id`, ADR-0117), so a receiver can route without a second
 * call: `owningCompanyId` and `owningCompanyName`, on a create, an update and a
 * delete. A record without a company sends the body it always sent.
 *
 * The whole chain on real parts, because each half lives in another package:
 * `ObjectQL` → `SqlDriver` → `AutoEnqueuer` → `SqlHttpOutbox` →
 * `HttpDispatcher` → a real loopback receiver through the egress guard, opened
 * for `127.0.0.1` alone (what `OS_EGRESS_ALLOWED_TARGETS=127.0.0.1` does).
 */

import { afterEach, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { createEgressGuard, createEnvEgressPolicy } from '@objectstack/core/egress';
import type { IRealtimeService, RealtimeEventHandler, RealtimeEventPayload } from '@objectstack/spec/contracts';
import { HttpDelivery, HttpDispatcher, MessagingService, SqlHttpOutbox, type EnqueueHttpInput } from '@objectstack/service-messaging';
import { AutoEnqueuer } from './auto-enqueuer.js';
import { SysWebhook } from './sys-webhook.object.js';
import { DEFAULT_ORGANIZATION_ID, installDefaultOrganization } from './default-organization.testkit.js';

const SYSTEM = { context: { isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID } } as any;
const TEXT = { type: 'text', label: 'Text' };
const UNIT = 'sys_business_unit';

class FanOut implements IRealtimeService {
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

const open: Array<() => Promise<void>> = [];
afterEach(async () => { for (const close of open.splice(0).reverse()) await close(); });

/** The path from the write to the receiver, with `companies` as the companies below a group. */
async function boot(companies: Record<string, string>, webhook: Record<string, unknown> = {}) {
    const received: any[] = [];
    const server: Server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => { received.push(JSON.parse(body)); res.end('ok'); });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    open.push(() => new Promise<void>((resolve) => { server.close(() => resolve()); }));

    const engine: any = new ObjectQL();
    engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
    await engine.init();
    const register = (object: unknown) => engine.registry.registerObject(object, 'test');
    register({ name: 'sys_user', label: 'User', managedBy: 'better-auth', fields: { name: TEXT, primary_business_unit_id: { type: 'lookup', reference: UNIT, label: 'Unit' } } });
    register({ name: UNIT, label: 'Business Unit', managedBy: 'platform', fields: { name: TEXT, kind: TEXT, parent_business_unit_id: { type: 'lookup', reference: UNIT, label: 'Parent' } } });
    register({ name: 'invoice', label: 'Invoice', fields: { title: TEXT } });
    register(HttpDelivery);
    register(SysWebhook);
    await engine.syncSchemas();
    await installDefaultOrganization(engine);
    if (Object.keys(companies).length > 0) {
        await engine.insert(UNIT, { id: 'group', name: 'Group', kind: 'company' }, SYSTEM);
        for (const [id, name] of Object.entries(companies)) {
            await engine.insert(UNIT, { id, name, kind: 'company', parent_business_unit_id: 'group' }, SYSTEM);
        }
    }
    await engine.insert('sys_webhook', {
        name: 'erp_invoice', label: 'ERP', object_name: 'invoice', triggers: ['create', 'update', 'delete'],
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/erp`, method: 'post', active: true, ...webhook,
    }, SYSTEM);

    const realtime = new FanOut();
    engine.setRealtimeService(realtime);
    /** How often a unit was read to name it: a read that asks for its name. */
    const nameReads: any[] = [];
    let unitReads: 'ok' | 'fail' = 'ok';
    const find = engine.find.bind(engine);
    engine.find = async (object: string, query: any, options: any) => {
        if (object === UNIT && query?.fields?.includes('name')) {
            nameReads.push(options?.context ?? query?.context);
            if (unitReads === 'fail') throw new Error('units are unreachable');
        }
        return find(object, query, options);
    };

    const warned: string[] = [];
    const logger = { warn: (m: string) => { warned.push(m); }, error: (m: string) => { warned.push(m); } };
    const outbox = new SqlHttpOutbox(engine, { partitionCount: 1 });
    const messaging = new MessagingService({ logger: { info() {}, warn() {}, error() {}, debug() {} } as any });
    messaging.setHttpOutbox(outbox);
    const enqueuer = new AutoEnqueuer(engine, realtime, (input: EnqueueHttpInput) => messaging.enqueueHttp(input), { refreshIntervalMs: 0, logger });
    await enqueuer.start();
    open.push(() => enqueuer.stop());
    const dispatcher = new HttpDispatcher({
        nodeId: 'test', outbox, partitionCount: 1, intervalMs: 10, maxIdleIntervalMs: 10,
        egress: createEgressGuard({ policy: createEnvEgressPolicy({ allowedTargets: '127.0.0.1' }) }),
    });
    dispatcher.start();
    open.push(async () => { await dispatcher.stop(); });

    return {
        engine, received, warned, nameReads,
        failUnitReads: () => { unitReads = 'fail'; },
        /** The bodies that arrived, once `count` of them did; a moment later, so one too many shows. */
        async bodies(count: number): Promise<any[]> {
            const end = Date.now() + 5000;
            while (received.length < count && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
            await new Promise((r) => setTimeout(r, 100));
            expect(received.map((b) => `${b.action} ${b.recordId}`)).toHaveLength(count);
            return received;
        },
    };
}

const EAST = { east: 'East Trading Ltd', south: 'South Trading Ltd' };

describe('[#44090] the webhook body names the company of the record', () => {
    it('a create, an update and a delete each carry the id and the name', async () => {
        const path = await boot(EAST);
        await path.engine.insert('invoice', { id: 'i1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.bodies(1);
        await path.engine.update('invoice', { title: 'b' }, { where: { id: 'i1' }, ...SYSTEM });
        await path.bodies(2);
        await path.engine.delete('invoice', { where: { id: 'i1' }, ...SYSTEM });

        const bodies = await path.bodies(3);
        expect(bodies.map((b) => [b.action, b.owningCompanyId, b.owningCompanyName])).toEqual([
            ['created', 'east', 'East Trading Ltd'],
            ['updated', 'east', 'East Trading Ltd'],
            ['deleted', 'east', 'East Trading Ltd'],
        ]);
        // What a receiver reads today stays where it is.
        expect(bodies[0]).toMatchObject({ object: 'invoice', recordId: 'i1', after: { title: 'a', owning_company_id: 'east' } });
        expect(path.warned).toEqual([]);
    });

    it('a record without a company sends neither key, and no unit is read for it', async () => {
        const path = await boot({});
        await path.engine.insert('invoice', { id: 'i1', title: 'a' }, SYSTEM);

        const [body] = await path.bodies(1);
        expect(Object.keys(body).sort()).toEqual(['action', 'after', 'id', 'object', 'organizationId', 'recordId', 'timestamp', 'type']);
        expect(path.nameReads).toEqual([]);
    });

    it('reads a name once, as the system in the organization of the record, and again after a unit changed', async () => {
        const path = await boot(EAST);
        await path.engine.insert('invoice', { id: 'i1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.engine.insert('invoice', { id: 'i2', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.bodies(2);
        expect(path.nameReads).toEqual([{ isSystem: true, tenantId: DEFAULT_ORGANIZATION_ID }]);

        await path.engine.update(UNIT, { name: 'East Holding Ltd' }, { where: { id: 'east' }, ...SYSTEM });
        await path.engine.insert('invoice', { id: 'i3', title: 'a', owning_company_id: 'east' }, SYSTEM);
        const bodies = await path.bodies(3);
        expect(bodies.map((b) => b.owningCompanyName)).toEqual(['East Trading Ltd', 'East Trading Ltd', 'East Holding Ltd']);
    });

    it('is delivered with the id alone, and said once, when the name cannot be read', async () => {
        const path = await boot(EAST);
        path.failUnitReads();
        await path.engine.insert('invoice', { id: 'i1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.engine.insert('invoice', { id: 'i2', title: 'a', owning_company_id: 'east' }, SYSTEM);

        for (const body of await path.bodies(2)) {
            expect(body.owningCompanyId).toBe('east');
            expect(body).not.toHaveProperty('owningCompanyName');
        }
        expect(path.warned).toHaveLength(1);
        expect(path.warned[0]).toContain('without the company name');
    });
});

describe('[#44090] waiting for a company name keeps the order of the events', () => {
    it('an event that needs no name does not overtake one that waits for its name', async () => {
        let answer: (rows: unknown[]) => void = () => {};
        const engine = {
            find: (object: string) => (object === UNIT
                ? new Promise<unknown[]>((resolve) => { answer = resolve; })
                : Promise.resolve([{ id: 'wh_1', name: 'erp_invoice', object_name: 'invoice', url: 'https://receiver.invalid', triggers: ['update'], active: true, organization_id: 'org_a' }])),
        };
        const realtime = new FanOut();
        const enqueued: any[] = [];
        const enqueuer = new AutoEnqueuer(engine as any, realtime, async (input) => { enqueued.push(input.payload); return 'd'; }, { refreshIntervalMs: 0 });
        await enqueuer.start();
        open.push(() => enqueuer.stop());

        const update = (recordId: string, company?: string): RealtimeEventPayload => ({
            type: 'data.record.updated', object: 'invoice', timestamp: '2026-12-27T00:00:00.000Z',
            payload: { recordId, organizationId: 'org_a', ...(company ? { owningCompanyId: company } : {}) },
        });
        await realtime.publish(update('first', 'east'));
        await realtime.publish(update('second'));
        expect(enqueued).toEqual([]);

        answer([{ id: 'east', name: 'East Trading Ltd' }]);
        await new Promise((r) => setTimeout(r, 10));
        expect(enqueued.map((p) => [p.recordId, p.owningCompanyName])).toEqual([['first', 'East Trading Ltd'], ['second', undefined]]);
    });
});
