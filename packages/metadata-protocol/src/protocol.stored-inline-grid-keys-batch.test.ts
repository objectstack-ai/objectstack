// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #41414 (contract L2 S1 on PR #42201): the two doors that read every stored
 * object row together hand a stored child row's `inlineEdit` /
 * `inlineColumns` / `inlineAmountField` to the parent row's placing field
 * group, instead of deleting them as a one-row read must.
 *
 *   - the boot hydration (`loadMetaFromDb`) registers the parent with the
 *     values on its group, and the child without them; nothing is written;
 *   - the stored pass (`migrateStoredMetadata`) previews both rows as pending,
 *     the parent's notices naming the child's values, and `--apply` re-saves
 *     both rows through the save door.
 *
 * Each over the three cases the review named: parent in the same package,
 * parent stored elsewhere (another package of the environment), and no
 * placing group (nothing moves; the child's keys are deleted).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The protocol's diagnostics load `@objectstack/lint` with a dynamic
// `import()` (`metadata-diagnostics.ts`). Paid here, at collection, so no
// case's `testTimeout` window pays that first load
// (`scripts/check-test-source-alias.mjs`, "The source reach").
import '@objectstack/lint';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ALL_CONVERSIONS, storedBatchConversionIds } from '@objectstack/spec';
import { ObjectStackProtocolImplementation } from './protocol.js';

const LINES = { key: 'lines', label: 'Lines', relatedList: 'bp_order_line' };
const MOVED = { inlineEdit: 'form', formColumns: [{ name: 'product' }, { name: 'qty' }], amountField: 'amount' };

const parentBody = (fieldGroups: unknown[]) => ({
    name: 'bp_order',
    label: 'Order',
    fields: { name: { type: 'text', label: 'Name' } },
    fieldGroups,
});

const CHILD_BODY = {
    name: 'bp_order_line',
    label: 'Order Line',
    fields: {
        product: { type: 'text', label: 'Product' },
        qty: { type: 'number', label: 'Qty' },
        amount: { type: 'number', label: 'Amount' },
        order: {
            type: 'master_detail',
            label: 'Order',
            reference: 'bp_order',
            inlineEdit: 'form',
            inlineColumns: [{ name: 'product' }, { name: 'qty' }],
            inlineAmountField: 'amount',
        },
    },
};

const BARE_FK = { type: 'master_detail', label: 'Order', reference: 'bp_order' };

function matches(r: Record<string, any>, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
        // `{ $in: [...] }`: the type spellings a single-item read asks for.
        if (v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)) {
            if (!(v as { $in: unknown[] }).$in.includes(r[k] ?? null)) return false;
            continue;
        }
        if ((r[k] ?? null) !== v) return false;
    }
    return true;
}

function makeEngine(seed: Array<{ name: string; body: Record<string, unknown>; packageId: string | null; type?: string }>) {
    let nextId = 0;
    const tables = new Map<string, Record<string, any>[]>();
    tables.set('sys_metadata', seed.map(({ name, body, packageId, type }) => ({
        id: `r_${++nextId}`,
        type: type ?? 'object',
        name,
        package_id: packageId,
        state: 'active',
        checksum: `sha256:seed_${nextId}`,
        metadata: JSON.stringify(body),
    })));
    const rowsOf = (t: string) => {
        let rows = tables.get(t);
        if (!rows) tables.set(t, (rows = []));
        return rows;
    };
    const registered = new Map<string, any>();
    const engine: any = {
        async find(t: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            const rows = rowsOf(t).filter((r) => matches(r, opts?.where ?? {}));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async findOne(t: string, opts?: { where?: Record<string, unknown> }) {
            assertEngineFindOnePredicate(t, opts);
            return rowsOf(t).find((r) => matches(r, opts?.where ?? {})) ?? null;
        },
        async insert(t: string, row: Record<string, any>) {
            const withId = { id: row.id ?? `r_${++nextId}`, ...row };
            rowsOf(t).push(withId);
            return withId;
        },
        async update(t: string, patch: Record<string, any>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(patch, opts);
            const target = rowsOf(t).find((r) => matches(r, opts.where));
            if (target) Object.assign(target, patch);
            return target ?? { id: 'x' };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        registry: {
            listItems: () => [],
            isPackageDisabled: () => false,
            registerItem: () => { /* no-op */ },
            registerObject: (schema: any) => {
                registered.set(schema.name, schema);
                return schema.name;
            },
            getItem: () => undefined,
            getArtifactItem: () => undefined,
        },
    };
    const stored = () => new Map(rowsOf('sys_metadata').map((r) => [r.name as string, JSON.parse(r.metadata)]));
    return { engine, registered, stored };
}

const CASES = [
    { label: 'parent in the same package', child: 'com.acme.sales', parent: 'com.acme.sales' },
    { label: 'parent stored elsewhere (another package)', child: 'com.acme.sales', parent: 'com.acme.core' },
] as const;

describe('loadMetaFromDb — stored object rows hydrate as one batch (#41414)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    for (const c of CASES) {
        it(`${c.label}: the parent registers with the values on its group, the child without them; nothing is written`, async () => {
            const { engine, registered, stored } = makeEngine([
                { name: 'bp_order_line', body: CHILD_BODY, packageId: c.child },
                { name: 'bp_order', body: parentBody([LINES]), packageId: c.parent },
            ]);
            const before = stored();
            const result = await new ObjectStackProtocolImplementation(engine).loadMetaFromDb();
            expect(result.errors).toBe(0);
            expect(registered.get('bp_order')?.fieldGroups?.[0]).toMatchObject({ ...LINES, ...MOVED });
            expect(registered.get('bp_order_line')?.fields?.order).toMatchObject(BARE_FK);
            expect(registered.get('bp_order_line')?.fields?.order).not.toHaveProperty('inlineEdit');
            expect(stored()).toEqual(before);
        });
    }

    it('no placing group: the child registers without the keys, the parent as stored', async () => {
        const plain = parentBody([{ key: 'info', label: 'Info' }]);
        const { engine, registered } = makeEngine([
            { name: 'bp_order_line', body: CHILD_BODY, packageId: null },
            { name: 'bp_order', body: plain, packageId: null },
        ]);
        await new ObjectStackProtocolImplementation(engine).loadMetaFromDb();
        expect(registered.get('bp_order')?.fieldGroups).toEqual(plain.fieldGroups);
        expect(registered.get('bp_order_line')?.fields?.order).not.toHaveProperty('inlineColumns');
    });
});

describe('loadMetaFromDb — each stored object row runs the chain once (#42314 item 2)', () => {
    /** An untouched row in a pre-protocol shape: the `Z`-suffixed `time` default the probe entry converts. */
    const SHIFT = { name: 'bp_shift', label: 'Shift', fields: { opens: { type: 'time', label: 'Opens', defaultValue: '12:00Z' } } };
    const PROBE = 'time-default-utc-suffix-dropped';

    let warn: { mock: { calls: unknown[][] } };
    /** Runs of the probe entry (an entry of the chain outside the batch) over each object name. */
    let runs: Map<string, number>;
    beforeEach(() => {
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        runs = new Map();
        const probe = ALL_CONVERSIONS.find((c) => c.id === PROBE);
        if (!probe || storedBatchConversionIds().includes(PROBE)) throw new Error(`probe entry ${PROBE} is not a one-row chain entry`);
        const real = probe.apply.bind(probe);
        vi.spyOn(probe, 'apply').mockImplementation(((stack: Record<string, unknown>, ...rest: unknown[]) => {
            const objects = Array.isArray(stack.objects) ? stack.objects as Array<{ name?: unknown }> : [];
            for (const o of objects) runs.set(String(o?.name), (runs.get(String(o?.name)) ?? 0) + 1);
            return (real as (...a: unknown[]) => unknown)(stack, ...rest);
        }) as typeof probe.apply);
    });
    afterEach(() => vi.restoreAllMocks());

    const linesOf = (name: string) => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes(`stored object/${name} `));

    it('each row of the batch converts once, the moved pair and an untouched row alike; the untouched row warns as a one-row read does', async () => {
        const { engine, registered } = makeEngine([
            { name: 'bp_order_line', body: CHILD_BODY, packageId: null },
            { name: 'bp_order', body: parentBody([LINES]), packageId: null },
            { name: 'bp_shift', body: SHIFT, packageId: null },
        ]);
        const result = await new ObjectStackProtocolImplementation(engine).loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect(Object.fromEntries(runs)).toEqual({ bp_order_line: 1, bp_order: 1, bp_shift: 1 });
        expect(registered.get('bp_shift')?.fields?.opens?.defaultValue).toBe('12:00');
        expect(registered.get('bp_order')?.fieldGroups?.[0]).toMatchObject({ ...LINES, ...MOVED });
        const atBoot = linesOf('bp_shift');
        // The reference: the protocol's own one-row read of the row, on a fresh instance.
        warn.mock.calls.length = 0;
        (new ObjectStackProtocolImplementation(makeEngine([]).engine) as any).convertStoredItem('object', SHIFT);
        expect(atBoot).toEqual(linesOf('bp_shift'));
        expect(atBoot).toHaveLength(1);
        expect(atBoot[0]).toContain('re-save it');
    });

    it('the other way: a later one-row read of the row runs the chain itself, and warns nothing the boot warned (one warn-once set)', async () => {
        const { engine } = makeEngine([{ name: 'bp_shift', body: SHIFT, packageId: null }]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        await protocol.loadMetaFromDb();
        expect(linesOf('bp_shift')).toHaveLength(1);
        const read = (protocol as any).convertStoredItem('object', JSON.parse(JSON.stringify(SHIFT)));
        expect(read.fields.opens.defaultValue).toBe('12:00');
        expect(runs.get('bp_shift')).toBe(2);
        expect(linesOf('bp_shift')).toHaveLength(1);
    });
});

describe('migrateStoredMetadata — the parent row is rewritten with the moved values (#41414)', () => {
    for (const c of CASES) {
        it(`${c.label}: preview names the move on both rows; --apply re-saves both`, async () => {
            const { engine, stored } = makeEngine([
                { name: 'bp_order_line', body: CHILD_BODY, packageId: c.child },
                { name: 'bp_order', body: parentBody([LINES]), packageId: c.parent },
            ]);
            const protocol = new ObjectStackProtocolImplementation(engine);

            const preview = await protocol.migrateStoredMetadata();
            const parentRow = preview.rows.find((r) => r.name === 'bp_order');
            expect(parentRow?.outcome).toBe('pending');
            expect(parentRow?.notices.map((n) => n.to)).toEqual([
                "inlineEdit on the field group 'lines'",
                "formColumns on the field group 'lines'",
                "amountField on the field group 'lines'",
            ]);
            expect(preview.rows.find((r) => r.name === 'bp_order_line')?.outcome).toBe('pending');

            const applied = await protocol.migrateStoredMetadata({ apply: true });
            expect(applied.failed).toBe(0);
            expect(applied.rewritten).toBe(2);
            const rows = stored();
            expect(rows.get('bp_order').fieldGroups[0]).toEqual({ ...LINES, ...MOVED });
            expect(rows.get('bp_order_line').fields.order).toEqual(BARE_FK);

            const again = await protocol.migrateStoredMetadata();
            expect(again.pending).toBe(0);
        });
    }

    it('no placing group: the parent stays canonical, the child drops the keys with the add-a-group notice', async () => {
        const plain = parentBody([{ key: 'info', label: 'Info' }]);
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: CHILD_BODY, packageId: null },
            { name: 'bp_order', body: plain, packageId: null },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const preview = await protocol.migrateStoredMetadata();
        expect(preview.rows.find((r) => r.name === 'bp_order')).toBeUndefined();
        const childRow = preview.rows.find((r) => r.name === 'bp_order_line');
        expect(childRow?.outcome).toBe('pending');
        expect(childRow?.notices.map((n) => n.to).join('\n')).toContain('(removed: write');

        await protocol.migrateStoredMetadata({ apply: true });
        expect(stored().get('bp_order')).toEqual(plain);
        expect(stored().get('bp_order_line').fields.order).toEqual(BARE_FK);
    });
});

describe('migrateStoredMetadata — a stored translation row\'s FK title string moves onto the parent\'s key (#41414 PR 2b)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    const TITLED_CHILD = {
        name: 'bp_order_line',
        label: 'Order Line',
        fields: { order: { type: 'master_detail', label: 'Order', reference: 'bp_order', inlineTitle: 'Line Items' } },
    };
    const ZH = { name: 'zh', locale: 'zh-CN', objects: { bp_order_line: { fields: { order: { label: '订单', inlineTitle: '明细' } } } } };

    it('reads the object rows beside it: preview names the move, --apply re-saves the row with the string on the section key', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: TITLED_CHILD, packageId: 'com.acme.sales' },
            { name: 'bp_order', body: parentBody([LINES]), packageId: 'com.acme.core' },
            { name: 'zh', body: ZH, packageId: 'com.acme.sales', type: 'translation' },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const preview = await protocol.migrateStoredMetadata();
        const row = preview.rows.find((r) => r.name === 'zh');
        expect(row?.outcome).toBe('pending');
        expect(row?.notices.map((n) => n.path)).toContain('translations[0].objects.bp_order._sections.lines.label');

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rows.filter((r) => r.outcome === 'failed'), JSON.stringify(applied.rows.filter((r) => r.outcome === 'failed'))).toEqual([]);
        const bundle = stored().get('zh');
        expect(bundle.objects.bp_order._sections.lines.label).toBe('明细');
        expect(bundle.objects.bp_order_line.fields.order).toEqual({ label: '订单' });
        expect(stored().get('bp_order').fieldGroups[0].label).toBe('Line Items');
    });
});

describe('a stored page row\'s detail entry converts beside the stored object rows (#41948)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    const LINE_CHILD = {
        name: 'bp_order_line',
        label: 'Order Line',
        fields: {
            line_total: { type: 'currency', label: 'Line Total' },
            order: { type: 'master_detail', label: 'Order', reference: 'bp_order', inlineAmountField: 'line_total' },
        },
    };
    const PROVEN = { childObject: 'bp_order_line', totalField: 'total_amount' };
    const UNPROVEN = { childObject: 'bp_order_note', totalField: 'note_total' };
    const desk = (details: unknown[]) => ({
        name: 'bp_order_desk',
        label: 'Order Desk',
        type: 'app',
        regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'bp_order', details } }] }],
    });
    const detailsOf = (page: any) => page.regions[0].components[0].properties.details;
    const TODO_PATH = (i: number) => `pages[0].regions[0].components[0].properties.details[${i}].totalField`;

    it('the stored pass: preview writes the proven entry\'s column and keeps the TODO of the rest; --apply re-saves it', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: LINE_CHILD, packageId: 'com.acme.sales' },
            { name: 'bp_order_desk', body: desk([PROVEN, UNPROVEN]), packageId: 'com.acme.sales', type: 'page' },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const preview = await protocol.migrateStoredMetadata();
        const row = preview.rows.find((r) => r.name === 'bp_order_desk');
        expect(row?.outcome).toBe('pending');
        expect(row?.notices.map((n) => n.path)).toContain('pages[0].regions[0].components[0].properties.details[0].amountField');
        expect(row?.todos?.map((t) => t.path)).toEqual([TODO_PATH(1)]);

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.rows.filter((r) => r.outcome === 'failed'), JSON.stringify(applied.rows.filter((r) => r.outcome === 'failed'))).toEqual([]);
        expect(detailsOf(stored().get('bp_order_desk'))).toEqual([{ ...PROVEN, amountField: 'line_total' }, UNPROVEN]);
    });

    it('the stored pass, no stored child row: the page row converts alone and both entries keep their TODO', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_other', body: { name: 'bp_other', label: 'Other', fields: {} }, packageId: null },
            { name: 'bp_order_desk', body: desk([PROVEN, UNPROVEN]), packageId: 'com.acme.sales', type: 'page' },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const preview = await protocol.migrateStoredMetadata();
        const row = preview.rows.find((r) => r.name === 'bp_order_desk');
        expect(row?.todos?.map((t) => t.path)).toEqual([TODO_PATH(0), TODO_PATH(1)]);
        await protocol.migrateStoredMetadata({ apply: true });
        expect(detailsOf(stored().get('bp_order_desk'))).toEqual([PROVEN, UNPROVEN]);
    });

    /** A protocol whose reads decline the stored object row `name` (a code package ships it, sealed). */
    const declining = (engine: any, name: string) => {
        const protocol = new ObjectStackProtocolImplementation(engine);
        (protocol as any).isUnservedSealedOverlay = (type: string, n: string) => type === 'object' && n === name;
        return protocol;
    };

    const DECLINED_SEED = [
        { name: 'bp_order_line', body: LINE_CHILD, packageId: 'com.acme.sales' },
        { name: 'bp_order_desk', body: desk([PROVEN]), packageId: 'com.acme.sales', type: 'page' },
    ];

    it('the stored pass reads no object row the reads decline beside a page: the entry keeps its TODO', async () => {
        const pass = await declining(makeEngine(DECLINED_SEED).engine, 'bp_order_line').migrateStoredMetadata();
        expect(pass.rows.find((r) => r.name === 'bp_order_desk')?.todos?.map((t) => t.path)).toEqual([TODO_PATH(0)]);

        // The other way: a declined name that is not the child's leaves the column proven.
        const other = await declining(makeEngine(DECLINED_SEED).engine, 'bp_other').migrateStoredMetadata();
        expect(other.rows.find((r) => r.name === 'bp_order_desk')?.todos ?? []).toEqual([]);
    });

    it('the boot hydration reads no object row it skips beside a page: the page is registered as stored', async () => {
        const { engine } = makeEngine(DECLINED_SEED);
        const pages = new Map<string, any>();
        engine.registry.registerItem = (type: string, item: any) => {
            if (type === 'page') pages.set(item.name, item);
        };
        await declining(engine, 'bp_order_line').loadMetaFromDb();
        expect(detailsOf(pages.get('bp_order_desk'))).toEqual([PROVEN]);
    });

    it('the boot hydration registers the page with the proven entry\'s column; nothing is written', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: LINE_CHILD, packageId: 'com.acme.sales' },
            { name: 'bp_order_desk', body: desk([PROVEN, UNPROVEN]), packageId: 'com.acme.sales', type: 'page' },
        ]);
        const pages = new Map<string, any>();
        engine.registry.registerItem = (type: string, item: any) => {
            if (type === 'page') pages.set(item.name, item);
        };
        const before = stored();
        const result = await new ObjectStackProtocolImplementation(engine).loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect(detailsOf(pages.get('bp_order_desk'))).toEqual([{ ...PROVEN, amountField: 'line_total' }, UNPROVEN]);
        expect(stored()).toEqual(before);
    });
});

describe('a stored child read alone and saved before the stored pass (#42392)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    /** What Studio's object editor sends: the `/meta` item read, edited, PUT back whole. */
    const studioEdit = async (protocol: ObjectStackProtocolImplementation, name: string, mode?: 'draft') => {
        const read: any = await protocol.getMetaItem({ type: 'object', name });
        const item = { ...read.item, label: `${read.item.label} (edited)`, sharingModel: 'private' };
        return protocol.saveMetaItem({ type: 'object', name, item, ...(mode ? { mode } : {}) });
    };
    const refusalOf = async (attempt: Promise<unknown>) => attempt.then(() => undefined, (e: any) => e);

    it('the save is refused 409 with the row unchanged, and the pass then places the value on the parent\'s group', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: CHILD_BODY, packageId: null },
            { name: 'bp_order', body: parentBody([LINES]), packageId: null },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const before = stored();

        // The read alone drops the keys; the save built from it is refused.
        const read: any = await protocol.getMetaItem({ type: 'object', name: 'bp_order_line' });
        expect(read.item.fields.order).not.toHaveProperty('inlineAmountField');
        const err = await refusalOf(studioEdit(protocol, 'bp_order_line'));
        expect(err?.code).toBe('RESOURCE_CONFLICT');
        expect(err?.status).toBe(409);
        expect(err?.details?.paths).toEqual([
            'fields.order.inlineEdit',
            'fields.order.inlineColumns',
            'fields.order.inlineAmountField',
        ]);
        expect(stored()).toEqual(before);

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.failed).toBe(0);
        expect(stored().get('bp_order').fieldGroups[0]).toEqual({ ...LINES, ...MOVED });

        // The other way: once the pass has run, the same edit saves, and the parent keeps the value.
        await studioEdit(protocol, 'bp_order_line');
        expect(stored().get('bp_order_line').label).toBe('Order Line (edited)');
        expect(stored().get('bp_order').fieldGroups[0]).toEqual({ ...LINES, ...MOVED });
    });

    it('a draft save is judged with the active row it replaces on publish', async () => {
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: CHILD_BODY, packageId: null },
            { name: 'bp_order', body: parentBody([LINES]), packageId: null },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const err = await refusalOf(studioEdit(protocol, 'bp_order_line', 'draft'));
        expect(err?.code).toBe('RESOURCE_CONFLICT');
        expect(err?.details?.state).toBe('active');
        expect([...stored().keys()]).toEqual(['bp_order_line', 'bp_order']);
    });

    it('a page beside the child keeps the column the child declared: the pass writes it after the refused save', async () => {
        const LINE_CHILD = {
            name: 'bp_order_line',
            label: 'Order Line',
            fields: {
                line_total: { type: 'currency', label: 'Line Total' },
                amount: { type: 'currency', label: 'Amount' },
                order: { type: 'master_detail', label: 'Order', reference: 'bp_order', inlineAmountField: 'line_total' },
            },
        };
        const ENTRY = { childObject: 'bp_order_line', totalField: 'total_amount' };
        const DESK = {
            name: 'bp_order_desk',
            label: 'Order Desk',
            type: 'app',
            regions: [{ name: 'main', components: [{ type: 'object-master-detail-form', properties: { objectName: 'bp_order', details: [ENTRY] } }] }],
        };
        const { engine, stored } = makeEngine([
            { name: 'bp_order_line', body: LINE_CHILD, packageId: null },
            { name: 'bp_order_desk', body: DESK, packageId: null, type: 'page' },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        expect((await refusalOf(studioEdit(protocol, 'bp_order_line')))?.code).toBe('RESOURCE_CONFLICT');
        await protocol.migrateStoredMetadata({ apply: true });
        expect(stored().get('bp_order_desk').regions[0].components[0].properties.details).toEqual([{ ...ENTRY, amountField: 'line_total' }]);
    });
});

describe('a stored object_extension\'s relationship keys: the pass places nothing the one-row read drops (#42392)', () => {
    beforeEach(() => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => vi.restoreAllMocks());

    it('the pass rewrites the extension to what its one-row read serves, and the parent\'s group gains nothing', async () => {
        // The child is a code-defined base object; its extension adds the FK with the grid keys.
        const EXT = {
            extend: 'bp_order_line',
            fields: { order: { ...BARE_FK, inlineEdit: 'form', inlineColumns: [{ name: 'product' }], inlineAmountField: 'amount' } },
        };
        const { engine, stored } = makeEngine([
            { name: 'bp_order', body: parentBody([LINES]), packageId: null },
            { name: 'bp_order_line', body: EXT, packageId: 'com.acme.sales', type: 'object_extension' },
        ]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const read: any = await protocol.getMetaItem({ type: 'object_extension', name: 'bp_order_line', packageId: 'com.acme.sales' } as any);
        expect(read.item.fields).toEqual({ order: BARE_FK });

        const applied = await protocol.migrateStoredMetadata({ apply: true });
        expect(applied.failed).toBe(0);
        // The batch reads object rows only: the extension converts alone, as the read did.
        expect(stored().get('bp_order_line').fields).toEqual(read.item.fields);
        expect(stored().get('bp_order').fieldGroups).toEqual([LINES]);
    });
});
