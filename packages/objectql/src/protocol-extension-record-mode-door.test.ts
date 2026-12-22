// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42541, ADR-0144 "At build"] An `object_extension` write that makes a field
 * some stored dataset totals ungrouped a `record`-mode amount is refused at
 * every door that publishes it, as an object write is: the item save, the
 * package-bound draft verdict and "Publish all". The object half is pinned in
 * `@objectstack/metadata-protocol`'s `protocol-publish-drafts-closure.test.ts`;
 * the gate's own cases are in `@objectstack/lint`'s
 * `validate-dataset-record-mode-measures.test.ts`.
 *
 * Real kernel, real `SchemaRegistry` (the extension is folded and withheld by
 * its own `withoutExtensionsOf`), real protocol; only the driver is an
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

type Rec = Record<string, unknown>;
const BASE = 'com.qa.recmode';
const EXT = 'com.qa.recmode-ext';
const RULE = 'measure-record-mode-ungrouped-refused';

const line = (fields: Rec = {}): Rec => ({
    name: 'recmode_line', label: 'Line', sharingModel: 'private',
    fields: {
        status: { name: 'status', type: 'text', label: 'Status' },
        currency_code: { name: 'currency_code', type: 'text', label: 'Currency', valueDomain: 'iso_4217_currency' },
        ...fields,
    },
});
const plain = (name: string, label = 'Amount'): Rec => ({ name, type: 'currency', label });
const recordMode = (name: string, label = 'Amount'): Rec =>
    ({ ...plain(name, label), currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } });
const extension = (field: Rec): Rec => ({ extend: 'recmode_line', fields: { [String(field.name)]: field } });
/** Totals `field` by `status` only; `dimension` overrides. */
const totals = (field: string, dimension = 'status'): Rec => ({
    name: 'recmode_totals', label: 'Totals', object: 'recmode_line',
    dimensions: [{ name: dimension, field: dimension }],
    measures: [{ name: 'total', aggregate: 'sum', field }],
});

const typeOf = (item: Rec) => (item.extend !== undefined ? 'object_extension' : item.measures !== undefined ? 'dataset' : 'object');
const nameOf = (item: Rec) => String(item.name ?? item.extend);
const save = (h: Harness, item: Rec, packageId: string, mode: 'publish' | 'draft' = 'publish'): Promise<unknown> =>
    h.protocol.saveMetaItem({ type: typeOf(item), name: nameOf(item), packageId, item, mode, writeFace: 'meta-envelope' });
const verdictOf = async (h: Harness, packageId: string): Promise<any[]> =>
    (await h.protocol.draftPublishJudgement({ type: 'object_extension', name: 'recmode_line', packageId })).refusals;
const servedField = (h: Harness, field: string): any => (h.engine.registry.getObject('recmode_line') as any).fields[field];

/** The base package and a package that depends on it, holding `items`, each published through the save door. */
async function hostWith(...items: Array<[Rec, string]>): Promise<Harness> {
    const h = await boot();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await h.protocol.installPackage({ manifest: { id: BASE, name: 'Base', version: '1.0.0', type: 'app' } });
    await h.protocol.installPackage({ manifest: { id: EXT, name: 'Extension', version: '1.0.0', type: 'app', dependencies: { [BASE]: '^1.0.0' } } });
    for (const [item, packageId] of items) await save(h, item, packageId);
    return h;
}

/** Every door that publishes the extension refuses it naming the dataset, and nothing is published. */
async function expectRefusedAtEveryDoor(h: Harness, item: Rec, field: string, packageId: string): Promise<void> {
    const before = bodyOf(activeRow(h, 'object_extension', 'recmode_line', packageId));
    const isTheRefusal = (issues: any[]) => {
        expect(issues.map((i) => [i.rule, i.path])).toEqual([[RULE, 'datasets.recmode_totals.measures[0].field']]);
        expect(issues[0].where).toContain('dataset "recmode_totals"');
    };

    const err: any = await save(h, item, packageId).then(() => undefined, (e: unknown) => e);
    expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
    isTheRefusal(err.issues);

    await save(h, item, packageId, 'draft');
    isTheRefusal(await verdictOf(h, packageId));

    const batch = await h.protocol.publishPackageDrafts({ packageId });
    expect(batch).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
    expect(batch.failed).toMatchObject([{ type: 'object_extension', name: 'recmode_line', code: 'INVALID_METADATA' }]);
    isTheRefusal(batch.failed[0].issues);

    expect(servedField(h, field).currencyConfig).toBeUndefined();
    expect(bodyOf(activeRow(h, 'object_extension', 'recmode_line', packageId))).toEqual(before);
}

describe('an extension that newly leaves a stored dataset\'s record-mode total ungrouped is refused (#42541)', () => {
    afterEach(() => { delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES; });

    it.each([['its own package', EXT], ['the package it extends', BASE]])(
        'a field the extension added, totalled by a dataset of %s', async (_label, datasetPackage) => {
            const h = await hostWith([line(), BASE], [extension(plain('ext_amount')), EXT], [totals('ext_amount'), datasetPackage]);
            await expectRefusedAtEveryDoor(h, extension(recordMode('ext_amount')), 'ext_amount', EXT);
        });

    it('a field its own package\'s object declares, re-declared by a first extension', async () => {
        const h = await hostWith([line({ amount: plain('amount') }), BASE], [totals('amount'), BASE]);
        await expectRefusedAtEveryDoor(h, extension(recordMode('amount')), 'amount', BASE);
    });

    it('CONTROL: an extension that leaves the currency mode alone publishes', async () => {
        const h = await hostWith([line(), BASE], [extension(plain('ext_amount')), EXT], [totals('ext_amount'), EXT]);
        await save(h, extension(plain('ext_amount', 'Net amount')), EXT);
        await save(h, extension(plain('ext_amount', 'Gross amount')), EXT, 'draft');
        expect(await verdictOf(h, EXT)).toEqual([]);
        expect(await h.protocol.publishPackageDrafts({ packageId: EXT })).toMatchObject({ outcome: 'published', publishedCount: 1 });
        expect(servedField(h, 'ext_amount').label).toBe('Gross amount');
    });

    it('CONTROL: the batch that carries the dataset\'s currency dimension beside the extension publishes', async () => {
        const h = await hostWith([line(), BASE], [extension(plain('ext_amount')), EXT], [totals('ext_amount'), EXT]);
        await save(h, extension(recordMode('ext_amount')), EXT, 'draft');
        await save(h, totals('ext_amount', 'currency_code'), EXT, 'draft');
        expect(await verdictOf(h, EXT)).toEqual([]);
        expect(await h.protocol.publishPackageDrafts({ packageId: EXT })).toMatchObject({ outcome: 'published', publishedCount: 2 });
        expect(servedField(h, 'ext_amount').currencyConfig).toMatchObject({ currencyMode: 'record' });
    });

    it('CONTROL: a dataset already ungrouped before the write does not block an unrelated extension edit', async () => {
        const h = await hostWith([line(), BASE], [extension(plain('ext_amount')), EXT], [totals('ext_amount'), EXT]);
        // The broken state, made through the documented escape hatch.
        process.env.OS_ALLOW_UNLINTED_METADATA_WRITES = '1';
        await save(h, extension(recordMode('ext_amount')), EXT);
        delete process.env.OS_ALLOW_UNLINTED_METADATA_WRITES;

        await save(h, extension(recordMode('ext_amount', 'Net amount')), EXT);
        await save(h, extension(recordMode('ext_amount', 'Gross amount')), EXT, 'draft');
        expect(await verdictOf(h, EXT)).toEqual([]);
        expect(await h.protocol.publishPackageDrafts({ packageId: EXT })).toMatchObject({ outcome: 'published', publishedCount: 1 });
        expect(servedField(h, 'ext_amount').label).toBe('Gross amount');
    });
});
