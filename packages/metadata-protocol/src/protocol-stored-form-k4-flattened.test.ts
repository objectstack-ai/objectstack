// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D3, D6 rule 7, D7-c; #39393 K4] A stored `view` row in the
 * flattened 18.x form overlay shape — `{ object, viewKind: 'form', type,
 * sections }` at the top level, no `config` — holds the protocol-19 switch.
 *
 * The projection reads no form out of it (`projectViewForms`: "a
 * `viewKind: 'form'` item carries no `config` object"), so the ceremony has
 * nothing to move and the row holds the upgrade. Both places an operator
 * meets the row named the container fix ("a `form` or `formViews` entry that
 * is an object"), which this row has no slot for.
 *
 * [#42820] The fix both now name writes the form first and deletes the row
 * second, through doors that take it: on protocol 19 the `form` door, in a
 * writable package. The text said to delete the row and then to save the form
 * through the `view` door, which protocol 19 refuses, so the form was lost.
 * The last block follows the printed steps through the real save and delete
 * doors, in the printed order.
 *
 * The two places, read through a live protocol instance:
 *   - the census `os migrate stored-forms` and the switch precheck print
 *     (`listStoredFormsOf`, its `unreadable` hold's `action`);
 *   - the line the anonymous form doors report when they meet the row
 *     (`getUnreadableFormBodies`, which `GET /forms/:slug` and
 *     `POST /forms/:slug/submit` call).
 *
 * The same holds of every other stored `view` row whose form content must be
 * corrected by hand (an unreadable container or item, a form the `form` schema
 * refuses): each case's steps are followed the same way. Where the switch is
 * recorded, the census names a protocol-19 server's steps alone.
 *
 * Control: an ordinary 18.x `OBJECT.KEY` form item (its body under `config`)
 * still moves, and a container whose `formViews` is not an object is told to
 * repair that entry only where 18.x may still take the save.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// check:test-source-alias — the protocol's lazy `@objectstack/lint` load is paid at collection, not in a case's window.
import '@objectstack/lint';
import { assertEngineDeleteDispatch, assertEngineFindOnePredicate, assertEngineUpdateDispatch } from '@objectstack/metadata-core';
import { ObjectStackProtocolImplementation } from './protocol.js';
import { listStoredFormsOf } from './protocol-stored-form-migration.js';
import { NO_PACKAGE_SCOPED_READS } from './no-package-scoped-reads.testkit.js';

const BASE = 'com.acme.notes';
const OBJECT = 'app186_note';
const SLUG = 'note-quick';
const sharing = { enabled: true, allowAnonymous: true, publicLink: `/forms/${SLUG}` };

/** The K4 row: the flattened overlay a PUT of `{ object, viewKind: 'form', type, sections }` wrote on 18.6. */
const flattened = (name: string) => ({
    name, object: OBJECT, viewKind: 'form', label: 'Quick note',
    type: 'simple', sections: [{ fields: ['title', 'body'] }], sharing,
});

interface StoredRow { id: string; type: string; name: string; package_id: string | null; state: string; metadata: string }

const row = (name: string, packageId: string | null, body: Record<string, unknown>): StoredRow => ({
    id: `r_view_${name}_${packageId ?? 'unbound'}`, type: 'view', name, package_id: packageId, state: 'active', metadata: JSON.stringify(body),
});

/** A protocol over a `find`-only store: the census and the doors' report read stored rows and write nothing. */
function protocolOver(rows: StoredRow[]) {
    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            if (table !== 'sys_metadata') return [];
            const where = opts?.where ?? {};
            for (const k of Object.keys(where)) {
                if (k.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
            }
            const matched = rows.filter((r) => Object.entries(where).every(([k, v]) => v === undefined || (r as unknown as Record<string, unknown>)[k] === v));
            return opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
        },
        registry: {
            registerItem: () => undefined,
            registerObject: () => undefined,
            listItems: () => [],
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: () => undefined,
            getArtifactItem: () => undefined,
            isPackageDisabled: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    return new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
}

/** Both readings of one stored row: the census hold, and the line the anonymous doors report. */
async function readings(rows: StoredRow[]) {
    const protocol = protocolOver(rows);
    const census = await listStoredFormsOf(protocol);
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
    try {
        await protocol.getUnreadableFormBodies();
    } finally {
        spy.mockRestore();
    }
    return { census, report: lines.filter((l) => l.startsWith('[Protocol] The stored view')) };
}

/** Where the census turns to the server that still runs 18.x; the server's own line has no such part. */
const ON_18 = 'If it still runs 18.x';

const CONTAINER_FIX = 'a `form` or `formViews` entry that is an object';

describe('[#39393 K4] a flattened 18.x form overlay row holds the switch, and both readings name the fix that clears it', () => {
    const savedWritable = process.env.OS_METADATA_WRITABLE;
    beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); });
    afterEach(() => {
        if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
        else process.env.OS_METADATA_WRITABLE = savedWritable;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    // Ablation: drop the shape's remedy (`flattenedFormItemRemedy` answers undefined) → both readings name the container fix again.
    it('bound to a package, under a name that is no form name: save it as OBJECT.KEY, then delete with `?package=`, re-point the old name', async () => {
        const name = `${OBJECT}_quick`;
        const { census, report } = await readings([row(name, BASE, flattened(name))]);
        expect(census.precheck.canSwitch).toBe(false);
        expect(census.unreadable).toHaveLength(1);
        const [hold] = census.unreadable;
        expect(hold.cause).toBe('unreadable');
        expect(hold.row).toMatchObject({ type: 'view', name, packageId: BASE });
        for (const text of [hold.action, report[0]]) {
            expect(text).toContain(`DELETE /api/v1/meta/view/${name}?package=${BASE}`);
            expect(text).toContain(`a form item named '${OBJECT}.KEY'`);
            expect(text).toContain(`Point anything that opened '${name}' at the new name`);
            expect(text).not.toContain(CONTAINER_FIX);
        }
        expect(report).toHaveLength(1);
        expect(report[0]).toContain(`/forms/${SLUG}`);
        expect(hold.action.startsWith('The upgrade writes nothing while this row stands, and it renames no form.')).toBe(true);
    });

    it('package-less, under its own OBJECT.KEY name: the DELETE door carries no `?package=`, and the form keeps its name', async () => {
        const name = `${OBJECT}.quick`;
        const { census, report } = await readings([row(name, null, flattened(name))]);
        expect(census.precheck.canSwitch).toBe(false);
        const [hold] = census.unreadable;
        for (const text of [hold.action, report[0]]) {
            expect(text).toContain(`DELETE /api/v1/meta/view/${name})`);
            expect(text).toContain(`a form item named '${name}'`);
            expect(text).not.toContain('Point anything that opened');
            expect(text).not.toContain(CONTAINER_FIX);
        }
    });

    it('control: an ordinary 18.x OBJECT.KEY form item, its body under `config`, is no hold and moves', async () => {
        const name = `${OBJECT}.quick`;
        const { name: _n, object, viewKind, label, ...config } = flattened(name);
        const { census, report } = await readings([row(name, null, { name, object, viewKind, label, config })]);
        expect(census.unreadable).toEqual([]);
        expect(report).toEqual([]);
        expect(census.forms.map((f: { form: string; outcome: string }) => [f.form, f.outcome])).toEqual([[name, 'move']]);
        expect(census.precheck.canSwitch).toBe(true);
    });

    it('control: a container whose `formViews` is not an object: the in-place repair is 18.x\'s alone, and the server\'s line names the form door', async () => {
        for (const packageId of [null, BASE]) {
            const { census, report } = await readings([row(OBJECT, packageId, { name: OBJECT, object: OBJECT, formViews: 'not-a-map' })]);
            const [hold] = census.unreadable;
            expect(hold.cause).toBe('unreadable');
            const [on19, on18] = hold.action.split(ON_18);
            // `BASE` accepts no save, so the row cannot be repaired in place there: each member goes to a package that does.
            expect(on18).toContain(packageId === null ? `PUT /api/v1/meta/view/${OBJECT} carrying` : `PUT /api/v1/meta/view/${OBJECT}.KEY?package=PACKAGE`);
            expect(on18.includes('so delete nothing')).toBe(packageId === null);
            expect(on18).toContain(CONTAINER_FIX);
            // Protocol 19's view door refuses that save, repaired or not.
            for (const text of [on19, report[0]]) {
                expect(text).not.toContain(CONTAINER_FIX);
                expect(text).toContain(`PUT /api/v1/meta/form/${OBJECT}.KEY?package=PACKAGE`);
            }
        }
    });

    // Ablation: the line's old ending → a server on protocol 19 says its own major is still ahead.
    it('the server\'s line does not say the row holds an upgrade the server has already passed', async () => {
        for (const body of [flattened(`${OBJECT}.held`), { name: 'held_container', object: OBJECT, formViews: 'held' }]) {
            const { report } = await readings([row(body.name, null, body)]);
            expect(report).toHaveLength(1);
            expect(report[0]).not.toContain('next protocol major');
            expect(report[0]).not.toContain('holds the upgrade');
            expect(report[0]).toContain('`os migrate stored-forms` lists it');
        }
    });
});

const WORK = 'com.acme.work';

/** A protocol over a store its save and delete doors write: one writable package, `WORK`, beside the row's own. */
function writableProtocolOver(seed: StoredRow[], ledger: Array<Record<string, unknown>> = []) {
    const tables = new Map<string, Array<Record<string, unknown>>>([
        ['sys_metadata', seed.map((r) => ({ organization_id: null, version: 1, ...r }))],
        ['sys_migration', ledger],
    ]);
    const tableOf = (name: string) => {
        if (!tables.has(name)) tables.set(name, []);
        return tables.get(name)!;
    };
    const matches = (r: Record<string, unknown>, where: Record<string, unknown> = {}): boolean => Object.entries(where).every(([k, v]) => {
        if (k === '$or') return (v as Array<Record<string, unknown>>).some((w) => matches(r, w));
        if (k.startsWith('$')) throw new Error(`[test double] unsupported WHERE combinator '${k}'`);
        return v === undefined || (r[k] ?? null) === v;
    });
    let nextId = 0;
    const engine: any = {
        async find(table: string, opts?: { where?: Record<string, unknown>; limit?: number }) {
            const matched = tableOf(table).filter((r) => matches(r, opts?.where));
            return opts?.limit === undefined ? matched : matched.slice(0, opts.limit);
        },
        async findOne(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineFindOnePredicate(table, opts);
            return tableOf(table).find((r) => matches(r, opts.where)) ?? null;
        },
        async insert(table: string, data: Record<string, unknown>) {
            nextId += 1;
            const stored = { id: `n_${nextId}`, ...data };
            tableOf(table).push(stored);
            return { id: stored.id };
        },
        async update(table: string, patch: Record<string, unknown>, opts: { where: Record<string, unknown> }) {
            assertEngineUpdateDispatch(patch, opts);
            const found = tableOf(table).find((r) => matches(r, opts.where));
            if (found) Object.assign(found, patch);
            return { id: found?.id ?? null };
        },
        async delete(table: string, opts: { where: Record<string, unknown> }) {
            assertEngineDeleteDispatch(opts);
            const at = tableOf(table).findIndex((r) => matches(r, opts.where));
            if (at >= 0) tableOf(table).splice(at, 1);
            return { deleted: at >= 0 ? 1 : 0 };
        },
        async transaction<T>(cb: (ctx: unknown, info: { owned: boolean }) => Promise<T>): Promise<T> {
            return cb(undefined, { owned: true });
        },
        async syncObjectSchema() {},
        registry: {
            ...NO_PACKAGE_SCOPED_READS,
            registerItem: () => undefined,
            registerObject: () => undefined,
            // The object the views are of, which `WORK` depends on: a list view names one its package reaches.
            listItems: (type: string) => (type === 'object' ? [{ name: OBJECT, _packageId: BASE, fields: { title: { type: 'text' }, body: { type: 'textarea' } } }] : []),
            getItem: () => undefined,
            getObject: () => undefined,
            getPackage: (id: string) => (id === WORK ? { manifest: { id: WORK, name: 'work', version: '1.0.0', dependencies: { [BASE]: '^1' } }, scope: 'project' } : undefined),
            getArtifactItem: () => undefined,
            getPackagedObjectOwner: (name: string) => (name === OBJECT ? { packageId: BASE, ownership: 'own' } : undefined),
            isPackageDisabled: () => false,
            removeRuntimeShadow: () => false,
            removeOverlayEntry: () => false,
            applyNavContributions: (app: unknown) => app,
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map()) as any;
    /** The stored metadata rows, by address, with the body each holds. */
    const stored = () => tableOf('sys_metadata').map((r) => ({
        at: `${r.type}/${r.name}@${r.package_id ?? 'none'}`,
        body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata,
    }));
    return { protocol, stored, engine };
}

/** The doors a text names, in the order it names them. */
const doorsIn = (text: string) => [...text.matchAll(/(PUT|DELETE) \/api\/v1\/meta\/(\w+)\/([\w.]*\w)(?:\?package=([\w.]*\w))?/g)]
    .map(([, verb, type, name, pkg]) => ({ verb, type, name: name!.replace(/\.KEY$/, '.quick'), packageId: pkg === 'PACKAGE' ? WORK : pkg }));

describe('[#42820] the printed steps, followed through the real save and delete doors in the printed order', () => {
    const savedWritable = process.env.OS_METADATA_WRITABLE;
    beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); });
    afterEach(() => {
        if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
        else process.env.OS_METADATA_WRITABLE = savedWritable;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    /** Both texts for the rows of `protocol`: the server's own line, and the census's part for a protocol-19 server. */
    async function texts(protocol: any) {
        const lines: string[] = [];
        const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
        try {
            await protocol.getUnreadableFormBodies();
        } finally {
            spy.mockRestore();
        }
        const [hold] = (await listStoredFormsOf(protocol)).unreadable;
        return { line: lines.find((l) => l.startsWith('[Protocol] The stored view')), action: hold!.action };
    }

    const target = `${OBJECT}.quick`;
    /** A row with a link of its own: the server says each row, by its links, once per process. */
    const linked = (name: string, slug: string) => ({ ...flattened(name), sharing: { ...sharing, publicLink: `/forms/${slug}` } });
    /** What the text asks the operator to send: the row's body without `viewKind`, under the form's name. */
    const formBody = ({ viewKind: _kind, ...body }: ReturnType<typeof linked>) => ({ ...body, name: target });

    // Ablation: the steps before #42820 (delete, then `PUT /meta/view/…` with `viewKind: 'form'`) → the first door is a DELETE, and the PUT is refused.
    it.each([
        { label: 'package-less, under its own form name', name: `${OBJECT}.quick`, packageId: null, from: 'line' as const },
        { label: 'package-less, under another name', name: 'k4_overlay', packageId: null, from: 'action' as const },
        { label: 'bound to a package that takes no save, under another name', name: 'k4_overlay_bound', packageId: BASE, from: 'line' as const },
        { label: 'bound to a package that takes no save, under its own form name', name: `${OBJECT}.quick`, packageId: BASE, from: 'action' as const },
    ])('$label: the form is stored before the row goes, and nothing holds the upgrade afterwards', async ({ label, name, packageId, from }) => {
        const body = linked(name, `follow-${label.length}`);
        const { protocol, stored } = writableProtocolOver([row(name, packageId, body)]);
        const printed = (await texts(protocol))[from]!;
        const steps = doorsIn(printed.split(ON_18)[0]!);
        expect(steps).toEqual([
            { verb: 'PUT', type: 'form', name: target, packageId: WORK },
            { verb: 'DELETE', type: 'view', name, packageId: packageId ?? undefined },
        ]);
        const old = `view/${name}@${packageId ?? 'none'}`;
        const saved = await protocol.saveMetaItem({ type: 'form', name: target, item: formBody(body), packageId: WORK });
        expect(saved).toMatchObject({ success: true });
        // The write lands while the row still stands: a refused write would have lost nothing.
        expect(stored().map((r) => r.at).sort()).toEqual([`form/${target}@${WORK}`, old].sort());
        const gone = await protocol.deleteMetaItem({ type: 'view', name, ...(packageId !== null ? { packageId } : {}) });
        expect(gone).toMatchObject({ success: true });

        expect(stored()).toEqual([{ at: `form/${target}@${WORK}`, body: expect.objectContaining({ object: OBJECT, type: 'simple', sections: [{ fields: ['title', 'body'] }], sharing: body.sharing }) }]);
        const census = await listStoredFormsOf(protocol);
        expect(census.unreadable).toEqual([]);
        expect(census.precheck.canSwitch).toBe(true);
        expect(census.forms.map((f) => [f.form, f.outcome])).toEqual([[target, 'keep']]);
        const served = await protocol.getMetaItem({ type: 'form', name: target });
        expect(served.item).toMatchObject({ name: target, sharing: body.sharing });
    });

    it('the save the text used to name is refused by the protocol-19 view door, and the refusal leaves the row', async () => {
        const name = target;
        const { protocol, stored } = writableProtocolOver([row(name, null, flattened(name))]);
        const { name: _n, object, viewKind, label, ...config } = flattened(name);
        await expect(protocol.saveMetaItem({ type: 'view', name, item: { name, object, viewKind, label, config } }))
            .rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(stored().map((r) => r.at)).toEqual([`view/${name}@none`]);
    });

    it('the server\'s own line names no 18.x step; the census, read before the switch, gives that server its own complete sequence', async () => {
        for (const [name, packageId, steps] of [
            // Under its own form name the 18.x save replaces the row: a delete after it would remove the new form.
            [target, null, [{ verb: 'PUT', type: 'view', name: target, packageId: undefined }]],
            ['k4_other_name', null, [{ verb: 'PUT', type: 'view', name: target, packageId: undefined }, { verb: 'DELETE', type: 'view', name: 'k4_other_name', packageId: undefined }]],
            ['k4_other_bound', BASE, [{ verb: 'PUT', type: 'view', name: target, packageId: BASE }, { verb: 'DELETE', type: 'view', name: 'k4_other_bound', packageId: BASE }]],
        ] as const) {
            const { protocol } = writableProtocolOver([row(name, packageId, linked(name, `own-line-${name}`))]);
            const { line, action } = await texts(protocol);
            expect(line).not.toContain('18.x');
            expect(doorsIn(action.split(ON_18)[1]!)).toEqual(steps);
        }
    });

    // The sibling remedy (`actionFor`): a container whose forms are served under names the `form` schema refuses.
    // Ablation: the action's order before #42820 (the container first) → `release` is named before the forms are saved.
    it.each([
        { label: 'no list view, so the container is deleted', lists: false, verb: 'DELETE' },
        { label: 'a list view, so the container is saved without its forms', lists: true, verb: 'PUT' },
    ])('a container under a name apart from its object, $label: its form is saved first, and its public link last', async ({ lists, verb }) => {
        const name = 'k4_container';
        const form = { type: 'simple', sections: [{ fields: ['title'] }] };
        const container = { name, object: OBJECT, ...(lists ? { listViews: { all: { type: 'grid', columns: ['title'] } } } : {}) };
        const { protocol, stored } = writableProtocolOver([row(name, null, { ...container, form: { ...form, sharing } })]);
        const { bodyRefusals } = await listStoredFormsOf(protocol);
        expect(bodyRefusals).toHaveLength(1);
        const action = bodyRefusals![0]!.action;
        const at = [`save each of its forms as its own form named '${OBJECT}.KEY'`, `${verb} /api/v1/meta/view/${name}`, 'save each form that had a public link again'].map((step) => action.indexOf(step));
        expect(at.every((i) => i >= 0)).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));

        const save = (extra: Record<string, unknown>) => protocol.saveMetaItem({ type: 'form', name: target, item: { name: target, object: OBJECT, ...form, ...extra }, packageId: WORK });
        // Why the link comes last: the container holds the address while it holds the form.
        await expect(save({ sharing })).rejects.toMatchObject({ code: 'FORM_ADDRESS_TAKEN', status: 409 });
        expect(await save({})).toMatchObject({ success: true });
        if (lists) await protocol.saveMetaItem({ type: 'view', name, item: container });
        else await protocol.deleteMetaItem({ type: 'view', name });
        expect(await save({ sharing })).toMatchObject({ success: true });

        expect(stored().map((r) => r.at).sort()).toEqual([`form/${target}@${WORK}`, ...(lists ? [`view/${name}@none`] : [])].sort());
        const census = await listStoredFormsOf(protocol);
        expect(census.bodyRefusals).toEqual([]);
        expect(census.forms.map((f) => [f.form, f.outcome])).toEqual([[target, 'keep']]);
        expect((await protocol.getMetaItem({ type: 'form', name: target })).item).toMatchObject({ sharing });
    });
});

describe('[#42820] a form that must be corrected by hand: the printed steps, followed on protocol 19', () => {
    const savedWritable = process.env.OS_METADATA_WRITABLE;
    beforeEach(() => { delete process.env.OS_METADATA_WRITABLE; ObjectStackProtocolImplementation.resetEnvWritableCache(); });
    afterEach(() => {
        if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
        else process.env.OS_METADATA_WRITABLE = savedWritable;
        ObjectStackProtocolImplementation.resetEnvWritableCache();
    });

    const target = `${OBJECT}.quick`;
    const form = { type: 'simple', sections: [{ fields: ['title'] }] };
    const all = { type: 'grid', columns: ['title'] };
    /** `data` a form item refuses by name, and a move does not drop. */
    const data = { provider: 'api', object: OBJECT };
    const linkOf = (slug: string) => ({ ...sharing, publicLink: `/forms/${slug}` });

    /** One census action, whichever list it is in, and the server's line where it reports the row. */
    async function printed(protocol: any) {
        const lines: string[] = [];
        const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
        try {
            await protocol.getUnreadableFormBodies();
        } finally {
            spy.mockRestore();
        }
        const census = await listStoredFormsOf(protocol);
        return { action: census.unreadable[0]?.action ?? census.bodyRefusals![0]!.action, line: lines.find((l) => l.startsWith('[Protocol] The stored view')) };
    }

    type Case = { label: string; name: string; packageId: string | null; body: (slug: string) => Record<string, unknown>; doors: string[]; line: boolean };
    const container = (extra: Record<string, unknown>) => ({ name: OBJECT, object: OBJECT, ...extra });
    const cases: Case[] = [
        // (a) `actionFor`: a form that reads and that the `form` schema refuses.
        { label: 'a refused item, package-less', name: target, packageId: null, line: false,
            body: (slug) => ({ name: target, object: OBJECT, viewKind: 'form', config: { ...form, data, sharing: linkOf(slug) } }),
            doors: [`PUT form/${target}`, `DELETE view/${target}`] },
        { label: 'a refused item, bound to a package that takes no save', name: target, packageId: BASE, line: false,
            body: (slug) => ({ name: target, object: OBJECT, viewKind: 'form', config: { ...form, data, sharing: linkOf(slug) } }),
            doors: [`PUT form/${target}`, `DELETE view/${target}`] },
        { label: 'an item refused for its name', name: 'loose_item', packageId: null, line: false,
            body: (slug) => ({ name: 'loose_item', object: OBJECT, viewKind: 'form', config: { ...form, sharing: linkOf(slug) } }),
            doors: [`PUT form/${target}`, 'DELETE view/loose_item'] },
        { label: 'a refused container form beside a list, bound to a package that takes no save', name: OBJECT, packageId: BASE, line: false,
            body: (slug) => container({ listViews: { all }, formViews: { quick: { ...form, data, sharing: linkOf(slug) } } }),
            doors: [`PUT form/${target}`, 'PUT view/LIST', `DELETE view/${OBJECT}`] },
        // (b), (c) an unreadable body: the server's line and the census hold.
        { label: 'an unreadable container entry beside a list and a linked form', name: OBJECT, packageId: null, line: true,
            body: (slug) => container({ listViews: { all }, formViews: { quick: { ...form, sharing: linkOf(slug) }, other: 'x' } }),
            doors: [`PUT form/${target}`, `PUT view/${OBJECT}`] },
        { label: 'an unreadable container that serves no list', name: OBJECT, packageId: BASE, line: true,
            body: (slug) => container({ form: slug, formViews: {} }),
            doors: [`PUT form/${target}`, `DELETE view/${OBJECT}`] },
        { label: 'an unreadable item that names no object', name: target, packageId: null, line: true,
            body: (slug) => ({ name: target, viewKind: 'form', config: { ...form, sharing: linkOf(slug) } }),
            doors: ['PUT form/OBJECT.quick', `DELETE view/${target}`] },
    ];

    /** The doors of a text, as `VERB type/name`. */
    const named = (text: string) => doorsIn(text).map((d) => `${d.verb} ${d.type}/${d.name}`);

    // Ablation: the texts before this round → the first door is `PUT view/…` with the corrected body, which the save door refuses.
    it.each(cases)('$label: the corrected form is saved first, its link last, and nothing holds the upgrade', async ({ label, name, packageId, body, doors, line }) => {
        const slug = `corrected-${label.length}`;
        const { protocol, stored } = writableProtocolOver([row(name, packageId, body(slug))]);
        const texts = await printed(protocol);
        const on19 = texts.action.split(ON_18)[0]!;
        // An unreadable item names no object for the text to fill in: the text says OBJECT.KEY only where the name must change.
        const expected = doors.map((d) => d.replace('form/OBJECT.quick', `form/${target}`));
        expect(named(on19)).toEqual(expected);
        expect(texts.line === undefined).toBe(!line);
        if (texts.line !== undefined) expect(named(texts.line)).toEqual(expected);

        const save = (extra: Record<string, unknown> = {}) => protocol.saveMetaItem({ type: 'form', name: target, item: { name: target, object: OBJECT, ...form, ...extra }, packageId: WORK });
        const own = packageId !== null ? { packageId } : {};
        for (const step of doorsIn(on19)) {
            if (step.verb === 'PUT' && step.type === 'form') expect(await save()).toMatchObject({ success: true });
            else if (step.verb === 'PUT' && step.name === name) {
                await protocol.saveMetaItem({ type: 'view', name, item: container({ listViews: { all } }), ...own });
            } else if (step.verb === 'PUT') {
                const list = `${OBJECT}.all`;
                await protocol.saveMetaItem({ type: 'view', name: list, item: { name: list, object: OBJECT, viewKind: 'list', label: 'All', config: all }, packageId: WORK });
            } else expect(await protocol.deleteMetaItem({ type: 'view', name, ...own })).toMatchObject({ success: true });
        }
        expect(await save({ sharing: linkOf(slug) })).toMatchObject({ success: true });

        const after = await listStoredFormsOf(protocol);
        expect(after.unreadable).toEqual([]);
        expect(after.bodyRefusals).toEqual([]);
        expect(after.precheck.canSwitch).toBe(true);
        expect(after.forms.map((f) => [f.form, f.outcome])).toEqual([[target, 'keep']]);
        expect(stored().filter((r) => r.at.startsWith('view/')).length).toBe(doors.some((d) => d.startsWith('PUT view/')) ? 1 : 0);
        expect((await protocol.getMetaItem({ type: 'form', name: target })).item).toMatchObject({ sharing: linkOf(slug) });
    });

    it.each(cases)('$label: the save through the view door, as the texts named it before, is refused and leaves the row', async ({ name, packageId, body }) => {
        const { protocol, stored } = writableProtocolOver([row(name, packageId, body('refused'))]);
        const before = JSON.stringify(stored());
        const repaired = name === OBJECT ? container({ formViews: { quick: form } }) : { name: target, object: OBJECT, viewKind: 'form', config: form };
        await expect(protocol.saveMetaItem({ type: 'view', name: repaired.name, item: repaired, ...(packageId !== null ? { packageId: WORK } : {}) }))
            .rejects.toMatchObject({ code: 'INVALID_METADATA', status: 422 });
        expect(JSON.stringify(stored())).toBe(before);
    });

    it('a row that can be read holds its form\'s public address until it goes: why the link is saved last', async () => {
        const [item] = cases;
        const { protocol } = writableProtocolOver([row(item!.name, null, item!.body('held-address'))]);
        await expect(protocol.saveMetaItem({ type: 'form', name: target, item: { name: target, object: OBJECT, ...form, sharing: linkOf('held-address') }, packageId: WORK }))
            .rejects.toMatchObject({ code: 'FORM_ADDRESS_TAKEN', status: 409 });
    });

    describe('the recorded switch decides whether the census names an 18.x server\'s steps', () => {
        const at = '2026-12-01T00:00:00.000Z';
        const recorded = { id: 'adr-0159-form-type-switch', last_run_at: at, verified_at: at, applied_at: at, blocking: 0, advisory: 0 };
        const rows = [...cases.map((c) => ({ label: c.label, row: row(c.name, c.packageId, c.body('switch')) })), { label: 'a flattened row', row: row('k4_overlay', null, flattened('k4_overlay')) }];

        // Ablation: pass `'unknown'` whatever the ledger answers → the 18.x steps are printed on a switched database.
        it.each(rows)('$label: recorded → protocol 19\'s steps alone, the same rows held', async ({ row: seeded }) => {
            const unswitched = await listStoredFormsOf(writableProtocolOver([seeded]).protocol);
            const switched = await listStoredFormsOf(writableProtocolOver([seeded], [recorded]).protocol);
            const actions = (c: typeof switched) => [...c.unreadable.map((u) => u.action), ...c.bodyRefusals!.map((r) => r.action)];
            expect(actions(unswitched)[0]).toContain(ON_18);
            for (const action of actions(switched)) expect(action).not.toContain('18.x');
            expect(actions(switched)[0]!.endsWith('Then run this command again.')).toBe(true);
            // The steps for protocol 19 are the same ones, in the same order.
            expect(named(actions(switched)[0]!)).toEqual(named(actions(unswitched)[0]!.split(ON_18)[0]!));
            // Which rows hold the upgrade, and what the run does with each, does not depend on it.
            expect(switched.precheck.canSwitch).toBe(unswitched.precheck.canSwitch);
            expect(switched.precheck.counts).toEqual(unswitched.precheck.counts);
        });

        it.each([
            { label: 'no row', ledger: [] },
            { label: 'a row that is not verified', ledger: [{ ...recorded, verified_at: null }] },
            { label: 'a row that counts blocking findings', ledger: [{ ...recorded, blocking: 2 }] },
            { label: 'another migration\'s row alone', ledger: [{ ...recorded, id: 'adr-0104-value-shapes' }] },
        ])('$label: not known to have switched, so both releases\' steps are named', async ({ ledger }) => {
            const { unreadable } = await listStoredFormsOf(writableProtocolOver([row('k4_overlay', null, flattened('k4_overlay'))], ledger).protocol);
            expect(unreadable[0]!.action).toContain(ON_18);
            expect(unreadable[0]!.action).toContain('If the server runs protocol 19');
        });

        it('a ledger read that fails, or that the engine does not offer, counts as not known', async () => {
            for (const break_ of [(e: any) => { const { findOne } = e; e.findOne = async (t: string, o: any) => { if (t === 'sys_migration') throw new Error('no such table: sys_migration'); return findOne(t, o); }; }, (e: any) => { delete e.findOne; }]) {
                const { protocol, engine } = writableProtocolOver([row('k4_overlay', null, flattened('k4_overlay'))], [recorded]);
                break_(engine);
                expect((await listStoredFormsOf(protocol)).unreadable[0]!.action).toContain(ON_18);
            }
        });
    });
});
