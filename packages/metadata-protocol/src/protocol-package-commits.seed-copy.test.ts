// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39358] A copied seed is data: both copy doors carry its records as the
 * source wrote them, and point its `object` and every `dependsOn` name at the
 * copy's objects, so the copy's seeds load, in order.
 *
 * ## The defect, measured on main `149c4cb7`
 *
 * - `duplicatePackage` sent a seed body through the rename engine's
 *   `rewrite`, whose free-text pass renames every whole-identifier value
 *   spelled like a prefixed object name, and whose reference-site pass renames
 *   a bare name under a property such as `object`. A seed's `records` are rows
 *   of data, so a record value `crm_lead` came out `acme_lead`, and a record
 *   field keyed `object` holding `crm_account` came out `acme_account`.
 * - `dependsOn` names objects, but it is not a reference site, so a name the
 *   free-text pass does not reach — a prefixed object name that is also a
 *   field key (a lookup field named after its target), or a bare legacy
 *   object — stayed the source's name. The copy's seed load then refused:
 *   "declares dependsOn 'crm_account', which no dataset of this load seeds".
 * - The unmanaged import with a `targetNamespace` already carried the records
 *   untouched, but left every `dependsOn` name as the source spelled it, so
 *   its seed load refused the same way.
 *
 * ## How it is pinned
 *
 * The real protocol over a stub engine that keeps rows (the harness of
 * `package-unmanaged-install.test.ts`, trimmed): the stored seed rows are read
 * back out of `sys_metadata`, and the copy's seeds are handed to the real
 * `SeedLoaderService`, which loads them into the same engine — the refusal a
 * stale `dependsOn` meets is the loader's own, not a restated rule.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SeedSchema } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { SeedLoaderService } from './seed-loader.js';
import { resetEnvWritableMetadataTypes } from './sys-metadata-repository.js';

type Row = Record<string, any>;

/** Equality, `null` and `$in`; any other operator is refused, so a matcher that ignored one cannot prove anything. */
function matches(row: Row, where: Record<string, unknown> = {}): boolean {
    for (const [key, want] of Object.entries(where)) {
        if (want === undefined) continue;
        if (key.startsWith('$')) throw new Error(`stub engine: unsupported operator ${key}`);
        const have = row[key] ?? null;
        if (want !== null && typeof want === 'object' && !Array.isArray(want)) {
            const ops = Object.keys(want);
            if (ops.length !== 1 || ops[0] !== '$in') throw new Error(`stub engine: unsupported operator ${ops.join(',')}`);
            if (!(want as { $in: unknown[] }).$in.includes(have)) return false;
            continue;
        }
        if (have !== want) return false;
    }
    return true;
}

/** A stub engine that keeps rows, and a registry that keeps packages and namespaces. */
function makeProtocol() {
    const tables = new Map<string, Row[]>();
    const table = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    let nextId = 0;
    const inserts: string[] = [];
    const packages = new Map<string, any>();
    const namespaces = new Map<string, Set<string>>();
    const engine: any = {
        async syncObjectSchema() {},
        async dropObjectSchema() {},
        async find(t: string, q?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = table(t).filter((r) => matches(r, q?.where));
            return typeof q?.limit === 'number' ? rows.slice(0, q.limit) : rows;
        },
        async findOne(t: string, q: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, q);
            return table(t).find((r) => matches(r, q.where)) ?? null;
        },
        // One record, or the batch the seed loader inserts a dataset in.
        async insert(t: string, data: Row | Row[]): Promise<Row | Row[]> {
            const one = (record: Row) => {
                inserts.push(t);
                nextId += 1;
                const row = { id: `r_${nextId}`, ...record };
                table(t).push(row);
                return { ...row };
            };
            return Array.isArray(data) ? data.map(one) : one(data);
        },
        async update(t: string, data: Row, q?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, q);
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const hit = table(t).filter((r) => matches(r, where));
            for (const r of hit) Object.assign(r, data);
            return { id: hit[0]?.id ?? null };
        },
        async delete(t: string, q?: Record<string, unknown>) {
            assertEngineDeleteDispatch(q);
            const where = (q as { where?: Record<string, unknown> } | undefined)?.where;
            const keep = table(t).filter((r) => !matches(r, where));
            const deleted = table(t).length - keep.length;
            tables.set(t, keep);
            return { deleted };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            unregisterItem: () => {},
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getArtifactItem: () => undefined,
            getPackage: (id: string) => packages.get(id),
            installPackage: (manifest: any) => {
                const pkg = { manifest, status: 'installed', enabled: true };
                packages.set(manifest.id, pkg);
                if (manifest.namespace) {
                    if (!namespaces.has(manifest.namespace)) namespaces.set(manifest.namespace, new Set());
                    namespaces.get(manifest.namespace)!.add(manifest.id);
                }
                return pkg;
            },
            uninstallPackage: (id: string) => {
                const pkg = packages.get(id);
                packages.delete(id);
                if (pkg?.manifest?.namespace) namespaces.get(pkg.manifest.namespace)?.delete(id);
            },
            getNamespaceOwners: (ns: string) => [...(namespaces.get(ns) ?? [])],
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    return { engine, table, inserts, protocol };
}

/**
 * Two objects; the lead's lookup FIELD is keyed `crm_account`, like its target
 * object, so the free-text pass leaves that name alone (a field keyed like an
 * object is not distinctive) — the `dependsOn` naming it is the case.
 */
const ACCOUNT_RECORDS = [
    { title: 'Acme' },
    // Data spelled like object names: a value, and a record field keyed `object`.
    { title: 'crm_lead', object: 'crm_account' },
];
const seededBody = () => ({
    id: 'com.example.crm',
    namespace: 'crm',
    version: '4.0.0',
    type: 'app',
    name: 'CRM',
    scope: 'cloud',
    objects: [
        {
            name: 'crm_account',
            label: 'Account',
            sharingModel: 'private',
            fields: { title: { type: 'text', label: 'Title' }, object: { type: 'text', label: 'Object' } },
        },
        {
            name: 'crm_lead',
            label: 'Lead',
            sharingModel: 'private',
            fields: {
                title: { type: 'text', label: 'Title' },
                crm_account: { type: 'lookup', label: 'Account', reference: 'crm_account' },
            },
        },
    ],
    // The lead's dataset first: `dependsOn` is what puts the account's ahead of it.
    data: [
        { object: 'crm_lead', externalId: 'title', dependsOn: ['crm_account'], records: [{ title: 'First' }] },
        { object: 'crm_account', externalId: 'title', records: ACCOUNT_RECORDS },
    ],
    translations: [],
    i18n: { defaultLocale: 'en' },
});

const seedBodies = (table: (name: string) => Row[], packageId: string): Record<string, any> => Object.fromEntries(
    table('sys_metadata')
        .filter((r) => r.type === 'seed' && r.state === 'active' && r.package_id === packageId)
        .map((r) => [r.name, typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata]),
);

const emptyMetadata = () => ({
    getObject: async () => undefined, listObjects: async () => [], register: async () => {},
    get: async () => undefined, list: async () => [], unregister: async () => {},
    exists: async () => false, listNames: async () => [],
});
const quietLogger = { info() {}, warn() {}, error() {}, debug() {} };
const LOAD_CONFIG = { dryRun: false, haltOnError: false, multiPass: true, defaultMode: 'upsert', batchSize: 1000, transaction: false } as any;

/** The copy's seeds through the real loader, into the same engine. */
async function loadSeeds(engine: any, seeds: unknown[]) {
    const loader = new SeedLoaderService(engine as never, emptyMetadata() as never, quietLogger as never);
    return loader.load({ seeds: seeds as never, config: LOAD_CONFIG });
}

const ENV_KEYS = ['OS_TENANCY_POSTURE', 'OS_MULTI_ORG_ENABLED', 'OS_METADATA_WRITABLE'] as const;
const saved: Record<string, string | undefined> = {};
beforeEach(() => {
    for (const k of ENV_KEYS) saved[k] = process.env[k];
    for (const k of ENV_KEYS) delete process.env[k];
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    for (const k of ENV_KEYS) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
    resetEnvWritableMetadataTypes();
});

describe('duplicatePackage copies a seed as data, aimed at the copy (#39358)', () => {
    async function duplicated() {
        const h = makeProtocol();
        // The source: the package as a base that keeps its names, its sample data copied as seeds.
        await h.protocol.importUnmanagedPackage({ manifest: seededBody(), targetPackageId: 'com.example.crm-base', seedData: true });
        const source = seedBodies(h.table, 'com.example.crm-base');
        // CONTROL: the source seeds are stored as the package wrote them.
        expect(source.crm_account_seed).toMatchObject({ object: 'crm_account', records: ACCOUNT_RECORDS });
        expect(source.crm_lead_seed).toMatchObject({ object: 'crm_lead', dependsOn: ['crm_account'] });
        const res = await h.protocol.duplicatePackage({
            sourcePackageId: 'com.example.crm-base', targetPackageId: 'com.example.acme', targetNamespace: 'acme',
        });
        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        return { ...h, res, copy: seedBodies(h.table, 'com.example.acme') };
    }

    it('the records are copied as the source stored them: a value or a record field spelled like an object name is not renamed', async () => {
        const { copy } = await duplicated();
        expect(Object.keys(copy).sort()).toEqual(['acme_account_seed', 'acme_lead_seed']);
        expect(copy.acme_account_seed.records).toEqual(ACCOUNT_RECORDS);
        expect(copy.acme_account_seed.externalId).toBe('title');
    });

    it('`object` and every `dependsOn` name follow the copied objects, and the copy carries no stamped `name`', async () => {
        const { copy } = await duplicated();
        expect(copy.acme_lead_seed).toEqual({
            object: 'acme_lead', externalId: 'title', dependsOn: ['acme_account'], records: [{ title: 'First' }],
        });
        expect(copy.acme_account_seed.object).toBe('acme_account');
        for (const body of Object.values(copy)) {
            const parsed = SeedSchema.safeParse(body);
            expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
        }
    });

    it('the copy\'s seeds load, account before lead, with the records as written', async () => {
        const { engine, table, inserts, copy } = await duplicated();
        inserts.length = 0;
        const result = await loadSeeds(engine, [copy.acme_lead_seed, copy.acme_account_seed]);
        expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
        expect(inserts.filter((t) => t.startsWith('acme_'))).toEqual(['acme_account', 'acme_account', 'acme_lead']);
        expect(table('acme_account').map((r) => r.title)).toEqual(['Acme', 'crm_lead']);
        expect(table('acme_account')[1]!.object).toBe('crm_account');
    });
});

describe('the unmanaged import under a `targetNamespace` aims a seed\'s `dependsOn` at the copy (#39358)', () => {
    it('`dependsOn` follows the rename map, the records stay verbatim, and the copy\'s seeds load in order', async () => {
        const { engine, table, inserts, protocol } = makeProtocol();
        await protocol.importUnmanagedPackage({
            manifest: seededBody(), targetPackageId: 'com.example.acme', targetNamespace: 'acme', seedData: true,
        });
        const copy = seedBodies(table, 'com.example.acme');
        expect(copy.acme_lead_seed).toEqual({
            object: 'acme_lead', externalId: 'title', dependsOn: ['acme_account'], records: [{ title: 'First' }],
        });
        expect(copy.acme_account_seed.records).toEqual(ACCOUNT_RECORDS);
        inserts.length = 0;
        const result = await loadSeeds(engine, [copy.acme_lead_seed, copy.acme_account_seed]);
        expect(result.errors, JSON.stringify(result.errors)).toEqual([]);
        expect(inserts.filter((t) => t.startsWith('acme_'))).toEqual(['acme_account', 'acme_account', 'acme_lead']);
    });
});
