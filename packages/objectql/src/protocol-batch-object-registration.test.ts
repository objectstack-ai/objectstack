// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#32369, ADR-0144 D2 and D6, amended; ADR-0067 D2] A batch metadata writer
 * never stores an object the registry refuses and reports it written.
 *
 * Each batch face asks the registry about a row's body alone while it writes
 * (#29673: a later sibling can still complete a pair), so before this card the
 * write-through's refusal of a row whose currency pair the registry refuses was
 * only `console.warn`ed: D6's roll-up door left the row stored and
 * unregistered, and the follow door (which `registerObject` never asks) let a
 * row whose amount follows no code field register outright — and the batch
 * answered it copied, imported or published. Measured on `main` for the
 * duplicate: `success: true, failed: []`, with both rows stored.
 *
 * Each face now judges its object rows as ONE unit once they are all in
 * (`batch-object-registration.ts`) and answers a refused row in its own
 * failure shape, with nothing of it left stored:
 *  - `duplicatePackage` — per row, in `failed[]`; the copy is taken back
 *    (removed, or restored to the copy it overwrote);
 *  - `importUnmanagedPackage` — the whole import refused and rolled back;
 *  - `publishPackageDrafts` — the batch refused with the row as its cause;
 *    on a runtime that cannot roll back (this one), before any draft is
 *    promoted;
 *  - `saveMetaItem` on the `external-import` face — one object, so it asks
 *    against the registry like a single save: `422`, nothing stored.
 * And each pins the #29673 case: a row whose pair a later sibling of the same
 * batch completes still succeeds. The duplicate also pins how it takes a row
 * back: under the lock of the stamp it wrote, and a row it could not read back
 * is answered failed, never copied as well.
 *
 * Real kernel, real `SchemaRegistry`, real protocol; only the driver is an
 * in-memory double. It declares `transactionsUnsupported` because it cannot
 * roll a transaction back — the runtime the publish's Phase 0 serves.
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

// ── Fixtures: one invoice, and the currency pairs around it (ADR-0144) ──────
const CODE = { valueDomain: 'iso_4217_currency' };
/** The parent: a text `title` and a currency-code `currency_code`. */
const invoice = (ns: string, extra: Record<string, unknown> = {}) => ({
    name: `${ns}_invoice`, label: 'Invoice', sharingModel: 'private',
    fields: {
        title: { name: 'title', type: 'text', label: 'Title' },
        currency_code: { name: 'currency_code', type: 'text', label: 'Currency', ...CODE },
        ...extra,
    },
});
/** A child line whose amount FOLLOWS its invoice through `pointer`. */
const followingLine = (ns: string, name: string, pointer: string) => ({
    name: `${ns}_${name}`, label: name, sharingModel: 'private',
    fields: {
        title: { name: 'title', type: 'text', label: 'Title' },
        invoice: { name: 'invoice', type: 'master_detail', reference: `${ns}_invoice`, label: 'Invoice' },
        amount: { name: 'amount', type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: pointer } },
    },
});
/** A child line whose amount carries its OWN currency per row. It points back to the
 *  roll-up's parent too, so the roll-up has a foreign key and only D6's door refuses it. */
const ownCurrencyLine = (ns: string) => ({
    name: `${ns}_own_line`, label: 'Own line', sharingModel: 'private',
    fields: {
        invoice: { name: 'invoice', type: 'master_detail', reference: `${ns}_invoice`, label: 'Invoice' },
        own_total: { name: 'own_total', type: 'lookup', reference: `${ns}_own_total`, label: 'Own total' },
        currency_code: { name: 'currency_code', type: 'text', label: 'Currency', ...CODE },
        amount: { name: 'amount', type: 'currency', label: 'Amount', currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } },
    },
});
/** The same line where no `own_total` object exists: a field may not point at one that does not (#46730). */
const ownCurrencyLineOfInvoice = (ns: string) => {
    const { own_total: _unused, ...fields } = ownCurrencyLine(ns).fields;
    return { ...ownCurrencyLine(ns), fields };
};
/** A roll-up of the own-currency line's amount: refused by D6's roll-up door. */
const ownCurrencyTotal = (ns: string) => ({
    name: `${ns}_own_total`, label: 'Own total', sharingModel: 'private',
    fields: {
        title: { name: 'title', type: 'text', label: 'Title' },
        total: { name: 'total', type: 'summary', label: 'Total', summaryOperations: { object: `${ns}_own_line`, field: 'amount', function: 'sum' } },
    },
});

describe('duplicatePackage: a copy the registry refuses is reported failed, and not left stored (#32369)', () => {
    const P = 'com.qa.dupsrc';
    const Q = 'com.qa.dupdst';

    async function sourcePackage(h: Harness): Promise<void> {
        await h.protocol.installPackage({ manifest: { id: P, name: 'Source', type: 'app' } });
        // Saved in this order, each on a face that asks the body alone, so the
        // source holds every pair as a batch would have written it.
        const items = [
            // [#29673] A good line BEFORE its invoice: the copy writes it first too.
            followingLine('dupsrc', 'early_line', 'invoice.currency_code'),
            // Follows the invoice's TEXT field: the follow door refuses the pair.
            followingLine('dupsrc', 'bad_line', 'invoice.title'),
            invoice('dupsrc'),
            ownCurrencyLine('dupsrc'),
            // D6's roll-up door refuses it at registration.
            ownCurrencyTotal('dupsrc'),
        ];
        // [#46730] The names of the whole set, as a batch states them: a line
        // here is written before the object it points at.
        const plannedObjectNames = items.map((item) => item.name);
        for (const item of items) {
            await h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item, plannedObjectNames });
        }
    }

    it('answers each refused row in failed[] with the registry refusal, never in copied[]; nothing of it is stored or registered', async () => {
        const h = await boot();
        await sourcePackage(h);
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.success).toBe(false);
        expect(res.failed.map((f: any) => f.name).sort()).toEqual(['dupsrc_bad_line', 'dupsrc_own_total']);
        for (const f of res.failed) expect(f.type).toBe('object');
        const bad = res.failed.find((f: any) => f.name === 'dupsrc_bad_line');
        expect(bad.error).toMatch(/currency/i);
        expect(bad.error).toMatch(/title/);
        expect(res.copied.map((c: any) => c.name).sort()).toEqual(['dupdst_early_line', 'dupdst_invoice', 'dupdst_own_line']);
        expect(res).toMatchObject({ copiedCount: 3, failedCount: 2 });

        for (const name of ['dupdst_bad_line', 'dupdst_own_total']) {
            expect(activeRow(h, 'object', name, Q), `${name} is not left stored`).toBeUndefined();
            expect(registered(h, name), `${name} is not left registered`).toBeUndefined();
        }
        expect(warn.mock.calls.some(([m]) => String(m).includes('[protocol.duplicatePackage]') && String(m).includes('dupsrc_bad_line'))).toBe(true);
    });

    it('[#29673] copies and registers a row whose pair a later row of the same copy completes', async () => {
        const h = await boot();
        await sourcePackage(h);
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.copied).toContainEqual({ type: 'object', name: 'dupdst_early_line' });
        expect(activeRow(h, 'object', 'dupdst_early_line', Q)).toBeDefined();
        expect(registered(h, 'dupdst_early_line')?.fields?.amount?.currencyConfig).toMatchObject({ currencyField: 'invoice.currency_code' });
        expect(registered(h, 'dupdst_invoice')).toBeDefined();
        expect(registered(h, 'dupdst_own_line')).toBeDefined();
    });

    it('takes a created copy back only under the stamp it wrote: a row saved there since is reported, not deleted', async () => {
        const h = await boot();
        await sourcePackage(h);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // Another writer saves the refused copy's address between the copy's
        // write and its undo: the first question asked against the registry
        // runs after the copy loop, before any undo.
        const concurrent = 'c'.repeat(64);
        const ask = h.protocol.objectRegistrationRefusal.bind(h.protocol);
        vi.spyOn(h.protocol, 'objectRegistrationRefusal').mockImplementation((...a: any[]) => {
            const row = activeRow(h, 'object', 'dupdst_bad_line', Q);
            if (a[2]?.againstRegistry === true && row && row.checksum !== concurrent) row.checksum = concurrent;
            return ask(...a);
        });

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        const bad = res.failed.find((f: any) => f.name === 'dupsrc_bad_line');
        expect(bad.error).toMatch(/could not be taken back/);
        expect(res.copied.map((c: any) => c.name)).not.toContain('dupdst_bad_line');
        expect(activeRow(h, 'object', 'dupdst_bad_line', Q)?.checksum, 'the other writer\'s row is not deleted').toBe(concurrent);
    });

    it('answers a copy it could not read back in failed[] alone, never in copied[] as well', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: 'com.qa.rbsrc', name: 'Source', type: 'app' } });
        await h.protocol.saveMetaItem({ type: 'object', name: 'rbsrc_invoice', packageId: 'com.qa.rbsrc', item: invoice('rbsrc') });
        // The first read of the copy's address is before its write; the
        // second, the read-back after it, meets a store fault.
        const read = h.protocol.findEnvironmentRow.bind(h.protocol);
        let reads = 0;
        vi.spyOn(h.protocol, 'findEnvironmentRow').mockImplementation(async (...a: any[]) => {
            const [table, query] = a;
            if (table === 'sys_metadata' && query?.where?.name === 'rbdst_invoice' && query?.where?.state === 'active' && ++reads === 2) {
                throw new Error('store fault on the read-back');
            }
            return read(...a);
        });

        const res = await h.protocol.duplicatePackage({ sourcePackageId: 'com.qa.rbsrc', targetPackageId: 'com.qa.rbdst' });

        expect(reads).toBe(2);
        expect(res.copied).toEqual([]);
        expect(res.failed.map((f: any) => f.name)).toEqual(['rbsrc_invoice']);
        expect(res).toMatchObject({ success: false, copiedCount: 0, failedCount: 1 });
    });
});

// [#38749] The flow-plan close (#38685) takes back a copied object whose inline
// flow action runs a planned flow the duplicate did not write, and drops that
// row from the object settle's list, so the settle never judges, registers or
// undoes it a second time. On a partial engine double the settle never runs,
// so this pin lives on the real registry.
describe('duplicatePackage: an object the flow-plan close took back is not settled again (#38749)', () => {
    const P = 'com.qa.fcsrc';
    const Q = 'com.qa.fcdst';

    /** A flow with one `start` node. */
    const flow = (name: string) => ({
        name, label: name, type: 'autolaunched', status: 'active',
        nodes: [{ id: 'start', type: 'start', label: 'Start' }],
        edges: [],
    });
    /** An object whose inline flow action runs the package's `fcsrc_child`. */
    const withRunAction = <T extends Record<string, unknown>>(body: T) => ({
        ...body,
        actions: [{ name: 'run_child', label: 'Run child', type: 'flow', target: 'fcsrc_child' }],
    });

    /** The source: the flow, then the objects naming it (the copy writes them in this order). */
    async function sourcePackage(h: Harness, objects: Array<Record<string, unknown> & { name: string }>): Promise<void> {
        await h.protocol.installPackage({ manifest: { id: P, name: 'Source', type: 'app' } });
        await h.protocol.saveMetaItem({ type: 'flow', name: 'fcsrc_child', packageId: P, item: flow('fcsrc_child') });
        for (const item of objects) await h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item });
    }

    /** The copy's write of `fcdst_child` fails, so every copied item naming it is withdrawn. */
    function failTheFlowCopy(h: Harness): void {
        const save = h.protocol.saveMetaItem.bind(h.protocol);
        vi.spyOn(h.protocol, 'saveMetaItem').mockImplementation(async (...a: any[]) => {
            if (a[0]?.type === 'flow' && a[0]?.name === 'fcdst_child') throw new Error('injected: the copy of the flow is refused');
            return save(...a);
        });
    }

    const failedKeys = (res: any): string[] => res.failed.map((f: any) => `${f.type}/${f.name}`).sort();

    it('CONTROL: nothing fails, so the copy\'s object is settled: stored, registered, its action running the copy\'s flow', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [withRunAction(invoice('fcsrc'))]);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed).toEqual([]);
        expect(res.copied).toEqual(expect.arrayContaining([{ type: 'object', name: 'fcdst_invoice' }, { type: 'flow', name: 'fcdst_child' }]));
        expect(bodyOf(activeRow(h, 'object', 'fcdst_invoice', Q))?.actions?.[0]?.target).toBe('fcdst_child');
        expect(registered(h, 'fcdst_invoice')).toBeDefined();
    });

    it('an admitted object taken back by the close is not registered again by the settle: neither stored nor served', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [withRunAction(invoice('fcsrc'))]);
        failTheFlowCopy(h);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(failedKeys(res)).toEqual(['flow/fcsrc_child', 'object/fcsrc_invoice']);
        expect(res.failed.find((f: any) => f.name === 'fcsrc_invoice').error).toContain("runs flow 'fcdst_child'");
        expect(res.copied.map((c: any) => c.name)).not.toContain('fcdst_invoice');
        expect(activeRow(h, 'object', 'fcdst_invoice', Q), 'the copy is taken back').toBeUndefined();
        // Left in the settle's list, the registry admits the row's body and serves an object no row stores.
        expect(registered(h, 'fcdst_invoice'), 'the settle does not register it again').toBeUndefined();
    });

    it('a refused object taken back by the close is reported once: the settle neither refuses nor undoes it again', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        // The line follows the invoice's TEXT field: the settle refuses it when it judges it.
        await sourcePackage(h, [invoice('fcsrc'), withRunAction(followingLine('fcsrc', 'bad_line', 'invoice.title'))]);
        failTheFlowCopy(h);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(failedKeys(res)).toEqual(['flow/fcsrc_child', 'object/fcsrc_bad_line']);
        expect(res.failed.find((f: any) => f.name === 'fcsrc_bad_line').error).toContain("runs flow 'fcdst_child'");
        expect(res).toMatchObject({ failedCount: 2 });
        expect(activeRow(h, 'object', 'fcdst_bad_line', Q)).toBeUndefined();
        expect(registered(h, 'fcdst_bad_line')).toBeUndefined();
        // The invoice, which names no flow, is settled as before.
        expect(res.copied).toContainEqual({ type: 'object', name: 'fcdst_invoice' });
        expect(registered(h, 'fcdst_invoice')).toBeDefined();
    });
});

// [#44031] The page save refuses a block on an object the target package does
// not hold, so a batch face writes the objects before the pages that show them,
// whatever order the source stored or listed them in.
describe('a page is written after the objects it shows, on every batch face (#44031)', () => {
    const P = 'com.qa.pgsrc';
    const Q = 'com.qa.pgdst';
    const board = (ns: string, name = 'board', object = `${ns}_invoice`) => ({
        name: `${ns}_${name}`, label: 'Board', type: 'app',
        regions: [{ name: 'main', components: [{ type: 'object-grid', properties: { objectName: object, columns: ['title'] } }] }],
    });
    const shownObject = (row: Record<string, unknown> | undefined) =>
        bodyOf(row)?.regions?.[0]?.components?.[0]?.properties?.objectName;

    /** The stored order a page made before its object has: the page's row first. */
    async function sourcePackage(h: Harness, pages: Array<ReturnType<typeof board>>, objects: Array<Record<string, unknown> & { name: string }>): Promise<void> {
        await h.protocol.installPackage({ manifest: { id: P, name: 'Source', type: 'app' } });
        for (const page of pages) {
            await h.protocol.saveMetaItem({ type: 'page', name: page.name, packageId: P, item: { ...page, regions: [] } });
        }
        for (const item of objects) await h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item });
        for (const page of pages) await h.protocol.saveMetaItem({ type: 'page', name: page.name, packageId: P, item: page });
        const stored = Array.from(h.stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.package_id === P && r.state === 'active').map((r) => r.type);
        expect(stored, 'the fixture stores its pages first').toEqual([...pages.map(() => 'page'), ...objects.map(() => 'object')]);
    }

    it('duplicatePackage copies a page stored before its object', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [board('pgsrc')], [invoice('pgsrc')]);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, copiedCount: 2 });
        expect(shownObject(activeRow(h, 'page', 'pgdst_board', Q))).toBe('pgdst_invoice');
    });

    it('duplicatePackage answers a page whose object it could not write in failed[], and does not store it', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [board('pgsrc')], [invoice('pgsrc')]);
        const save = h.protocol.saveMetaItem.bind(h.protocol);
        vi.spyOn(h.protocol, 'saveMetaItem').mockImplementation(async (...a: any[]) => {
            if (a[0]?.type === 'object') throw new Error('injected: the copy of the object is refused');
            return save(...a);
        });

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.copied).toEqual([]);
        expect(res.failed.map((f: any) => `${f.type}/${f.name}`)).toEqual(['object/pgsrc_invoice', 'page/pgsrc_board']);
        expect(res.failed[1].error).toContain('page-object-outside-closure');
        expect(activeRow(h, 'page', 'pgdst_board', Q)).toBeUndefined();
    });

    it('importUnmanagedPackage installs a package that lists its pages before its objects', async () => {
        const h = await boot();
        const res = await h.protocol.importUnmanagedPackage({
            manifest: {
                id: 'com.vendor.pages', name: 'Pages', version: '1.0.0', type: 'app', namespace: 'pages',
                pages: [board('pages')], objects: [invoice('pages')],
            },
            targetPackageId: Q,
        });
        expect(res.copied).toEqual([{ type: 'object', name: 'pages_invoice' }, { type: 'page', name: 'pages_board' }]);
    });

    it('moveIntoPackage moves a selection that names the page before its object', async () => {
        const h = await boot();
        await h.protocol.installPackage({ manifest: { id: Q, name: 'Target', type: 'app', namespace: 'pgdst' } });
        const repo = h.protocol.getOverlayRepo();
        for (const [type, item] of [['page', board('pgdst')], ['object', invoice('pgdst')]] as const) {
            await repo.put({ type, name: item.name, org: 'env' }, item, {
                state: 'active', parentVersion: null, source: 'test', actor: null, intent: 'runtime-only', packageId: null,
            });
        }

        const res = await h.protocol.moveIntoPackage({
            targetPackageId: Q, items: [{ type: 'page', name: 'pgdst_board' }, { type: 'object', name: 'pgdst_invoice' }],
        });

        expect(res).toMatchObject({ outcome: 'moved', refused: [] });
        expect(activeRow(h, 'page', 'pgdst_board', Q)).toBeDefined();
    });
});

// [#44817] The save refuses a row that names an item the target does not hold
// yet, and the copy writes one row at a time. A row stored before what it names
// is tried again once that is in, so the stored order decides nothing.
describe('duplicatePackage copies a row stored before what it names (#44817)', () => {
    const P = 'com.qa.vwsrc';
    const Q = 'com.qa.vwdst';
    type Item = [type: string, item: Record<string, unknown> & { name: string }];
    const INVOICE = 'vwsrc_invoice';
    const listView = (key: string, columns = ['title']): Item => ['view', {
        name: `${INVOICE}.${key}`, label: 'Mine', object: INVOICE, viewKind: 'list', config: { type: 'grid', label: 'Mine', columns },
    }];
    const object: Item = ['object', invoice('vwsrc')];
    const dataset: Item = ['dataset', {
        name: 'vwsrc_sales', label: 'Sales', object: INVOICE,
        dimensions: [{ name: 'title', field: 'title', label: 'Title', type: 'string' }],
        measures: [{ name: 'cnt', label: 'Count', aggregate: 'count' }],
    }];
    const dashboard: Item = ['dashboard', {
        name: 'vwsrc_board', label: 'Board',
        widgets: [{ id: 'w1', type: 'bar', title: 'W', dataset: 'vwsrc_sales', dimensions: ['title'], values: ['cnt'], layout: { x: 0, y: 0, w: 4, h: 4 } }],
    }];
    const report: Item = ['report', { name: 'vwsrc_report', label: 'Report', type: 'summary', dataset: 'vwsrc_sales', rows: ['title'], values: ['cnt'] }];
    const permission: Item = ['permission', { name: 'vwsrc_clerk', label: 'Clerk', objects: { [INVOICE]: { allowRead: true } } }];
    const action: Item = ['action', { name: 'vwsrc_open', label: 'Open', objectName: INVOICE, type: 'url', target: 'https://example.com' }];
    const flow: Item = ['flow', {
        name: 'vwsrc_welcome', label: 'Welcome', type: 'record_change',
        nodes: [
            { id: 's', type: 'start', label: 'Start', config: { objectName: INVOICE, triggerType: 'record-after-create' } },
            { id: 'e', type: 'end', label: 'End' },
        ],
        edges: [{ id: 'a', source: 's', target: 'e' }],
    }];

    /** Saves `items`, each after what it names, then stores them the other way round. */
    async function sourcePackage(h: Harness, items: Item[]): Promise<void> {
        await h.protocol.installPackage({ manifest: { id: P, name: 'Source', type: 'app' } });
        for (const [type, item] of items) await h.protocol.saveMetaItem({ type, name: item.name, packageId: P, item });
        const store = h.stores.get('sys_metadata')!;
        const reversed = [...store.entries()].reverse();
        store.clear();
        for (const [id, row] of reversed) store.set(id, row);
        const stored = [...store.values()].filter((r) => r.package_id === P && r.state === 'active').map((r) => r.name);
        expect(stored, 'the fixture stores each row before what it names').toEqual(items.map(([, item]) => item.name).reverse());
    }

    it('copies a list view stored before the object it shows', async () => {
        const h = await boot();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [object, listView('mine')]);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, copiedCount: 2 });
        expect(bodyOf(activeRow(h, 'view', 'vwdst_invoice.mine', Q))?.object).toBe('vwdst_invoice');
        expect(warn.mock.calls.some(([m]) => String(m).includes('copy failed'))).toBe(false);
    });

    it('copies every other row the same way, through a chain of two (dashboard, dataset, object)', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const items = [object, listView('mine'), dataset, dashboard, report, permission, action, flow];
        await sourcePackage(h, items);

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed).toEqual([]);
        expect(res).toMatchObject({ success: true, copiedCount: items.length });
    });

    it('answers a view the save refuses for its own fault in failed[], once, and copies the rest', async () => {
        const h = await boot();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [object, listView('mine'), listView('bad')]);
        // A column the object does not have, stored before the save judged it.
        const bad = activeRow(h, 'view', `${INVOICE}.bad`, P)!;
        bad.metadata = JSON.stringify(listView('bad', ['no_such_column'])[1]);
        const save = vi.spyOn(h.protocol, 'saveMetaItem');

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed.map((f: any) => `${f.type}/${f.name}`)).toEqual([`view/${INVOICE}.bad`]);
        // The last refusal is the one answered: the object is in by then.
        expect(res.failed[0].error).toContain('list-view-field-unknown');
        expect(res.copied.map((c: any) => c.name).sort()).toEqual(['vwdst_invoice', 'vwdst_invoice.mine']);
        expect(activeRow(h, 'view', 'vwdst_invoice.bad', Q)).toBeUndefined();
        expect(warn.mock.calls.filter(([m]) => String(m).includes('copy failed'))).toHaveLength(1);
        // Before the object, after it, and after the other view; nothing was copied since.
        expect(save.mock.calls.filter(([r]: any[]) => r.name === 'vwdst_invoice.bad')).toHaveLength(3);
    });

    it('answers failed[] in the order the rows were first tried, whenever each was given up', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [object, listView('last'), listView('mine'), listView('first')]);
        for (const key of ['first', 'last']) activeRow(h, 'view', `${INVOICE}.${key}`, P)!.metadata = JSON.stringify(listView(key, ['no_such_column'])[1]);
        // Unreadable, so it fails at its one try, between the two that are tried again.
        activeRow(h, 'view', `${INVOICE}.mine`, P)!.metadata = '{';

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(res.failed.map((f: any) => f.name)).toEqual([`${INVOICE}.first`, `${INVOICE}.mine`, `${INVOICE}.last`]);
        expect(res.copied).toEqual([{ type: 'object', name: 'vwdst_invoice' }]);
    });

    it('tries a row the store failed on once only: that is no refusal of what the row names', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await sourcePackage(h, [object, listView('mine')]);
        const save = h.protocol.saveMetaItem.bind(h.protocol);
        const tried: string[] = [];
        vi.spyOn(h.protocol, 'saveMetaItem').mockImplementation(async (...a: any[]) => {
            tried.push(a[0]?.type);
            if (a[0]?.type === 'view') throw new Error('injected: the store failed');
            return save(...a);
        });

        const res = await h.protocol.duplicatePackage({ sourcePackageId: P, targetPackageId: Q });

        expect(tried).toEqual(['view', 'object']);
        expect(res.failed.map((f: any) => `${f.type}/${f.name}`)).toEqual([`view/${INVOICE}.mine`]);
        expect(res.copied).toEqual([{ type: 'object', name: 'vwdst_invoice' }]);
    });
});

describe('importUnmanagedPackage: a refused object refuses the import and nothing of the package stays (#32369)', () => {
    const SOURCE = 'com.vendor.billing';
    const Q = 'com.qa.billing-copy';
    const packageBody = (objects: unknown[]) => ({ id: SOURCE, name: 'Billing', version: '1.0.0', type: 'app', namespace: 'billing', objects });

    it('answers 422 with the refused object, and rolls the base and every copied row back', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        let error: any;
        try {
            await h.protocol.importUnmanagedPackage({
                manifest: packageBody([
                    invoice('billing'),
                    followingLine('billing', 'line', 'invoice.currency_code'),
                    followingLine('billing', 'bad_line', 'invoice.title'),
                ]),
                targetPackageId: Q,
            });
        } catch (e) {
            error = e;
        }

        expect(error).toBeDefined();
        expect(error).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
        expect(error.message).toMatch(/billing_bad_line/);
        expect(error.details).toMatchObject({ failedItem: { name: 'billing_bad_line' }, rolledBack: true });
        const left = Array.from(h.stores.get('sys_metadata')?.values() ?? []).filter((r) => r.package_id === Q && r.state === 'active');
        expect(left, 'nothing of the imported package stays stored').toEqual([]);
        for (const name of ['billing_invoice', 'billing_line', 'billing_bad_line']) {
            expect(registered(h, name), `${name} is not left registered`).toBeUndefined();
        }
    });

    it('[#29673] imports a line declared before the invoice it follows', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});

        const res = await h.protocol.importUnmanagedPackage({
            manifest: packageBody([
                followingLine('billing', 'line', 'invoice.currency_code'),
                invoice('billing'),
            ]),
            targetPackageId: Q,
        });

        expect(res.copied.map((c: any) => c.name).sort()).toEqual(['billing_invoice', 'billing_line']);
        expect(registered(h, 'billing_line')).toBeDefined();
        expect(registered(h, 'billing_invoice')).toBeDefined();
    });
});

describe('publishPackageDrafts: a promoted unit the registry refuses refuses the publish (#32369)', () => {
    const P = 'com.qa.pubpkg';

    it('answers the refused draft in failed[], and a runtime that cannot roll back keeps nothing of the batch live', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Pub', type: 'app' } });
        for (const item of [invoice('pubpkg'), followingLine('pubpkg', 'bad_line', 'invoice.title')]) {
            await h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item, mode: 'draft' });
        }
        const historyBefore = h.stores.get('sys_metadata_history')?.size ?? 0;

        const res = await h.protocol.publishPackageDrafts({ packageId: P });

        expect(res.success).toBe(false);
        expect(res.publishedCount).toBe(0);
        const causal = res.failed.find((f: any) => f.code !== 'BATCH_ABORTED');
        expect(causal).toMatchObject({ name: 'pubpkg_bad_line', code: 'INVALID_METADATA' });
        expect(causal.error).toMatch(/title/);
        // [#32396] Judged in Phase 0 on a runtime that cannot roll back: the
        // invoice ahead of the refused line was never promoted (and undone),
        // so no promote or undo event was appended and both drafts still wait.
        const aborted = res.failed.find((f: any) => f.name === 'pubpkg_invoice');
        expect(aborted).toMatchObject({ code: 'BATCH_ABORTED' });
        expect(aborted.error).toMatch(/nothing was promoted$/);
        expect(h.stores.get('sys_metadata_history')?.size ?? 0, 'no history event was written').toBe(historyBefore);
        for (const name of ['pubpkg_invoice', 'pubpkg_bad_line']) {
            const draft = Array.from(h.stores.get('sys_metadata')?.values() ?? []).find(
                (r) => r.type === 'object' && r.name === name && r.package_id === P && r.state === 'draft',
            );
            expect(draft, `${name} is still a pending draft`).toBeDefined();
        }
        for (const name of ['pubpkg_invoice', 'pubpkg_bad_line']) {
            expect(activeRow(h, 'object', name, P), `${name} is not left live`).toBeUndefined();
            expect(registered(h, name), `${name} is not left registered`).toBeUndefined();
        }
    });

    it('[ADR-0144 D6] registers a roll-up whose child amount a LATER draft of the same publish makes follow the parent', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Pub', type: 'app' } });
        // Live: the invoice, and a line whose amount carries its own currency.
        const line = { ...ownCurrencyLineOfInvoice('pubpkg'), name: 'pubpkg_line' };
        await h.protocol.saveMetaItem({ type: 'object', name: 'pubpkg_invoice', packageId: P, item: invoice('pubpkg') });
        await h.protocol.saveMetaItem({ type: 'object', name: 'pubpkg_line', packageId: P, item: line });
        // Drafted: the invoice gains a roll-up of the line's amount (alone,
        // D6 refuses it), and the line's amount now follows the invoice.
        await h.protocol.saveMetaItem({
            type: 'object', name: 'pubpkg_invoice', packageId: P, mode: 'draft',
            item: invoice('pubpkg', {
                total: { name: 'total', type: 'summary', label: 'Total', summaryOperations: { object: 'pubpkg_line', field: 'amount', function: 'sum' } },
            }),
        });
        await h.protocol.saveMetaItem({
            type: 'object', name: 'pubpkg_line', packageId: P, mode: 'draft', force: true,
            item: followingLine('pubpkg', 'line', 'invoice.currency_code'),
        });

        const res = await h.protocol.publishPackageDrafts({ packageId: P });

        expect(res).toMatchObject({ success: true, publishedCount: 2, failedCount: 0 });
        expect(res.published.map((p: any) => p.name)).toEqual(['pubpkg_invoice', 'pubpkg_line']);
        expect(registered(h, 'pubpkg_invoice')?.fields?.total).toBeDefined();
        expect(registered(h, 'pubpkg_line')?.fields?.amount?.currencyConfig).toMatchObject({ currencyField: 'invoice.currency_code' });
    });
});

describe('the external-import face saves one object, so it asks against the registry (#32369)', () => {
    it('answers 422 for a pair the follow door refuses, and stores nothing', async () => {
        const h = await boot();
        // [#38174] A package-less create is refused (ADR-0070 D1) unless it is an
        // external import: the invoice arrives through the same face as its line.
        await h.protocol.saveMetaItem({ type: 'object', name: 'ext_invoice', item: invoice('ext'), writeFace: 'external-import' });
        let error: any;
        try {
            await h.protocol.saveMetaItem({
                type: 'object', name: 'ext_bad_line', item: followingLine('ext', 'bad_line', 'invoice.title'), writeFace: 'external-import',
            });
        } catch (e) {
            error = e;
        }

        expect(error).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
        expect(Array.from(h.stores.get('sys_metadata')?.values() ?? []).some((r) => r.name === 'ext_bad_line')).toBe(false);
        expect(registered(h, 'ext_bad_line')).toBeUndefined();
    });
});

describe('migrateStoredMetadata: a rewrite the registry refuses is reported failed and taken back (#32369)', () => {
    const P = 'com.qa.migpkg';

    it('answers the row failed with the registry refusal, and the store holds the row as it was before the pass', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Mig', type: 'app' } });
        const inv = invoice('migpkg');
        await h.protocol.saveMetaItem({ type: 'object', name: inv.name, packageId: P, item: inv });
        // A line whose amount follows the invoice's TEXT field, saved on a face
        // that asks the body alone (as a batch wrote it), with a lookup the
        // conversion chain rewrites: at rest it still spells the retired
        // `reference_to` alias (protocol 17), in the row and in its history.
        const bad = followingLine('migpkg', 'bad_line', 'invoice.title');
        const line = {
            ...bad,
            fields: { ...bad.fields, source_ref: { name: 'source_ref', type: 'lookup', label: 'Source', reference: 'migpkg_invoice' } },
        };
        await h.protocol.saveMetaItem({ type: 'object', name: line.name, packageId: P, item: line });
        const legacy = (body: any) => {
            const parsed = typeof body === 'string' ? JSON.parse(body) : body;
            const { reference, ...rest } = parsed.fields.source_ref;
            const out = { ...parsed, fields: { ...parsed.fields, source_ref: { ...rest, reference_to: reference } } };
            return typeof body === 'string' ? JSON.stringify(out) : out;
        };
        const stored = activeRow(h, 'object', line.name, P)!;
        stored.metadata = legacy(stored.metadata);
        for (const r of h.stores.get('sys_metadata_history')?.values() ?? []) {
            if (r.name === line.name && r.version === stored.version) r.metadata = legacy(r.metadata);
        }

        const report: any = await h.protocol.migrateStoredMetadata({ types: ['object'], apply: true });

        const row = report.rows.find((r: any) => r.name === line.name);
        expect(row?.outcome).toBe('failed');
        expect(row.reason).toMatch(/title/);
        expect(row.reason).toMatch(/taken back/);
        expect(report).toMatchObject({ rewritten: 0, failed: 1 });
        // The store holds the row the pass read — the alias, not the rewrite.
        const after = bodyOf(activeRow(h, 'object', line.name, P));
        expect(after.fields.source_ref.reference_to).toBe('migpkg_invoice');
        expect(after.fields.source_ref.reference).toBeUndefined();
    });
});

// ── [#33593 ruling A, amended] An `extend` layer on single save and in the batch writer ──
//
// The two other askers of the follow door judge an extension as the run's end
// does: as its object is served with the extension in place (R1), in both
// registration orders (R3).
describe('[#33593] an extension\'s record-mode amount on a single save and in the batch writer', () => {
    const P = 'com.qa.ledger';
    const X = 'com.qa.extender';
    const follows = (pointer: string) => ({ name: 'ext_amount', type: 'currency', label: 'Extra', currencyConfig: { currencyMode: 'record', currencyField: pointer } });
    /** The child, with no amount of its own. */
    const plainLine = (ns: string) => ({
        name: `${ns}_line`, label: 'Line', sharingModel: 'private',
        fields: {
            title: { name: 'title', type: 'text', label: 'Title' },
            invoice: { name: 'invoice', type: 'master_detail', reference: `${ns}_invoice`, label: 'Invoice' },
        },
    });
    const saveObject = (h: Harness, item: { name: string }) =>
        h.protocol.saveMetaItem({ type: 'object', name: item.name, packageId: P, item, writeFace: 'external-import' });
    const caught = async (run: () => Promise<unknown>): Promise<any> => {
        try {
            await run();
        } catch (e) {
            return e;
        }
        return undefined;
    };

    it('single save: an object_extension whose amount follows a parent field holding no code is refused 422, and stores nothing', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Ledger', type: 'app' } });
        await saveObject(h, invoice('ledger'));
        await saveObject(h, plainLine('ledger'));

        const err = await caught(() => h.protocol.saveMetaItem({
            type: 'object_extension', name: 'ledger_line', packageId: P, mode: 'publish', writeFace: 'meta-envelope',
            item: { extend: 'ledger_line', fields: { ext_amount: follows('invoice.title') } },
        }));

        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
        expect(registered(h, 'ledger_line')?.fields?.ext_amount).toBeUndefined();
        expect(activeRow(h, 'object_extension', 'ledger_line', P)).toBeUndefined();
    });

    it('single save: an object_extension adding a `sum` roll-up of an amount in its rows\' own currency is refused 422 by D6\'s roll-up door, and stores nothing', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Ledger', type: 'app' } });
        await saveObject(h, invoice('ledger'));
        await saveObject(h, ownCurrencyLineOfInvoice('ledger'));

        const err = await caught(() => h.protocol.saveMetaItem({
            type: 'object_extension', name: 'ledger_invoice', packageId: P, mode: 'publish', writeFace: 'meta-envelope',
            item: { extend: 'ledger_invoice', fields: {
                own_total: { name: 'own_total', type: 'summary', label: 'Own total', summaryOperations: { object: 'ledger_own_line', field: 'amount', function: 'sum' } },
            } },
        }));

        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
        expect(registered(h, 'ledger_invoice')?.fields?.own_total).toBeUndefined();
        expect(activeRow(h, 'object_extension', 'ledger_invoice', P)).toBeUndefined();
    });

    it('single save CONTROL: the same extension following the parent\'s code is saved and served', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Ledger', type: 'app' } });
        await saveObject(h, invoice('ledger'));
        await saveObject(h, plainLine('ledger'));

        await h.protocol.saveMetaItem({
            type: 'object_extension', name: 'ledger_line', packageId: P, mode: 'publish', writeFace: 'meta-envelope',
            item: { extend: 'ledger_line', fields: { ext_amount: follows('invoice.currency_code') } },
        });

        expect(registered(h, 'ledger_line')?.fields?.ext_amount?.currencyConfig?.currencyField).toBe('invoice.currency_code');
    });

    it('single save, the other order: the owner saved under an extension registered first is refused over the extension\'s amount (R3)', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Ledger', type: 'app' } });
        await saveObject(h, invoice('ledger'));
        // The extension registers while nothing serves `led_line`: no verdict (R2).
        h.engine.registry.registerObject({ name: 'ledger_line', fields: { ext_amount: follows('invoice.title') } } as never, X, undefined, 'extend');

        const refusal = h.engine.registry.objectRegistrationRefusal(plainLine('ledger') as never, P, 'own', { againstRegistry: true });

        expect(refusal).toMatchObject({ name: 'RecordCurrencyFollowRefusedError', status: 422, code: 'INVALID_METADATA', objectName: 'ledger_line', fieldName: 'ext_amount' });
    });

    it('batch writer: both registered rows of a bad pair are refused, whichever end is asked (R1, R3)', async () => {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const registry = h.engine.registry;
        registry.registerObject(invoice('ledger') as never, P, undefined, 'own');
        registry.registerObject(plainLine('ledger') as never, P, undefined, 'own');
        registry.registerObject({ name: 'ledger_line', fields: { ext_amount: follows('invoice.title') } } as never, X, undefined, 'extend');

        // Asked as `batch-object-registration.ts` asks a registered row: the extension row, then the child row.
        const asExtension = registry.objectRegistrationRefusal({ name: 'ledger_line', fields: { ext_amount: follows('invoice.title') } } as never, X, 'extend', { againstRegistry: true });
        const asOwner = registry.objectRegistrationRefusal(plainLine('ledger') as never, P, 'own', { againstRegistry: true });

        for (const refusal of [asExtension, asOwner]) {
            expect(refusal).toMatchObject({ name: 'RecordCurrencyFollowRefusedError', status: 422, code: 'INVALID_METADATA', objectName: 'ledger_line', fieldName: 'ext_amount' });
        }
    });

    it('batch writer CONTROL: a pair the extension completes against the parent\'s code is admitted from either end', async () => {
        const h = await boot();
        const registry = h.engine.registry;
        registry.registerObject(invoice('ledger') as never, P, undefined, 'own');
        registry.registerObject(plainLine('ledger') as never, P, undefined, 'own');
        registry.registerObject({ name: 'ledger_line', fields: { ext_amount: follows('invoice.currency_code') } } as never, X, undefined, 'extend');

        expect(registry.objectRegistrationRefusal({ name: 'ledger_line', fields: { ext_amount: follows('invoice.currency_code') } } as never, X, 'extend', { againstRegistry: true })).toBeNull();
        expect(registry.objectRegistrationRefusal(plainLine('ledger') as never, P, 'own', { againstRegistry: true })).toBeNull();
    });
});

// ── [#33713, ADR-0144 D6 and D8 rule 5] A `dynamic` roll-up on a metadata-API save ──
//
// `defineStack` admits a `dynamic` summary only over an amount in the home
// currency, a `dynamic` `currency` field (case (d); seat ruling record
// 7000258793 widened it from a stored home amount alone); a published save
// through the metadata API answers the same, with the same sentence, through
// the registry's follow door.
describe('[#33713] a metadata-API save of a `dynamic` roll-up over a child field that is not an amount in the home currency', () => {
    const P = 'com.qa.homeroll';
    /** The #33659 probe's child: an amount converted at write into `amount_home`, beside amounts that are not home amounts. */
    const expense = {
        name: 'homeroll_expense', label: 'Expense', sharingModel: 'private',
        fields: {
            project: { name: 'project', type: 'master_detail', reference: 'homeroll_project', label: 'Project' },
            currency_code: { name: 'currency_code', type: 'text', label: 'Currency', ...CODE },
            expense_date: { name: 'expense_date', type: 'date', label: 'Date' },
            rate_used: { name: 'rate_used', type: 'number', label: 'Rate', readonly: true },
            amount: {
                name: 'amount', type: 'currency', label: 'Amount',
                currencyConfig: { currencyMode: 'record', currencyField: 'currency_code', homeAmount: { field: 'amount_home', rateDate: 'expense_date', rateField: 'rate_used' } },
            },
            amount_home: { name: 'amount_home', type: 'currency', label: 'Amount (home)', readonly: true },
            eur_amount: { name: 'eur_amount', type: 'currency', label: 'EUR', currencyConfig: { currencyMode: 'fixed', defaultCurrency: 'EUR' } },
            plain: { name: 'plain', type: 'number', label: 'Plain' },
            doubled: { name: 'doubled', type: 'formula', label: 'Doubled', expression: 'record.plain * 2', returnType: 'number' },
            cost: { name: 'cost', type: 'currency', label: 'Cost' },
        },
    };
    const total = (field: string, extra: Record<string, unknown> = { currencyConfig: { currencyMode: 'dynamic' } }, fn = 'sum') => ({
        name: 'total', type: 'summary', label: 'Total',
        summaryOperations: { object: 'homeroll_expense', field, function: fn, relationshipField: 'project' },
        ...extra,
    });
    const project = (fields: Record<string, unknown> = {}) => ({
        name: 'homeroll_project', label: 'Project', sharingModel: 'private',
        fields: { title: { name: 'title', type: 'text', label: 'Title' }, ...fields },
    });
    const publish = (h: Harness, type: string, item: Record<string, unknown>, name = String(item.name ?? item.extend)) =>
        h.protocol.saveMetaItem({ type, name, packageId: P, item, mode: 'publish', writeFace: 'meta-envelope' });
    const caught = async (run: () => Promise<unknown>): Promise<any> => {
        try {
            await run();
        } catch (e) {
            return e;
        }
        return undefined;
    };
    const DYNAMIC_HEAD = "Object 'homeroll_project' field 'total' currencyConfig: `currencyMode: 'dynamic'` on a summary is admitted only for a roll-up of an amount in the organization's home currency";
    async function bootWithExpense(): Promise<Harness> {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Home roll-up', type: 'app' } });
        // The child is saved before the project it points at, so its save names
        // the project as the next one, as an install does (#46730).
        await h.protocol.saveMetaItem({
            type: 'object', name: expense.name, packageId: P, item: expense, mode: 'publish', writeFace: 'meta-envelope',
            plannedObjectNames: ['homeroll_project'],
        });
        return h;
    }

    it('refuses one over a fixed EUR amount, a plain number and a formula 422 INVALID_METADATA, with case (d)\'s sentence, and stores nothing', async () => {
        for (const [field, says] of [['eur_amount', 'is fixed to EUR'], ['plain', "is a 'number' field"], ['doubled', "is a 'formula' field"]] as const) {
            const h = await bootWithExpense();
            const err = await caught(() => publish(h, 'object', project({ total: total(field) })));
            expect(err, field).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError' });
            expect(String(err.message).startsWith(DYNAMIC_HEAD), field).toBe(true);
            expect(err.message, field).toContain(`This summary rolls up sum(homeroll_expense.${field})`);
            expect(err.message, field).toContain(says);
            expect(activeRow(h, 'object', 'homeroll_project', P), field).toBeUndefined();
            expect(registered(h, 'homeroll_project'), field).toBeUndefined();
            await h.kernel.shutdown();
        }
    });

    it('a `dynamic` roll-up over a plain `dynamic` amount no `homeAmount` names saves and is served (seat ruling record 7000258793)', async () => {
        const h = await bootWithExpense();
        await publish(h, 'object', project({ total: total('cost') }));
        expect(registered(h, 'homeroll_project')?.fields?.total?.currencyConfig).toEqual({ currencyMode: 'dynamic' });
        expect(bodyOf(activeRow(h, 'object', 'homeroll_project', P))?.fields?.total?.summaryOperations?.field).toBe('cost');
    });

    it('CONTROL: the #33659 probe shape, a `dynamic` roll-up over the stored home amount, saves and is served', async () => {
        const h = await bootWithExpense();
        await publish(h, 'object', project({ total: total('amount_home') }));
        expect(registered(h, 'homeroll_project')?.fields?.total?.currencyConfig).toEqual({ currencyMode: 'dynamic' });
        expect(bodyOf(activeRow(h, 'object', 'homeroll_project', P))?.fields?.total?.summaryOperations?.field).toBe('amount_home');
    });

    it('CONTROL: a `count` roll-up, and a roll-up declaring no currency, save as before', async () => {
        const h = await bootWithExpense();
        await publish(h, 'object', project({
            total: total('plain', {}),
            lines: { name: 'lines', type: 'summary', label: 'Lines', summaryOperations: { object: 'homeroll_expense', function: 'count', relationshipField: 'project' } },
        }));
        expect(registered(h, 'homeroll_project')?.fields?.lines?.type).toBe('summary');
    });

    it('a `record` roll-up over the fixed EUR amount answers as before: 422, with case (c)\'s sentence', async () => {
        const h = await bootWithExpense();
        const err = await caught(() => publish(h, 'object', project({
            currency_code: { name: 'currency_code', type: 'text', label: 'Currency', ...CODE },
            total: total('eur_amount', { currencyConfig: { currencyMode: 'record', currencyField: 'currency_code' } }),
        })));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError' });
        expect(err.message).toContain("`currencyMode: 'record'` on a summary is admitted only for a roll-up through a master_detail");
        expect(err.message).toContain("'homeroll_expense.eur_amount' is fixed to EUR");
    });

    it('[N6] an object_extension adding the roll-up to the parent is refused 422 with the same sentence, and stores nothing', async () => {
        const h = await bootWithExpense();
        await publish(h, 'object', project());
        const err = await caught(() => publish(h, 'object_extension', { extend: 'homeroll_project', fields: { total: total('plain') } }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA' });
        expect(String(err.message).startsWith(DYNAMIC_HEAD)).toBe(true);
        expect(registered(h, 'homeroll_project')?.fields?.total).toBeUndefined();
        expect(activeRow(h, 'object_extension', 'homeroll_project', P)).toBeUndefined();
    });
});

// ── [ADR-0144 D2, amended] An extension's ONE-SEGMENT record-currency pointer, judged as its object is served ──
//
// `ObjectSchema` refuses a record-mode amount whose sibling `currencyField`
// names no code field of the object; `ObjectExtensionSchema` cannot (an
// extension's pointer may name a field only the owner declares). The follow
// door judges the pointer against the object AS SERVED — the owner, every
// enabled extension, and this body in its slot — so a pointer into nothing is
// refused at the save, never at every later write of the amount.
describe('an object_extension\'s record-mode amount naming a sibling code field is judged against its object as served', () => {
    const P = 'com.qa.sib';
    const X = 'com.qa.siblingext';
    const fee = (pointer: string) => ({ name: 'fee', type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'record', currencyField: pointer } });
    const caught = async (run: () => Promise<unknown>): Promise<any> => {
        try {
            await run();
        } catch (e) {
            return e;
        }
        return undefined;
    };
    async function bootWithInvoice(owner: Record<string, unknown> = invoice('sib')): Promise<Harness> {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Sibling', type: 'app' } });
        await h.protocol.saveMetaItem({ type: 'object', name: String(owner.name), packageId: P, item: owner, writeFace: 'external-import' });
        return h;
    }
    const saveExtension = (h: Harness, fields: Record<string, unknown>) => h.protocol.saveMetaItem({
        type: 'object_extension', name: 'sib_invoice', packageId: P, mode: 'publish', writeFace: 'meta-envelope',
        item: { extend: 'sib_invoice', fields },
    });

    it('refuses 422 INVALID_METADATA a pointer naming no field of the served object, naming the field and the code-field candidates, and stores nothing', async () => {
        const h = await bootWithInvoice();
        const err = await caught(() => saveExtension(h, { fee: fee('zz_missing') }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'sib_invoice', fieldName: 'fee' });
        expect(err.message).toContain("'zz_missing'");
        expect(err.message).toContain("candidates: 'currency_code'");
        expect(registered(h, 'sib_invoice')?.fields?.fee).toBeUndefined();
        expect(activeRow(h, 'object_extension', 'sib_invoice', P)).toBeUndefined();
    });

    it('refuses a pointer naming a served field that holds no ISO 4217 code', async () => {
        const h = await bootWithInvoice();
        const err = await caught(() => saveExtension(h, { fee: fee('title') }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', objectName: 'sib_invoice', fieldName: 'fee' });
        expect(err.message).toContain("a 'text' field that does not hold an ISO 4217 code");
        expect(err.message).toContain("candidates: 'currency_code'");
        expect(activeRow(h, 'object_extension', 'sib_invoice', P)).toBeUndefined();
    });

    it('says the object has no code field when the served object holds none', async () => {
        const { currency_code: _code, ...withoutCode } = invoice('sib').fields;
        const h = await bootWithInvoice({ ...invoice('sib'), fields: withoutCode });
        const err = await caught(() => saveExtension(h, { fee: fee('currency_code') }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', fieldName: 'fee' });
        expect(err.message).toContain("it has none; declare one");
    });

    it('CONTROL: a pointer naming the code field the owner declares is saved and served', async () => {
        const h = await bootWithInvoice();
        await saveExtension(h, { fee: fee('currency_code') });
        expect(registered(h, 'sib_invoice')?.fields?.fee?.currencyConfig?.currencyField).toBe('currency_code');
        expect(activeRow(h, 'object_extension', 'sib_invoice', P)).toBeDefined();
    });

    it('CONTROL: a pointer naming a code field the same body, or another registered extension, declares is saved', async () => {
        const { currency_code: _code, ...withoutCode } = invoice('sib').fields;
        const h = await bootWithInvoice({ ...invoice('sib'), fields: withoutCode });
        await saveExtension(h, { own_code: { name: 'own_code', type: 'text', label: 'Code', ...CODE }, fee: fee('own_code') });
        expect(registered(h, 'sib_invoice')?.fields?.fee?.currencyConfig?.currencyField).toBe('own_code');

        const other = await bootWithInvoice({ ...invoice('sib'), fields: withoutCode });
        other.engine.registry.registerObject({ name: 'sib_invoice', fields: { ext_code: { name: 'ext_code', type: 'text', label: 'Code', ...CODE } } } as never, X, undefined, 'extend');
        await saveExtension(other, { fee: fee('ext_code') });
        expect(registered(other, 'sib_invoice')?.fields?.fee?.currencyConfig?.currencyField).toBe('ext_code');
    });

    it('the owner re-saved without the code field a registered extension\'s amount names is refused, naming the package that adds the amount', async () => {
        const h = await bootWithInvoice();
        h.engine.registry.registerObject({ name: 'sib_invoice', fields: { fee: fee('currency_code') } } as never, X, undefined, 'extend');
        const { currency_code: _code, ...withoutCode } = invoice('sib').fields;
        const refusal = h.engine.registry.objectRegistrationRefusal({ ...invoice('sib'), fields: withoutCode } as never, P, 'own', { againstRegistry: true });
        expect(refusal).toMatchObject({ name: 'RecordCurrencyFollowRefusedError', status: 422, code: 'INVALID_METADATA', objectName: 'sib_invoice', fieldName: 'fee' });
        expect(refusal?.message).toContain(`package '${X}'`);
    });

    // A single save asks with its slot left empty (`before: null`), so it does
    // not get the run's R7 comparison: a pointer already dangling when the save
    // arrives (registered unasked, as a cold boot registers it) refuses both an
    // unchanged re-publish of that extension and an unchanged owner save.
    it('a published single save is refused over a sibling pointer that already dangles: the extension\'s unchanged re-publish, and the owner\'s unchanged save', async () => {
        const h = await bootWithInvoice();
        h.engine.registry.registerObject({ name: 'sib_invoice', fields: { fee: fee('zz_missing') } } as never, P, undefined, 'extend');
        expect(registered(h, 'sib_invoice')?.fields?.fee?.currencyConfig?.currencyField).toBe('zz_missing');

        const republish = await caught(() => saveExtension(h, { fee: fee('zz_missing') }));
        expect(republish).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'sib_invoice', fieldName: 'fee' });
        expect(activeRow(h, 'object_extension', 'sib_invoice', P)).toBeUndefined();

        const other = await bootWithInvoice();
        other.engine.registry.registerObject({ name: 'sib_invoice', fields: { fee: fee('zz_missing') } } as never, X, undefined, 'extend');
        // Asked as the single save asks it (a protocol re-save of the owner first meets the destructive-change
        // door, which reads the extension's column as one the body would drop).
        const ownerSave = other.engine.registry.objectRegistrationRefusal(invoice('sib') as never, P, 'own', { againstRegistry: true });
        expect(ownerSave).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'sib_invoice', fieldName: 'fee' });
        expect(String(ownerSave?.message)).toContain(`package '${X}'`);
    });
});

// ── [ADR-0144 D2, amended] An extension's TWO-segment pointer whose segment 1 is no master_detail ──
//
// `ObjectSchema` refuses an object body whose record-mode amount's path
// `currencyField` starts at a field the object does not declare, or at a
// `lookup` or any other non-`master_detail` field. `ObjectExtensionSchema`
// cannot (segment 1 may be a field only the owner declares), and the follow
// door's path arm reads only a pointer whose segment 1 IS a master_detail, so
// such an extension was saved and served, and every write of its amount was
// refused. The door now judges segment 1 against the object as served.
describe('an object_extension\'s two-segment currencyField whose segment 1 is no master_detail is judged against its object as served', () => {
    const P = 'com.qa.via';
    const X = 'com.qa.viaext';
    const fee = (pointer: string) => ({ name: 'fee', type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'record', currencyField: pointer } });
    /** A child of `via_invoice` that also looks one up. */
    const line = (withMaster = true) => ({
        name: 'via_line', label: 'Line', sharingModel: 'private',
        fields: {
            title: { name: 'title', type: 'text', label: 'Title' },
            ...(withMaster ? { invoice: { name: 'invoice', type: 'master_detail', reference: 'via_invoice', label: 'Invoice' } } : {}),
            ref_invoice: { name: 'ref_invoice', type: 'lookup', reference: 'via_invoice', label: 'Referenced invoice' },
        },
    });
    const caught = async (run: () => Promise<unknown>): Promise<any> => {
        try {
            await run();
        } catch (e) {
            return e;
        }
        return undefined;
    };
    async function bootWithLine(child: Record<string, unknown> = line()): Promise<Harness> {
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        await h.protocol.installPackage({ manifest: { id: P, name: 'Via', type: 'app' } });
        for (const item of [invoice('via'), child]) {
            await h.protocol.saveMetaItem({ type: 'object', name: String(item.name), packageId: P, item, writeFace: 'external-import' });
        }
        return h;
    }
    const saveExtension = (h: Harness, fields: Record<string, unknown>) => h.protocol.saveMetaItem({
        type: 'object_extension', name: 'via_line', packageId: P, mode: 'publish', writeFace: 'meta-envelope',
        item: { extend: 'via_line', fields },
    });

    it('refuses 422 INVALID_METADATA a pointer starting at a lookup, naming the field, the pointer and the master_detail candidates, and stores nothing', async () => {
        const h = await bootWithLine();
        const err = await caught(() => saveExtension(h, { fee: fee('ref_invoice.currency_code') }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'via_line', fieldName: 'fee' });
        expect(err.message).toContain("Object 'via_line' field 'fee' currencyConfig.currencyField: 'ref_invoice.currency_code'");
        expect(err.message).toContain("a 'lookup' field of 'via_line'");
        // The REST error envelope keeps 499 characters of a message: the candidates come before the cut.
        expect(err.message.slice(0, 499)).toContain("candidates: 'invoice.currency_code'");
        expect(registered(h, 'via_line')?.fields?.fee).toBeUndefined();
        expect(activeRow(h, 'object_extension', 'via_line', P)).toBeUndefined();
    });

    it('refuses a pointer starting at a field the served object does not hold, or at the amount itself', async () => {
        const h = await bootWithLine();
        for (const pointer of ['zz_parent.currency_code', 'fee.currency_code']) {
            const err = await caught(() => saveExtension(h, { fee: fee(pointer) }));
            expect(err, pointer).toMatchObject({ status: 422, code: 'INVALID_METADATA', objectName: 'via_line', fieldName: 'fee' });
            expect(err.message).toContain(`'${pointer}' starts at '${pointer.split('.')[0]}', which names no other field of 'via_line' as it is served`);
            expect(activeRow(h, 'object_extension', 'via_line', P)).toBeUndefined();
        }
    });

    it('refuses a pointer starting at a non-lookup field, and says so when the served object has no master_detail', async () => {
        const h = await bootWithLine();
        const err = await caught(() => saveExtension(h, { fee: fee('title.currency_code') }));
        expect(err).toMatchObject({ status: 422, code: 'INVALID_METADATA', fieldName: 'fee' });
        expect(err.message).toContain("a 'text' field of 'via_line'");
        expect(err.message).not.toContain('a lookup may be blank');

        const orphan = await bootWithLine(line(false));
        const none = await caught(() => saveExtension(orphan, { fee: fee('ref_invoice.currency_code') }));
        expect(none).toMatchObject({ status: 422, code: 'INVALID_METADATA', fieldName: 'fee' });
        expect(none.message).toContain("'via_line' has no master_detail field as it is served");
        expect(none.message).not.toContain('its own code field');
    });

    it('CONTROL: a pointer starting at the owner\'s master_detail, or at one the same body adds, is saved and served', async () => {
        const h = await bootWithLine();
        await saveExtension(h, { fee: fee('invoice.currency_code') });
        expect(registered(h, 'via_line')?.fields?.fee?.currencyConfig?.currencyField).toBe('invoice.currency_code');
        expect(activeRow(h, 'object_extension', 'via_line', P)).toBeDefined();

        const other = await bootWithLine(line(false));
        await saveExtension(other, {
            parent: { name: 'parent', type: 'master_detail', reference: 'via_invoice', label: 'Parent' },
            fee: fee('parent.currency_code'),
        });
        expect(registered(other, 'via_line')?.fields?.fee?.currencyConfig?.currencyField).toBe('parent.currency_code');
    });

    it('batch writer: a registered extension row starting at a lookup is refused from either end, the owner\'s naming the package that adds it', async () => {
        const h = await bootWithLine();
        const registry = h.engine.registry;
        const extension = { name: 'via_line', fields: { fee: fee('ref_invoice.currency_code') } };
        registry.registerObject(extension as never, X, undefined, 'extend');

        // Asked as `batch-object-registration.ts` asks a registered row.
        const asExtension = registry.objectRegistrationRefusal(extension as never, X, 'extend', { againstRegistry: true });
        const asOwner = registry.objectRegistrationRefusal(line() as never, P, 'own', { againstRegistry: true });
        for (const refusal of [asExtension, asOwner]) {
            expect(refusal).toMatchObject({ name: 'RecordCurrencyFollowRefusedError', status: 422, code: 'INVALID_METADATA', objectName: 'via_line', fieldName: 'fee' });
        }
        // The owner's author reads whose amount it is inside the 499 characters the REST envelope keeps.
        expect(String(asOwner?.message).slice(0, 499)).toContain(`package '${X}'`);
    });

    it('the owner re-saved with the master_detail an extension\'s amount starts at turned into a lookup is refused, naming that package', async () => {
        const h = await bootWithLine();
        const registry = h.engine.registry;
        registry.registerObject({ name: 'via_line', fields: { fee: fee('invoice.currency_code') } } as never, X, undefined, 'extend');
        expect(registry.objectRegistrationRefusal(line() as never, P, 'own', { againstRegistry: true })).toBeNull();

        const demoted = line();
        (demoted.fields as Record<string, unknown>).invoice = { name: 'invoice', type: 'lookup', reference: 'via_invoice', label: 'Invoice' };
        const refusal = registry.objectRegistrationRefusal(demoted as never, P, 'own', { againstRegistry: true });
        expect(refusal).toMatchObject({ name: 'RecordCurrencyFollowRefusedError', status: 422, code: 'INVALID_METADATA', objectName: 'via_line', fieldName: 'fee' });
        expect(String(refusal?.message)).toContain("a 'lookup' field of 'via_line'");
        expect(String(refusal?.message).slice(0, 499)).toContain(`package '${X}'`);
    });

    // A single save asks with its slot left empty (`before: null`), so it does
    // not get the run's comparison: a pointer already starting at no
    // master_detail when the save arrives (registered unasked, as a cold boot
    // registers it) refuses both an unchanged re-publish of that extension and
    // an unchanged owner save.
    it('a published single save is refused over a via pointer already served: the extension\'s unchanged re-publish, and the owner\'s unchanged save', async () => {
        const h = await bootWithLine();
        h.engine.registry.registerObject({ name: 'via_line', fields: { fee: fee('ref_invoice.currency_code') } } as never, P, undefined, 'extend');
        expect(registered(h, 'via_line')?.fields?.fee?.currencyConfig?.currencyField).toBe('ref_invoice.currency_code');

        const republish = await caught(() => saveExtension(h, { fee: fee('ref_invoice.currency_code') }));
        expect(republish).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'via_line', fieldName: 'fee' });
        expect(activeRow(h, 'object_extension', 'via_line', P)).toBeUndefined();

        const other = await bootWithLine();
        other.engine.registry.registerObject({ name: 'via_line', fields: { fee: fee('ref_invoice.currency_code') } } as never, X, undefined, 'extend');
        // Asked as the single save asks it (a protocol re-save of the owner first meets the destructive-change
        // door, which reads the extension's column as one the body would drop).
        const ownerSave = other.engine.registry.objectRegistrationRefusal(line() as never, P, 'own', { againstRegistry: true });
        expect(ownerSave).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: 'via_line', fieldName: 'fee' });
        expect(String(ownerSave?.message).slice(0, 499)).toContain(`package '${X}'`);
    });

    // At names as long as the showcase's, the package clause said before the
    // remedy pushes the candidates past the cut. The owner's author keeps it
    // (the candidates are not theirs to act on); the extension's own package,
    // re-saving the pointer it wrote, is not told its own name.
    it('at showcase-length names, the extension\'s own re-save gets the candidates inside 499 characters, and the owner still the package', async () => {
        // As long as the showcase's `com.example.showcase.custom` (which this harness would install
        // only as a paired customization package, ADR-0146 D3); the object as long as its
        // `showcase_invoice_line`, the field longer than its `fee__c`.
        const S = 'com.example.showcase.extras';
        const child = 'showcase_invoice_line';
        const longFee = (pointer: string) => ({ name: 'extras_fee', type: 'currency', label: 'Fee', currencyConfig: { currencyMode: 'record', currencyField: pointer } });
        const owner = {
            name: child, label: 'Line', sharingModel: 'private',
            fields: {
                title: { name: 'title', type: 'text', label: 'Title' },
                invoice: { name: 'invoice', type: 'master_detail', reference: 'showcase_invoice', label: 'Invoice' },
                ref_invoice: { name: 'ref_invoice', type: 'lookup', reference: 'showcase_invoice', label: 'Referenced invoice' },
            },
        };
        const h = await boot();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        const O = 'com.qa.showcase';
        await h.protocol.installPackage({ manifest: { id: O, name: 'Showcase', version: '1.0.0', type: 'app' } });
        await h.protocol.installPackage({ manifest: { id: S, name: 'Showcase extras', version: '1.0.0', type: 'app', dependencies: { [O]: '^1.0.0' } } });
        for (const item of [invoice('showcase'), owner]) {
            await h.protocol.saveMetaItem({ type: 'object', name: String(item.name), packageId: O, item, writeFace: 'external-import' });
        }
        const registry = h.engine.registry;
        for (const pointer of ['ref_invoice.currency_code', 'zz_parent.currency_code', 'title.currency_code']) {
            // Registered unasked, as a cold boot registers it; then re-saved unchanged by its own package.
            registry.registerObject({ name: child, fields: { extras_fee: longFee(pointer) } } as never, S, undefined, 'extend');
            const republish = await caught(() => h.protocol.saveMetaItem({
                type: 'object_extension', name: child, packageId: S, mode: 'publish', writeFace: 'meta-envelope',
                item: { extend: child, fields: { extras_fee: longFee(pointer) } },
            }));
            expect(republish, pointer).toMatchObject({ status: 422, code: 'INVALID_METADATA', name: 'RecordCurrencyFollowRefusedError', objectName: child, fieldName: 'extras_fee' });
            expect(republish.message.slice(0, 499), pointer).toContain("candidates: 'invoice.currency_code'.");
            expect(republish.message, pointer).not.toContain(`package '${S}'`);
            expect(activeRow(h, 'object_extension', child, S), pointer).toBeUndefined();

            // The same pair asked of the owner's unchanged save still names the package inside the cut.
            const ownerSave = registry.objectRegistrationRefusal(owner as never, O, 'own', { againstRegistry: true });
            expect(ownerSave, pointer).toMatchObject({ status: 422, code: 'INVALID_METADATA', objectName: child, fieldName: 'extras_fee' });
            expect(String(ownerSave?.message).slice(0, 499), pointer).toContain(`package '${S}'`);
        }
    });
});
