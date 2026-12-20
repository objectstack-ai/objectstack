// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42086] L2 S1: a draft publish of a package's seed is judged against the
 * packages the environment loads ahead of it, through the real door: a seed
 * draft saved with `saveMetaItem` (the save door strips any `_packageId`) and
 * published with `publishPackageDrafts`, which names the seeds' package from
 * the drafts' binding. The kernel's shared `seed-datasets` list is the
 * protocol's services registry entry.
 *
 * Harness copied from `publish-package-drafts-seed-receipt-counts.test.ts`
 * (copied, not shared, so each file can fail on its own).
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, it, expect } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { ObjectQL } from './engine.js';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';

const sysMetadataObject: ServiceObject = {
    name: 'sys_metadata',
    label: 'System Metadata',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const },
        type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
        name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
        organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
        package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
        metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
        draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
        checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
        state: { name: 'state', label: 'State', type: 'text' as const },
        version: { name: 'version', label: 'Version', type: 'number' as const },
        created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
        updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
    },
};

function makeMemoryDriver() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    let nextId = 0;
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
            const rowVal = row[k];
            const expected = (v && typeof v === 'object' && '$eq' in (v as any)) ? (v as any).$eq : v;
            const a = rowVal === undefined ? null : rowVal;
            const b = expected === undefined ? null : expected;
            if (a !== b) return false;
        }
        return true;
    };
    const driver: any = {
        name: 'memory', version: '0.0.0', supports: {} as any,
        async connect() {}, async disconnect() {}, async checkHealth() { return true; },
        async execute() { return null; },
        async find(object: string, ast: any) {
            const rows = Array.from(storeFor(object).values()).filter((r) => matchesWhere(r, ast?.where));
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            nextId += 1;
            const id = (data.id as string) ?? `r_${nextId}`;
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
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return { driver };
}

const PKG = 'com.objectstack.qa.crossseed';
const BASE = 'com.objectstack.qa.crossbase';
const ITEM = 'crossseed_item';

/** A dataset as the shared list holds it (stamped by registration or install). */
const listed = (pkg: string, label: string) => ({
    object: ITEM, mode: 'upsert', externalId: 'name', records: [{ name: 'e', label }], _packageId: pkg,
});

async function makeProtocol(sharedList: unknown[] | undefined) {
    const engine = new ObjectQL();
    const { driver } = makeMemoryDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject, 'test-package');
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(o as any, 'test-package');
    engine.registry.installPackage({ id: PKG, name: 'C', version: '1.0.0' } as never, 'code');
    const registry = new Map<string, unknown>(sharedList ? [['seed-datasets', sharedList]] : []);
    const p = new ObjectStackProtocolImplementation(engine, () => registry as Map<string, any>);
    await (p as any).saveMetaItem({ type: 'object', name: ITEM, mode: 'draft', packageId: PKG, item: {
        name: ITEM, label: 'C', sharingModel: 'public_read_write',
        fields: { name: { name: 'name', label: 'Name', type: 'text' }, label: { name: 'label', label: 'Label', type: 'text' } },
    } });
    const objectPublish: any = await p.publishPackageDrafts({ packageId: PKG });
    expect(objectPublish.outcome).toBe('published');
    // The row the package ahead landed (its own load ran before this publish).
    await engine.insert(ITEM, { name: 'e', label: 'base' }, { context: { isSystem: true } } as any);
    return { p, engine };
}

async function publishSeed(p: ObjectStackProtocolImplementation, label: string): Promise<any> {
    await (p as any).saveMetaItem({
        type: 'seed', name: 'cross_seed', mode: 'draft', packageId: PKG,
        item: { object: ITEM, mode: 'upsert', externalId: 'name', records: [{ name: 'e', label }] },
    });
    return p.publishPackageDrafts({ packageId: PKG });
}

const labelAtEngine = async (engine: ObjectQL) =>
    ((await engine.find(ITEM, { context: { isSystem: true } })) as Array<{ label?: string }>).map((r) => r.label);

describe('[#42086] a published seed draft is judged against the packages ahead of its package', () => {
    it('refused where a package ahead landed another value: both packages named, the row keeps the earlier value', async () => {
        const { p, engine } = await makeProtocol([listed(BASE, 'base')]);
        const res = await publishSeed(p, 'addon');
        expect(res.seedApplied.success).toBe(false);
        const message = String(res.seedApplied.errors?.[0]?.message ?? res.seedApplied.error);
        expect(message).toContain(`of package '${PKG}' was NOT loaded`);
        expect(message).toContain(`in package '${BASE}', which this environment loads ahead of this load`);
        expect(message).not.toContain('a dataset no package is stamped on');
        expect(await labelAtEngine(engine)).toEqual(['base']);
    });

    it("the package's own slot: a package listed ahead of the one it clashes with is not judged against it", async () => {
        const { p, engine } = await makeProtocol([listed(PKG, 'own'), listed(BASE, 'base')]);
        const res = await publishSeed(p, 'addon');
        expect(res.seedApplied.success).toBe(true);
        expect(await labelAtEngine(engine)).toEqual(['addon']);
    });

    it('CONTROL: no shared list, nothing ahead: the published value is written', async () => {
        const { p, engine } = await makeProtocol(undefined);
        const res = await publishSeed(p, 'addon');
        expect(res.seedApplied.success).toBe(true);
        expect(await labelAtEngine(engine)).toEqual(['addon']);
    });
});
