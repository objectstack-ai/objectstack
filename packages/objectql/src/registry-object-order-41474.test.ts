// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * The object list is served in REGISTRATION ORDER: the stack's packages in the
 * order they register, then each package's `objects` array in its own order.
 * An object created at runtime (a Studio save) lands after the packaged ones.
 *
 * Why it is pinned: a record page with no `relatedLists` draws its related
 * tabs in the order of the objects it is handed (the console's
 * `deriveRelatedLists`, `for (const child of objects)`), and the console reads
 * those objects off this list — the whole-registry `GET /meta/object` read,
 * the package-scoped one, and the app bundle, whose object members are named
 * from the execution list in that list's order (`inObjectListOrder`,
 * `packages/rest/src/meta-app-bundle-routes.ts`, pinned beside it). A read
 * that sorted the list, or answered it in database order, would move every
 * undeclared parent's tabs and nothing else would notice.
 *
 * The packages and objects are named so that a name sort, a package-id sort
 * and a reversal each give a different order from the registration order,
 * and the runtime object's name sorts first.
 *
 * Real `ObjectQL` engine, real `SchemaRegistry`, real protocol; only the driver
 * is an in-memory double.
 */
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

/** Registered first; its id sorts after the second package's. */
const FIRST_PKG = 'com.zeta.first';
/** Registered second. */
const SECOND_PKG = 'com.alpha.second';

const FIRST_OBJECTS = ['zulu_ticket', 'alpha_note'] as const;
const SECOND_OBJECTS = ['mike_order', 'bravo_line'] as const;
const PACKAGED = [...FIRST_OBJECTS, ...SECOND_OBJECTS];
/** Created at runtime; sorts before every packaged name. */
const RUNTIME_OBJECT = 'aaa_runtime_item';
/**
 * The writable package a Studio save names (ADR-0070). Installed BEFORE the
 * packaged ones register, so the runtime object's place is its save's, not its
 * package's.
 */
const AUTHORED_PKG = 'app.aaa_authored';

const objectBody = (name: string) => ({
    name,
    label: name,
    sharingModel: 'private',
    fields: { name: { name: 'name', label: 'Name', type: 'text' } },
});

function manifest(id: string, objects: readonly string[]): Record<string, unknown> {
    return { id, name: id.replace(/\./g, '_'), version: '1.0.0', objects: objects.map(objectBody) };
}

const sysMetadataObject: ServiceObject = {
    name: 'sys_metadata',
    label: 'System Metadata',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const },
        type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
        name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
        organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
        package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
        bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
        metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
        checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
        state: { name: 'state', label: 'State', type: 'text' as const },
        version: { name: 'version', label: 'Version', type: 'number' as const },
        created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
        updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
    },
};

/** In-memory driver, copied from `environment-overlay-five-types.test.ts`; equality-only WHERE. */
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
            if (v && typeof v === 'object' && Array.isArray((v as any).$in)) {
                if (!(v as any).$in.includes(rowVal === undefined ? null : rowVal)) return false;
                continue;
            }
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
            // The caller's bound, after the filter, by presence (`check:objectql-double-limit`).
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
    return driver;
}

async function boot() {
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(), true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject, 'test-package');
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    engine.registry.installPackage({ id: AUTHORED_PKG, name: AUTHORED_PKG, version: '1.0.0' } as any, 'authored');
    // The stack's package order: FIRST, then SECOND.
    engine.registerApp(manifest(FIRST_PKG, FIRST_OBJECTS));
    engine.registerApp(manifest(SECOND_PKG, SECOND_OBJECTS));
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_test');
    return { engine, protocol };
}

const FIXTURE = new Set<string>([...PACKAGED, RUNTIME_OBJECT]);

/** The fixture's object names, in the order `items` lists them. */
function namesOf(items: unknown): string[] {
    const list = Array.isArray(items) ? items : ((items as { items?: unknown[] } | undefined)?.items ?? []);
    return list
        .map((item) => (item as { name?: unknown } | null)?.name)
        .filter((name): name is string => typeof name === 'string' && FIXTURE.has(name));
}

describe('the object list is served in registration order: stack package order, then each package\'s `objects` order', () => {
    it('the registry lists the packaged objects in registration order', async () => {
        const { engine } = await boot();
        expect(namesOf(engine.registry.getAllObjects())).toEqual(PACKAGED);
        expect(namesOf(engine.registry.listItems('object'))).toEqual(PACKAGED);
    });

    it('the served list (`GET /meta/object`) and the execution list the app bundle names its objects from keep that order', async () => {
        const { protocol } = await boot();
        expect(namesOf(await protocol.getMetaItems({ type: 'object' }))).toEqual(PACKAGED);
        expect(namesOf(await protocol.getMetaItemsForExecution({ type: 'object' }))).toEqual(PACKAGED);
    });

    it('a package-scoped list keeps that package\'s `objects` order', async () => {
        const { protocol } = await boot();
        expect(namesOf(await protocol.getMetaItems({ type: 'object', packageId: FIRST_PKG }))).toEqual([...FIRST_OBJECTS]);
        expect(namesOf(await protocol.getMetaItems({ type: 'object', packageId: SECOND_PKG }))).toEqual([...SECOND_OBJECTS]);
    });

    it('an object created at runtime is listed after the packaged ones, on every list', async () => {
        const { engine, protocol } = await boot();
        await protocol.saveMetaItem({ type: 'object', name: RUNTIME_OBJECT, packageId: AUTHORED_PKG, item: objectBody(RUNTIME_OBJECT) });
        const expected = [...PACKAGED, RUNTIME_OBJECT];
        expect(namesOf(engine.registry.getAllObjects())).toEqual(expected);
        expect(namesOf(await protocol.getMetaItems({ type: 'object' }))).toEqual(expected);
        expect(namesOf(await protocol.getMetaItemsForExecution({ type: 'object' }))).toEqual(expected);
    });
});
