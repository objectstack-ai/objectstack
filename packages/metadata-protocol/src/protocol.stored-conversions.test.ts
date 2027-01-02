// Copyright (c) 2025 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #3903 — stored `sys_metadata` rows replay the FULL ADR-0087 conversion
 * chain at rehydration.
 *
 * Every seam that turns a row's `metadata` JSON into an in-memory item
 * (`loadMetaFromDb`, `getMetaItems`, `getMetaItem`) canonicalizes it first —
 * including `retiredFromLoadPath` entries, because a row at rest has no
 * author for a tombstone to teach: the alias that protocol 17 removed from
 * the AUTHORING surface must keep reading canonically from data written
 * under protocol ≤ 16 forever.
 *
 * The rows below are seeded directly into the stub engine — deliberately
 * bypassing `saveMetaItem`'s schema gate, exactly like a real row written
 * years ago under an older protocol.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './lint-root-preload.testkit.js';
import { describe, expect, it } from 'vitest';
// [#5619] The producer's OWN write-verb dispatch decisions (#4550 delete /
// #5480 update), so the fake engine below cannot accept a call ObjectQL
// refuses. Imported from `@objectstack/metadata-core` and not from
// `@objectstack/objectql`: objectql DEPENDS ON this package, so that import
// would close a dependency cycle turbo rejects outright — which is why all 26
// of this package's (file, verb) pairs sat in the gate's DEBT ledger until
// #5619 sank the two predicates into a package both sides already depend on.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch, assertEngineFindOnePredicate } from '@objectstack/metadata-core';
import { PageSchema } from '@objectstack/spec/ui';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
}

/** [#24371] One `where` value as the store reads it: `{ $in: [...] }` (the by-name read's both-spellings `type`) or equality. */
const whereValueMatches = (actual: unknown, want: unknown): boolean =>
    want !== null && typeof want === 'object' && Array.isArray((want as { $in?: unknown }).$in)
        ? (want as { $in: unknown[] }).$in.includes(actual)
        : actual === want;

function matches(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if (!whereValueMatches((r as any)[k], v)) return false;
    }
    return true;
}

// `metadata` is `Omit`-ed out of the `Partial<Row>` half, never merely
// intersected over it: `string & unknown` is `string`, so a plain
// intersection refuses every body written as an object literal.
function makeStubEngine(
    seedRows: Array<Omit<Partial<Row>, 'metadata'> & { type: string; name: string; metadata: unknown }>,
) {
    let nextId = 0;
    const rows: Row[] = seedRows.map((r) => ({
        id: `r_${++nextId}`,
        organization_id: null,
        package_id: null,
        state: 'active',
        ...r,
        metadata: typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata),
    }));
    const registered: Array<{ kind: 'object' | 'item'; type?: string; body: any }> = [];

    const engine: any = {
        async findOne(_t: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(_t, opts);
            return rows.find((r) => matches(r, opts.where)) ?? null;
        },
        async find(_t: string, opts: { where: Record<string, unknown> }) {
            return rows.filter((r) => matches(r, opts.where));
        },
        async insert() { return { id: 'x' }; },
        async update(_t: string, data: Record<string, unknown>, opts?: Record<string, unknown>) {
            assertEngineUpdateDispatch(data, opts);
            return { id: 'x' };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            listItems: () => [],
            isPackageDisabled: () => false,
            registerItem: (type: string, body: any) => { registered.push({ kind: 'item', type, body }); },
            registerObject: (body: any) => { registered.push({ kind: 'object', body }); },
        },
    };
    return { engine, rows, registered };
}

// A protocol-17 object row: the `reference_to` alias was renamed in 17 and its
// conversion (`field-reference-to-alias`, retired from the load path after
// 17.2.0) is `retiredFromLoadPath` — the authored load seam refuses it, but
// the stored seam must keep lowering it. (Until #25767 this row rode the
// ≤16.x `conditionalRequired` kit, aged out of the registry since.)
const legacyObjectRow = {
    type: 'object',
    name: 'crm_invoice',
    metadata: {
        name: 'crm_invoice',
        label: 'Invoice',
        fields: {
            status: { type: 'select', label: 'Status', options: [{ label: 'Sent', value: 'sent' }] },
            amount: { type: 'currency', label: 'Amount' },
            account_id: { type: 'lookup', label: 'Account', reference_to: 'crm_account' },
        },
    },
};

// The retired `aria` block the legacy action row still carries
// (`action-aria-removed`, 17.4.0; the ≤16.x `execute` alias it rode until
// #25767 aged out of the registry).
const RETIRED_ACTION_ARIA = { label: 'Convert the invoice' };

// A protocol-17 standalone action row still carrying the removed `aria` block.
// NOTE: this once wrote `object: 'crm_invoice'`. `ActionSchema` has never
// declared `object` — the key is `objectName` — and `.strip` ate it, so the
// fixture read as a claim about real legacy data while being a typo. Closing
// the shape (#4001) made it a diagnostic. Sixth strip-era fiction this campaign
// has found in a test, and the first one dressed as a stored ROW.
const legacyActionRow = {
    type: 'action',
    name: 'convert',
    metadata: {
        name: 'convert', label: 'Convert', type: 'script', objectName: 'crm_invoice', target: 'convertHandler',
        aria: RETIRED_ACTION_ARIA,
    },
};

describe('getMetaItems — stored rows are served canonical (#3903)', () => {
    it('lowers the retired reference_to alias on a stored object row', async () => {
        const { engine } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.getMetaItems({ type: 'object' });
        const obj = (res.items as any[]).find((i) => i.name === 'crm_invoice');
        expect(obj.fields.account_id.reference).toBe('crm_account');
        expect('reference_to' in obj.fields.account_id).toBe(false);
    });

    it('strips the retired aria block on a stored action row', async () => {
        const { engine } = makeStubEngine([legacyActionRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.getMetaItems({ type: 'action' });
        const action = (res.items as any[]).find((i) => i.name === 'convert');
        expect(action.target).toBe('convertHandler');
        expect('aria' in action).toBe(false);
    });

    it('deliberately does NOT convert flow rows — that seam is registerFlow (the engine canonicalizes flows)', async () => {
        const legacyFlow = {
            type: 'flow',
            name: 'purge_flow',
            metadata: {
                name: 'purge_flow',
                nodes: [{ id: 'n1', type: 'delete_record', config: { objectName: 'lead', filters: { status: 'stale' } } }],
            },
        };
        const { engine } = makeStubEngine([legacyFlow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.getMetaItems({ type: 'flow' });
        const flow = (res.items as any[]).find((i) => i.name === 'purge_flow');
        expect(flow.nodes[0].config.filters).toEqual({ status: 'stale' });
    });
});

// [#13700 — ui#6837 half 1] A stored object row carrying the legacy objectql
// `reference_to` dialect. `FieldSchema` has always REFUSED the key (so this
// row could only have been written by a seam that bypasses the parse — which
// is exactly what the stub seeding reproduces), and objectui's
// `reference ?? reference_to` fallback arms are being deleted on the strength
// of this suite: the serve face must only ever emit `reference`.
// Typed `any` like the stub engine above: the seed deliberately carries an
// object-literal `metadata` (makeStubEngine stringifies it), which `Row`'s
// stored shape (`metadata: string`) rejects at the call site.
const legacyReferenceToRow: any = {
    type: 'object',
    name: 'crm_contact',
    metadata: {
        name: 'crm_contact',
        label: 'Contact',
        fields: {
            company_id: { type: 'lookup', label: 'Company', reference_to: 'crm_company' },
            title: { type: 'text', label: 'Title' },
        },
    },
};

describe('getMetaItems — stored reference_to serves as reference (#13700, ui#6837 half 1)', () => {
    it('serves the lookup target under the canonical key ONLY', async () => {
        const { engine } = makeStubEngine([legacyReferenceToRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.getMetaItems({ type: 'object' });
        const obj = (res.items as any[]).find((i) => i.name === 'crm_contact');
        expect(obj.fields.company_id.reference).toBe('crm_company');
        expect('reference_to' in obj.fields.company_id).toBe(false);
        // The non-relationship sibling rides through untouched.
        expect(obj.fields.title).toEqual({ type: 'text', label: 'Title' });
    });

    it('single read is canonical too, with clean _diagnostics (chain-owned history is not "invalid")', async () => {
        const { engine } = makeStubEngine([legacyReferenceToRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res: any = await protocol.getMetaItem({ type: 'object', name: 'crm_contact' });
        expect(res.item.fields.company_id.reference).toBe('crm_company');
        expect('reference_to' in res.item.fields.company_id).toBe(false);
        // Unconverted, this row reads as invalid metadata (the dialect key is
        // an `unrecognized_keys` rejection); converted first, it is valid —
        // the serve face OWNS this history rather than reporting it broken.
        expect(res.item._diagnostics?.valid).toBe(true);
    });

    it('boot hydration registers the CONVERTED body', async () => {
        const { engine, registered } = makeStubEngine([legacyReferenceToRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res).toEqual({ loaded: 1, errors: 0, invalid: 0, storeUnavailable: false, notRead: [], unservedObjects: [] });
        const obj = registered.find((r) => r.kind === 'object')!;
        expect(obj.body.fields.company_id.reference).toBe('crm_company');
        expect('reference_to' in obj.body.fields.company_id).toBe(false);
    });
});

describe('getMetaItem — single stored read is canonical (#3903)', () => {
    it('returns the converted body with clean _diagnostics (chain-owned history is not "invalid")', async () => {
        const { engine } = makeStubEngine([legacyObjectRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res: any = await protocol.getMetaItem({ type: 'object', name: 'crm_invoice' });
        expect(res.item.fields.account_id.reference).toBe('crm_account');
        // Pre-#3903 this row validated RAW: the tombstoned alias made every
        // legacy row read as invalid metadata. Converted first, it is valid.
        expect(res.item._diagnostics?.valid).toBe(true);
    });
});

// [#25923] A protocol-18 list view row written while the overlay still took
// the legacy `options` bag (17.5.0 to 18.2.0 judged it per kind and stored it
// as sent). The bag is retired now; `list-view-options-bag-folded` is
// `retiredFromLoadPath`, so only this stored seam replays it.
const legacyBagViewRow = {
    type: 'view',
    name: 'showcase_task.work_map',
    metadata: {
        name: 'showcase_task.work_map',
        object: 'showcase_task',
        viewKind: 'list',
        label: 'Work Map',
        type: 'map',
        columns: ['title', 'location'],
        map: { locationField: 'location' },
        options: { map: { locationField: 'address', titleField: 'legacy_title' } },
    },
};

describe('[#25923] a stored list view\'s `options` bag is served folded onto the top-level block', () => {
    it('the single and the list read move `options.KIND` to `KIND`, the top-level value winning per key', async () => {
        const { engine, rows } = makeStubEngine([legacyBagViewRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const single: any = await protocol.getMetaItem({ type: 'view', name: 'showcase_task.work_map' });
        const listed = ((await protocol.getMetaItems({ type: 'view' })).items as any[])
            .find((i) => i.name === 'showcase_task.work_map');
        for (const item of [single.item, listed]) {
            expect(item.map).toEqual({ locationField: 'location', titleField: 'legacy_title' });
            expect('options' in item).toBe(false);
        }
        // The row at rest is not rewritten by the reads.
        expect(JSON.parse(rows[0]!.metadata).options).toEqual(legacyBagViewRow.metadata.options);
    });
});

describe('loadMetaFromDb — boot hydration converts, diagnoses, never drops (#3903)', () => {
    it('registers the CONVERTED body and reports invalid: 0 for chain-owned history', async () => {
        const { engine, registered } = makeStubEngine([legacyObjectRow, legacyActionRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        // `storeUnavailable: false` (#5897) — a read that happened. The whole
        // return is asserted rather than the three counts, so a future field
        // cannot appear here unexamined.
        expect(res).toEqual({ loaded: 2, errors: 0, invalid: 0, storeUnavailable: false, notRead: [], unservedObjects: [] });

        const obj = registered.find((r) => r.kind === 'object')!;
        expect(obj.body.fields.account_id.reference).toBe('crm_account');
        expect('reference_to' in obj.body.fields.account_id).toBe(false);

        const action = registered.find((r) => r.kind === 'item' && r.type === 'action')!;
        expect(action.body.target).toBe('convertHandler');
    });

    it('counts a genuinely off-contract row as invalid but STILL registers it (availability)', async () => {
        const broken = {
            type: 'object',
            name: 'corrupt_thing',
            // `fields` as a number cannot be owned by any conversion — a real
            // contract violation, not chain history.
            metadata: { name: 'corrupt_thing', label: 'Corrupt', fields: 42 },
        };
        const { engine, registered } = makeStubEngine([broken]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res.loaded).toBe(1);
        expect(res.invalid).toBe(1);
        expect(registered.some((r) => r.kind === 'object' && r.body?.name === 'corrupt_thing')).toBe(true);
    });
});

// ── the choice door's disposition for a STORED row ─────────────────────────────
//
// `FieldSchema` refuses a `select` / `radio` with neither `options` nor
// `picklist` (ruling record 5910124148). No migration can invent the options an
// author meant, so a row stored before the door keeps its bytes and is READ AND
// NAMED: served with `_diagnostics` locating the field, counted `invalid` at
// boot and still registered. These pins hold that half of the disposition.
const optionlessChoiceRow = {
    type: 'object',
    name: 'crm_ticket',
    metadata: {
        name: 'crm_ticket',
        label: 'Ticket',
        fields: { status: { type: 'select', label: 'Status' } },
    },
};

describe('a stored select with no option source — read and named, never dropped', () => {
    it('getMetaItem serves the row with _diagnostics naming fields.status.options', async () => {
        const { engine } = makeStubEngine([optionlessChoiceRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res: any = await protocol.getMetaItem({ type: 'object', name: 'crm_ticket' });
        expect(res.item.fields.status.type).toBe('select');
        expect(res.item._diagnostics?.valid).toBe(false);
        expect(res.item._diagnostics.errors.map((e: { path?: string }) => e.path)).toContain('fields.status.options');
    });

    it('boot hydration counts it invalid and STILL registers it', async () => {
        const { engine, registered } = makeStubEngine([optionlessChoiceRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res).toEqual({ loaded: 1, errors: 0, invalid: 1, storeUnavailable: false, notRead: [], unservedObjects: [] });
        expect(registered.some((r) => r.kind === 'object' && r.body?.name === 'crm_ticket')).toBe(true);
    });
});

// ── the newTabUrl path door's disposition for a STORED row ─────────────────────
//
// `ActionSchema.newTabUrl` refuses a value that does not start with `/`: it is
// a path on this backend, which the console prefixes with the backend origin.
// `saveMetaItem` stores the authored body verbatim, so a row saved before the
// refusal can hold an absolute URL. No conversion can derive a backend path
// from an external URL, so the row keeps its bytes and is READ AND NAMED:
// served with `_diagnostics` locating `newTabUrl`, counted `invalid` at boot
// and still registered (its next save is refused 422 by the same schema).
const absoluteNewTabUrlRow = {
    type: 'action',
    name: 'export_invoice',
    metadata: {
        name: 'export_invoice', label: 'Export', type: 'script', objectName: 'crm_invoice',
        target: 'exportInvoice', opensInNewTab: true,
        newTabUrl: 'https://example.com/export/{recordId}',
    },
};

describe('a stored action whose newTabUrl is an absolute URL — read and named, never rewritten', () => {
    it('getMetaItem serves the row unchanged with _diagnostics naming newTabUrl', async () => {
        const { engine } = makeStubEngine([absoluteNewTabUrlRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res: any = await protocol.getMetaItem({ type: 'action', name: 'export_invoice' });
        expect(res.item.newTabUrl).toBe('https://example.com/export/{recordId}');
        expect(res.item._diagnostics?.valid).toBe(false);
        expect(res.item._diagnostics.errors.map((e: { path?: string }) => e.path)).toContain('newTabUrl');
    });

    it('boot hydration counts it invalid and STILL registers it with the stored value', async () => {
        const { engine, registered } = makeStubEngine([absoluteNewTabUrlRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res).toEqual({ loaded: 1, errors: 0, invalid: 1, storeUnavailable: false, notRead: [], unservedObjects: [] });
        const action = registered.find((r) => r.kind === 'item' && r.type === 'action')!;
        expect(action.body.newTabUrl).toBe('https://example.com/export/{recordId}');
    });

    it('CONTROL: the same row with a backend path loads valid', async () => {
        const pathRow = {
            ...absoluteNewTabUrlRow,
            metadata: { ...absoluteNewTabUrlRow.metadata, newTabUrl: '/export/{recordId}' },
        };
        const { engine } = makeStubEngine([pathRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res).toEqual({ loaded: 1, errors: 0, invalid: 0, storeUnavailable: false, notRead: [], unservedObjects: [] });
    });
});

// ── [#20101] a declared DEFAULT is part of the canonical served shape ─────────
//
// `PageSchema` declares `type: PageTypeSchema.default('record')`: a page
// authored without `type` IS a record page. Every row a save wrote before
// #20101 is stored without the key (the save path persisted the authored body
// verbatim), and a consumer that selects an object's record page by
// `type === 'record'` never picked one. The rehydration seam now serves the
// declared default — and ONLY serves it: the row at rest is not rewritten, and
// the stored-migration pass finds nothing to do (no stored-row rewrite is part
// of this fix).
//
// The expected value is READ from the schema, like the implementation reads
// it, so a pin here cannot quietly become a second spelling of the default.
const DECLARED_PAGE_TYPE = (PageSchema as unknown as { shape: { type: { parse(v: unknown): unknown } } })
    .shape.type.parse(undefined);

// Each places a component: a record page (the declared default) that places
// none is served flagged invalid, which is not what these pins are about.
const PLACED = [{ name: 'main', components: [{ type: 'record:details' }] }];
const typelessPageBody = { name: 'invoice_record', label: 'Invoice', object: 'crm_invoice', regions: PLACED };
const typelessPageRow = { type: 'page', name: 'invoice_record', metadata: typelessPageBody };
const appPageRow = { type: 'page', name: 'launchpad', metadata: { name: 'launchpad', label: 'Launchpad', type: 'app' } };
const typelessDraftRow = {
    type: 'page', name: 'invoice_record_next', state: 'draft',
    metadata: { name: 'invoice_record_next', label: 'Invoice (next)', object: 'crm_invoice', regions: PLACED },
};

describe('[#20101] a stored page row without `type` is served with PageSchema\'s declared default', () => {
    it('precondition: the declared default the pins below read is `record`', () => {
        expect(DECLARED_PAGE_TYPE).toBe('record');
    });

    it('the list and the single read serve the declared default; an explicit non-record type is untouched', async () => {
        const { engine } = makeStubEngine([typelessPageRow, appPageRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const listed = (await protocol.getMetaItems({ type: 'page' })).items as any[];
        expect(listed.find((i) => i.name === 'invoice_record')?.type).toBe(DECLARED_PAGE_TYPE);
        expect(listed.find((i) => i.name === 'launchpad')?.type).toBe('app');

        const single: any = await protocol.getMetaItem({ type: 'page', name: 'invoice_record' });
        expect(single.item.type).toBe(DECLARED_PAGE_TYPE);
        expect(single.item._diagnostics?.valid).toBe(true);
        const control: any = await protocol.getMetaItem({ type: 'page', name: 'launchpad' });
        expect(control.item.type).toBe('app');
    });

    it('the draft reads serve it too — the pinned `?state=draft` read and the list preview', async () => {
        const { engine } = makeStubEngine([typelessDraftRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);

        const draft: any = await protocol.getMetaItem({ type: 'page', name: 'invoice_record_next', state: 'draft' });
        expect(draft.item.type).toBe(DECLARED_PAGE_TYPE);
        const preview = (await protocol.getMetaItems({ type: 'page', previewDrafts: true })).items as any[];
        expect(preview.find((i) => i.name === 'invoice_record_next')?.type).toBe(DECLARED_PAGE_TYPE);
    });

    it('boot hydration registers the defaulted body', async () => {
        const { engine, registered } = makeStubEngine([typelessPageRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const res = await protocol.loadMetaFromDb();
        expect(res).toEqual({ loaded: 1, errors: 0, invalid: 0, storeUnavailable: false, notRead: [], unservedObjects: [] });
        const page = registered.find((r) => r.kind === 'item' && r.type === 'page')!;
        expect(page.body.type).toBe(DECLARED_PAGE_TYPE);
    });

    it('the row at rest is NOT rewritten: its bytes survive the reads, and the migration pass reports it canonical', async () => {
        const { engine, rows } = makeStubEngine([typelessPageRow, typelessDraftRow]);
        const protocol = new ObjectStackProtocolImplementation(engine);
        const before = rows.map((r) => r.metadata);

        await protocol.getMetaItems({ type: 'page', previewDrafts: true });
        await protocol.getMetaItem({ type: 'page', name: 'invoice_record' });
        expect(rows.map((r) => r.metadata)).toEqual(before);
        expect(JSON.parse(rows[0]!.metadata)).toEqual(typelessPageBody);

        // The fill is a READ-side fact, not an ADR-0087 conversion: it emits no
        // notice, so `os migrate meta --stored` has no row to rewrite.
        const preview = await protocol.migrateStoredMetadata({ types: ['page'] });
        expect(preview).toMatchObject({ scanned: 2, canonical: 2, pending: 0, failed: 0, rows: [] });
        const applied = await protocol.migrateStoredMetadata({ types: ['page'], apply: true });
        expect(applied).toMatchObject({ scanned: 2, canonical: 2, rewritten: 0, failed: 0, rows: [] });
        expect(rows.map((r) => r.metadata)).toEqual(before);
    });
});
