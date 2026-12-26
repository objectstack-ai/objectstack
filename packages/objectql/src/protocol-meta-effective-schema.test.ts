// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#6562] THE core pin: `GET /api/v1/meta/object/:name` reports the SAME field
 * set whichever link of its resolution chain produced the answer.
 *
 * ## The defect, measured on `origin/main` before the fix
 *
 * The read resolves through `sys_metadata` overlay → MetadataService →
 * SchemaRegistry, and only the last of those three has been through
 * `applySystemFields`. So for one object, with one authored body:
 *
 * ```
 * registry-backed fields: [amount, created_at, created_by, organization_id,
 *                          owner_id, owning_business_unit_id, owning_company_id,
 *                          updated_at, updated_by]
 * overlay-backed  fields: [amount]
 * ```
 *
 * Whether an object carries an overlay is invisible to the caller, so the same
 * request reported the platform's own columns or not and nothing said which had
 * happened. An author reading the overlay-backed answer concludes `created_at`
 * and `owner_id` do not exist — while every one of them is real in the database,
 * filterable, orderable, and enforced read-only on write. Maintainer ruling
 * (2026-08-08), Option B: the read serves the EFFECTIVE runtime schema, and the
 * overlay-backed minority path converges on the registry-backed majority.
 *
 * ## Why this file lives in `@objectstack/objectql`
 *
 * The convergence is a claim about TWO producers agreeing, and only this package
 * has both: the real `SchemaRegistry.registerObject` (hence the real
 * `applySystemFields`) on one side, and the real protocol read on the other. A
 * pin written in `@objectstack/metadata-protocol` would have to transcribe the
 * registry's answer into a literal and would then be comparing the fix to a copy
 * of itself. Here the registry-backed answer is produced by the engine, live, in
 * both `multiTenant` modes — so the day the injection table and the injection
 * pass disagree, this fails.
 *
 * The exit-by-exit and boundary pins (`?layers=1`, the #4326 round-trip, the
 * opt-out rows) live next to the read path itself, in
 * `packages/metadata-protocol/src/protocol.injected-system-columns.test.ts`.
 */

import { describe, it, expect, vi } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
// [#5619] The producer's OWN write-verb dispatch decisions, so the fake engine
// below cannot accept a call ObjectQL refuses.
import { assertEngineDeleteDispatch, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { SchemaRegistry } from './registry.js';
import { assertEngineFindOnePredicate } from './engine-findone-predicate.js';
import { translateMetadataDocument } from '@objectstack/spec/system';
import { OWNER_FIELD_DEF, QUEUE_FIELD_DEF } from '@objectstack/spec/data';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    package_id: string | null;
    state: string;
    metadata: string;
    checksum?: string;
    version?: number;
}

function matches(r: Row, where: Record<string, unknown>): boolean {
    for (const [k, v] of Object.entries(where)) {
        if (v === undefined) continue;
        if ((r as any)[k] !== v) return false;
    }
    return true;
}

function keyOf(w: Record<string, unknown>) {
    return `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}|${w.package_id ?? '__nopkg__'}`;
}

/**
 * A `sys_metadata` store over a real {@link SchemaRegistry} — the two layers
 * whose disagreement is the subject.
 */
/**
 * [#38174] A package-less create is refused (ADR-0070 D1): a NEW object these
 * tests author is saved into this writable package, installed on every host.
 */
const PKG = 'test_pkg';

function makeHost(multiTenant: boolean) {
    const registry = new SchemaRegistry({ multiTenant });
    registry.installPackage({ id: PKG, name: PKG, version: '1.0.0' } as any, 'authored');
    const rows = new Map<string, Row>();
    let nextId = 0;
    const findRow = (w: Record<string, unknown>) => {
        for (const [k, r] of rows) if (matches(r, w)) return { key: k, row: r };
        return null;
    };
    const engine: any = {
        registry,
        async findOne(_t: string, opts: { where: Record<string, unknown> }) {
            // [#11957] Pinned to ObjectQL.findOne's OWN #4419 predicate: `findOne`
            // applies limit: 1, so a query naming no record returns an ARBITRARY row
            // and the engine REFUSES it. A double that answers it anyway is how
            // #11767 shipped a bootstrap bypass that was inert on every real
            // deployment while a 641-line unit matrix stayed green.
            assertEngineFindOnePredicate(_t, opts);
            return findRow(opts.where)?.row ?? null;
        },
        async find(_t: string, opts: { where: Record<string, unknown> }) {
            return Array.from(rows.values()).filter((r) => matches(r, opts.where));
        },
        async insert(table: string, data: Record<string, unknown>) {
            if (table !== 'sys_metadata') return { id: 'side_table' };
            const row = { id: `r_${++nextId}`, ...(data as any) } as Row;
            rows.set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            if (table !== 'sys_metadata') return { id: null };
            const found = findRow(opts.where);
            if (!found) return { id: null };
            const merged = { ...found.row, ...(data as any) };
            rows.delete(found.key);
            rows.set(keyOf(merged), merged);
            return { id: found.row.id };
        },
        async delete(_t: string, opts?: Record<string, unknown>) {
            assertEngineDeleteDispatch(opts);
            return { deleted: 0 };
        },
        async transaction<T>(cb: (ctx: any, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() { /* no DDL in this stub */ },
        async count() { return 0; },
        async aggregate() { return []; },
    };
    return { registry, engine, rows, protocol: new ObjectStackProtocolImplementation(engine) };
}

/**
 * An ordinary user-authored business object that declares NONE of the system
 * columns — the case the issue is about. `ownership` is left omitted so the
 * default (`user`) tier applies and both ownership anchors are injected.
 */
const authored = () => ({
    name: 'crm_invoice',
    label: 'Invoice',
    fields: { amount: { type: 'currency', label: 'Amount' } },
});

const namesOf = (doc: any): string[] => Object.keys(doc.fields).sort();

/**
 * Every `(field, key)` on which the two answers disagree.
 *
 * Computed rather than enumerated: the test below asserts the WHOLE list, so a
 * NEW divergence — a key one producer grows and the other does not — fails here
 * by name instead of hiding behind an assertion that only checked the keys
 * somebody thought to list.
 */
function divergences(a: any, b: any): string[] {
    const out: string[] = [];
    const fields = new Set([...Object.keys(a.fields), ...Object.keys(b.fields)]);
    for (const f of [...fields].sort()) {
        const fa = (a.fields[f] ?? {}) as Record<string, unknown>;
        const fb = (b.fields[f] ?? {}) as Record<string, unknown>;
        for (const k of [...new Set([...Object.keys(fa), ...Object.keys(fb)])].sort()) {
            if (fa[k] !== fb[k]) out.push(`${f}.${k}`);
        }
    }
    return out;
}

describe.each([true, false])('[#6562] /meta object read — effective schema (multiTenant: %s)', (multiTenant) => {
    /**
     * Read the object registry-backed, then let an overlay row shadow it and read
     * again. ONE object, ONE authored body, one endpoint — which is exactly the
     * sentence the issue makes, so it is exactly what the fixture reproduces.
     */
    async function bothAnswers() {
        const host = makeHost(multiTenant);
        host.registry.registerObject(authored() as any, 'app.crm');

        const registryBacked: any = (await host.protocol.getMetaItem({
            type: 'object', name: 'crm_invoice',
        })).item;
        const registryBackedList: any = ((await host.protocol.getMetaItems({ type: 'object' })).items as any[])
            .find((i) => i?.name === 'crm_invoice');

        // The customization row: the SAME authored body, stored verbatim, and
        // from here on it wins over the registry entry it shadows.
        //
        // Seeded straight into `sys_metadata` rather than through
        // `saveMetaItem` — the same reason #4513's `page` row is, and the reason
        // is the point of this file: the subject here is the READ path, and
        // `object` carries `allowEnvironmentOverlay: false`, so a save over an
        // ARTIFACT-backed object is (correctly) refused with `NOT_OVERRIDABLE`
        // and going through it would only measure that refusal. The rows this
        // shape stands for are real and reachable three ways: a runtime-created
        // (artifact-free) object — `allowRuntimeCreate: true`, the AI-authoring
        // path the issue's "why it matters" is about — a MetadataService body,
        // and any deployment listing `object` in `OS_METADATA_WRITABLE`. The
        // WRITE half is exercised on the runtime-created path in
        // `packages/metadata-protocol/src/protocol.injected-system-columns.test.ts`.
        await host.engine.insert('sys_metadata', {
            type: 'object', name: 'crm_invoice', organization_id: null, package_id: null,
            state: 'active', metadata: JSON.stringify(authored()),
        });

        const overlayBacked: any = (await host.protocol.getMetaItem({
            type: 'object', name: 'crm_invoice',
        })).item;
        const overlayBackedList: any = ((await host.protocol.getMetaItems({ type: 'object' })).items as any[])
            .find((i) => i?.name === 'crm_invoice');

        return { host, registryBacked, registryBackedList, overlayBacked, overlayBackedList };
    }

    it('getMetaItem: the overlay-backed answer reports the registry-backed field set', async () => {
        const { registryBacked, overlayBacked } = await bothAnswers();

        // The precondition, stated so a reader can see the fixture is the real
        // case: the author declared exactly one field.
        expect(Object.keys(authored().fields)).toEqual(['amount']);

        expect(namesOf(overlayBacked)).toEqual(namesOf(registryBacked));
        expect(namesOf(overlayBacked)).toEqual([
            'amount',
            'created_at', 'created_by',
            'organization_id',
            'owner_id', 'owning_business_unit_id', 'owning_company_id',
            'queue',
            'updated_at', 'updated_by',
        ]);
    });

    it('getMetaItems: the LIST exit converges too', async () => {
        const { registryBackedList, overlayBackedList } = await bothAnswers();
        expect(overlayBackedList, 'the list must actually serve the object').toBeDefined();
        expect(namesOf(overlayBackedList)).toEqual(namesOf(registryBackedList));
    });

    it('the injected columns carry the SAME metadata the registry answer carries', async () => {
        const { registryBacked, overlayBacked } = await bothAnswers();

        // The whole disagreement, computed — and it is now EMPTY.
        //
        // [#6810 — FLIPPED, deliberately] This read `['organization_id.indexed']`
        // when #6562 landed. That entry was never this issue's: `indexed` is not
        // a `FieldSchema` key at all — removed in the 16.x line (#2377,
        // ADR-0049) and rejected BY NAME by the strict schema — so
        // `applySystemFields` stamping it was why a registry-backed read
        // answered `_diagnostics: { valid: false }` (pinned below). #6562
        // deliberately did NOT converge onto it, because converging onto a key
        // the object schema refuses spreads that defect rather than closing this
        // one, and pinned the residual in both directions so the fix at the
        // injection site had to come back and flip it rather than leave a stale
        // expectation behind. #6810 did exactly that: the tenant index is
        // declared in the object's `indexes[]` now, the field definition carries
        // only authorable keys, and the two producers agree on every key of
        // every field.
        expect(divergences(registryBacked, overlayBacked)).toEqual([]);

        // …and the markers the `engine-audit-anchor-write` pin is about, spelled
        // out so a failure names the contract rather than a key list.
        for (const f of ['created_at', 'created_by', 'updated_at', 'updated_by'] as const) {
            expect(overlayBacked.fields[f], f).toMatchObject({ readonly: true, system: true });
        }
        expect(overlayBacked.fields.organization_id).toMatchObject({
            type: 'lookup', reference: 'sys_organization', readonly: true, system: true, hidden: true,
        });
        // Ownership is TRANSFERABLE, so `owner_id` is `system` but deliberately
        // not `readonly` — the one injected column that is not.
        expect(overlayBacked.fields.owner_id).toMatchObject({
            type: 'lookup', reference: 'sys_user', readonly: false, system: true,
        });
        expect(overlayBacked.fields.owning_business_unit_id).toMatchObject({
            type: 'lookup', reference: 'sys_business_unit', readonly: true, system: true, hidden: true,
        });
    });

    it('multiTenant moves the INDEX, never the field set', async () => {
        // `resolveInjectedSystemColumns` says so in its header and
        // `injected-system-columns-parity.test.ts` pins it for the injection
        // pass; this is the same fact one layer up, on the SERVED document —
        // which is why nothing in the read path takes a `multiTenant` input.
        //
        // [#6810 — FLIPPED] The index used to be read off the field
        // (`registryBacked.fields.organization_id.indexed === multiTenant`). It
        // is declared in `indexes[]` now, so the same fact is read there, and
        // `multiTenant: false` is the ABSENCE of a declaration rather than one
        // whose value is false. NO field on either answer carries `indexed` any
        // more — asserted, because that key's presence is the whole of #6810.
        const { registryBacked, overlayBacked } = await bothAnswers();
        expect(namesOf(registryBacked)).toContain('organization_id');
        expect(overlayBacked.fields.organization_id.indexed).toBeUndefined();
        expect(registryBacked.fields.organization_id.indexed).toBeUndefined();

        const tenantIndexes = (doc: any) =>
            (doc.indexes ?? []).filter(
                (i: any) => Array.isArray(i?.fields) && i.fields.length === 1
                    && i.fields[0] === 'organization_id',
            );
        expect(tenantIndexes(registryBacked)).toEqual(multiTenant ? [{ fields: ['organization_id'] }] : []);

        // [#8375 — FLIPPED, deliberately] This read `.toEqual([])`, under a note
        // recording the residual #6562/#6810 left: "the DECLARATION does not
        // converge the way the field set does… If a served-document consumer of
        // `indexes[]` ever appears, this is the line that says so."
        //
        // It appeared, and the line said so. `GET /meta/object/:name` IS a
        // served-document consumer of `indexes[]`: a caller reading the
        // overlay-backed answer concluded the object has no tenant index, which
        // is the input to migration planning, to index-advice tooling and to any
        // consumer reasoning about query cost — while the platform does create
        // the index and only this read denied it.
        //
        // What converges it is the registry's own materialization seam replayed
        // onto the served body (`materializeServedObjectOnto`, #8268), so the two
        // answers are ONE answer rather than two derivations that happen to
        // agree — which is why the assertion is written against the registry's
        // answer first and the literal second.
        expect(tenantIndexes(overlayBacked)).toEqual(tenantIndexes(registryBacked));
        expect(tenantIndexes(overlayBacked))
            .toEqual(multiTenant ? [{ fields: ['organization_id'] }] : []);
    });

    it('the served correction never becomes a phantom customization', async () => {
        // The read reports the EFFECTIVE schema; `sys_metadata` keeps what the
        // author actually stored. Collapsing the two would make the layered
        // read's `code` vs `overlay` diff report seven columns nobody declared,
        // and would break the #4326 byte-identical round-trip.
        const { host } = await bothAnswers();
        await host.protocol.getMetaItem({ type: 'object', name: 'crm_invoice' });
        await host.protocol.getMetaItems({ type: 'object' });
        const stored = JSON.parse(Array.from(host.rows.values()).find((r) => r.name === 'crm_invoice')!.metadata);
        expect(Object.keys(stored.fields)).toEqual(['amount']);
        // …and the object the registry holds is still the registry's own, not a
        // read-hydrated copy of the overlay.
        expect(Object.keys((host.registry.getObject('crm_invoice') as any).fields).sort())
            .toContain('organization_id');
    });

    it('[#6810, closed] BOTH answers now pass their own schema', async () => {
        // [#6810 — FLIPPED, deliberately. Do not read the old text as history to
        // restore.] This block used to assert the inverse:
        //
        //   expect(overlayBacked._diagnostics).toEqual({ valid: true });
        //   expect(registryBacked._diagnostics.valid).toBe(false);
        //   expect(registryBacked._diagnostics.errors[0]).toMatchObject({
        //       path: 'fields.organization_id', code: 'unrecognized_keys' });
        //
        // The registry stamped `indexed`, `FieldSchema` rejected it by name, and
        // the registry-backed exit had been answering `valid: false` on every
        // multi-tenant-capable object since #4001 closed the schema. #6562
        // pinned that in BOTH directions precisely so the fix at the injection
        // site could not quietly forget it; #6810 moved the declaration to
        // `indexes[]` and the verdict inverted. Asserted as the whole object, not
        // `.valid` alone: a fix that left an `errors` array behind a `true`
        // verdict would be a different defect.
        const { registryBacked, overlayBacked } = await bothAnswers();
        expect(overlayBacked._diagnostics).toEqual({ valid: true });
        expect(registryBacked._diagnostics).toEqual({ valid: true });
    });
});

/**
 * [#29673] The write door's inverse of the read's TRANSLATION, over the real
 * registry and the real protocol: the same two producers this file exists
 * for, one step further along Studio's round trip.
 *
 * Measured on `origin/main` (fc558923) through the HTTP doors of a booted
 * showcase: a zh-CN Studio session's autosave PUT carried `fields.queue.label`
 * `队列` and `fields.owner_id.label` `负责人` (the read translates the injected
 * columns through the built-in table); the write path stored both as the
 * author's own fields; `registerObject` refused the author's `queue` into the
 * write-through's `console.warn`; `publish-drafts` answered `published`; and
 * `GET /data/:object` answered 404 `OBJECT_NOT_FOUND`. An `en` read of the
 * same object was served `负责人`.
 *
 * The echo is built with the spec translator the REST read exits call
 * (`translateMetadataDocument`), over the effective document the protocol
 * read serves — exactly what reaches Studio, minus the HTTP envelope.
 */
describe('[#29673] a zh-CN read echoed back is stored as its source, and publish tells the truth', () => {
    const zhRead = async (host: ReturnType<typeof makeHost>, name: string): Promise<any> =>
        translateMetadataDocument('object', (await host.protocol.getMetaItem({ type: 'object', name })).item as any, undefined, { locale: 'zh-CN' });
    const storedBody = (host: ReturnType<typeof makeHost>, name: string, state = 'active') =>
        JSON.parse(Array.from(host.rows.values()).find((r) => r.name === name && r.state === state)!.metadata);

    it('the echo stores no injected column, the new field registers, and an en read is English again', async () => {
        const host = makeHost(false);
        await host.protocol.saveMetaItem({ type: 'object', name: 'crm_invoice', item: { ...authored(), sharingModel: 'private' }, mode: 'publish', packageId: PKG } as any);

        const echo = await zhRead(host, 'crm_invoice');
        // The precondition: the read really translated the injected columns.
        expect(echo.fields.queue.label).toBe('队列');
        expect(echo.fields.owner_id.label).toBe('负责人');
        // The author's edit rides the echo: one new field, as Studio's autosave sends it.
        echo.fields.memo = { type: 'text', label: '备注' };

        await host.protocol.saveMetaItem({ type: 'object', name: 'crm_invoice', item: echo, mode: 'publish' } as any);

        const stored = storedBody(host, 'crm_invoice');
        expect(Object.keys(stored.fields).sort()).toEqual(['amount', 'memo']);
        // The author's own text is never touched — `备注` was typed, not translated.
        expect(stored.fields.memo.label).toBe('备注');
        // Registered: the write-through took the new body (on main it refused the
        // author's `queue` and kept serving the body without `memo`).
        expect(Object.keys((host.registry.getObject('crm_invoice') as any).fields)).toContain('memo');
        const en: any = (await host.protocol.getMetaItem({ type: 'object', name: 'crm_invoice' })).item;
        expect(en.fields.owner_id.label).toBe('Owner');
        expect(en.fields.queue.label).toBe('Queue');
    });

    it('an author\'s own `queue` is refused at the save door with the registry\'s envelope, in both modes', async () => {
        const host = makeHost(false);
        for (const mode of ['draft', 'publish'] as const) {
            const body = { ...authored(), sharingModel: 'private', name: `crm_case_${mode}`, fields: { ...authored().fields, queue: { type: 'text', label: 'Support Queue' } } };
            const err: any = await host.protocol.saveMetaItem({ type: 'object', name: body.name, item: body, mode } as any)
                .then(() => null, (e) => e);
            expect(err, mode).toMatchObject({ name: 'ObjectQueueColumnRefusedError', code: 'INVALID_METADATA', status: 422 });
            expect(Array.from(host.rows.values()).some((r) => r.name === body.name), mode).toBe(false);
        }
    });

    it('a stored draft the registry refuses is refused at publish: nothing promoted, nothing registered', async () => {
        const host = makeHost(false);
        // A draft stored before the save door asked (the shape a zh-CN session
        // left behind, here with an author's own `queue` so no restoration applies).
        await host.engine.insert('sys_metadata', {
            type: 'object', name: 'crm_case', organization_id: null, package_id: null, state: 'draft',
            metadata: JSON.stringify({ ...authored(), sharingModel: 'private', name: 'crm_case', fields: { ...authored().fields, queue: { type: 'text', label: 'Support Queue' } } }),
        });
        const err: any = await host.protocol.publishMetaItem({ type: 'object', name: 'crm_case' } as any).then(() => null, (e) => e);
        // The registry's own refusal, by name — not some other gate's 422.
        expect(err).toMatchObject({ name: 'ObjectQueueColumnRefusedError', code: 'INVALID_METADATA', status: 422 });
        expect(Array.from(host.rows.values()).some((r) => r.name === 'crm_case' && r.state === 'active')).toBe(false);
        expect(host.registry.getObject('crm_case')).toBeUndefined();
    });

    /** The same host's engine behind a protocol that has an i18n service (and, optionally, a metadata service). */
    const withServices = (host: ReturnType<typeof makeHost>, bundle: Record<string, unknown>, metadata?: unknown) =>
        new ObjectStackProtocolImplementation(host.engine, () => new Map<string, any>([
            ['i18n', { getLocales: () => Object.keys(bundle), getTranslations: (locale: string) => bundle[locale] }],
            ...(metadata ? [['metadata', metadata] as [string, any]] : []),
        ]));

    it('an author slot the catalog translated is stored as its source, and the save answer says so on `advisories`', async () => {
        const host = makeHost(false);
        const bundle = { 'zh-CN': { objects: { crm_invoice: { fields: { amount: { label: '金额' } } } } } };
        const protocol = withServices(host, bundle);
        await protocol.saveMetaItem({ type: 'object', name: 'crm_invoice', item: { ...authored(), sharingModel: 'private' }, mode: 'publish', packageId: PKG } as any);

        const echo: any = translateMetadataDocument('object', (await protocol.getMetaItem({ type: 'object', name: 'crm_invoice' })).item as any, bundle as any, { locale: 'zh-CN' });
        expect(echo.fields.amount.label).toBe('金额');
        const saved: any = await protocol.saveMetaItem({ type: 'object', name: 'crm_invoice', item: echo, mode: 'publish' } as any);

        expect(storedBody(host, 'crm_invoice').fields.amount.label).toBe('Amount');
        expect(saved.advisories?.map((a: any) => [a.rule, a.severity, a.path])).toEqual([
            ['translated-label-echo', 'info', 'objects.crm_invoice.fields.amount.label'],
        ]);
    });

    it('the door translates the stored source against the packaged base the read uses: a diverged slot set to the catalog string is kept', async () => {
        // Seeded through `getPackagedObjectBase`, the accessor the REST read hands
        // `translateObject` as `packagedBase` (an object's packaged base is only
        // reachable through a writable package's code layer; the accessor is the
        // seam both the read and this door ask).
        const base = { name: 'crm_ticket', label: 'Ticket', fields: { title: { type: 'text', label: 'Title' } } };
        const bundle = { 'zh-CN': { objects: { crm_ticket: { fields: { title: { label: '标题' } } } } } };
        const overlay = { name: 'crm_ticket', label: 'Ticket', sharingModel: 'private', fields: { title: { type: 'text', label: 'Subject' } } };
        // The precondition: the read, with the packaged base, serves the diverged `Subject` untranslated.
        expect((translateMetadataDocument('object', overlay as any, bundle as any, { locale: 'zh-CN', packagedBase: base }) as any).fields.title.label).toBe('Subject');
        const typed = { ...overlay, fields: { title: { type: 'text', label: '标题' } } };

        const run = async (withBase: boolean) => {
            const host = makeHost(false);
            await host.engine.insert('sys_metadata', {
                type: 'object', name: 'crm_ticket', organization_id: null, package_id: null, state: 'active', metadata: JSON.stringify(overlay),
            });
            const protocol: any = withServices(host, bundle);
            if (withBase) protocol.getPackagedObjectBase = (name: string) => (name === 'crm_ticket' ? base : undefined);
            const saved: any = await protocol.saveMetaItem({ type: 'object', name: 'crm_ticket', item: typed, mode: 'publish' } as any);
            return { label: storedBody(host, 'crm_ticket').fields.title.label, advisories: saved.advisories ?? [] };
        };
        // With the packaged base: `标题` is no translation of `Subject`, so it is the author's edit.
        expect(await run(true)).toEqual({ label: '标题', advisories: [] });
        // Control, no packaged base: the catalog translates `Subject` by name, so the door restores it.
        expect((await run(false)).label).toBe('Subject');
    });

    it('a body the spec gate and the registry both refuse keeps the spec gate\'s structured `issues[]`', async () => {
        const host = makeHost(false);
        const body = { ...authored(), sharingModel: 'private', name: 'crm_bad', fields: { ...authored().fields, odd: { type: 'no_such_type', label: 'Odd' } } };
        const err: any = await host.protocol.saveMetaItem({ type: 'object', name: 'crm_bad', item: body, mode: 'draft' } as any).then(() => null, (e) => e);
        expect(err).toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(err.name).not.toBe('ObjectFieldTypeRefusedError');
        expect(Array.isArray(err.issues) && err.issues.length > 0).toBe(true);
        expect(err.message).toContain('failed spec validation');
    });

    it('a brand-new object saves while the metadata service reports itself degraded: the restoration reads no service', async () => {
        const host = makeHost(false);
        const degraded = {
            get: async () => undefined,
            getDiagnosed: async () => ({ data: undefined, degraded: true, errors: ['metadata store unreachable'] }),
        };
        const protocol = withServices(host, {}, degraded);
        const saved: any = await protocol.saveMetaItem({ type: 'object', name: 'crm_fresh', item: { ...authored(), name: 'crm_fresh', sharingModel: 'private' }, mode: 'draft', packageId: PKG } as any);
        expect(saved.success).toBe(true);
        expect(storedBody(host, 'crm_fresh', 'draft').fields.amount.label).toBe('Amount');
    });

    it('the stored-row migration repairs a row a zh-CN session already stored', async () => {
        const host = makeHost(false);
        const echoed = {
            ...authored(),
            name: 'crm_lead',
            fields: {
                ...authored().fields,
                queue: { ...(QUEUE_FIELD_DEF as Record<string, unknown>), label: '队列' },
                owner_id: { ...(OWNER_FIELD_DEF as Record<string, unknown>), label: '负责人' },
            },
        };
        await host.engine.insert('sys_metadata', {
            type: 'object', name: 'crm_lead', organization_id: null, package_id: null, state: 'active',
            metadata: JSON.stringify(echoed),
        });

        const preview: any = await host.protocol.migrateStoredMetadata({ types: ['object'] });
        const row = preview.rows.find((r: any) => r.name === 'crm_lead');
        expect(row?.outcome).toBe('pending');
        expect(row.notices.map((n: any) => [n.conversionId, n.path, n.from, n.to])).toEqual([
            ['translated-label-echo', 'fields.queue.label', '队列', 'Queue'],
            ['translated-label-echo', 'fields.owner_id.label', '负责人', 'Owner'],
        ]);

        const applied: any = await host.protocol.migrateStoredMetadata({ types: ['object'], apply: true });
        expect(applied.rows.find((r: any) => r.name === 'crm_lead')?.outcome).toBe('rewritten');
        expect(Object.keys(storedBody(host, 'crm_lead').fields)).toEqual(['amount']);
        expect(host.registry.getObject('crm_lead')).toBeDefined();
    });
});

/**
 * [#29673 door · a code dependent's added field] The save door translates its
 * source against the same packaged base the read uses
 * (`getPackagedObjectBase`), which now carries the fields a CODE extender adds.
 * So a zh-CN read that serves such a field translated, echoed back by Studio's
 * PUT, is stored as the extender's source text — with a stored row (its
 * source) and without one (the packaged base is the source). Were the read and
 * the door to disagree about the base, the translation would be stored as the
 * tenant's own label, and served in English to every reader after it.
 */
describe('a zh-CN read of a field a code dependent adds, echoed back, is stored as its source', () => {
    const MARKET = {
        name: 'cb_market',
        type: 'select',
        label: 'Market',
        options: [
            { value: 'domestic', label: 'Domestic' },
            { value: 'export', label: 'Export' },
        ],
    };
    const bundle = {
        'zh-CN': {
            objects: {
                crm_account: {
                    fields: {
                        name: { label: '名称' },
                        cb_market: { label: '市场', options: { domestic: '内销', export: '出口' } },
                    },
                },
            },
        },
    };

    /** The code layers: a base package's owner and a dependent's `objectExtensions` field. */
    function codeLayers(): SchemaRegistry {
        const reg = new SchemaRegistry({ multiTenant: false });
        reg.logLevel = 'silent';
        reg.installPackage({ id: 'com.example.crm', name: 'crm', version: '1.0.0' } as any, 'code');
        reg.registerObject(
            { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: { name: 'name', type: 'text', label: 'Name' } } } as any,
            'com.example.crm',
        );
        reg.installPackage({ id: 'com.example.carbon', name: 'carbon', version: '1.0.0' } as any, 'code');
        reg.registerObject({ name: 'crm_account', fields: { cb_market: MARKET } } as any, 'com.example.carbon', undefined, 'extend', 200);
        return reg;
    }

    const storedOf = (host: ReturnType<typeof makeHost>) =>
        JSON.parse(Array.from(host.rows.values()).find((r) => r.name === 'crm_account' && r.state === 'active')!.metadata);

    for (const withStoredRow of [true, false]) {
        it(`stores 'Market' and its option labels, ${withStoredRow ? 'over a stored row' : 'with no stored row'}`, async () => {
            const layers = codeLayers();
            const packagedBase = () => layers.getPackagedObjectBase('crm_account');
            const served: any = { ...structuredClone(layers.getObject('crm_account') as any), sharingModel: 'private' };
            for (const k of Object.keys(served)) if (k.startsWith('_')) delete served[k];
            const echo: any = translateMetadataDocument('object', structuredClone(served), bundle as any, { locale: 'zh-CN', packagedBase: packagedBase() });
            // The precondition: the read serves the dependent's field translated.
            expect(echo.fields.cb_market.label).toBe('市场');
            expect(echo.fields.cb_market.options.map((o: any) => o.label)).toEqual(['内销', '出口']);

            const host = makeHost(false);
            if (withStoredRow) {
                await host.engine.insert('sys_metadata', {
                    type: 'object', name: 'crm_account', organization_id: null, package_id: null, state: 'active',
                    metadata: JSON.stringify({ name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: served.fields.name, cb_market: MARKET } }),
                });
            }
            const protocol: any = new ObjectStackProtocolImplementation(host.engine, () => new Map<string, any>([
                ['i18n', { getLocales: () => Object.keys(bundle), getTranslations: (locale: string) => (bundle as any)[locale] }],
            ]));
            protocol.getPackagedObjectBase = (name: string) => (name === 'crm_account' ? packagedBase() : undefined);
            const saved: any = await protocol.saveMetaItem({ type: 'object', name: 'crm_account', item: echo, mode: 'publish', ...(withStoredRow ? {} : { packageId: PKG }) } as any);

            const stored = storedOf(host);
            expect(stored.fields.cb_market.label).toBe('Market');
            expect(stored.fields.cb_market.options.map((o: any) => o.label)).toEqual(['Domestic', 'Export']);
            expect(stored.fields.name.label).toBe('Name');
            expect((saved.advisories ?? []).map((a: any) => a.path)).toEqual(expect.arrayContaining([
                'objects.crm_account.fields.cb_market.label',
                'objects.crm_account.fields.cb_market.options[domestic].label',
            ]));
        });
    }
});

/**
 * [#33952 door · a dependent's `fieldPatches` text] The `/meta` read serves a
 * slot a CODE package's `fieldPatches` wrote in that package's own
 * translation (`patchBundles`), so the save door's inverse must translate its
 * source with the same option. A zh-CN read of the patched label, echoed back
 * by Studio's PUT of the whole body, is stored as the patch text — over a
 * stored overlay row that carries the patch text, and with no stored row —
 * and an `en` read after it serves the patch text again, never the zh-CN
 * translation. Were the door to translate without the option, `税号` would be
 * stored as the tenant's own label and served in every locale.
 */
describe('[#33952] a zh-CN read of a patched field label, echoed back, is stored as the patch text', () => {
    const OWNER = 'com.example.crm';
    const DEPENDENT = 'com.example.blackcat';
    /** The deployment catalog: the owner's translation of its own text, under the key the patch text shares. */
    const bundle = { 'zh-CN': { objects: { crm_account: { fields: { name: { label: '名称' }, registration_number: { label: '注册号' } } } } } };
    /** What the dependent ships for the text its patch writes. */
    const dependentTranslations = [{ 'zh-CN': { objects: { crm_account: { fields: { registration_number: { label: '税号' } } } } } }];

    /**
     * The code layers: the owner, and the dependent's patch. Kept out of the
     * registry the protocol writes into (a code package's object is sealed
     * there); the protocol reaches them through the three accessors the read
     * and the door both ask, seeded here as the sibling suite above seeds
     * `getPackagedObjectBase`.
     */
    function hostWithCodeLayers() {
        const layers = new SchemaRegistry({ multiTenant: false });
        layers.logLevel = 'silent';
        layers.installPackage({ id: OWNER, name: 'crm', version: '1.0.0' } as any, 'code');
        layers.registerObject({
            name: 'crm_account', label: 'Account', sharingModel: 'private',
            fields: {
                name: { name: 'name', type: 'text', label: 'Name' },
                registration_number: { name: 'registration_number', type: 'text', label: 'Registration No.' },
            },
        } as any, OWNER);
        layers.installPackage({ id: DEPENDENT, name: 'blackcat', version: '1.0.0' } as any, 'code');
        layers.registerObject({ name: 'crm_account', fieldPatches: { registration_number: { label: 'Tax ID' } } } as any, DEPENDENT, undefined, 'extend', 200);
        const host = makeHost(false);
        const protocol: any = new ObjectStackProtocolImplementation(host.engine, () => new Map<string, any>([
            ['i18n', { getLocales: () => Object.keys(bundle), getTranslations: (locale: string) => (bundle as any)[locale] }],
        ]));
        protocol.getPackagedObjectBase = (name: string) => (name === 'crm_account' ? layers.getPackagedObjectBase(name) : undefined);
        protocol.getPackagedFieldPatchBases = (name: string) => layers.getPackagedFieldPatchBases(name);
        protocol.getPackageTranslationBundle = async (id: string) => (id === DEPENDENT ? dependentTranslations[0] : undefined);
        return { host, protocol, layers };
    }

    /** The read's own options, as the REST exits build them (`translateMetaDocument`). */
    async function readOptions(protocol: any, locale: string) {
        const patchBundles: any[] = [];
        for (const entry of protocol.getPackagedFieldPatchBases('crm_account')) {
            const own = await protocol.getPackageTranslationBundle(entry.packageId);
            if (own) patchBundles.push({ patchedBase: entry.base, bundle: own });
        }
        return { locale, packagedBase: protocol.getPackagedObjectBase('crm_account'), ...(patchBundles.length ? { patchBundles } : {}) };
    }

    const storedOf = (host: ReturnType<typeof makeHost>) =>
        JSON.parse(Array.from(host.rows.values()).find((r) => r.name === 'crm_account' && r.state === 'active')!.metadata);

    for (const withStoredRow of [true, false]) {
        it(`stores 'Tax ID', ${withStoredRow ? 'over a stored row that carries the patch text' : 'with no stored row'}, and an en read serves it`, async () => {
            const { host, protocol, layers } = hostWithCodeLayers();
            const folded: any = structuredClone(layers.getObject('crm_account') as any);
            for (const k of Object.keys(folded)) if (k.startsWith('_')) delete folded[k];
            expect(folded.fields.registration_number.label).toBe('Tax ID');
            const served: any = withStoredRow
                ? { name: 'crm_account', label: 'Account', sharingModel: 'private', fields: { name: folded.fields.name, registration_number: folded.fields.registration_number } }
                : folded;
            if (withStoredRow) {
                await host.engine.insert('sys_metadata', {
                    type: 'object', name: 'crm_account', organization_id: null, package_id: null, state: 'active', metadata: JSON.stringify(served),
                });
            }
            const echo: any = translateMetadataDocument('object', structuredClone(served), bundle as any, await readOptions(protocol, 'zh-CN'));
            // The precondition: the read serves the patched label in the dependent's zh-CN.
            expect(echo.fields.registration_number.label).toBe('税号');

            await protocol.saveMetaItem({ type: 'object', name: 'crm_account', item: echo, mode: 'publish', ...(withStoredRow ? {} : { packageId: PKG }) } as any);

            const stored = storedOf(host);
            expect(stored.fields.registration_number.label).toBe('Tax ID');
            const en: any = translateMetadataDocument('object', structuredClone(stored), bundle as any, await readOptions(protocol, 'en'));
            expect(en.fields.registration_number.label).toBe('Tax ID');
        });
    }

    // [#34836 S1] A tenant row that typed the patching package's translation
    // over the patched slot owns that text: the read serves `税号` in every
    // locale, so a whole-body save in another locale carries it back and must
    // store it as it came, the unrelated edit beside it included.
    it("keeps a stored '税号' typed over the patched slot through an en whole-body save with an unrelated edit", async () => {
        const { host, protocol, layers } = hostWithCodeLayers();
        const folded: any = structuredClone(layers.getObject('crm_account') as any);
        const row: any = {
            name: 'crm_account', label: 'Account', sharingModel: 'private',
            fields: { name: folded.fields.name, registration_number: { ...folded.fields.registration_number, label: '税号' } },
        };
        await host.engine.insert('sys_metadata', {
            type: 'object', name: 'crm_account', organization_id: null, package_id: null, state: 'active', metadata: JSON.stringify(row),
        });
        const echo: any = translateMetadataDocument('object', structuredClone(row), bundle as any, await readOptions(protocol, 'en'));
        // The precondition: the en read serves the tenant's text as written.
        expect(echo.fields.registration_number.label).toBe('税号');
        echo.fields.name.label = 'Account Name';

        await protocol.saveMetaItem({ type: 'object', name: 'crm_account', item: echo, mode: 'publish' } as any);

        const stored = storedOf(host);
        expect(stored.fields.registration_number.label).toBe('税号');
        expect(stored.fields.name.label).toBe('Account Name');
    });
});

/**
 * [#35707] The object save reads the registered i18n service's whole catalog
 * to tell a translated echo from typed text. A service whose `getLocales` or
 * `getTranslations` throws leaves it unable to tell, so the save is refused
 * 503 `SERVICE_UNAVAILABLE` (a declared refusal with one fixed sentence; the
 * service's error rides as `cause`) and nothing is stored — never a body whose
 * translated labels became the authored ones. The stored-row migration reads
 * the same catalog and is refused the same way. The controls run over a
 * service that reads.
 */
const TRANSLATIONS_UNREADABLE =
    'The translations could not be read, so a label a translated read served back cannot be told from one '
    + 'written by hand; nothing was saved or migrated. Retry once the translations can be read.';

describe('[#35707] an object save or migration over translations that cannot be read is refused, and stores nothing', () => {
    const body = () => ({
        name: 'crm_note', label: 'Note', sharingModel: 'private',
        fields: { title: { name: 'title', type: 'text', label: 'Title' } },
    });
    const i18nOf = (failing?: 'getLocales' | 'getTranslations') => ({
        getLocales: () => {
            if (failing === 'getLocales') throw new Error('bundle offline');
            return ['en', 'zh-CN'];
        },
        getTranslations: (locale: string) => {
            if (failing === 'getTranslations') throw new Error('bundle offline');
            return locale === 'zh-CN' ? { objects: { crm_note: { label: '笔记' } } } : {};
        },
    });
    const saveOver = async (i18n: unknown) => {
        const host = makeHost(false);
        const protocol: any = new ObjectStackProtocolImplementation(host.engine, () => new Map<string, any>([['i18n', i18n]]));
        const outcome = await protocol.saveMetaItem({ type: 'object', name: 'crm_note', item: body(), mode: 'publish', packageId: PKG } as any)
            .then(() => null, (e: unknown) => e);
        return { outcome, stored: Array.from(host.rows.values()).some((r) => r.name === 'crm_note') };
    };

    it('control: the translations reading, the save stores the body', async () => {
        expect(await saveOver(i18nOf())).toEqual({ outcome: null, stored: true });
    });

    for (const failing of ['getLocales', 'getTranslations'] as const) {
        it(`${failing} throwing: a declared 503 SERVICE_UNAVAILABLE refusal with the fixed sentence, and no row`, async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                const { outcome, stored } = await saveOver(i18nOf(failing));
                expect(outcome).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, refusal: true });
                expect((outcome as Error).message).toBe(TRANSLATIONS_UNREADABLE);
                expect(((outcome as Error).cause as Error).message).toBe('bundle offline');
                expect(stored).toBe(false);
            } finally {
                warn.mockRestore();
            }
        });
    }

    /**
     * The catalog's other reader: the stored-row migration reads it for every
     * stored object row, on the preview pass and the apply pass alike. Without
     * it an echoed row would be counted `canonical`, so both passes are
     * refused the same way and the stored row is untouched.
     */
    const migrateOver = async (i18n: unknown, apply: boolean) => {
        const host = makeHost(false);
        const protocol: any = new ObjectStackProtocolImplementation(host.engine, () => new Map<string, any>([['i18n', i18n]]));
        await host.engine.insert('sys_metadata', {
            type: 'object', name: 'crm_note', organization_id: null, package_id: null, state: 'active',
            metadata: JSON.stringify(body()),
        });
        const before = JSON.stringify(Array.from(host.rows.values()));
        const outcome = await protocol.migrateStoredMetadata({ types: ['object'], ...(apply ? { apply: true } : {}) })
            .then((r: any) => r, (e: unknown) => e);
        return { outcome, unchanged: JSON.stringify(Array.from(host.rows.values())) === before };
    };

    it('control: the translations reading, the migration preview and apply answer, and the row is untouched', async () => {
        for (const apply of [false, true]) {
            const { outcome, unchanged } = await migrateOver(i18nOf(), apply);
            expect(outcome).not.toBeInstanceOf(Error);
            expect(Array.isArray(outcome.rows)).toBe(true);
            expect(unchanged).toBe(true);
        }
    });

    for (const apply of [false, true]) {
        it(`a throwing read refuses the migration ${apply ? 'apply' : 'preview'} pass the same way, and the row is untouched`, async () => {
            const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
            try {
                const { outcome, unchanged } = await migrateOver(i18nOf('getTranslations'), apply);
                expect(outcome).toMatchObject({ code: 'SERVICE_UNAVAILABLE', status: 503, refusal: true });
                expect((outcome as Error).message).toBe(TRANSLATIONS_UNREADABLE);
                expect(unchanged).toBe(true);
            } finally {
                warn.mockRestore();
            }
        });
    }
});
