// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#37397, ADR-0049] A Studio, `/meta` or MCP save of a
 * `transferBehavior: 'cascade'` that Change Owner can never offer is refused
 * with the rule ids `os validate` gives, through the real `saveMetaItem`: the
 * objects the gate judges are the ones this registry serves, injected columns
 * and folded extensions included. The gate's own cases are in `@objectstack/lint`'s
 * `runtime-gate.transfer-cascade-writes.test.ts`.
 *
 * Real kernel, real `SchemaRegistry`, real protocol; only the driver is an
 * in-memory double.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ObjectKernel } from '@objectstack/core';
import { ObjectQL } from './engine.js';
import { ObjectQLPlugin } from './plugin.js';

type Stores = Map<string, Map<string, Record<string, unknown>>>;

/** In-memory driver, copied from `protocol-duplicate-package-unprefixed-object.test.ts`; equality-only WHERE. */
function makeMemoryDriver(stores: Stores) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    const matchesWhere = (row: Record<string, unknown>, where: any): boolean => {
        if (!where || typeof where !== 'object') return true;
        for (const [k, v] of Object.entries(where)) {
            if (k === '$and' && Array.isArray(v)) {
                if (!v.every((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k === '$or' && Array.isArray(v)) {
                if (!v.some((w: any) => matchesWhere(row, w))) return false;
                continue;
            }
            if (k.startsWith('$')) continue;
            if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
                if (!(v as any).$in.includes(row[k])) return false;
                continue;
            }
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = row[k] === undefined ? null : row[k];
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0',
        // It cannot roll a transaction back, and says so.
        supports: { transactionsUnsupported: true } as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            // The caller's bound, after the filter, by presence (`check:objectql-double-limit`).
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            const id = (data.id as string) ?? `r_${randomUUID()}`;
            const row = { ...data, id };
            storeFor(object).set(id, row);
            return row;
        },
        async update(object: string, id: string, data: Record<string, unknown>) {
            const s = storeFor(object);
            const cur = s.get(id);
            if (!cur) throw new Error(`not found: ${object}/${id}`);
            const updated = { ...cur, ...data, id };
            s.set(id, updated);
            return updated;
        },
        async upsert(object: string, data: Record<string, unknown>) {
            const id = data.id as string | undefined;
            if (id && storeFor(object).has(id)) return this.update(object, id, data);
            return this.create(object, data);
        },
        async delete(object: string, id: string) { return storeFor(object).delete(id); },
        async count(object: string, ast: any) { return (await this.find(object, ast)).length; },
        async bulkCreate(object: string, rows: Record<string, unknown>[]) {
            return Promise.all(rows.map((r) => this.create(object, r)));
        },
        async bulkUpdate() { return []; }, async bulkDelete() {},
    };
    return driver;
}

interface Harness {
    kernel: ObjectKernel;
    engine: ObjectQL;
    stores: Stores;
    protocol: any;
}

let current: Harness | undefined;

async function boot(): Promise<Harness> {
    const kernel = new ObjectKernel({ logger: { level: 'silent' }, gracefulShutdown: false });
    const stores: Stores = new Map();
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(stores), true);
    await kernel.use(new ObjectQLPlugin({ ql: engine }));
    await kernel.bootstrap();
    current = { kernel, engine, stores, protocol: kernel.getService('protocol') };
    return current;
}

afterEach(async () => {
    vi.restoreAllMocks();
    if (current && current.kernel.getState() === 'running') await current.kernel.shutdown();
    current = undefined;
});

const activeRow = (h: Harness, type: string, name: string, packageId: string): Record<string, unknown> | undefined =>
    Array.from(h.stores.get('sys_metadata')?.values() ?? []).find(
        (r) => r.type === type && r.name === name && r.package_id === packageId && r.state === 'active',
    );
const bodyOf = (row: Record<string, unknown> | undefined): any =>
    (row === undefined ? undefined : typeof row.metadata === 'string' ? JSON.parse(row.metadata) : row.metadata);
const registered = (h: Harness, name: string): any => h.engine.registry.getObject(name);

const P = 'com.qa.casc';
type Rec = Record<string, unknown>;

const object = (name: string, extra: Rec = {}, fields: Rec = {}): Rec => ({
    name, label: name, sharingModel: 'private', ...extra,
    fields: { title: { name: 'title', type: 'text', label: 'Title' }, ...fields },
});
const cascadeTo = (reference: string): Rec => ({ name: 'parent', type: 'lookup', label: 'Parent', reference, transferBehavior: 'cascade' });
const OFF = { userActions: { transfer: false } };

/** A booted host holding `items`, each published through the save door. */
async function hostWith(...items: Rec[]): Promise<Harness> {
    const h = await boot();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await h.protocol.installPackage({ manifest: { id: P, name: 'Cascades', type: 'app' } });
    for (const item of items) await save(h, item);
    return h;
}
const typeOf = (item: Rec) => (item.extend === undefined ? 'object' : 'object_extension');
const nameOf = (item: Rec) => String(item.name ?? item.extend);
const save = (h: Harness, item: Rec, packageId = P): Promise<unknown> =>
    h.protocol.saveMetaItem({ type: typeOf(item), name: nameOf(item), packageId, item, mode: 'publish', writeFace: 'meta-envelope' });

/** The save is refused with exactly these [rule, path] issues, and the stored row is left as it was. */
async function expectRefused(h: Harness, item: Rec, issues: Array<[string, string]>): Promise<void> {
    const before = bodyOf(activeRow(h, typeOf(item), nameOf(item), P));
    const err: any = await save(h, item).then(() => undefined, (e: unknown) => e);
    expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
    expect(err.issues.map((i: any) => [i.rule, i.path])).toEqual(issues);
    expect(bodyOf(activeRow(h, typeOf(item), nameOf(item), P))).toEqual(before);
}

describe('a save of a cascade Change Owner can never offer is refused (#37397)', () => {
    it('object saves: a parent without Change Owner, and a child that does not serve update', async () => {
        const h = await hostWith(object('casc_deal'), object('casc_fixed', { ownership: 'none', sharingModel: 'public_read' }));
        await expectRefused(h, object('casc_note', {}, { parent: cascadeTo('casc_fixed') }), [
            ['transfer-cascade-parent-without-change-owner', 'objects.casc_note.fields.parent.transferBehavior'],
        ]);
        await expectRefused(h, object('casc_note', { enable: { apiMethods: ['get', 'list'] } }, { parent: cascadeTo('casc_deal') }), [
            ['transfer-cascade-child-update-unexposed', 'objects.casc_note.fields.parent.transferBehavior'],
        ]);
    });

    it('extension saves: an extended object that cannot take a cascade, and a parent without Change Owner', async () => {
        const h = await hostWith(object('casc_deal'), object('casc_fixed', { ownership: 'none', sharingModel: 'public_read' }));
        await expectRefused(h, { extend: 'casc_fixed', fields: { parent: cascadeTo('casc_deal') } }, [
            ['transfer-cascade-extension-child-ineligible', 'objectExtensions[0].fields.parent.transferBehavior'],
        ]);
        await expectRefused(h, { extend: 'casc_deal', fields: { parent: cascadeTo('casc_fixed') } }, [
            ['transfer-cascade-parent-without-change-owner', 'objectExtensions[0].fields.parent.transferBehavior'],
        ]);
    });

    it('CONTROL: a cascade that can run is saved from both doors, and re-saved as served', async () => {
        const h = await hostWith(
            object('casc_deal'),
            object('casc_note', {}, { parent: cascadeTo('casc_deal') }),
            object('casc_task'),
            { extend: 'casc_task', fields: { parent: cascadeTo('casc_deal') } },
        );
        await save(h, { ...registered(h, 'casc_note') });
        expect(registered(h, 'casc_note').fields.parent.transferBehavior).toBe('cascade');
        expect(registered(h, 'casc_task').fields.parent.transferBehavior).toBe('cascade');
    });

    it('a parent save that turns Change Owner off under stored cascades is refused, naming each; a label edit is not', async () => {
        const h = await hostWith(
            object('casc_deal'),
            object('casc_note', {}, { parent: cascadeTo('casc_deal') }),
            object('casc_task'),
            { extend: 'casc_task', fields: { parent: cascadeTo('casc_deal') } },
        );
        await expectRefused(h, object('casc_deal', OFF), [
            ['transfer-cascade-parent-without-change-owner', 'objects.casc_note.fields.parent.transferBehavior'],
            ['transfer-cascade-parent-without-change-owner', 'objects.casc_task.fields.parent.transferBehavior'],
        ]);
        await save(h, object('casc_deal', { label: 'Deals' }));
        expect(registered(h, 'casc_deal').label).toBe('Deals');
    });

    it('"Publish all" with only the parent drafted is refused as the save is, and publishes once the child is drafted too', async () => {
        const h = await hostWith(object('casc_deal'), object('casc_note', {}, { parent: cascadeTo('casc_deal') }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const draft = (item: Rec) => h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item, mode: 'draft' });
        await draft(object('casc_deal', OFF));

        const refused = await h.protocol.publishPackageDrafts({ packageId: P });
        expect(refused.success).toBe(false);
        expect(refused.failed).toMatchObject([{ type: 'object', name: 'casc_deal', code: 'INVALID_METADATA' }]);
        expect(refused.failed[0].issues.map((i: any) => [i.rule, i.path])).toEqual([
            ['transfer-cascade-parent-without-change-owner', 'objects.casc_note.fields.parent.transferBehavior'],
        ]);
        expect(registered(h, 'casc_deal').userActions).toBeUndefined();

        await draft(object('casc_note', {}, { parent: { ...cascadeTo('casc_deal'), transferBehavior: 'none' } }));
        const published = await h.protocol.publishPackageDrafts({ packageId: P });
        expect(published.failed).toEqual([]);
        expect(registered(h, 'casc_deal').userActions).toEqual({ transfer: false });
    });

    it('an object save that leaves its own extension\'s cascade unable to run is refused', async () => {
        const h = await hostWith(
            object('casc_deal'),
            object('casc_task'),
            { extend: 'casc_task', fields: { parent: cascadeTo('casc_deal') } },
        );
        await expectRefused(h, object('casc_task', OFF), [
            ['transfer-cascade-extension-child-ineligible', 'objects.casc_task.fields.parent.transferBehavior'],
        ]);
    });

    // The objects a save sees are served definitions, every package's extension
    // fields folded on; the written body carries only its own package's.
    describe('a cascade of a package that depends on the saved one', () => {
        const EXT = 'com.qa.casc-ext';
        const hostWithDependent = async (...items: Rec[]) => {
            const h = await hostWith(object('casc_deal'), object('casc_note'));
            await h.protocol.installPackage({ manifest: { id: EXT, name: 'Dependent', version: '1.0.0', type: 'app', dependencies: { [P]: '^0.1.0' } } });
            for (const item of items) await save(h, item, EXT);
            return h;
        };
        const extension = (transferBehavior: string): Rec =>
            ({ extend: 'casc_note', fields: { ext_parent: { ...cascadeTo('casc_deal'), name: 'ext_parent', transferBehavior } } });
        const issue: [string, string] =
            ['transfer-cascade-parent-without-change-owner', 'objects.casc_note.fields.ext_parent.transferBehavior'];

        it('added by its extension to an object the save sees: the parent save and "Publish all" are refused until it is none', async () => {
            const h = await hostWithDependent(extension('cascade'));
            await expectRefused(h, object('casc_deal', OFF), [issue]);

            vi.spyOn(console, 'error').mockImplementation(() => {});
            await h.protocol.saveMetaItem({ type: 'object', name: 'casc_deal', packageId: P, item: object('casc_deal', OFF), mode: 'draft' });
            const refused = await h.protocol.publishPackageDrafts({ packageId: P });
            expect(refused.failed[0].issues.map((i: any) => [i.rule, i.path])).toEqual([issue]);

            await save(h, extension('none'), EXT);
            expect((await h.protocol.publishPackageDrafts({ packageId: P })).failed).toEqual([]);
            expect(registered(h, 'casc_deal').userActions).toEqual({ transfer: false });
        });

        it('on its own object, or left unable to run by a save of the extended object: not judged', async () => {
            const h = await hostWithDependent(object('casc_ext_memo', {}, { parent: cascadeTo('casc_deal') }), extension('cascade'));
            await save(h, object('casc_note', { ownership: 'org', sharingModel: 'public_read' }));
            expect(registered(h, 'casc_note')).toMatchObject({ ownership: 'org', fields: { ext_parent: { transferBehavior: 'cascade' } } });

            await save(h, extension('none'), EXT);
            await save(h, object('casc_deal', OFF));
            expect(registered(h, 'casc_ext_memo').fields.parent.transferBehavior).toBe('cascade');
        });
    });
});
