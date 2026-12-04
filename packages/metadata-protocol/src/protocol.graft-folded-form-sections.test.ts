// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * #7134 — `saveMeta` persists the `groups` → `sections` fold the spec performed.
 *
 * `FormViewSchema` folds the legacy `groups` alias onto canonical `sections` at
 * the producer (#6926, PR #7128), so every consumer of a PARSED form sees one
 * key. `saveMetaItem` parses through that very schema and then discards
 * `parsed.data` on purpose — the authored body is persisted verbatim so the
 * Studio-only round-trip keys (`isPinned`, `isDefault`, `sortOrder`) survive. A
 * Studio-saved form therefore kept reaching `sections`-reading consumers spelled
 * `groups`, and the three `/forms/:slug` routes in `packages/rest` degrade on
 * exactly that. While saves keep minting the authored spelling the alias can
 * never be retired — the same argument `graftNormalizedOperators` was written
 * for, one key-shape over.
 *
 * `graftFoldedFormSections` grafts that ONE normalization back on. The tests
 * below pin both halves: the key move DOES reach the stored row, at every depth
 * a form can live, and everything else does NOT change.
 *
 * ## Two levels, deliberately
 *
 * The first two blocks drive the REAL `saveMetaItem` against a stub engine and
 * read the persisted `sys_metadata` row, because the storage row is what the
 * REST routes read and therefore what this card is about — a helper-only pin
 * would stay green if the call site were dropped. The last block exercises the
 * helper directly for the structural cases a save cannot reach (a `groups` key
 * the schema KEEPS, a mismatched parsed tree), mirroring
 * `protocol.graft-normalized-operators.test.ts`.
 *
 * ## Since #20051's stage (iv): a `view` stores its parsed body
 *
 * A `view` no longer runs this graft on a verbatim body. `saveMetaItem` stores
 * the parsed value of every key the body carried (`projectStorableViewBody`),
 * which subsumes the fold, the operator graft beside it, and every other key
 * move; the graft keeps serving the other types. The save-path blocks above
 * therefore now pin the projection's behaviour on the same fixtures, and the
 * pins that asserted the verbatim save were re-judged where they stand. The
 * stage's own pins are the last three blocks, riding this file's pinned engine
 * double for the reason the #20051 door-half block below gives.
 *
 * ## Protocol 19 (ADR-0159): the fold lives on `form` items
 *
 * A form is a `form` item and a `view` holds lists only, so the form fixtures
 * below are `form` items saved through the `form` door. That door is one of
 * "the other types": it stores the body as authored with this graft applied,
 * so the fold reaches the row and nothing else moves (no default, no
 * normalised predicate). The three shapes a `view` held a form in (the
 * flattened `viewKind: 'form'` overlay, the ViewItem record, the container's
 * `form` / `formViews`) are refused by the `view` door with the `forms:`
 * prescription and no row; each case that authored one pins that refusal.
 */
import { describe, expect, it, vi } from 'vitest';
// `./protocol.js` reaches `import('@objectstack/lint')` (the diagnostics and
// build probes); pay its first load at collection, never inside a clocked case.
import '@objectstack/lint';
import { FormSchema, ViewMetadataSchema, VIEW_CONSOLE_ROUND_TRIP_KEYS } from '@objectstack/spec/ui';
import { getMetadataTypeSchema, registerMetadataTypeSchema } from '@objectstack/spec/kernel';
import { z } from 'zod';
import {
    assertEngineDeleteDispatch,
    assertEngineUpdateDispatch, assertEngineFindOnePredicate,
} from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation, graftFoldedFormSections } from './protocol.js';

interface Row {
    id: string;
    type: string;
    name: string;
    organization_id: string | null;
    state: string;
    metadata: string;
}

const keyOf = (w: Record<string, unknown>) =>
    `${w.type}|${w.name}|${w.organization_id ?? '__env__'}|${w.state ?? 'active'}`;

/** [#38174] An installed writable package a create names, and the objects its views bind. */
const TEST_PKG = 'test_pkg';
const OBJECTS_IN_TEST_PKG = [{ name: 'crm_lead', _packageId: TEST_PKG }, { name: 'lead', _packageId: TEST_PKG }];

/**
 * The engine surface the repository write path touches — the same stub shape
 * `protocol.save-flow-canonicalization.test.ts` uses, for the same reason: a fix
 * INSIDE `saveMetaItem` cannot be tested through a harness that mocks it.
 */
function makeProtocol() {
    // ⚠️ Keyed BY TABLE, and that is a correctness property of this harness
    // rather than tidiness. One flat row map answers a read of `sys_metadata`
    // with rows the protocol wrote to `sys_metadata_history` and
    // `sys_metadata_commit`: a DRAFT save appends a history row carrying no
    // `state`, the declared `defaultValue: 'active'` modelled below fills it
    // in, and the draft comes back as an ACTIVE metadata row. Measured in
    // #16223, where one assertion's polarity was the only thing that caught it.
    const tables = new Map<string, Map<string, Row>>();
    const tableOf = (table: string): Map<string, Row> => {
        const existing = tables.get(table);
        if (existing) return existing;
        const created = new Map<string, Row>();
        tables.set(table, created);
        return created;
    };
    /** The store table these tests assert on; the journals get their own. */
    const rows = tableOf('sys_metadata');
    let nextId = 0;
    const findRow = (table: string, w: Record<string, unknown>): { key: string; row: Row } | null => {
        if (w.id !== undefined) {
            for (const [k, r] of tableOf(table)) if (r.id === w.id) return { key: k, row: r };
            return null;
        }
        for (const [k, r] of tableOf(table)) {
            if (w.type !== undefined && r.type !== w.type) continue;
            if (w.name !== undefined && r.name !== w.name) continue;
            if (w.organization_id !== undefined && r.organization_id !== w.organization_id) continue;
            if (w.state !== undefined && r.state !== w.state) continue;
            return { key: k, row: r };
        }
        return null;
    };
    const engine: any = {
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return findRow(table, opts.where)?.row ?? null;
        },
        async find(table: string, opts: { where: Record<string, unknown> }) {
            return Array.from(tableOf(table).values()).filter((r) => {
                if (opts.where.type && r.type !== opts.where.type) return false;
                if (opts.where.organization_id !== undefined
                    && r.organization_id !== opts.where.organization_id) return false;
                if (opts.where.state && r.state !== opts.where.state) return false;
                return true;
            });
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const row = { id: `r_${nextId}`, ...(data as any) } as Row;
            tableOf(table).set(keyOf(data), row);
            return { id: row.id };
        },
        async update(table: string, data: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(data, opts);
            const found = findRow(table, opts.where);
            if (!found) return { id: null };
            tableOf(table).set(found.key, { ...found.row, ...(data as any) });
            return { id: found.row.id };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const found = findRow(table, opts.where);
            if (!found) return { deleted: 0 };
            tableOf(table).delete(found.key);
            return { deleted: 1 };
        },
        registry: {
            registerItem: () => {},
            registerObject: () => {},
            // [#38174] A create names an installed writable package (ADR-0070
            // D1), and a packaged view's `object` is judged inside its closure:
            // the bound objects are the package's own (no field map, so no
            // field reference is judged against them, as before).
            listItems: (type: string) => (type === 'object' ? OBJECTS_IN_TEST_PKG : []),
            getPackage: (id: string) => (id === TEST_PKG ? { manifest: { id } } : undefined),
        },
    };
    return { protocol: new ObjectStackProtocolImplementation(engine, () => new Map()), rows };
}

/** Save a view through the real write path and return the body the ROW holds. */
async function storedViewBody(name: string, item: unknown): Promise<any> {
    const { protocol, rows } = makeProtocol();
    const result: any = await (protocol as any).saveMetaItem({ type: 'view', packageId: TEST_PKG, name, item });
    expect(result.success, JSON.stringify(result)).toBe(true);
    const row = Array.from(rows.values()).find((r) => r.type === 'view');
    expect(row, 'the save persisted no view row at all').toBeDefined();
    return JSON.parse(row!.metadata);
}

/** Save a `form` item through the real write path and return the body the ROW holds. */
async function storedFormBody(name: string, item: unknown): Promise<any> {
    const { protocol, rows } = makeProtocol();
    const result: any = await (protocol as any).saveMetaItem({ type: 'form', packageId: TEST_PKG, name, item });
    expect(result.success, JSON.stringify(result)).toBe(true);
    const row = Array.from(rows.values()).find((r) => r.type === 'form');
    expect(row, 'the save persisted no form row at all').toBeDefined();
    return JSON.parse(row!.metadata);
}

/**
 * [ADR-0159 D7] Save a body that holds a form in a `view` through the `view`
 * door: the 422 envelope, NO row written, and the issues, each of which is
 * the tombstone's refusal carrying the `forms:` prescription at `path`.
 */
async function refusedFormInView(
    item: Record<string, unknown>,
    paths: readonly string[],
): Promise<Array<{ path: string; code?: string; message: string }>> {
    const { protocol, rows } = makeProtocol();
    let err: any;
    try {
        await (protocol as any).saveMetaItem({ type: 'view', packageId: TEST_PKG, name: item.name as string, item });
    } catch (e) { err = e; }
    expect(err?.code).toBe('INVALID_METADATA');
    expect(err?.status).toBe(422);
    expect(rows.size, 'a refused save writes no row of any type').toBe(0);
    const issues = err.issues as Array<{ path: string; code?: string; message: string }>;
    for (const path of paths) {
        const hit = issues.find((i) => i.path === path);
        expect(hit, `no issue at \`${path}\` in ${JSON.stringify(issues)}`).toBeDefined();
        expect(hit!.message).toContain('was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)');
        expect(hit!.message).toContain('`forms:`');
    }
    return issues;
}

/**
 * [#26711] Save an item the door refuses: the 422 envelope, NO row written, and
 * the `unrecognized_keys` issue the claimed member raised for the undeclared keys.
 */
async function refusedUndeclared(item: Record<string, unknown>, type: 'view' | 'form' = 'view'): Promise<{ message: string }> {
    const { protocol, rows } = makeProtocol();
    let err: any;
    try {
        await (protocol as any).saveMetaItem({ type, packageId: TEST_PKG, name: item.name as string, item });
    } catch (e) { err = e; }
    expect(err?.code).toBe('INVALID_METADATA');
    expect(err?.status).toBe(422);
    expect(Array.from(rows.values()).filter((r) => r.type === type)).toHaveLength(0);
    const issue = (err.issues as Array<{ code?: string; message: string }>)
        .find((i) => i.code === 'unrecognized_keys');
    expect(issue, JSON.stringify(err.issues)).toBeDefined();
    return { message: issue!.message };
}

/** The one section every fixture below declares, in the authored spelling. */
const SECTION = { label: 'About you', fields: ['name', 'email'] };
const SHARING = { allowAnonymous: true, publicLink: '/forms/contact-us' };
const DATA = { provider: 'object', object: 'lead' };

/** A `form` item — the shape a Studio form save sends from protocol 19 (ADR-0159). */
const formItem = (extra: Record<string, unknown> = {}) => ({
    name: 'lead.contact_us',
    object: 'lead',
    label: 'Contact us',
    type: 'simple',
    sharing: SHARING,
    ...extra,
});

/** The flattened `viewKind: 'form'` overlay a Studio form save sent before 19; the `view` door refuses it. */
const flatForm = (extra: Record<string, unknown> = {}) => ({
    name: 'contact_us',
    object: 'lead',
    viewKind: 'form',
    label: 'Contact us',
    type: 'simple',
    sharing: SHARING,
    ...extra,
});

/** The ViewItem record that held a form before 19. */
const formRecord = (extra: Record<string, unknown> = {}) => ({
    name: 'lead.contact_us',
    object: 'lead',
    viewKind: 'form',
    label: 'Contact us',
    config: { type: 'simple', data: DATA, sharing: SHARING, groups: [SECTION] },
    ...extra,
});

describe('#7134 the save path persists the folded `sections`, at every depth a form lives', () => {
    it('form item: an authored `groups` reaches the row as `sections`', async () => {
        const body = await storedFormBody('lead.contact_us', formItem({ groups: [SECTION] }));
        expect(body.sections).toEqual([SECTION]);
        expect(body, 'the authored alias must not survive into the row').not.toHaveProperty('groups');
    });

    it('the flattened `viewKind: \'form\'` overlay is refused at the view door with the `forms:` prescription; nothing is stored', async () => {
        await refusedFormInView(flatForm({ groups: [SECTION] }), ['viewKind']);
    });

    it('ViewItem `config.groups`: the form record is refused at the view door; the same body as a form item reaches the row as `sections`', async () => {
        const record = formRecord();
        await refusedFormInView(record, ['viewKind']);
        // The prescription followed: the `config` body at the top level, bound with `object`.
        const { data: _data, ...config } = record.config;
        const body = await storedFormBody(record.name, { name: record.name, object: record.object, label: record.label, ...config });
        expect(body.sections).toEqual([SECTION]);
        expect(body).not.toHaveProperty('groups');
    });

    it('container `form.groups` and `formViews.*.groups` are refused at the view door, each slot by name; each as a form item reaches the row as `sections`', async () => {
        // One save covering both container slots: each is refused at its own key.
        const slot = { type: 'simple', sharing: SHARING, groups: [SECTION] };
        await refusedFormInView({
            name: 'lead_views',
            form: { ...slot, data: DATA },
            formViews: { intake: { ...slot, data: DATA } },
        }, ['form', 'formViews']);
        // The names the prescriptions give: `OBJECT.form` and `OBJECT.KEY`.
        for (const name of ['lead.form', 'lead.intake']) {
            const body = await storedFormBody(name, { name, object: 'lead', ...slot });
            expect(body.sections).toEqual([SECTION]);
            expect(body).not.toHaveProperty('groups');
        }
    });

    it('the row carries the AUTHORED array, not `parsed.data`\'s defaulted one', async () => {
        // `parsed.data` stamps `collapsible` and `collapsed` onto the section.
        // Persisting those is the wholesale swap this whole design avoids —
        // the graft moves the key, nothing else.
        const authored = formItem({ groups: [SECTION] });
        expect(Object.keys((FormSchema as any).parse(authored).sections[0]).sort())
            .toEqual(['collapsed', 'collapsible', 'fields', 'label']);
        const body = await storedFormBody(authored.name, authored);
        expect(Object.keys(body.sections[0]).sort()).toEqual(['fields', 'label']);
    });

    it('`sections` wins when the author wrote both — `groups` is dropped, empty array included', async () => {
        // The producer's own precedence rule (`spec.sections ?? spec.groups`).
        const body = await storedFormBody('lead.contact_us', formItem({ sections: [], groups: [SECTION] }));
        expect(body.sections).toEqual([]);
        expect(body).not.toHaveProperty('groups');
    });

    it('[#26711] the fold and the form\'s declared keys coexist on one save; its undeclared ones are refused by name', async () => {
        // Re-judged three times. At stage (iv) of #20051, which stores a view's
        // parsed body, the undeclared keys were dropped from the row on a `200`.
        // Since #26711 the form member is closed, so they are refused. From
        // protocol 19 the form is a `form` item: the fold is stored beside the
        // keys the item declares (`title` here). `isPinned` and `sortOrder` are
        // the list switcher's row state, and `isDefault` is not carried over
        // from the view item (ADR-0159 D1: a record form is the object's
        // `fieldGroups`): the item declares none of the three.
        const body = await storedFormBody('lead.contact_us', formItem({ groups: [SECTION], title: 'Contact us' }));
        expect(body.sections).toEqual([SECTION]);
        expect(body).not.toHaveProperty('groups');
        expect(body.title).toBe('Contact us');
        const refusal = await refusedUndeclared(
            formItem({ groups: [SECTION], isPinned: true, sortOrder: 3 }), 'form',
        );
        expect(refusal.message).toMatch(/^Unrecognized key\(s\) on this form: `isPinned`, `sortOrder`\./);
        const notCarried = await refusedUndeclared(formItem({ groups: [SECTION], isDefault: false }), 'form');
        expect(notCarried.message).toMatch(/^Unrecognized key\(s\) on this form: `isDefault`\./);
    });
});

describe('#7134 what the save path must NOT change', () => {
    it('GUARD: the console\'s round-trip keys survive the save on the member that declares them', async () => {
        // GUARD, green in BOTH directions: stored verbatim before #20051's stage
        // (iv), stored because declared after it. Re-judged from a FORM overlay
        // to the flat LIST overlay, the row these keys are written on
        // (`VIEW_CONSOLE_ROUND_TRIP_KEYS`): every key that record maps to
        // `listOverlay`, with a value the console writes.
        const authored = {
            name: 'crm_lead.all',
            object: 'crm_lead',
            viewKind: 'list',
            sort: [{ field: 'name', order: 'asc' }],
            isPinned: true,
            isDefault: false,
            sortOrder: 3,
            visibility: 'team',
            // [objectstack#36403] `columnState` is retired from the record, so
            // this GUARD no longer carries it; the retirement pins it refused.
            _isOverride: true,
        };
        expect(Object.keys(VIEW_CONSOLE_ROUND_TRIP_KEYS).filter(
            (k) => (VIEW_CONSOLE_ROUND_TRIP_KEYS as Record<string, readonly string[]>)[k].includes('listOverlay'),
        ).every((k) => k in authored)).toBe(true);
        expect(await storedViewBody(authored.name, authored)).toEqual(authored);
    });

    it('[#20051] a form authored with canonical `sections` is stored as authored — no section default, no `sharing.enabled`', async () => {
        // Re-judged at stage (iv): was "stored byte-identical", with an
        // `isPinned` the form member does not declare riding along, which the
        // row then dropped. The parse adds `collapsible` / `collapsed` to the
        // section and `enabled: false` to `sharing`; ruling B stores none of
        // them (ADR-0087's `storable` rule). A section's `columns` has no
        // default: undeclared, the parse adds no key (the renderer picks the
        // density by available width). [#26711] The undeclared `isPinned` is
        // now refused by name (the test above), so the fixture no longer
        // carries it and the row is the body as authored. From protocol 19 the
        // form is a `form` item, stored as authored by the `form` door.
        const authored = formItem({ sections: [SECTION] });
        const parsed = (FormSchema as any).parse(authored);
        expect(parsed.sections[0]).toMatchObject({ collapsible: false, collapsed: false });
        expect('columns' in parsed.sections[0]).toBe(false);
        expect(parsed.sharing.enabled).toBe(false);
        expect(await storedFormBody(authored.name, authored)).toEqual(authored);
    });

    it('GUARD: a LIST overlay is untouched — this walk is form-shaped only', async () => {
        const authored = {
            name: 'open_leads',
            object: 'lead',
            viewKind: 'list',
            label: 'Open',
            type: 'grid',
            columns: ['name'],
            filter: [{ field: 'status', operator: 'equals', value: 'open' }],
            sortOrder: 2,
        };
        expect(await storedViewBody('open_leads', authored)).toEqual(authored);
    });

    it('GUARD: the operator graft still fires on the same save — the two walks compose', async () => {
        // GUARD, not evidence: green in BOTH directions. `graftFoldedFormSections`
        // runs first and hands its result to `graftNormalizedOperators`; a list
        // overlay reaches the second walk identically either way. Pinned so a
        // future edit cannot drop one normalization by rewiring the other.
        const body = await storedViewBody('open_leads', {
            name: 'open_leads',
            object: 'lead',
            viewKind: 'list',
            label: 'Open',
            type: 'grid',
            columns: ['name'],
            filter: [{ field: 'status', operator: 'notEquals', value: 'done' }],
        });
        expect(body.filter[0].operator).toBe('not_equals');
    });
});

describe('graftFoldedFormSections — structural safety, no save involved', () => {
    // The cases a save cannot reach: a `groups` key the schema KEEPS, and a
    // parsed tree whose shape does not line up.

    it('leaves a `groups` key the parse kept entirely alone', () => {
        // A different `groups` vocabulary (app nav groups, a passthrough
        // record). The fold's post-condition is not met, so nothing moves.
        const authored = { groups: [{ id: 'a' }], sections: undefined };
        expect(graftFoldedFormSections(authored, { groups: [{ id: 'a' }] })).toBe(authored);
    });

    it('does not invent `sections` when the parse produced none', () => {
        // `groups` stripped by a `.strip()` schema that has no `sections` at
        // all — dropping it here would be guessing, so the authored key stays.
        const authored = { groups: [{ id: 'a' }] };
        expect(graftFoldedFormSections(authored, { name: 'x' })).toBe(authored);
    });

    it('ignores a parsed tree whose shape does not match', () => {
        const authored = { form: { groups: [{ label: 'G' }] } };
        expect(graftFoldedFormSections(authored, { form: 'not-an-object' })).toBe(authored);
        expect(graftFoldedFormSections(authored, undefined)).toBe(authored);
        expect(graftFoldedFormSections(authored, null)).toBe(authored);
    });

    it('passes primitives and empty structures through unchanged', () => {
        expect(graftFoldedFormSections('x', 'y')).toBe('x');
        expect(graftFoldedFormSections(7, 8)).toBe(7);
        expect(graftFoldedFormSections(null, { a: 1 })).toBe(null);
        const empty = {};
        expect(graftFoldedFormSections(empty, { a: 1 })).toBe(empty);
    });

    it('walks through arrays in lockstep', () => {
        const out = graftFoldedFormSections(
            { items: [{ groups: [{ label: 'G' }] }] },
            { items: [{ sections: [{ label: 'G' }] }] },
        ) as { items: Array<Record<string, unknown>> };
        expect(out.items[0].sections).toEqual([{ label: 'G' }]);
        expect(out.items[0]).not.toHaveProperty('groups');
    });

    it('the fold it replays is the schema\'s own, not a second opinion', () => {
        // Ties the helper to the producer: whatever `FormSchema` decides about
        // `groups`, the grafted body agrees with — key for key.
        const authored = formItem({ groups: [SECTION] });
        const parsed = (FormSchema as any).safeParse(authored);
        expect(parsed.success).toBe(true);
        const grafted = graftFoldedFormSections(authored, parsed.data) as Record<string, unknown>;
        expect('groups' in grafted).toBe('groups' in parsed.data);
        expect('sections' in grafted).toBe('sections' in parsed.data);
        expect('sections' in grafted).toBe(true);
    });
});

/**
 * [#25923] The view write door refuses a flat list overlay's `options` bag by
 * name — driven through the REAL `saveMetaItem`, riding this file's pinned
 * engine double rather than minting a second one. The read half (a STORED bag
 * served folded) is pinned in `protocol.stored-conversions.test.ts`.
 *
 * From #20051 until #25923 the door judged the bag key by key and stored a
 * legal one byte-for-byte (`options.map`, the path objectui pinned). The bag
 * is retired now: the save is refused with the tombstone's prescription, and
 * a row written before is replayed through `list-view-options-bag-folded` on
 * every stored-row read.
 *
 * Refusals assert the envelope (`code` + `status`) and that NO row was written.
 */
describe('[#25923] the save door refuses a flat list overlay\'s `options` bag', () => {
    const TIMELINE = { startDateField: 'created_at', titleField: 'name' };
    const MAP = { locationField: 'location', titleField: 'legacy_title' };
    const flatList = (extra: Record<string, unknown>) => ({
        name: 'crm_lead.timeline',
        object: 'crm_lead',
        viewKind: 'list',
        label: 'Timeline',
        type: 'timeline',
        columns: ['name'],
        ...extra,
    });

    async function refusal(item: unknown): Promise<{ err: any; rowsWritten: number }> {
        const { protocol, rows } = makeProtocol();
        let err: any;
        try {
            await (protocol as any).saveMetaItem({ type: 'view', packageId: TEST_PKG, name: 'crm_lead.timeline', item });
        } catch (e) { err = e; }
        return { err, rowsWritten: Array.from(rows.values()).filter((r) => r.type === 'view').length };
    }

    it.each([
        ['a legal `options.timeline` block', { options: { timeline: TIMELINE } }],
        ['the legacy `options.map` bag objectui pinned', { type: 'map', options: { map: MAP } }],
        ['a bag beside the same top-level block', { timeline: TIMELINE, options: { timeline: { titleField: 'subject' } } }],
    ])('%s: 422 at `options` with the move-to-the-top-level prescription, and nothing is stored', async (_label, extra) => {
        const { err, rowsWritten } = await refusal(flatList(extra));
        expect(err?.code).toBe('INVALID_METADATA');
        expect(err?.status).toBe(422);
        expect(rowsWritten).toBe(0);
        const hit = (err.issues as Array<{ path: string; message: string }>).find((i) => i.path === 'options');
        expect(hit, JSON.stringify(err.issues)).toBeDefined();
        expect(hit!.message).toMatch(/^A list view's `options` bag was removed in @objectstack\/spec 18\.3\.0/);
        expect(hit!.message).toContain('Move each `options.KIND` block to `KIND`');
    });

    it('CONTROL: the same block written top-level saves, and the row carries it', async () => {
        const body = await storedViewBody('crm_lead.timeline', flatList({ timeline: TIMELINE }));
        expect(body.timeline).toEqual(TIMELINE);
        expect('options' in body).toBe(false);
    });
});

/**
 * #20186 — a flattened overlay is judged by the member its `viewKind` names,
 * pinned at the WRITE DOOR (the spec-side pins: `view-overlay-viewkind-arm.test.ts`).
 *
 * Before: a column-less `viewKind: 'list'` body was refused by the list member
 * (no `columns`) and ACCEPTED by the form member, which strips every list key —
 * so a retired `sort` string answered `success: true` and the row held it as
 * sent. Now the list member judges the column-less PATCH (the ruled storage
 * shape of every console toolbar save, maintainer ruling on #7494), and its
 * invalid list keys are refused, located, with nothing stored. Same double as
 * the blocks above, so the save runs the real repository path.
 */
describe('#20186 the save door judges a flattened overlay by the member its viewKind names', () => {
    const ID = { name: 'crm_lead.all', object: 'crm_lead' } as const;
    const LIST = { ...ID, viewKind: 'list' } as const;
    const FORM = { ...ID, viewKind: 'form' } as const;

    /** The refusal, with its envelope asserted and NO row written. */
    async function refused(item: Record<string, unknown>): Promise<Array<{ path: string; code?: string; message: string }>> {
        const { protocol, rows } = makeProtocol();
        let err: any;
        try {
            await (protocol as any).saveMetaItem({ type: 'view', packageId: TEST_PKG, name: item.name as string, item });
        } catch (e) { err = e; }
        expect(err?.code).toBe('INVALID_METADATA');
        expect(err?.status).toBe(422);
        expect(Array.from(rows.values()).filter((r) => r.type === 'view')).toHaveLength(0);
        return err.issues;
    }
    const at = (issues: Array<{ path: string; code?: string; message: string }>, path: string) => {
        const hit = issues.find((i) => i.path === path);
        expect(hit, `no issue at \`${path}\` in ${JSON.stringify(issues)}`).toBeDefined();
        return hit!;
    };

    it('the headline `{ name, object, viewKind: list, sort }` saves, and the row is the body as sent', async () => {
        const body = { ...LIST, sort: [{ field: 'name', order: 'asc' }] };
        expect(await storedViewBody(body.name, body)).toEqual(body);
    });

    it('the objectui sort toggle (`{ ...patch, viewKind }` + object / name / _isOverride) saves verbatim', async () => {
        const body = { sort: [{ field: 'name', order: 'desc' }], viewKind: 'list', ...ID, _isOverride: true };
        expect(await storedViewBody(body.name, body)).toEqual(body);
    });

    it('a retired bare-string `sort`: 422 at `sort`, with the 17.5.0 retirement prescription', async () => {
        const issue = at(await refused({ ...LIST, sort: 'name desc' }), 'sort');
        expect(issue.code).toBe('invalid_type');
        expect(issue.message).toContain('The bare string `sort` clause was removed from `view.sort` in @objectstack/spec 17.5.0');
    });

    it('the `timeline.metaFields` twin: 422 at `timeline`, naming the key', async () => {
        const issue = at(await refused({ ...LIST, timeline: { startDateField: 'created', titleField: 'name', metaFields: ['region'] } }), 'timeline');
        expect(issue.code).toBe('unrecognized_keys');
        expect(issue.message).toContain('Unrecognized key(s) on this timeline configuration: `metaFields`.');
    });

    it('a non-array `searchableFields`: 422 at `searchableFields`', async () => {
        expect(at(await refused({ ...LIST, searchableFields: 'name' }), 'searchableFields').code).toBe('invalid_type');
    });

    it('a form-style `sharing` on a list body: 422 at `sharing`', async () => {
        expect(at(await refused({ ...LIST, sharing: { enabled: true } }), 'sharing').code).toBe('unrecognized_keys');
    });

    it('a column-less list overlay that names a `type`: 422 at `columns`, with the prescription', async () => {
        // [#26711] The kanban setting goes where the list view declares it: a
        // top-level `groupByField` is now refused as an unknown key, before
        // the column check runs.
        const issue = at(await refused({ ...LIST, type: 'kanban', kanban: { groupByField: 'stage', columns: ['name'] } }), 'columns');
        expect(issue.code).toBe('custom');
        expect(issue.message).toMatch(/^This list view overlay sets `type` but lists no `columns`\./);
    });

    it('the mirror — a `viewKind: form` body is refused at `viewKind` with the `forms:` prescription, and list `columns` on a form item: 422 at `columns`', async () => {
        // Protocol 19: no member of the `view` union is a form, so the body is
        // refused at the discriminator before any form key is judged.
        const moved = at(await refused({ ...FORM, columns: ['name'] }), 'viewKind');
        expect(moved.message).toContain('was removed in @objectstack/spec 19.0.0 (ADR-0159 D7)');
        expect(moved.message).toContain('`forms:`');
        // The mirror itself, on the door a form is judged at: `columns` is the
        // form's column count, so a list's column array is refused there.
        const { protocol, rows } = makeProtocol();
        const err: any = await (protocol as any)
            .saveMetaItem({ type: 'form', packageId: TEST_PKG, name: ID.name, item: { ...ID, type: 'simple', columns: ['name'] } })
            .catch((e: unknown) => e);
        expect([err?.code, err?.status]).toEqual(['INVALID_METADATA', 422]);
        expect(rows.size).toBe(0);
        expect(at(err.issues, 'columns').code).toBe('invalid_type');
    });

    // W2 — declared widening (`Clause-②: yes (narrowing)`): a list-legal value
    // under a key both members declare with different schemas, refused before
    // because the FORM member judged it.
    it.each([
        ['aria', { aria: { ariaLabel: 'Leads' } }],
        ['an i18n description', { description: { en: 'All leads' } }],
        ['list-style sharing', { sharing: { lockedBy: 'admin' } }],
    ])('W2: %s now saves verbatim', async (_label, extra) => {
        const body = { ...LIST, ...extra };
        expect(await storedViewBody(body.name, body)).toEqual(body);
    });

    it('controls: a real form item and a list overlay with `columns` save verbatim', async () => {
        const form = { ...ID, type: 'simple', sections: [{ label: 'Main', fields: ['name'] }] };
        expect(await storedFormBody(form.name, form)).toEqual(form);
        const list = { ...LIST, columns: ['name'], sort: [{ field: 'name', order: 'asc' }] };
        expect(await storedViewBody(list.name, list)).toEqual(list);
    });
});

/**
 * [#20051] Stage (iv), ruling 甲 under letter B: a saved view stores the parsed
 * value of every key its request body carried — undeclared keys dropped,
 * schema defaults NOT materialised (ADR-0087's `storable` rule, the one flows
 * follow). Driven through the REAL `saveMetaItem`, reading the stored row.
 *
 * The toolbar bodies are the console's own writes at the `.objectui-sha` pin,
 * measured on the card (W1–W5): `buildPersistedViewBody`'s overlay branch plus
 * the identity and marker `updateViewConfig` stamps, and a sort entry carrying
 * the row id `ListView`'s header sort mints.
 */
describe('[#20051] stage (iv): a saved view stores the parsed value of every key its body carried', () => {
    const OVERLAY_ID = { viewKind: 'list', object: 'crm_lead', name: 'crm_lead.all', _isOverride: true } as const;
    const SORT_ROW_ID = '6f1c1e7a-0000-4000-8000-000000000001';
    const TOOLBAR_SAVES: Array<[string, Record<string, unknown>]> = [
        ['W1 sort', { sort: [{ id: SORT_ROW_ID, field: 'name', order: 'desc' }] }],
        ['W2 density', { rowHeight: 'compact' }],
        ['W3 hidden fields', { hiddenFields: ['status'] }],
        // W4 (column state) is gone: `columnState` retired (objectstack#36403),
        // and the console no longer writes it.
        ['W5 inline edit', { inlineEdit: false }],
    ];

    it.each(TOOLBAR_SAVES)('%s: the stored row carries no `type` the author did not write', async (_label, patch) => {
        const body = { ...patch, ...OVERLAY_ID };
        // The default is real: the parse of this very body names a list type.
        expect((ViewMetadataSchema as any).parse(body).type).toBe('grid');
        const stored = await storedViewBody(body.name, body);
        expect(stored).not.toHaveProperty('type');
        // Everything the patch said is stored, and nothing else.
        const expected = 'sort' in patch
            ? { ...body, sort: [{ field: 'name', order: 'desc' }] }
            : body;
        expect(stored).toEqual(expected);
    });

    it('W1: a sort row id the console mints is not stored (`VIEW_CONSOLE_ROW_DECORATIONS`)', async () => {
        const body = { ...TOOLBAR_SAVES[0][1], ...OVERLAY_ID };
        const stored = await storedViewBody(body.name, body);
        expect(stored.sort).toEqual([{ field: 'name', order: 'desc' }]);
    });

    it('[#26711] an undeclared key is refused by name: a saved-view tab\'s `id` / `objectName`, and a form-only `layout`', async () => {
        // W6b's shape: `buildPersistedViewBody`'s saved-view branch wrote the
        // whole tab back, and the tab carried `id` and `objectName`. At stage
        // (iv) the row dropped them on a `200`; since #26711 the list member is
        // closed and the save is refused, naming each key and pointing the two
        // alias spellings at the declared ones. The console no longer writes
        // this shape: `buildViewConfigSaveBody` copies only the list view's
        // declared keys under the ViewItem envelope.
        const declared = {
            name: 'crm_lead.my_leads',
            object: 'crm_lead',
            viewKind: 'list',
            label: 'My leads',
            type: 'grid',
            columns: ['name', 'status'],
            data: { provider: 'object', object: 'crm_lead' },
            isDefault: false,
        };
        expect(await storedViewBody(declared.name, declared)).toEqual(declared);
        const refusal = await refusedUndeclared({
            ...declared, id: 'crm_lead.my_leads', objectName: 'crm_lead', layout: 'diagonal',
        });
        expect(refusal.message).toMatch(/^Unrecognized key\(s\) on this inline list view: `id`, `objectName`, `layout`\./);
        expect(refusal.message).toContain('Did you mean `id` → `name`, `objectName` → `object`?');
    });

    it('a declared key keeps its normalised value', async () => {
        const stored = await storedViewBody('crm_lead.open', {
            name: 'crm_lead.open',
            object: 'crm_lead',
            viewKind: 'list',
            type: 'grid',
            columns: ['name'],
            exportOptions: ['csv'],
            filter: [{ field: 'status', operator: 'notEquals', value: 'done' }],
        });
        expect(stored.exportOptions).toEqual({ formats: ['csv'] });
        expect(stored.filter).toEqual([{ field: 'status', operator: 'not_equals', value: 'done' }]);
    });

    it('a moved key on a form item is stored as authored inside: the bucket moves, no predicate is normalised, no default is added', async () => {
        // Re-judged at protocol 19. While a `view` held the form, stage (iv)
        // stored the parsed value of each key, so the predicates inside the
        // moved bucket were stored as their envelopes. The form is a `form`
        // item now, and stage (iv) is gated on the `view` type (the block
        // below): the `form` door stores the request body with the graft, so
        // `groups` → `sections` moves the bucket and everything inside it is
        // the authored value. The parse still normalises both predicates,
        // which is what the row does NOT take.
        const section = {
            label: 'About you',
            visibleWhen: 'record.stage == "open"',
            fields: ['name', { field: 'email', visibleWhen: 'record.opted_in == true' }],
        };
        const authored = formItem({ groups: [section] });
        const parsed = (FormSchema as any).parse(authored);
        expect(parsed.sections[0].visibleWhen).toEqual({ dialect: 'cel', source: 'record.stage == "open"' });
        expect(parsed.sections[0].fields[1].visibleWhen).toEqual({ dialect: 'cel', source: 'record.opted_in == true' });
        const stored = await storedFormBody(authored.name, authored);
        expect(stored).not.toHaveProperty('groups');
        expect(stored.sections).toEqual([section]);
        expect(stored.sharing).toEqual(SHARING);
    });

    it('the persisted body parses to exactly what the save parsed', async () => {
        const bodies: Array<Record<string, unknown>> = [
            ...TOOLBAR_SAVES.map(([, patch]) => ({ ...patch, ...OVERLAY_ID })),
            { name: 'lead_views', list: { type: 'grid', data: DATA, columns: ['name'] } },
        ];
        for (const body of bodies) {
            const stored = await storedViewBody(body.name as string, body);
            expect((ViewMetadataSchema as any).parse(stored), JSON.stringify(body))
                .toEqual((ViewMetadataSchema as any).parse(body));
        }
        // Protocol 19: the forms a view held are `form` items, and the same
        // holds on their door against their own schema.
        const forms: Array<Record<string, unknown>> = [
            formItem({ groups: [SECTION] }),
            { name: 'lead.intake', object: 'lead', type: 'simple', groups: [SECTION] },
        ];
        for (const form of forms) {
            const stored = await storedFormBody(form.name as string, form);
            expect((FormSchema as any).parse(stored), JSON.stringify(form)).toEqual((FormSchema as any).parse(form));
        }
        // And the three shapes that held them are refused, with nothing stored.
        await refusedFormInView(flatForm({ groups: [SECTION], isDefault: true }), ['viewKind']);
        await refusedFormInView(formRecord(), ['viewKind']);
        await refusedFormInView({
            name: 'lead_views',
            list: { type: 'grid', data: DATA, columns: ['name'] },
            formViews: { intake: { type: 'simple', data: DATA, groups: [SECTION] } },
        }, ['formViews']);
    });
});

/**
 * [#20051] Stage (iv), Q3: a top-level `options` bag on a ViewItem RECORD is
 * refused by name, with the prescription to write `config.KIND`. Before, the
 * record member's `.strip()` dropped it from the parse unread while the save
 * stored it; with the parsed body stored it would vanish on a `200`.
 */
describe('[#20051] stage (iv): a ViewItem record\'s top-level `options` bag is refused by name', () => {
    const RECORD = {
        name: 'crm_lead.board',
        object: 'crm_lead',
        viewKind: 'list',
        label: 'Board',
        config: {
            type: 'kanban',
            data: { provider: 'object', object: 'crm_lead' },
            columns: ['name'],
            kanban: { groupByField: 'stage', columns: ['name'] },
        },
    };

    async function refusedRecord(item: Record<string, unknown>) {
        const { protocol, rows } = makeProtocol();
        let err: any;
        try {
            await (protocol as any).saveMetaItem({ type: 'view', packageId: TEST_PKG, name: item.name as string, item });
        } catch (e) { err = e; }
        expect(err?.code).toBe('INVALID_METADATA');
        expect(err?.status).toBe(422);
        expect(Array.from(rows.values()).filter((r) => r.type === 'view')).toHaveLength(0);
        const issue = (err.issues as Array<{ path: string; code?: string; message: string }>)
            .find((i) => i.path === 'options');
        expect(issue, JSON.stringify(err.issues)).toBeDefined();
        return issue!;
    }

    it('on the list arm: 422 at `options`, naming the move to `config.KIND`', async () => {
        const issue = await refusedRecord({ ...RECORD, options: { kanban: { groupByField: 'stage' } } });
        expect(issue.message).toMatch(/^A view item record carries no top-level `options` bag/);
        expect(issue.message).toContain('Move each `options.KIND` block to `config.KIND`');
    });

    it('the record\'s form arm is gone: a form record is refused at `viewKind`, and a form item refuses the bag by name', async () => {
        // Protocol 19: a view item record is a list, so the form record is
        // refused at the discriminator with the `forms:` prescription.
        await refusedFormInView({
            name: 'lead.contact_us', object: 'lead', viewKind: 'form', label: 'Contact us',
            config: { type: 'simple', data: DATA, sections: [SECTION] },
            options: { timeline: { titleField: 'name' } },
        }, ['viewKind']);
        // On the door the form moved to, the bag is still refused by name.
        const refusal = await refusedUndeclared(
            formItem({ sections: [SECTION], options: { timeline: { titleField: 'name' } } }), 'form',
        );
        expect(refusal.message).toMatch(/^Unrecognized key\(s\) on this form: `options`\./);
    });

    it('control: the same record without the bag saves, and the row is the record', async () => {
        expect(await storedViewBody(RECORD.name, RECORD)).toEqual(RECORD);
    });
});

/**
 * [#20051] Stage (iv) is gated on the `view` type. Every other type keeps its
 * request body (with the two grafts), which a page shows: its parse turns a
 * component's CEL string into an expression object and adds `properties: {}`,
 * and neither reaches the row.
 */
describe('[#20051] stage (iv): the projection is view-only', () => {
    it('a page is stored as sent, not as parsed', async () => {
        const component = { type: 'record:details', visibleWhen: 'record.stage == "open"' };
        const page = { name: 'lead_record', label: 'Lead', type: 'record', object: 'lead', regions: [{ name: 'main', components: [component] }] };
        const { protocol, rows } = makeProtocol();
        const result: any = await (protocol as any).saveMetaItem({ type: 'page', packageId: TEST_PKG, name: page.name, item: page });
        expect(result.success, JSON.stringify(result)).toBe(true);
        const row = Array.from(rows.values()).find((r) => r.type === 'page');
        const stored = JSON.parse(row!.metadata);
        expect(stored.regions[0].components[0]).toEqual(component);
    });
});

/**
 * [#20051] The save's fail-safe arm, driven through the REAL `saveMetaItem`:
 * when {@link projectStorableViewBody} does not converge, the view is stored
 * as its whole parse output and a warning is logged ONCE per view name.
 *
 * No `view` schema reaches that arm today, so the seam is the production API
 * a plugin uses to replace a type's schema, `registerMetadataTypeSchema` —
 * never a test-only hook. The stand-in schema's parse is not idempotent (it
 * bumps a counter on every parse), so no body re-parses to what the save
 * parsed. The built-in `view` schema is registered back in `finally`.
 */
describe('[#20051] stage (iv): the non-converging fallback stores the parse output and warns once per view', () => {
    const nonConverging = z.object({
        name: z.string(),
        object: z.string(),
        viewKind: z.literal('list'),
        n: z.number().transform((v) => v + 1),
    });
    const FALLBACK_WARNING = 'no body of only the keys the request carried re-parses to the same view';

    it('two saves of one view warn once; a second view warns on its own', async () => {
        const builtin = getMetadataTypeSchema('view')!;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        registerMetadataTypeSchema('view', nonConverging);
        try {
            const { protocol, rows } = makeProtocol();
            const save = (name: string, n: number) => (protocol as any).saveMetaItem({
                type: 'view', packageId: TEST_PKG, name, item: { name, object: 'crm_lead', viewKind: 'list', n },
            });
            await save('crm_lead.a', 1);
            await save('crm_lead.a', 5);
            const fallbackWarnings = () => warn.mock.calls
                .map((call) => String(call[0]))
                .filter((line) => line.includes(FALLBACK_WARNING));
            expect(fallbackWarnings()).toHaveLength(1);
            expect(fallbackWarnings()[0]).toContain('view/crm_lead.a');
            // The row is the whole parse output of the LAST save — not the
            // authored body (`n: 5`), and no key lost.
            const row = Array.from(rows.values()).find((r) => r.type === 'view' && r.name === 'crm_lead.a');
            expect(JSON.parse(row!.metadata)).toEqual({ name: 'crm_lead.a', object: 'crm_lead', viewKind: 'list', n: 6 });

            await save('crm_lead.b', 1);
            expect(fallbackWarnings()).toHaveLength(2);
            expect(fallbackWarnings()[1]).toContain('view/crm_lead.b');
        } finally {
            registerMetadataTypeSchema('view', builtin);
            warn.mockRestore();
        }
        expect(getMetadataTypeSchema('view')).toBe(builtin);
    });
});
