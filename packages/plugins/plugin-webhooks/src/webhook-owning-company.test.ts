// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44090] A webhook's body names the company the record belongs to
 * (`owning_company_id`, ADR-0117), so a receiver can route without a second
 * call: `owningCompanyId` and `owningCompanyName`, on a create, an update and a
 * delete. A record without a company sends the body it always sent.
 *
 * And a webhook can be limited to one company (`sys_webhook.record_company_id`): it
 * then sends that company's records alone.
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
import { bindWebhookCompanyGate } from './webhook-owning-company.js';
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

/** The refusal of a write, or `undefined` where it was stored. */
const refusalOf = (write: Promise<unknown>): Promise<any> => write.then(() => undefined, (error) => error);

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
    bindWebhookCompanyGate(engine);
    if (Object.keys(companies).length > 0) {
        await engine.insert(UNIT, { id: 'group', name: 'Group', kind: 'company' }, SYSTEM);
        for (const [id, name] of Object.entries(companies)) {
            await engine.insert(UNIT, { id, name, kind: 'company', parent_business_unit_id: 'group' }, SYSTEM);
        }
    }
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/erp`;
    const saveWebhook = (values: Record<string, unknown>, as: unknown = SYSTEM) => engine.insert('sys_webhook', {
        name: 'erp_invoice', label: 'ERP', object_name: 'invoice', triggers: ['create', 'update', 'delete'],
        url: address, method: 'post', active: true, ...values,
    }, as);
    const saved: any = await saveWebhook(webhook);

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
        engine, received, warned, nameReads, saved, saveWebhook,
        refresh: () => enqueuer.refresh(),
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

    it('never names a unit of another organization', async () => {
        const path = await boot({});
        await path.engine.getDriverForObject('sys_organization').create('sys_organization', { id: 'org_other', name: 'Other' });
        await path.engine.insert(UNIT, { id: 'foreign', name: 'Foreign', kind: 'company' }, { context: { isSystem: true, tenantId: 'org_other' } });
        const invoice = await path.engine.insert('invoice', { id: 'i1', title: 'a' }, SYSTEM);
        await path.bodies(1);
        await path.engine.getDriverForObject('invoice').update('invoice', invoice.id, { owning_company_id: 'foreign' });
        await path.engine.update('invoice', { title: 'b' }, { where: { id: 'i1' }, ...SYSTEM });

        const body = (await path.bodies(2))[1];
        expect(body.owningCompanyId).toBe('foreign');
        expect(body).not.toHaveProperty('owningCompanyName');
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
                // Nothing was sent about these records before.
                : Promise.resolve(object === 'sys_http_delivery' ? [] : [{ id: 'wh_1', name: 'erp_invoice', object_name: 'invoice', url: 'https://receiver.invalid', triggers: ['update'], active: true, organization_id: 'org_a' }])),
        };
        const realtime = new FanOut();
        const enqueued: any[] = [];
        const refused: unknown[] = [];
        const enqueuer = new AutoEnqueuer(engine as any, realtime, async (input) => { enqueued.push(input.payload); refused.push(input.undeliverableReason); return 'd'; }, { refreshIntervalMs: 0 });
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
        expect(refused).toEqual([undefined, undefined]);
    });
});

describe('[#44090] a webhook limited to one company', () => {
    it('is offered by no form of its own accord: the field is served hidden', () => {
        expect(SysWebhook.fields.record_company_id).toMatchObject({ type: 'lookup', reference: UNIT, hidden: true, deleteBehavior: 'restrict' });
    });

    it('sends the records of that company and no other', async () => {
        const path = await boot(EAST, { record_company_id: 'east' });
        for (const [id, company] of [['e1', 'east'], ['s1', 'south'], ['n1', undefined], ['e2', 'east']] as const) {
            await path.engine.insert('invoice', { id, title: 'a', ...(company ? { owning_company_id: company } : {}) }, SYSTEM);
        }
        await path.bodies(2);
        for (const id of ['s1', 'n1', 'e1']) {
            await path.engine.update('invoice', { title: 'b' }, { where: { id }, ...SYSTEM });
        }
        await path.bodies(3);
        for (const id of ['s1', 'n1', 'e1']) await path.engine.delete('invoice', { where: { id }, ...SYSTEM });

        const bodies = await path.bodies(4);
        // One batch of deliveries is sent at once, so its arrival order is not asserted.
        expect(bodies.map((b) => `${b.action} ${b.recordId} ${b.owningCompanyId}`).sort()).toEqual([
            'created e1 east', 'created e2 east', 'deleted e1 east', 'updated e1 east',
        ]);
        expect(path.warned).toEqual([]);
    });

    it('means exactly that company: a company below it is another one', async () => {
        const path = await boot(EAST, { record_company_id: 'east' });
        await path.engine.insert(UNIT, { id: 'east_sub', name: 'East Sub', kind: 'company', parent_business_unit_id: 'east' }, SYSTEM);
        await path.engine.insert('invoice', { id: 'x1', title: 'a', owning_company_id: 'east_sub' }, SYSTEM);
        await path.engine.insert('invoice', { id: 'e1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        expect((await path.bodies(1))[0].recordId).toBe('e1');
    });

    it('takes no bulk trigger, and one stored with it receives no bulk event', async () => {
        const path = await boot(EAST, { triggers: ['update', 'bulk_update'] });
        const both = await refusalOf(path.saveWebhook({ name: 'both', record_company_id: 'east', triggers: ['create', 'bulk_delete'] }));
        expect(both?.message).toMatch(/bulk/i);
        const added = await refusalOf(path.engine.update('sys_webhook', { record_company_id: 'east' }, { where: { id: path.saved.id }, ...SYSTEM }));
        expect(added?.message).toMatch(/bulk/i);

        // A row no save judged, as a restore from another system could leave it.
        await path.engine.getDriverForObject('sys_webhook').update('sys_webhook', path.saved.id, { record_company_id: 'east' });
        await path.refresh();
        await path.engine.insert('invoice', { id: 'e1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.engine.update('invoice', { title: 'b' }, { where: { title: 'a' }, multi: true, ...SYSTEM });
        await path.engine.update('invoice', { title: 'c' }, { where: { id: 'e1' }, ...SYSTEM });
        expect((await path.bodies(1))[0].action).toBe('updated');
    });

    it('is refused, in a system write too, with a unit that write can read and no record can belong to', async () => {
        const path = await boot(EAST);
        await path.engine.insert(UNIT, { id: 'dept', name: 'Sales', kind: 'department', parent_business_unit_id: 'east' }, SYSTEM);
        await path.engine.getDriverForObject('sys_organization').create('sys_organization', { id: 'org_other', name: 'Other' });
        await path.engine.insert(UNIT, { id: 'foreign', name: 'Foreign', kind: 'company' }, { context: { isSystem: true, tenantId: 'org_other' } });

        for (const unit of ['dept', 'group', 'foreign']) {
            const created = await refusalOf(path.saveWebhook({ name: `limited_${unit}`, record_company_id: unit }));
            expect(created, unit).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'record_company_id', code: 'invalid_value', value: unit }] });
            const updated = await refusalOf(path.engine.update('sys_webhook', { record_company_id: unit }, { where: { id: path.saved.id }, ...SYSTEM }));
            expect(updated, unit).toMatchObject({ code: 'VALIDATION_FAILED' });
        }
        // Named as a person knows it, but never a unit of another organization.
        const top = await refusalOf(path.saveWebhook({ name: 'limited_top', record_company_id: 'group' }));
        expect(top.message).toContain('"Group" is not a company');
        const other = await refusalOf(path.saveWebhook({ name: 'limited_other', record_company_id: 'foreign' }));
        expect(other.message).not.toContain('Foreign');
        for (const record_company_id of ['south', 'east', null, 'east']) {
            await path.engine.update('sys_webhook', { record_company_id }, { where: { id: path.saved.id }, ...SYSTEM });
        }
        // Another edit of a limited webhook is no new choice of its company.
        await path.engine.update('sys_webhook', { label: 'ERP East' }, { where: { id: path.saved.id }, ...SYSTEM });
        expect(await path.engine.findOne('sys_webhook', { where: { id: path.saved.id }, ...SYSTEM })).toMatchObject({ record_company_id: 'east', label: 'ERP East' });
    });

    it('a system write stores an id its own read does not return, as in any lookup', async () => {
        const path = await boot(EAST);
        // No unit has this id. Another organization's unit answers the same where a wall keeps it from this read.
        expect(await refusalOf(path.saveWebhook({ name: 'limited', record_company_id: 'nowhere' }))).toBeUndefined();
        expect(await path.engine.findOne('sys_webhook', { where: { name: 'limited' }, ...SYSTEM })).toMatchObject({ record_company_id: 'nowhere' });
    });

    it('tells a writer who may not read units nothing about one: every id answers as one that exists nowhere', async () => {
        const path = await boot(EAST);
        await path.engine.insert(UNIT, { id: 'dept', name: 'Sales', kind: 'department', parent_business_unit_id: 'east' }, SYSTEM);
        let blind = false;
        path.engine.registerMiddleware(async (op: any, next: () => Promise<void>) => {
            if (blind && !op.context?.isSystem) throw Object.assign(new Error('no read on units'), { status: 403 });
            await next();
        }, { object: UNIT });
        const editor = { context: { userId: 'u1', tenantId: DEFAULT_ORGANIZATION_ID } };
        const answers = async (unit: string) => {
            const refusals = [
                await refusalOf(path.engine.update('sys_webhook', { record_company_id: unit }, { where: { id: path.saved.id }, ...editor })),
                await refusalOf(path.saveWebhook({ name: `by_${unit}`, record_company_id: unit }, editor)),
            ];
            return JSON.stringify(refusals.map((e) => e && [e.code, e.message, e.fields])).split(unit).join('ID');
        };
        // A writer who reads units is told which one it was, by the name they see.
        expect(await answers('group')).toContain('Group');
        expect(await answers('dept')).toContain('Sales');

        blind = true;
        const nowhere = await answers('nowhere');
        expect(nowhere).toContain('reference_not_found');
        for (const unit of ['dept', 'group', 'east']) expect(await answers(unit), unit).toBe(nowhere);
    });

    it('is refused on an object whose records belong to no company, which would never send', async () => {
        const path = await boot(EAST, { record_company_id: 'east' });
        path.engine.registry.registerObject({ name: 'rate_table', label: 'Rate Table', ownership: 'org', fields: { title: TEXT } }, 'test');
        const refused = { code: 'VALIDATION_FAILED', fields: [{ field: 'record_company_id', code: 'invalid_value' }] };
        const save = (name: string, values: Record<string, unknown>) => refusalOf(path.saveWebhook({ name, ...values }));

        expect(await save('limited', { object_name: 'rate_table', record_company_id: 'east' })).toMatchObject(refused);
        // The object alone changed: the webhook would stop sending all the same.
        expect(await refusalOf(path.engine.update('sys_webhook', { object_name: 'rate_table' }, { where: { id: path.saved.id }, ...SYSTEM }))).toMatchObject(refused);

        expect(await save('every_company', { object_name: 'rate_table' })).toBeUndefined();
        expect(await save('any_object', { object_name: null, record_company_id: 'east' })).toBeUndefined();
        // An object no package registers yet is not judged.
        expect(await save('later', { object_name: 'not_installed', record_company_id: 'east' })).toBeUndefined();
    });

    it('asks what the insert asks: an object whose company column is not the platform\'s own is refused', async () => {
        const path = await boot(EAST);
        // The registry takes no such object, so the definition is served as one. The insert
        // writes no company on it, and the save must not promise one.
        const getSchema = path.engine.getSchema.bind(path.engine);
        path.engine.getSchema = (name: string) => (name === 'contract'
            ? { name, label: 'Contract', fields: { title: TEXT, owning_company_id: TEXT } }
            : getSchema(name));
        const refused = await refusalOf(path.saveWebhook({ name: 'limited', object_name: 'contract', record_company_id: 'east' }));
        expect(refused).toMatchObject({ code: 'VALIDATION_FAILED', fields: [{ field: 'record_company_id', code: 'invalid_value' }] });
    });

    it('is refused in the language of the writer, the name of the field too', async () => {
        const path = await boot(EAST);
        const refused = await refusalOf(path.engine.update('sys_webhook', { record_company_id: 'group' }, {
            where: { id: path.saved.id }, context: { userId: 'u1', tenantId: DEFAULT_ORGANIZATION_ID, locale: 'zh-CN' },
        }));
        expect(refused.message).toMatch(/^公司:“Group”不是本组织的公司/);

        path.engine.registry.registerObject({ name: 'rate_table', label: 'Rate Table', ownership: 'org', fields: { title: TEXT } }, 'test');
        const onRates = async (locale: string) => (await refusalOf(path.engine.update('sys_webhook', { object_name: 'rate_table', record_company_id: 'east' }, {
            where: { id: path.saved.id }, context: { userId: 'u1', tenantId: DEFAULT_ORGANIZATION_ID, locale },
        }))).message;
        expect(await onRates('zh-CN')).toBe('公司:“rate_table”的记录不属于任何公司,因此这个 Webhook 永远不会发送内容。请将“公司”留空,或选择其他对象。');
        expect(await onRates('fr')).toContain('n’appartiennent à aucune entreprise');
        expect(await onRates('xx')).toContain("records of 'rate_table' belong to no company");
    });

    it('a record moved to another company goes to that company alone, and the one it left hears nothing', async () => {
        const path = await boot(EAST, { name: 'erp_east', record_company_id: 'east' });
        const south: any = await path.saveWebhook({ name: 'erp_south', record_company_id: 'south' });
        const every: any = await path.saveWebhook({ name: 'erp_every' });
        await path.refresh();
        await path.engine.insert('invoice', { id: 'i1', title: 'a', owning_company_id: 'east' }, SYSTEM);
        await path.bodies(2);
        path.received.length = 0;

        await path.engine.update('invoice', { owning_company_id: 'south' }, { where: { id: 'i1' }, ...SYSTEM });
        for (const body of await path.bodies(2)) expect(body).toMatchObject({ action: 'updated', recordId: 'i1', owningCompanyId: 'south' });
        const sent = await path.engine.find('sys_http_delivery', { where: { label: 'data.record.updated' } }, SYSTEM);
        expect(sent.map((row: any) => row.ref_id).sort()).toEqual([south.id, every.id].sort());
    });

    it('keeps its company: a company a webhook is limited to cannot be deleted', async () => {
        const path = await boot(EAST, { record_company_id: 'east' });
        const refused = await refusalOf(path.engine.delete(UNIT, { where: { id: 'east' }, ...SYSTEM }));
        expect(refused?.code).toBe('DELETE_RESTRICTED');
        await path.engine.delete(UNIT, { where: { id: 'south' }, ...SYSTEM });
    });
});
