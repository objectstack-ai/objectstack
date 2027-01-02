// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#42826, ADR-0150 D3] The write doors naming no package, over a name whose
 * only draft is a DISABLED package's, on a real engine and registry over an
 * in-memory store. The reads withhold that draft (`?state=draft` answers
 * `NO_DRAFT`, `?preview=draft` the published item), so no door may write it:
 *
 *  - beside the environment's own published row, the draft save writes the
 *    environment's own draft, the discard finds none and the per-item publish
 *    answers `NO_DRAFT`, as without the disabled package;
 *  - with no published row, or the disabled package's own (the environment's
 *    own beside it or not), the draft save and the discard are refused `409`
 *    with the `?package=` remedy.
 *
 * FROM (`main` a9696c4d): each wrote, promoted or removed the hidden draft.
 *
 * [#43328] The per-item publish is refused `409` in the second state too, and
 * where it would promote a package-unbound draft into the
 * disabled package's published row. FROM (`main` 9ff8a754): it promoted each.
 *
 * [#44182] The rollback naming no package never writes a row a disable hides.
 *
 * [#43855] With every package holding the name disabled, no write naming no
 * package reaches, or stores, a row or draft of the disabled package's
 * `.custom` pair or of no package, the delete by name included (ruled on
 * #37499). FROM (`main` fb7b5cb4): each answered success.
 *
 * [#44343, #44158, #44156] Beside a disabled package's stored row, the read
 * naming no package answers what the list answers, whichever row was loaded
 * first, and so do the draft read, the preview and the save's address. FROM
 * (`main` b316e6d4): the row loaded first decided it.
 *
 * [#44158] A package's stored row of a form another package ships never
 * stands in the shipper's place, disabled or not; and beside two
 * enabled packages' rows a disabled package's row counts for nothing. FROM
 * (`main` b316e6d4): the shipper's item answered the other package's body,
 * and the two enabled packages' name answered by load order.
 *
 * [#43184, #44156] While an enabled package holds the name, the save, the draft
 * save, the publish, the discard and the delete answer as if the disabled
 * package's rows and drafts, and its pair's, were not stored; a save that finds
 * those rows alone is bound to the enabled package. FROM (`main` b3d02b5c):
 * most answered `409`, and a save of an action wrote a hidden row.
 */

import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';
import { findEnvironmentHeldSecurityCatalogNames } from './registry.js';

const OFF = 'com.acme.off';
const ON = 'com.acme.on';
/** The customization package paired with {@link OFF}; never disabled itself. */
const PAIR = `${OFF}.custom`;
/** A second enabled package. */
const THIRD = 'com.acme.third';
const NAME = 'acmeoff_thing';

/** In-memory driver, copied from `environment-overlay-five-types.test.ts`; equality-only WHERE. */
function makeMemoryDriver(stores: Map<string, Map<string, Record<string, unknown>>>) {
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    // `$and` / `$or` are conjoined WITH their sibling keys, the way a real
    // driver ANDs them.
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
            // [#24371] The by-name read's both-spellings `type: { $in: [...] }`.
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
            // Unique across boots: a restart is a new driver over the same stores.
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
        async beginTransaction() { return { commit: async () => {}, rollback: async () => {} }; },
        async commit() {}, async rollback() {},
    };
    return driver;
}

type Row = Record<string, unknown>;
type Stores = Map<string, Map<string, Row>>;

const BODIES: Record<string, (label: string) => Row> = {
    translation: (label) => ({ name: NAME, label, locale: 'en', messages: {} }),
    object: (label) => ({ name: NAME, label, fields: { name: { type: 'text', label: 'Name' } } }),
    capability: (label) => ({ name: NAME, label, scope: 'org' }),
    app: (label) => ({ name: NAME, label }),
    view: (label) => ({ name: NAME, label, object: 'acmeoff_task', viewKind: 'list', columns: [{ field: 'name', label: 'Name' }] }),
    action: (label) => ({ name: NAME, label, objectName: 'acmeoff_task', type: 'url', target: 'https://example.com' }),
    position: (label) => ({ name: NAME, label }),
    doc: (label) => ({ name: NAME, label, content: label }),
    skill: (label) => ({ name: NAME, label, description: label, instructions: label, tools: [] }),
    // A package's answer carries its declared keys only; `label` is none of them, `description` is.
    package: (label) => ({ name: NAME, label, description: label }),
    dashboard: (label) => ({ name: NAME, label, widgets: [] }),
    flow: (label) => ({ name: NAME, label, type: 'autolaunched', nodes: [], edges: [] }),
    permission: (label) => ({ name: NAME, label, objects: {} }),
    page: (label) => ({ name: NAME, label, type: 'app', regions: [] }),
    form: (label) => ({ name: NAME, label, object: 'acmeoff_task', type: 'simple', sections: [{ label: 'S', fields: [{ field: 'name' }] }] }),
};
/** Types the registry does not read by package. */
const NOT_BY_PACKAGE = ['view', 'action', 'position', 'doc'];

type Seed = readonly [label: string, state: 'active' | 'draft', packageId: string | null, extra?: Row];

/**
 * Every engine a case booted, given back when the case ends. On Node 22 each
 * `await` of the process pays for every engine whose ambient stores are not
 * released, and this file boots thousands: without this its cases ran up to 13
 * times as long there as on Node 24, more the later they stood in the file.
 */
const booted: ObjectQL[] = [];
afterEach(() => {
    for (const engine of booted.splice(0)) engine.releaseAmbientStores();
});

/** The manifest key a package ships a type's items under. */
const manifestKeyOf = (type: string) => (type === 'capability' ? 'capabilities' : type === 'view' ? 'viewItems' : `${type}s`);

/**
 * Rows stored first, then a boot that hydrates them, then the disable. `shipper`: the package that ships the name in
 * code (its body with `shippedExtra`). `registeredBy`: an authored package holding the name in the registry, with no stored row.
 */
async function arrange(type: string, seeds: readonly Seed[], shipper?: string, registeredBy?: string, shippedExtra?: Row) {
    const rows = new Map<string, Row>();
    for (const [label, state, packageId, extra] of seeds) {
        rows.set(label, {
            id: label, type, name: NAME, state, package_id: packageId, bundle_member: null, version: 1,
            metadata: JSON.stringify({ ...BODIES[type](label), ...extra }), checksum: `sha-${label}`, organization_id: null, environment_id: null,
        });
    }
    const stores: Stores = new Map([['sys_metadata', rows]]);
    const engine = new ObjectQL();
    booted.push(engine);
    engine.registerDriver(makeMemoryDriver(stores), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    for (const name of ['acmeoff_task', 'acmeoff_invoice']) {
        engine.registry.registerObject({ name, label: name, fields: { name: { type: 'text', label: 'Name' } } } as any, 'test-package');
    }
    for (const [id, namespace] of [[OFF, 'acmeoff'], [ON, 'acmeon']]) {
        if (id === shipper) engine.registerApp({ id, name: namespace, version: '1.0.0', namespace, [manifestKeyOf(type)]: [{ ...BODIES[type]('shipped'), ...shippedExtra }] });
        else engine.registry.installPackage({ id, name: namespace, version: '1.0.0', namespace, type: 'app' } as any, 'authored');
    }
    if (seeds.some(([, , packageId]) => packageId === PAIR)) {
        engine.registry.installPackage({ id: PAIR, name: 'acmeoff_custom', version: '1.0.0', type: 'app', dependencies: { [OFF]: '^1.0.0' } } as any, 'authored');
    }
    if (seeds.some(([, , packageId]) => packageId === THIRD)) {
        engine.registry.installPackage({ id: THIRD, name: 'acmethird', version: '1.0.0', namespace: 'acmethird', type: 'app' } as any, 'authored');
    }
    if (registeredBy) engine.registry.registerItem(type, { ...BODIES[type]('registered'), _packageId: registeredBy } as any, 'name' as any, registeredBy);
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod') as any;
    await protocol.loadMetaFromDb();
    engine.registry.disablePackage(OFF);
    const stored = () => [...rows.values()].filter((r) => r.name === NAME)
        .map((r) => `${r.state}:${JSON.parse(String(r.metadata)).label}@${r.package_id ?? 'null'}`).sort();
    const at = { type, name: NAME };
    return {
        engine, rows, stored, stores, protocol,
        save: (packageId?: string) => protocol.saveMetaItem({ ...at, item: BODIES[type]('new'), mode: 'draft', ...(packageId ? { packageId } : {}) }),
        put: (packageId?: string) => protocol.saveMetaItem({ ...at, item: BODIES[type]('new'), ...(packageId ? { packageId } : {}) }),
        rollback: (toVersion: number, packageId?: string) => protocol.rollbackMetaItem({ ...at, toVersion, ...(packageId ? { packageId } : {}) }),
        read: () => protocol.getMetaItem(at),
        layers: () => protocol.getMetaItemLayered(at),
        publish: (packageId?: string) => protocol.publishMetaItem({ ...at, ...(packageId ? { packageId } : {}) }),
        discard: (packageId?: string) => protocol.deleteMetaItem({ ...at, state: 'draft', ...(packageId ? { packageId } : {}) }),
        /** The delete of the published row. */
        remove: (packageId?: string) => protocol.deleteMetaItem({ ...at, ...(packageId ? { packageId } : {}) }),
        list: async () => { const all = await protocol.getMetaItems({ type }); return (all.items ?? all).filter((item: any) => item?.name === NAME); },
        readDraft: () => protocol.getMetaItem({ ...at, state: 'draft' }),
        preview: () => protocol.getMetaItem({ ...at, previewDrafts: true }),
    };
}

const HIDDEN: Seed = ['hidden', 'draft', OFF];

async function refused(run: () => Promise<unknown>): Promise<{ status?: number; code?: string; message: string }> {
    return run().then(() => { throw new Error('expected a refusal, but the call resolved'); }, (error) => error);
}

describe('[#42826] beside the environment\'s own published row, a disabled package\'s only draft is no draft address', () => {
    it.each(['app', ...NOT_BY_PACKAGE])('%s: the reads show no draft; the save writes the environment\'s own draft, the discard and the publish find none', async (type) => {
        const live: Seed = ['live', 'active', null];
        const before = [`active:live@null`, `draft:hidden@${OFF}`];

        const d = await arrange(type, [live, HIDDEN]);
        expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect((await d.preview()).item).toMatchObject({ label: 'live' });
        expect(await d.discard()).toMatchObject({ success: true, message: `No pending draft for ${type}/${NAME}.` });
        expect(d.stored()).toEqual(before);
        expect(await refused(d.publish)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(d.stored()).toEqual(before);

        // The save's own draft is the one the reads serve and the discard removes next.
        await d.save();
        expect(d.stored()).toEqual([...before, 'draft:new@null'].sort());
        expect((await d.readDraft()).item).toMatchObject({ label: 'new' });
        await d.discard();
        expect(d.stored()).toEqual(before);
        // Seven doors in a row on one boot: over the 5 s default on a loaded runner.
    }, 20_000);

    it('CONTROL: enabled again, the package\'s draft is the address as before', async () => {
        const d = await arrange('view', [['live', 'active', null], HIDDEN]);
        d.engine.registry.enablePackage(OFF);
        expect((await d.readDraft()).item).toMatchObject({ label: 'hidden' });
        await d.save();
        expect(d.stored()).toEqual(['active:live@null', `draft:new@${OFF}`]);
        await d.discard();
        expect(d.stored()).toEqual(['active:live@null']);
    });
});

describe('[#42826] with no other holder, the draft save and the discard of a disabled package\'s draft are refused', () => {
    const cells: ReadonlyArray<readonly [string, readonly Seed[]]> = [
        ['no published row', []],
        ['the package\'s own published row', [['liveOff', 'active', OFF]]],
    ];
    for (const [cell, beside] of cells) {
        it.each(['app', ...NOT_BY_PACKAGE])(`%s, ${cell}: 409 with the ?package= remedy, nothing written; naming the package reaches the draft`, async (type) => {
            const d = await arrange(type, [...beside, HIDDEN]);
            const before = d.stored();
            expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            for (const write of [d.save, d.discard]) {
                const error = await refused(() => write());
                expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                expect(error.message).toContain('?package=');
                expect(error.message).not.toContain(OFF);
                expect(d.stored()).toEqual(before);
            }
            await d.discard(OFF);
            expect(d.stored()).toEqual(before.filter((row) => !row.startsWith('draft:')));
        });
    }

    it.each(NOT_BY_PACKAGE)('%s, the package\'s own published row and no draft: the save is refused, never stored as a draft no read shows', async (type) => {
        const d = await arrange(type, [['liveOff', 'active', OFF]]);
        expect(await refused(() => d.save())).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(d.stored()).toEqual([`active:liveOff@${OFF}`]);
    });

    it.each(['app', ...NOT_BY_PACKAGE])('CONTROL: %s, an enabled package\'s published row: the save writes its draft, the hidden one stays', async (type) => {
        const d = await arrange(type, [['liveOn', 'active', ON], HIDDEN]);
        await d.discard();
        await d.save();
        expect(d.stored()).toEqual([`active:liveOn@${ON}`, `draft:hidden@${OFF}`, `draft:new@${ON}`]);
    });
});

describe('[#42826] beside another holder or row, a draft address that is still a disabled package\'s is refused, of every type', () => {
    async function expectNamePackageRefusal(write: () => Promise<unknown>): Promise<{ message: string }> {
        const error = await refused(write);
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).toContain('Name the package');
        expect(error.message).toContain('?package=');
        expect(error.message).not.toContain(OFF);
        return error;
    }

    // `skill` is read by package: `packagelessHolderRefusal` finds the
    // environment's own item and answers nothing, so this refusal is the one.
    it.each(['skill', ...NOT_BY_PACKAGE])('%s, the environment\'s own published row beside the package\'s: the save and the discard are refused', async (type) => {
        const d = await arrange(type, [['live', 'active', null], ['liveOff', 'active', OFF], HIDDEN]);
        const before = d.stored();
        expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        await expectNamePackageRefusal(() => d.save());
        await expectNamePackageRefusal(() => d.discard());
        expect(d.stored()).toEqual(before);
    });

    it('dashboard (read by package), an enabled package holding the name with no stored row: the discard finds no draft, the save stores its own', async () => {
        const d = await arrange('dashboard', [HIDDEN]);
        d.engine.registry.registerItem('dashboard', BODIES.dashboard('registered'), 'name', ON);
        expect(await d.discard()).toMatchObject({ success: true, message: `No pending draft for dashboard/${NAME}.` });
        expect(d.stored()).toEqual([`draft:hidden@${OFF}`]);
        await d.save();
        expect(d.stored()).toEqual([`draft:hidden@${OFF}`, 'draft:new@null']);
    });

    it.each(['position', 'form'])('%s, an enabled package shipping the name in code: the discard finds no draft', async (type) => {
        const d = await arrange(type, [HIDDEN], ON);
        expect((await d.preview()).item).toMatchObject({ label: 'shipped' });
        expect(await d.discard()).toMatchObject({ success: true, message: `No pending draft for ${type}/${NAME}.` });
        expect(d.stored()).toEqual([`draft:hidden@${OFF}`]);
    });

    // The package-less row is the disabled package's customization, hidden
    // with it, not the environment's own item: the address stays the
    // package's draft, so the discard is refused, never "no pending draft".
    it.each(['position', 'form'])('%s, a package-less row customizing the item the disabled package ships: the address is unchanged and every door refuses', async (type) => {
        const d = await arrange(type, [['custom', 'active', null], HIDDEN], OFF);
        const before = d.stored();
        await expectNamePackageRefusal(() => d.discard());
        expect(await refused(() => d.save())).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(await refused(d.publish)).toMatchObject({ status: 403, code: 'ITEM_LOCKED' });
        expect(d.stored()).toEqual(before);
    });

    // The save would adopt the package-unbound draft INTO the disabled
    // package (`into`); the discard removes the draft itself (`key`), which
    // the reads serve and no package holds.
    it.each(NOT_BY_PACKAGE)('%s, a package-unbound draft beside the package\'s own published row: the save is refused, the discard removes the draft the reads serve', async (type) => {
        const d = await arrange(type, [['liveOff', 'active', OFF], ['orphan', 'draft', null]]);
        const before = d.stored();
        expect((await d.readDraft()).item).toMatchObject({ label: 'orphan' });
        // The message is about where the save would store it: the reads do show this draft.
        expect((await expectNamePackageRefusal(() => d.save())).message).toContain('would store the draft');
        expect(d.stored()).toEqual(before);
        await d.discard();
        expect(d.stored()).toEqual([`active:liveOff@${OFF}`]);
    });

    it.each<readonly [string, readonly Seed[]]>([
        ['no published row', []],
        ['the environment\'s own published row', [['live', 'active', null]]],
    ])('CONTROL: package, %s: a disable hides no `package` item, so its draft is read, saved, discarded and published as before', async (_cell, beside) => {
        const d = await arrange('package', [...beside, HIDDEN]);
        expect((await d.readDraft()).item).toMatchObject({ description: 'hidden' });
        const live = beside.map(([label, state]) => `${state}:${label}@null`);
        await d.save();
        expect(d.stored()).toEqual([...live, `draft:new@${OFF}`]);
        await d.discard();
        expect(d.stored()).toEqual(live);

        const p = await arrange('package', [...beside, HIDDEN]);
        await p.publish();
        expect(p.stored()).toEqual([`active:hidden@${OFF}`, ...live]);
    });
});

describe('[#43328] the per-item publish naming no package never promotes a draft into a disabled package', () => {
    async function expectPublishRefusal(d: Awaited<ReturnType<typeof arrange>>): Promise<string> {
        const before = d.stored();
        const error = await refused(() => d.publish());
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).not.toContain(OFF);
        expect(d.stored()).toEqual(before);
        return error.message;
    }

    const lone: ReadonlyArray<readonly [string, readonly Seed[]]> = [
        ['no published row', []],
        ['the package\'s own published row', [['liveOff', 'active', OFF]]],
    ];
    for (const [cell, beside] of lone) {
        it.each(['app', ...NOT_BY_PACKAGE])(`%s, ${cell}: 409 with the ?package= remedy, nothing promoted; naming the package publishes the draft`, async (type) => {
            const d = await arrange(type, [...beside, HIDDEN]);
            expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            const message = await expectPublishRefusal(d);
            expect(message).toContain('Name the package this publish is for');
            expect(message).toContain('?package=');
            // A publish naming the package judges this fixture's `view` and
            // `action` drafts against its own objects, and it has none.
            if (type === 'view' || type === 'action') return;
            await d.publish(OFF);
            expect(d.stored()).toEqual([`active:hidden@${OFF}`]);
        });
    }

    it.each(['app', 'page', 'action', 'position', 'form'])('%s, an enabled package shipping the name in code: no draft to publish, as the draft read answers', async (type) => {
        const d = await arrange(type, [HIDDEN], ON);
        expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(await refused(() => d.publish())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(d.stored()).toEqual([`draft:hidden@${OFF}`]);
    });

    // The customization package of the enabled shipper is disabled: the store
    // admits its declared override, so the door itself must not reach it.
    it.each([true, false])('form, a declared override in the shipper\'s customization package (disabled: %s): promoted only while that package is enabled', async (disabled) => {
        const pair = `${ON}.custom`;
        const d = await arrange('form', [], ON);
        d.engine.registry.installPackage({ id: pair, name: 'acmeon_custom', version: '1.0.0', type: 'app', dependencies: { [ON]: '^1.0.0' } } as any, 'authored');
        d.rows.set('override', {
            id: 'override', type: 'form', name: NAME, state: 'draft', package_id: pair, bundle_member: null, version: 1,
            metadata: JSON.stringify({ ...BODIES.form('override'), overrides: { package: ON, basedOn: '1.0.0' } }),
            checksum: 'sha-override', organization_id: null, environment_id: null,
        });
        if (disabled) {
            d.engine.registry.disablePackage(pair);
            expect(await refused(() => d.publish())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            expect(d.stored()).toEqual([`draft:override@${pair}`]);
        } else {
            await d.publish();
            expect(d.stored()).toEqual([`active:override@${pair}`]);
        }
    });

    it('dashboard (read by package), an enabled package holding the name with no stored row: no draft to publish, nothing promoted', async () => {
        const d = await arrange('dashboard', [HIDDEN]);
        d.engine.registry.registerItem('dashboard', BODIES.dashboard('registered'), 'name', ON);
        expect(await refused(() => d.publish())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(d.stored()).toEqual([`draft:hidden@${OFF}`]);
    });

    it.each(['skill', ...NOT_BY_PACKAGE])('%s, the environment\'s own published row beside the package\'s: refused, nothing promoted', async (type) => {
        const d = await arrange(type, [['live', 'active', null], ['liveOff', 'active', OFF], HIDDEN]);
        expect(await expectPublishRefusal(d)).toContain('?package=');
    });

    // The reads serve this draft and it is no package's, so naming the
    // package does not reach it: the remedy is the enable, and it works.
    it.each(NOT_BY_PACKAGE)('%s, a package-unbound draft beside the package\'s own published row: refused with the enable as the remedy', async (type) => {
        const d = await arrange(type, [['liveOff', 'active', OFF], ['orphan', 'draft', null]]);
        const before = d.stored();
        expect((await d.readDraft()).item).toMatchObject({ label: 'orphan' });
        expect(await expectPublishRefusal(d)).toContain('Enable the package');
        expect(await refused(() => d.publish(OFF))).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(d.stored()).toEqual(before);

        d.engine.registry.enablePackage(OFF);
        await d.publish();
        expect(d.stored()).toEqual([`active:orphan@${OFF}`]);
    });

    // An enabled package holds the name too. `registered`: it is authored here;
    // `shipped`: a read-only package's code. The draft of no package is then
    // published as it is without the disabled package's row and draft, but
    // beside that row into the enabled package (epic ruling 6781691009).
    const own: Seed = ['mine', 'draft', null];
    const beside = async (type: string, how: 'registered' | 'shipped', seeds: readonly Seed[]) => {
        const d = await arrange(type, seeds, how === 'shipped' ? ON : undefined);
        if (how === 'registered') d.engine.registry.registerItem(type, BODIES[type]('registered'), 'name', ON);
        return d;
    };
    it('dashboard, registered by an enabled package, a package-unbound draft beside the disabled package\'s own published row and draft: beside the row published into the enabled package, beside the draft alone into none, and the disabled package\'s two stay', async () => {
        const hidden: Seed[] = [['liveOff', 'active', OFF], HIDDEN];
        for (const seeds of [hidden.slice(0, 1), hidden.slice(1), hidden]) {
            const d = await beside('dashboard', 'registered', [...seeds, own]);
            expect((await d.readDraft()).item).toMatchObject({ label: 'mine' });
            await d.publish();
            expect(d.stored()).toEqual([`active:mine@${seeds.some(([, state]) => state === 'active') ? ON : null}`, ...seeds.map(([label, state]) => `${state}:${label}@${OFF}`)].sort());
        }
        const enabled = await beside('dashboard', 'registered', [['liveOff', 'active', OFF], own]);
        enabled.engine.registry.enablePackage(OFF);
        expect(await refused(() => enabled.publish())).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
    });

    it('app, the same: refused as without the disabled package, and nothing promoted', async () => {
        for (const seeds of [[own], [['liveOff', 'active', OFF], HIDDEN, own]] as Seed[][]) {
            const d = await beside('app', 'registered', seeds);
            const before = d.stored();
            expect(await refused(() => d.publish())).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
            expect(d.stored()).toEqual(before);
        }
    });

    it.each(['dashboard', 'app', 'page'])('%s shipped by a read-only package: the publish is refused, nothing promoted', async (type) => {
        for (const seeds of [[['liveOff', 'active', OFF], own], [HIDDEN, own], [['liveOn', 'active', ON], own]] as Seed[][]) {
            const d = await beside(type, 'shipped', seeds);
            const before = d.stored();
            // Beside the disabled package's row the address is the shipper's, as beside the shipper's own row; a dashboard's close answers first.
            const code = type !== 'dashboard' && seeds[0] !== HIDDEN ? 'ITEM_LOCKED' : 'NOT_OVERRIDABLE';
            expect(await refused(() => d.publish())).toMatchObject({ status: 403, code });
            expect(d.stored()).toEqual(before);
        }
    });

    it.each(['app', ...NOT_BY_PACKAGE])('CONTROL: %s, enabled again, the publish naming no package promotes the package\'s draft as before', async (type) => {
        const d = await arrange(type, [HIDDEN]);
        d.engine.registry.enablePackage(OFF);
        await d.publish();
        expect(d.stored()).toEqual([`active:hidden@${OFF}`]);
    });

    it('CONTROL: a publish with no draft keeps its NO_DRAFT beside the disabled package\'s row', async () => {
        const d = await arrange('view', [['liveOff', 'active', OFF]]);
        expect(await refused(() => d.publish())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
    });
});

describe('[#42953] the publish-mode save naming no package never writes a published row a disable hides', () => {
    const live: Seed = ['liveOff', 'active', OFF];
    const own: Seed = ['live', 'active', null];
    const ALSO_BY_NAME = ['translation', 'capability', 'form', 'object'];

    async function expectSaveRefusal(d: Awaited<ReturnType<typeof arrange>>, remedy: string) {
        const before = d.stored();
        const error = await refused(() => d.put());
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).toContain(remedy);
        expect(error.message).not.toContain(OFF);
        expect(d.stored()).toEqual(before);
    }

    it.each(['app', 'skill', ...NOT_BY_PACKAGE, ...ALSO_BY_NAME])('%s, the disabled package\'s own row: 409 with the ?package= remedy, the row unchanged', async (type) => {
        await expectSaveRefusal(await arrange(type, [live]), 'Name the package this save is for');
    });

    it.each(['position', 'doc', 'capability'])('%s: naming the package writes its row', async (type) => {
        const d = await arrange(type, [live]);
        await d.put(OFF);
        expect(d.stored()).toEqual([`active:new@${OFF}`]);
    });

    it('CONTROL: capability, an enabled package shipping the name in code beside the disabled package\'s row: the sealed item\'s own 403', async () => {
        const d = await arrange('capability', [live], ON);
        const before = d.stored();
        expect(await refused(() => d.put())).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        expect(d.stored()).toEqual(before);
    });

    // The read and the list show neither row, so a save that answered success changed what nobody sees.
    it.each(['app', 'skill', ...NOT_BY_PACKAGE, 'capability', 'translation', 'flow', 'permission'])('%s, a row of no package beside it: 409 with the enable as the remedy, both rows unchanged', async (type) => {
        for (const seeds of [[own, live], [live, own]]) {
            const d = await arrange(type, seeds);
            expect((await d.read())?.item).toBeUndefined();
            await expectSaveRefusal(d, 'Enable the package');
            // The remedy it states: the same save is no longer refused as hidden.
            d.engine.registry.enablePackage(OFF);
            // This fixture's `view`, `action` and `flow` then fail their own content check, as in the publish above,
            // and its two positions of one name are two definitions of it (ADR-0150 D7).
            const again = await d.put().then(() => 'saved', (error: any) => error.code);
            expect(again).toBe(['view', 'action', 'flow'].includes(type) ? 'INVALID_METADATA'
                : type === 'position' ? 'NAMESPACE_CONFLICT' : 'saved');
        }
    });

    // The read of an object asks which package its registered name belongs to: the first row hydrated.
    it('object, a row of no package beside it: refused with the enable where the read answers the disabled package, never where it does not', async () => {
        const hidden = await arrange('object', [live, own]);
        expect(await refused(hidden.read)).toMatchObject({ code: 'OBJECT_PACKAGE_DISABLED' });
        await expectSaveRefusal(hidden, 'Enable the package');
        const served = await arrange('object', [own, live]);
        expect((await served.read())?.item).toBeDefined();
        // This fixture's object then fails its own content check.
        expect(await refused(() => served.put())).toMatchObject({ code: 'INVALID_METADATA' });
    });

    // One type read by package, two that are not.
    it.each(['dashboard', 'view', 'translation'])('CONTROL: %s, a row of no package beside it while an enabled package with no row holds the name: the save edits the row the read serves', async (type) => {
        for (const seeds of [[own, live], [live, own]]) {
            const d = await arrange(type, seeds, undefined, ON);
            expect((await d.read())?.item).toMatchObject({ label: 'live' });
            await d.put();
            expect(d.stored()).toEqual([`active:liveOff@${OFF}`, 'active:new@null']);
            expect((await d.read())?.item).toMatchObject({ label: 'new' });
        }
    });

    it.each(['skill', 'doc'])('CONTROL: %s, an enabled package\'s row beside it takes the save, the hidden one stays', async (type) => {
        const d = await arrange(type, [live, ['liveOn', 'active', ON]]);
        await d.put();
        expect(d.stored()).toEqual([`active:liveOff@${OFF}`, `active:new@${ON}`]);
    });

    // [ADR-0150 D7] A position's name has one definition, and a disabled package still holds its own.
    it('position, an enabled package\'s row beside it: the save is refused naming the holder, both rows unchanged', async () => {
        const d = await arrange('position', [live, ['liveOn', 'active', ON]]);
        const before = d.stored();
        const error = await refused(() => d.put());
        expect(error).toMatchObject({ status: 422, code: 'NAMESPACE_CONFLICT' });
        expect(error.message).toContain(OFF);
        expect(d.stored()).toEqual(before);
    });

    it.each(['skill', 'position', 'doc', 'capability'])('CONTROL: %s, the environment\'s own row alone, or the package enabled again: written as before', async (type) => {
        const alone = await arrange(type, [own]);
        await alone.put();
        expect(alone.stored()).toEqual(['active:new@null']);
        const again = await arrange(type, [live]);
        again.engine.registry.enablePackage(OFF);
        await again.put();
        expect(again.stored()).toEqual([`active:new@${OFF}`]);
    });

    it('CONTROL: package, which a disable never hides: the save writes its row', async () => {
        const d = await arrange('package', [live]);
        await d.put();
        expect(d.stored()).toEqual([`active:new@${OFF}`]);
    });
});

describe('[#44182] the rollback naming no package never writes a published row a disable hides', () => {
    const live: Seed = ['liveOff', 'active', OFF];
    const own: Seed = ['live', 'active', null];
    const VERSION = 7;
    /** The rollback door takes `?package=` for these (the last four since #43742)… */
    const BY_PACKAGE = ['action', 'doc', 'view', 'position', 'translation', 'form'];
    /** …and answers it `400` for these. */
    const BY_NAME = ['object', 'capability'];

    /** {@link arrange}, plus one stored version, `old`, which `holder` wrote and could write again. */
    async function arrangeVersion(type: string, holder: string | null, ...args: [readonly Seed[], string?, string?]) {
        const d = await arrange(type, ...args);
        const objectName = holder === null ? 'acmeoff_task' : `${holder === OFF ? 'acmeoff' : 'acmeon'}_own`;
        if (holder !== null) {
            d.engine.registry.registerObject({ name: objectName, label: 'Own', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } } as any, holder);
        }
        const fits: Row = type === 'view' || type === 'form' ? { object: objectName }
            : type === 'action' ? { objectName }
                : type === 'object' ? { sharingModel: 'private' } : {};
        d.stores.set('sys_metadata_history', new Map([['v', {
            id: 'v', type, name: NAME, version: VERSION, event_seq: VERSION, operation_type: 'update', bundle_member: null,
            package_id: holder, metadata: JSON.stringify({ ...BODIES[type]('old'), ...fits }), checksum: 'sha-old',
            organization_id: null, environment_id: null,
        }]]));
        return d;
    }

    async function expectRollbackRefusal(d: Awaited<ReturnType<typeof arrange>>): Promise<string> {
        const before = d.stored();
        const error = await refused(() => d.rollback(VERSION));
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).not.toContain(OFF);
        // The REST door cuts a client message at 500 characters.
        expect(error.message.length).toBeLessThan(500);
        expect(d.stored()).toEqual(before);
        expect(d.stores.get('sys_metadata_history')?.size).toBe(1);
        return error.message;
    }

    it.each(BY_PACKAGE)('%s, the disabled package\'s own row: 409 with the ?package= remedy, nothing written; that rollback restores the row', async (type) => {
        const d = await arrangeVersion(type, OFF, [live]);
        expect(await expectRollbackRefusal(d)).toContain('?package=');
        await d.rollback(VERSION, OFF);
        expect(d.stored()).toEqual([`active:old@${OFF}`]);
    });

    it.each(BY_NAME)('%s, the disabled package\'s own row: 409 with the enable as the remedy, never ?package=, which the door refuses; enabled, the same rollback restores the row', async (type) => {
        for (const seeds of [[live], [own, live], [live, own]]) {
            const d = await arrangeVersion(type, OFF, seeds);
            const before = d.stored();
            const message = await expectRollbackRefusal(d);
            expect(message).toContain('Enable the disabled package');
            expect(message).not.toContain('?package=');
            expect(await refused(() => d.rollback(VERSION, OFF))).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
            expect(d.stored()).toEqual(before);
            d.engine.registry.enablePackage(OFF);
            await d.rollback(VERSION);
            expect(d.stored()).toEqual(before.map((row) => row.replace('liveOff', 'old')));
        }
    });

    // Read by package, and an enabled package ships the name: `packagelessHolderRefusal` finds a holder and answers nothing.
    it.each(['app', 'skill', 'action'])('%s, an enabled package shipping the name in code: 409 with the ?package= remedy, which works', async (type) => {
        const d = await arrangeVersion(type, OFF, [live], ON);
        expect(await expectRollbackRefusal(d)).toContain('?package=');
        await d.rollback(VERSION, OFF);
        expect(d.stored()).toEqual([`active:old@${OFF}`]);
    });

    // [#43742] With more than one holder's row stored, none of them is the address, disabled or not.
    it.each(BY_PACKAGE)('%s, a disabled package\'s row beside an enabled one\'s: refused naming both, whichever was stored first; a version the disabled package wrote never lands in the enabled one\'s row', async (type) => {
        const on: Seed = ['liveOn', 'active', ON];
        for (const holder of [OFF, ON]) {
            for (const seeds of [[live, on], [on, live]]) {
                const d = await arrangeVersion(type, holder, seeds);
                const before = d.stored();
                const other = holder === OFF ? ON : OFF;
                expect(await refused(() => d.rollback(VERSION))).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT', refusal: { reason: 'ambiguous-in-environment' } });
                expect(await refused(() => d.rollback(VERSION, other))).toMatchObject({ status: 404, code: 'VERSION_NOT_FOUND' });
                expect(d.stored()).toEqual(before);
                // A position's name has one definition: while the other row holds it, naming the holder restores nothing.
                if (type === 'position') {
                    expect(await refused(() => d.rollback(VERSION, holder))).toMatchObject({ status: 422, code: 'NAMESPACE_CONFLICT' });
                    expect(d.stored()).toEqual(before);
                    continue;
                }
                await d.rollback(VERSION, holder);
                expect(d.stored()).toEqual(before.map((row) => (row.endsWith(`@${holder}`) ? `active:old@${holder}` : row)).sort());
            }
        }
    });

    it.each(BY_PACKAGE)('%s, a row of no package beside the rows of two disabled packages, or beside one while an enabled package holds the name: refused naming the holders, nothing written', async (type) => {
        const three = await arrangeVersion(type, null, [own, live, ['liveOn', 'active', ON]]);
        three.engine.registry.disablePackage(ON);
        for (const d of [three, await arrangeVersion(type, null, [live, own], undefined, ON), await arrangeVersion(type, null, [own, live], undefined, ON)]) {
            const before = d.stored();
            expect(await refused(() => d.rollback(VERSION))).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT', refusal: { reason: 'ambiguous-in-environment' } });
            expect(d.stored()).toEqual(before);
        }
    });

    it('CONTROL: object, an enabled package\'s row beside it takes the rollback, whichever row was stored first', async () => {
        const on: Seed = ['liveOn', 'active', ON];
        for (const seeds of [[live, on], [on, live]]) {
            const d = await arrangeVersion('object', ON, seeds);
            await d.rollback(VERSION);
            expect(d.stored()).toEqual([`active:liveOff@${OFF}`, `active:old@${ON}`]);
        }
    });

    it.each([...BY_PACKAGE, ...BY_NAME])('CONTROL: %s, the environment\'s own row alone, or the package enabled again: restored as before', async (type) => {
        const alone = await arrangeVersion(type, null, [own]);
        await alone.rollback(VERSION);
        expect(alone.stored()).toEqual(['active:old@null']);
        const again = await arrangeVersion(type, OFF, [live]);
        again.engine.registry.enablePackage(OFF);
        await again.rollback(VERSION);
        expect(again.stored()).toEqual([`active:old@${OFF}`]);
    });

    it('CONTROL: a deleted item is restored as before: into the enabled package its version records, into none where that package is disabled', async () => {
        for (const [type, holder, into] of [['doc', ON, ON], ['doc', OFF, 'null'], ['position', OFF, 'null']] as const) {
            const d = await arrangeVersion(type, holder, []);
            await d.rollback(VERSION);
            expect(d.stored()).toEqual([`active:old@${into}`]);
        }
    });

    it('CONTROL: package, which a disable never hides: the rollback writes its row', async () => {
        const d = await arrangeVersion('package', OFF, [live]);
        await d.rollback(VERSION);
        expect(d.stored()).toEqual([`active:old@${OFF}`]);
    });

    it('a rollback refused for another reason keeps that answer', async () => {
        const answers = async (d: Awaited<ReturnType<typeof arrange>>, expected: object, toVersion = VERSION) => {
            const before = d.stored();
            expect(await refused(() => d.rollback(toVersion))).toMatchObject(expected);
            expect(d.stored()).toEqual(before);
        };
        const on: Seed = ['liveOn', 'active', ON];
        // An item an enabled package ships in code, or the disabled one does, is sealed.
        for (const type of ['object', 'position', 'form', 'doc']) await answers(await arrangeVersion(type, OFF, [live], ON), { status: 403, code: 'NOT_OVERRIDABLE' });
        await answers(await arrangeVersion('doc', OFF, [live], OFF), { status: 403, code: 'ITEM_LOCKED' });
        // Two rows of a type the door addresses by package: refused naming both holders.
        for (const type of BY_PACKAGE) {
            for (const beside of [on, own]) await answers(await arrangeVersion(type, OFF, [live, beside]), { status: 409, refusal: { reason: 'ambiguous-in-environment' } });
        }
        // A security catalog name another package holds, a body its own check refuses, and no such version.
        await answers(await arrangeVersion('capability', OFF, [live], ON), { status: 422, code: 'NAMESPACE_CONFLICT' });
        const misfit = await arrangeVersion('view', OFF, [live]);
        misfit.stores.get('sys_metadata_history')!.get('v')!.metadata = JSON.stringify(BODIES.view('old'));
        await answers(misfit, { status: 422, code: 'INVALID_METADATA' });
        for (const type of [...BY_PACKAGE, ...BY_NAME]) await answers(await arrangeVersion(type, OFF, [live]), { status: 404, code: 'VERSION_NOT_FOUND' }, 99);
    }, 20_000);
});

describe('[#43855] with every holder disabled, a write naming no package never reaches or stores what no read shows', () => {
    const VERSION = 7;
    const PAIR_DRAFT: Seed = ['pairDraft', 'draft', PAIR];
    const PAIR_ROW: Seed = ['pairRow', 'active', PAIR];
    const ENV_DRAFT: Seed = ['envDraft', 'draft', null];
    const ENV_ROW: Seed = ['envRow', 'active', null];
    type Door = 'save' | 'put' | 'publish' | 'discard' | 'remove' | 'rollback';
    /** What a door answers: the remedy of its `409`, or the answer it gives with nothing there to reach. */
    type Answer = 'name' | 'enable' | 'NO_DRAFT' | 'no-op';
    type Fixture = Awaited<ReturnType<typeof arrange>>;

    /** The name held by OFF, authored (`registered`) or in code (`shipped`), with one stored version per row's package. */
    async function held(type: string, seeds: readonly Seed[], how: 'registered' | 'shipped' = 'registered', recorded?: string | null): Promise<Fixture> {
        const d = await arrange(type, seeds, how === 'shipped' ? OFF : undefined, how === 'registered' ? OFF : undefined);
        const owner = recorded !== undefined ? recorded : seeds.find(([, state]) => state === 'active')?.[2] ?? null;
        d.stores.set('sys_metadata_history', new Map([['v', {
            id: 'v', type, name: NAME, version: VERSION, event_seq: VERSION, operation_type: 'update', bundle_member: null,
            package_id: owner, metadata: JSON.stringify(BODIES[type]('old')), checksum: 'sha-old', organization_id: null, environment_id: null,
        }]]));
        return d;
    }
    const run = (d: Fixture, door: Door, packageId?: string) => (door === 'rollback' ? d.rollback(VERSION, packageId) : d[door](packageId));

    async function expectAnswer(d: Fixture, door: Door, answer: Answer) {
        const before = d.stored();
        if (answer === 'no-op') {
            expect(await run(d, door)).toMatchObject({ success: true });
        } else {
            const error = await refused(() => run(d, door));
            if (answer === 'NO_DRAFT') expect(error).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            else {
                expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                expect(error.message).toContain(answer === 'name' ? 'Name the package' : 'Enable the package');
                expect(error.message).not.toContain(OFF);
                // The REST door cuts a client message at 500 characters.
                expect(error.message.length).toBeLessThan(500);
            }
        }
        expect(d.stored()).toEqual(before);
    }

    async function expectNothingRead(d: Fixture) {
        expect((await d.read())?.item).toBeUndefined();
        expect(await d.list()).toEqual([]);
        expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
    }

    const states: ReadonlyArray<readonly [string, readonly Seed[], Record<Door, Answer>]> = [
        ['a draft in its pair', [PAIR_DRAFT], { save: 'name', put: 'name', publish: 'name', discard: 'name', remove: 'no-op', rollback: 'enable' }],
        ['a draft of no package', [ENV_DRAFT], { save: 'enable', put: 'name', publish: 'enable', discard: 'enable', remove: 'no-op', rollback: 'enable' }],
        ['a row of no package', [ENV_ROW], { save: 'enable', put: 'enable', publish: 'NO_DRAFT', discard: 'no-op', remove: 'enable', rollback: 'enable' }],
        ['a row and a draft of no package', [ENV_ROW, ENV_DRAFT], { save: 'enable', put: 'enable', publish: 'enable', discard: 'enable', remove: 'enable', rollback: 'enable' }],
        ['nothing stored', [], { save: 'name', put: 'name', publish: 'NO_DRAFT', discard: 'no-op', remove: 'no-op', rollback: 'enable' }],
    ];
    for (const [state, seeds, answers] of states) {
        it.each(['view', 'translation'])(`%s, ${state}: nothing is read, and each door refuses with the remedy that works, or finds nothing`, async (type) => {
            const d = await held(type, seeds);
            await expectNothingRead(d);
            for (const [door, answer] of Object.entries(answers) as [Door, Answer][]) await expectAnswer(d, door, answer);
        }, 20_000);

        it.each(['view', 'translation'])(`CONTROL: %s, ${state}, the package enabled: each refused door acts`, async (type) => {
            for (const [door, answer] of Object.entries(answers) as [Door, Answer][]) {
                if (answer !== 'name' && answer !== 'enable') continue;
                const d = await held(type, seeds);
                d.engine.registry.enablePackage(OFF);
                const before = d.stored();
                await run(d, door);
                expect(d.stored()).not.toEqual(before);
            }
        }, 20_000);
    }

    it('translation, a row in its pair: the save, the draft save and the rollback are refused, and naming the pair does each', async () => {
        for (const [door, after] of [
            ['put', [`active:new@${PAIR}`]],
            ['save', [`active:pairRow@${PAIR}`, `draft:new@${PAIR}`]],
            ['rollback', [`active:old@${PAIR}`]],
        ] as const) {
            const d = await held('translation', [PAIR_ROW]);
            await expectNothingRead(d);
            await expectAnswer(d, door, 'name');
            await run(d, door, PAIR);
            expect(d.stored()).toEqual(after);
        }
    });

    it.each(['form', 'doc'])('%s, a row in its pair: the rollback is refused, and naming the pair restores it', async (type) => {
        const d = await held(type, [PAIR_ROW]);
        if (type === 'form') {
            // The version's form is on an object its base ships: on any other it is refused (#47977).
            d.engine.registry.registerObject({ name: 'acmeoff_own', label: 'Own', sharingModel: 'private', fields: { name: { type: 'text', label: 'Name' } } } as any, OFF);
            d.stores.get('sys_metadata_history')!.get('v')!.metadata = JSON.stringify({ ...BODIES.form('old'), object: 'acmeoff_own' });
        }
        await expectAnswer(d, 'rollback', 'name');
        await d.rollback(VERSION, PAIR);
        expect(d.stored()).toEqual([`active:old@${PAIR}`]);
    });

    it('translation, a draft in its pair: naming the pair saves, publishes and discards it', async () => {
        for (const [door, after] of [['save', [`draft:new@${PAIR}`]], ['publish', [`active:pairDraft@${PAIR}`]], ['discard', []]] as const) {
            const d = await held('translation', [PAIR_DRAFT]);
            await run(d, door, PAIR);
            expect(d.stored()).toEqual(after);
        }
    });

    it.each([
        ['position', 'registered'], ['position', 'shipped'], ['form', 'registered'], ['form', 'shipped'], ['view', 'shipped'],
    ] as const)('%s (%s): the discard of the hidden draft is refused, the pair\'s with ?package= as the remedy, the one of no package with the enable', async (type, how) => {
        const pair = await held(type, [PAIR_DRAFT], how);
        await expectNothingRead(pair);
        await expectAnswer(pair, 'discard', 'name');
        await pair.discard(PAIR);
        expect(pair.stored()).toEqual([]);

        const env = await held(type, [ENV_DRAFT], how);
        await expectAnswer(env, 'discard', 'enable');
        env.engine.registry.enablePackage(OFF);
        await env.discard();
        expect(env.stored()).toEqual([]);
    });

    it.each([
        ['position', 'registered'], ['position', 'shipped'], ['form', 'registered'], ['form', 'shipped'],
    ] as const)('%s (%s), a row of no package: the delete is refused with the enable, and acts once enabled', async (type, how) => {
        const d = await held(type, [ENV_ROW], how);
        await expectNothingRead(d);
        await expectAnswer(d, 'remove', 'enable');
        d.engine.registry.enablePackage(OFF);
        await d.remove();
        expect(d.stored()).toEqual([]);
    });

    it.each(['view', 'translation', 'position', 'form'])('%s, a row in its pair: the delete is refused, and naming the pair does it', async (type) => {
        const d = await held(type, [PAIR_ROW]);
        const error = await refused(() => d.remove());
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(error.message).not.toContain(OFF);
        expect(d.stored()).toEqual([`active:pairRow@${PAIR}`]);
        await d.remove(PAIR);
        expect(d.stored()).toEqual([]);
    });

    it('CONTROL: translation, a row of no package under a name no package holds, or an enabled one holds: the delete removes it', async () => {
        const own = await arrange('translation', [ENV_ROW]);
        await own.remove();
        expect(own.stored()).toEqual([]);
        const beside = await arrange('translation', [ENV_ROW], undefined, ON);
        await beside.remove();
        expect(beside.stored()).toEqual([]);
    });

    it('view, shipped, a draft in its pair: the save never stores a row of no package, and the undeclared draft keeps the override gate\'s 403', async () => {
        const d = await held('view', [PAIR_DRAFT], 'shipped');
        await expectAnswer(d, 'put', 'name');
        for (const door of ['save', 'publish'] as const) {
            expect(await refused(() => run(d, door))).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
        }
        expect(d.stored()).toEqual([`draft:pairDraft@${PAIR}`]);
    });

    it('form, shipped, a declared override in its pair: the publish is refused, and promotes it once the package is enabled', async () => {
        const d = await held('form', [PAIR_DRAFT], 'shipped');
        const draft = d.rows.get('pairDraft')!;
        draft.metadata = JSON.stringify({ ...BODIES.form('pairDraft'), overrides: { package: OFF, basedOn: '1.0.0' } });
        await expectAnswer(d, 'publish', 'name');
        d.engine.registry.enablePackage(OFF);
        await d.publish();
        expect(d.stored()).toEqual([`active:pairDraft@${PAIR}`]);
    });

    it('CONTROL: translation, an enabled package holding the name through a stored row alone: the save writes that row', async () => {
        const d = await held('translation', [['liveOn', 'active', ON]]);
        await d.put();
        expect(d.stored()).toEqual([`active:new@${ON}`]);
    });

    // The version, not a stored row, names the pair, which is never disabled itself.
    it('translation, a deleted item whose version records the pair: the rollback is refused, and restores it there once the package is enabled', async () => {
        const d = await held('translation', [], 'registered', PAIR);
        d.engine.registry.installPackage({ id: PAIR, name: 'acmeoff_custom', version: '1.0.0', type: 'app', dependencies: { [OFF]: '^1.0.0' } } as any, 'authored');
        await expectNothingRead(d);
        await expectAnswer(d, 'rollback', 'enable');
        d.engine.registry.enablePackage(OFF);
        await d.rollback(VERSION);
        expect(d.stored()).toEqual([`active:old@${PAIR}`]);
    });

    it('CONTROL: translation, a deleted item whose version records an enabled package: the rollback restores it there', async () => {
        const d = await held('translation', [], 'registered', ON);
        await d.rollback(VERSION);
        expect(d.stored()).toEqual([`active:old@${ON}`]);
    });
});

describe('[#44343, #44158, #44156] beside a disabled package\'s stored row, the read naming no package answers what the list answers, in every load order', () => {
    const LIVE_ENV: Seed = ['env', 'active', null];
    const LIVE_OFF: Seed = ['liveOff', 'active', OFF];
    const LIVE_ON: Seed = ['liveOn', 'active', ON];
    /** Every order of `seeds`: rows are loaded in the order they are stored. */
    const orders = (seeds: readonly Seed[]): Seed[][] => seeds.length < 2 ? [[...seeds]]
        : seeds.flatMap((seed, i) => orders([...seeds.slice(0, i), ...seeds.slice(i + 1)]).map((rest) => [seed, ...rest]));
    type Arranged = Awaited<ReturnType<typeof arrange>>;
    /** The label and package the plain read, the layered read and the list answer; `null` for no item. */
    async function answers(d: Arranged, type: string) {
        const item = await d.read().then((r: any) => r?.item ?? null, (e: any) => { if (e?.status === 404) return null; throw e; });
        const layers = await d.layers().then((r: any) => r?.effective ?? null, (e: any) => { if (e?.status === 404) return null; throw e; });
        const listed = (await d.list()).map((i: any) => `${i.label}@${i._packageId === 'sys_metadata' ? null : i._packageId ?? null}`);
        expect(listed.length, `${type}: one listed item at most`).toBeLessThan(2);
        const stamp = item?._packageId === 'sys_metadata' ? null : item?._packageId ?? null;
        return { read: item && `${item.label}@${stamp}`, layers: layers?.label ?? null, list: listed[0] ?? null };
    }
    const servesOn = { read: `liveOn@${ON}`, layers: 'liveOn', list: `liveOn@${ON}` };
    const TYPES = ['view', 'translation', 'position', 'capability', 'doc', 'form', 'action', 'dashboard', 'page'];

    it.each(TYPES)('%s, an enabled package\'s row beside it, a row of no package too or not: the enabled package\'s item', async (type) => {
        for (const seeds of [...orders([LIVE_OFF, LIVE_ON]), ...orders([LIVE_ENV, LIVE_OFF, LIVE_ON])]) {
            const d = await arrange(type, seeds);
            expect(await answers(d, type), seeds.map(([label]) => label).join()).toEqual(servesOn);
        }
    }, 30_000);

    it.each(TYPES)('%s, a second disabled package\'s row and a row of no package beside it: no item, and the row returns with its package', async (type) => {
        for (const seeds of orders([LIVE_ENV, LIVE_OFF, LIVE_ON])) {
            const d = await arrange(type, seeds);
            d.engine.registry.disablePackage(ON);
            const order = seeds.map(([label]) => label).join();
            expect(await d.list(), order).toEqual([]);
            expect((await d.read().catch((e: any) => { expect(e).toMatchObject({ status: 404 }); }))?.item ?? null, order).toBeNull();
            d.engine.registry.enablePackage(ON);
            expect(await answers(d, type), order).toEqual(servesOn);
        }
    }, 30_000);

    it('object, the environment\'s own row loaded before the disabled package\'s: the environment\'s object, never the package\'s body', async () => {
        const d = await arrange('object', [LIVE_ENV, LIVE_OFF]);
        expect(await answers(d, 'object')).toEqual({ read: 'env@null', layers: 'env', list: 'env@null' });
    });

    // The delete asks which row the read serves, so it follows the read.
    it.each(['view', 'translation', 'position', 'page'])('%s, a row of no package beside two disabled packages\' rows: the delete is refused in every load order, and removes nothing', async (type) => {
        for (const seeds of orders([LIVE_ENV, LIVE_OFF, LIVE_ON])) {
            const d = await arrange(type, seeds);
            d.engine.registry.disablePackage(ON);
            const before = d.stored();
            expect(await refused(() => d.remove()), seeds.map(([label]) => label).join()).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(d.stored()).toEqual(before);
        }
    }, 30_000);

    it.each(['view', 'action'])('%s, a row of no package beside a disabled and an enabled package\'s rows: the delete removes the enabled package\'s row, which the read serves, in every load order, and no other', async (type) => {
        for (const seeds of orders([LIVE_ENV, LIVE_OFF, LIVE_ON])) {
            const d = await arrange(type, seeds);
            expect((await d.read()).item).toMatchObject({ label: 'liveOn' });
            await d.remove();
            expect(d.stored(), seeds.map(([label]) => label).join()).toEqual(['active:env@null', `active:liveOff@${OFF}`]);
        }
    }, 30_000);

    it('object, the environment\'s own row beside one or two disabled packages\' rows: the delete is refused, and removes nothing', async () => {
        for (const seeds of [[LIVE_ENV, LIVE_OFF], [LIVE_OFF, LIVE_ENV], ...orders([LIVE_ENV, LIVE_OFF, LIVE_ON])]) {
            const d = await arrange('object', seeds);
            d.engine.registry.disablePackage(ON);
            const before = d.stored();
            expect(await refused(() => d.remove()), seeds.map(([label]) => label).join()).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
            expect(d.stored()).toEqual(before);
        }
    }, 20_000);

    // What removes the row the delete above refuses: every package's row first, each by naming its package.
    it.each(['view', 'action', 'page', 'object'])('%s, the refused delete removes the row of no package once each package\'s row is deleted by naming it, and not by enabling the packages', async (type) => {
        for (const seeds of orders([LIVE_ENV, LIVE_OFF, LIVE_ON])) {
            const d = await arrange(type, seeds);
            d.engine.registry.disablePackage(ON);
            for (const id of [OFF, ON]) await d.remove(id);
            expect(d.stored()).toEqual(['active:env@null']);
            await d.remove();
            expect(d.stored()).toEqual([]);
            const enabled = await arrange(type, seeds);
            enabled.engine.registry.enablePackage(OFF);
            expect(await refused(() => enabled.remove())).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        }
    }, 30_000);

    describe('the other doors that take the enabled package\'s address', () => {
        const DRAFT_ENV: Seed = ['draftEnv', 'draft', null];
        const DRAFT_ON: Seed = ['draftOn', 'draft', ON];
        const DRAFT_PAIR: Seed = ['draftPair', 'draft', PAIR];
        const PAIR_ROW: Seed = ['pairRow', 'active', PAIR];
        // `dashboard` is read by package: it answered so before, and the others now answer as it does.
        const DRAFTED = ['view', 'translation', 'position', 'capability', 'doc', 'form', 'action', 'dashboard'];

        it.each(DRAFTED)('%s: the draft read and the preview show the enabled package\'s draft, never the draft of no package or of the disabled package\'s pair', async (type) => {
            for (const live of [...orders([LIVE_OFF, LIVE_ON]), ...orders([LIVE_ENV, LIVE_OFF, LIVE_ON])]) {
                const order = live.map(([label]) => label).join();
                for (const drafts of [[DRAFT_ENV, DRAFT_ON], [DRAFT_ON, DRAFT_PAIR]]) {
                    const d = await arrange(type, [...live, ...drafts]);
                    expect((await d.readDraft()).item, order).toMatchObject({ label: 'draftOn', _packageId: ON });
                    expect((await d.preview()).item, order).toMatchObject({ label: 'draftOn', _packageId: ON });
                }
                const d = await arrange(type, [...live, DRAFT_PAIR]);
                expect(await refused(d.readDraft), order).toMatchObject({ status: 404, code: 'NO_DRAFT' });
                expect((await d.preview()).item, order).toMatchObject({ label: 'liveOn', _packageId: ON });
            }
        }, 60_000);

        // The enabled package's own pair stores a draft and no published row, so the name still has one enabled holder.
        it.each(DRAFTED)('%s: a draft of the enabled package\'s own pair, which stores no published row: not shown, and never beside the package\'s own draft, exactly as with no disabled package\'s row', async (type) => {
            const DRAFT_ON_PAIR: Seed = ['draftOnPair', 'draft', `${ON}.custom`];
            const shown = async (seeds: readonly Seed[]) => {
                const d = await arrange(type, seeds);
                d.engine.registry.installPackage({ id: `${ON}.custom`, name: 'acmeon_custom', version: '1.0.0', type: 'app', dependencies: { [ON]: '^1.0.0' } } as any, 'authored');
                const answer = (run: () => Promise<any>) => run().then((r: any) => r?.item?.label ?? null, (e: any) => `${e?.status} ${e?.code}`);
                return { draft: await answer(d.readDraft), preview: await answer(d.preview) };
            };
            for (const [drafts, expected] of [
                [[DRAFT_ON_PAIR], { draft: '404 NO_DRAFT', preview: 'liveOn' }],
                [[DRAFT_ON, DRAFT_ON_PAIR], { draft: 'draftOn', preview: 'draftOn' }],
            ] as const) {
                expect(await shown([LIVE_ON, ...drafts])).toEqual(expected);
                for (const live of [...orders([LIVE_OFF, LIVE_ON]), ...orders([LIVE_ENV, LIVE_OFF, LIVE_ON])]) {
                    expect(await shown([...live, ...drafts]), live.map(([label]) => label).join()).toEqual(expected);
                }
            }
        }, 60_000);

        it.each(['view', 'action'])('%s: the discard removes the draft the draft read shows, one at a time', async (type) => {
            for (const live of orders([LIVE_OFF, LIVE_ON])) {
                const d = await arrange(type, [...live, DRAFT_ENV, DRAFT_ON]);
                const published = d.stored().filter((row) => row.startsWith('active:'));
                await d.discard();
                expect(d.stored()).toEqual([...published, 'draft:draftEnv@null']);
                expect((await d.readDraft()).item).toMatchObject({ label: 'draftEnv' });
                await d.discard();
                expect(d.stored()).toEqual(published);
            }
        });

        it('an action the enabled package ships in code: the draft read and the preview show the draft they show with no disabled package\'s row, beside hidden rows alone that package\'s own first, and never the disabled package\'s pair\'s', async () => {
            const shown = async (seeds: readonly Seed[]) => {
                const d = await arrange('action', seeds, ON);
                const at = (r: any) => ({ label: r?.item?.label, packageId: r?.item?._packageId === 'sys_metadata' ? null : r?.item?._packageId ?? null });
                const answer = (run: () => Promise<any>) => run().then(at, (e: any) => ({ status: e?.status, code: e?.code }));
                return { draft: await answer(d.readDraft), preview: await answer(d.preview) };
            };
            const none = { draft: { status: 404, code: 'NO_DRAFT' }, preview: { label: 'shipped', packageId: ON } };
            const both = (label: string, packageId: string | null) => ({ draft: { label, packageId }, preview: { label, packageId } });
            for (const [drafts, expected] of [
                [[DRAFT_ON], both('draftOn', ON)],
                [[DRAFT_ENV], both('draftEnv', null)],
                [[DRAFT_ENV, DRAFT_ON], both('draftEnv', null)],
                [[DRAFT_ENV, DRAFT_PAIR], both('draftEnv', null)],
                [[DRAFT_ON, DRAFT_PAIR], both('draftOn', ON)],
                [[DRAFT_PAIR], none],
            ] as const) {
                const label = drafts.map(([l]) => l).join();
                expect(await shown(drafts.filter((seed) => seed !== DRAFT_PAIR)), label).toEqual(expected);
                for (const live of [...orders([LIVE_OFF, PAIR_ROW]), ...orders([LIVE_ENV, LIVE_OFF, PAIR_ROW])]) {
                    // Beside hidden rows alone the address is the shipper's (epic ruling 6781691009).
                    const own = !live.includes(LIVE_ENV) && (drafts as readonly Seed[]).includes(DRAFT_ON);
                    expect(await shown([...live, ...drafts]), `${live.map(([l]) => l).join()} + ${label}`).toEqual(own ? both('draftOn', ON) : expected);
                }
            }
        }, 30_000);

        it.each(DRAFTED)('CONTROL: %s, a draft of no package alone: the draft read and the preview show it as before, with no enabled holder too', async (type) => {
            for (const live of [[LIVE_OFF], ...orders([LIVE_ENV, LIVE_OFF]), ...orders([LIVE_OFF, LIVE_ON])]) {
                const d = await arrange(type, [...live, DRAFT_ENV]);
                const order = live.map(([label]) => label).join();
                expect((await d.readDraft()).item, order).toMatchObject({ label: 'draftEnv' });
                expect((await d.preview()).item, order).toMatchObject({ label: 'draftEnv' });
            }
        }, 30_000);

        /** Every load order of the published rows, a pair's row among them, a row of no package too or not. */
        const pairedOrders = () => [...orders([LIVE_OFF, LIVE_ON, PAIR_ROW]), ...orders([LIVE_ENV, LIVE_OFF, LIVE_ON, PAIR_ROW])];

        it.each(['view', 'translation', 'doc', 'action'])('%s, a row of the disabled package\'s pair beside the two: the save writes the enabled package\'s row, and no other row changes', async (type) => {
            for (const seeds of pairedOrders()) {
                const d = await arrange(type, seeds);
                // The package that owns `acmeoff_task`, which a saved view or action names.
                d.engine.registry.installPackage({ id: 'test-package', name: 'testpackage', version: '1.0.0', type: 'app' } as any, 'authored');
                d.engine.registry.installPackage({ id: ON, name: 'acmeon', version: '1.0.0', namespace: 'acmeon', type: 'app', dependencies: { 'test-package': '^1.0.0' } } as any, 'authored');
                const order = seeds.map(([label]) => label).join();
                expect((await d.read()).item, order).toMatchObject({ label: 'liveOn', _packageId: ON });
                const before = d.stored();
                await d.put();
                expect(d.stored(), order).toEqual([...before.filter((row) => row !== `active:liveOn@${ON}`), `active:new@${ON}`].sort());
                expect((await d.read()).item, order).toMatchObject({ label: 'new', _packageId: ON });
            }
        }, 60_000);

        // The save cannot say which of the enabled package's two rows it edits, a disabled package's row stored or not.
        it.each(['view', 'translation', 'doc', 'action', 'position'])('%s, a row of the enabled package\'s own pair beside them: the save is refused naming both, exactly as with no disabled package\'s row, and nothing changes; the reads serve the row stored first of the others', async (type) => {
            const ON_PAIR = `${ON}.custom`;
            const ON_PAIR_ROW: Seed = ['onPairRow', 'active', ON_PAIR];
            const refusal = async (seeds: readonly Seed[]) => {
                const d = await arrange(type, seeds);
                d.engine.registry.installPackage({ id: ON_PAIR, name: 'acmeon_custom', version: '1.0.0', type: 'app', dependencies: { [ON]: '^1.0.0' } } as any, 'authored');
                const before = d.stored();
                const error = await refused(() => d.put());
                expect(d.stored()).toEqual(before);
                return { d, answer: { status: error.status, code: error.code, message: error.message } };
            };
            for (const rest of [[LIVE_ON, ON_PAIR_ROW], [LIVE_ENV, LIVE_ON, ON_PAIR_ROW]]) {
                const { answer: without } = await refusal(rest);
                expect(without).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                expect(without.message).toContain(ON_PAIR);
                for (const seeds of orders([LIVE_OFF, ...rest])) {
                    const { d, answer } = await refusal(seeds);
                    const order = seeds.map(([label]) => label).join();
                    expect(answer, order).toEqual(without);
                    // [#44158] The reads serve one of them: the row stored first, whatever place the disabled package's has.
                    const [first] = seeds.filter((seed) => seed !== LIVE_OFF);
                    expect((await d.read()).item, order).toMatchObject({ label: first[0] });
                    expect((await d.preview()).item, order).toMatchObject({ label: first[0] });
                    expect((await d.layers()).effective, order).toMatchObject({ label: first[0] });
                }
            }
        }, 60_000);

        // [ADR-0150 D7] One definition per name, which the disabled package still holds.
        it.each(['position', 'capability'])('%s, the same rows: the save is refused as it is with no pair row, and nothing changes', async (type) => {
            for (const seeds of pairedOrders()) {
                const d = await arrange(type, seeds);
                const before = d.stored();
                expect(await refused(() => d.put())).toMatchObject({ status: 422, code: 'NAMESPACE_CONFLICT' });
                expect(d.stored()).toEqual(before);
            }
        }, 60_000);
    });

    it('CONTROL: object, the disabled package\'s row loaded first: the package owns the name, and the read is refused', async () => {
        const d = await arrange('object', [LIVE_OFF, LIVE_ENV]);
        expect(await refused(d.read)).toMatchObject({ status: 404, code: 'OBJECT_PACKAGE_DISABLED' });
        expect(await d.list()).toEqual([]);
    });

    describe('an action is judged at its object', () => {
        const INVOICE = 'acmeoff_invoice';
        const other = (label: string, packageId: string | null): Seed => [label, 'active', packageId, { objectName: INVOICE }];

        it.each([
            ['the enabled package\'s on another object than the two others', [LIVE_ENV, LIVE_OFF, other('liveOn', ON)]],
            ['the disabled package\'s on another object than the two others', [LIVE_ENV, other('liveOff', OFF), LIVE_ON]],
        ] as const)('%s: the enabled package\'s action', async (_cell, seeds) => {
            for (const order of orders(seeds)) {
                expect(await answers(await arrange('action', order), 'action'), order.map(([label]) => label).join()).toEqual(servesOn);
            }
        }, 20_000);

        it('the enabled package ships it in code on another object: that action, never the hidden row of no package', async () => {
            for (const order of orders([LIVE_ENV, LIVE_OFF])) {
                const d = await arrange('action', order, ON, undefined, { objectName: INVOICE });
                expect((await d.read()).item).toMatchObject({ label: 'shipped', objectName: INVOICE });
                expect((await d.list()).map((i: any) => i.label)).toEqual(['shipped']);
            }
        });

        it('CONTROL: the enabled package ships it in code: the delete answers for the shipped action as before, 403, and removes nothing', async () => {
            for (const extra of [undefined, { objectName: INVOICE }]) {
                for (const order of orders([LIVE_ENV, LIVE_OFF])) {
                    const d = await arrange('action', order, ON, undefined, extra);
                    const before = d.stored();
                    expect(await refused(() => d.remove()), order.map(([label]) => label).join()).toMatchObject({ status: 403, code: 'NOT_OVERRIDABLE' });
                    expect(d.stored()).toEqual(before);
                }
            }
        });

        it('CONTROL: the environment\'s own action, on an object no package binds: served first, as with every package enabled', async () => {
            for (const order of orders([other('env', null), LIVE_OFF, LIVE_ON])) {
                const d = await arrange('action', order);
                expect((await d.read()).item).toMatchObject({ label: 'env', objectName: INVOICE });
                expect((await d.list()).map((i: any) => i.label).sort()).toEqual(['env', 'liveOn']);
            }
        }, 20_000);
    });

    it.each(['view', 'translation', 'action'])('CONTROL: %s, one disabled package\'s row and a row of no package: no item, in either order', async (type) => {
        for (const seeds of orders([LIVE_ENV, LIVE_OFF])) {
            const d = await arrange(type, seeds);
            expect(await answers(d, type)).toMatchObject({ read: null, list: null });
        }
    });

    it('CONTROL: view, the disabled package\'s own pair row alone beside an enabled package\'s: the pair is no second holder', async () => {
        for (const seeds of orders([LIVE_OFF, LIVE_ON, ['pairRow', 'active', PAIR]])) {
            const d = await arrange('view', seeds);
            expect((await d.read()).item, seeds.map(([label]) => label).join()).toMatchObject({ label: 'liveOn' });
        }
    });

    it('CONTROL: view, no package disabled: the read is as it was, the row loaded first', async () => {
        for (const [seeds, label] of [[[LIVE_OFF, LIVE_ON], 'liveOff'], [[LIVE_ON, LIVE_OFF], 'liveOn']] as const) {
            const d = await arrange('view', seeds);
            d.engine.registry.enablePackage(OFF);
            expect((await d.read()).item).toMatchObject({ label });
        }
    });
});

describe('[#44158] a stored row of one package never stands in for the form another package ships', () => {
    const LIVE_OFF: Seed = ['liveOff', 'active', OFF];
    const LIVE_ON: Seed = ['liveOn', 'active', ON];
    const shown = (item: any) => (item ? `${item.label}@${item._packageId}` : null);

    const type = 'form';

    it.each([true, false])('the row\'s package disabled: %s: the shipper\'s item on the read, the list and the registry', async (disabled) => {
        const d = await arrange(type, [LIVE_OFF], ON);
        if (!disabled) d.engine.registry.enablePackage(OFF);
        expect(shown((await d.read()).item)).toBe(`shipped@${ON}`);
        expect((await d.list()).map(shown)).toEqual([`shipped@${ON}`]);
        expect(shown(d.engine.registry.getItem(type, NAME))).toBe(`shipped@${ON}`);
    });

    // The steps of the migration entry `stored-row-in-a-form-shippers-slot`.
    it.each([true, false])('the row\'s package disabled: %s: the read naming that package is refused, the stored record still answers the row\'s body, and the delete naming the package removes the row', async (disabled) => {
        const d = await arrange(type, [LIVE_OFF], ON);
        if (!disabled) d.engine.registry.enablePackage(OFF);
        const error = await refused(() => d.protocol.getMetaItem({ type, name: NAME, packageId: OFF }));
        expect(error).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        const { records } = await d.protocol.findData({ object: 'sys_metadata', query: { type, name: NAME, state: 'active', package_id: OFF } });
        expect(records.map((record: any) => JSON.parse(record.metadata))).toEqual([BODIES[type]('liveOff')]);
        await d.remove(OFF);
        expect(d.stored()).toEqual([]);
        expect(shown((await d.read()).item)).toBe(`shipped@${ON}`);
    });

    it('the shipper disabled: nothing is served, and the shipper\'s own item is back with it', async () => {
        const d = await arrange(type, [LIVE_ON], OFF);
        expect(await d.list()).toEqual([]);
        d.engine.registry.enablePackage(OFF);
        expect(shown((await d.read()).item)).toBe(`shipped@${OFF}`);
    });

    it('CONTROL: the declared override in the shipper\'s customization package is still served, beside another package\'s row too', async () => {
        const override: Seed = ['override', 'active', PAIR, { overrides: { package: OFF, basedOn: '1.0.0' } }];
        for (const seeds of [[override], [override, LIVE_ON], [LIVE_ON, override]]) {
            const d = await arrange(type, seeds, OFF);
            d.engine.registry.enablePackage(OFF);
            expect((await d.read()).item, seeds.map(([label]) => label).join()).toMatchObject({ label: 'override' });
        }
    });

    it('CONTROL: the shipper\'s own stored row is still served', async () => {
        const d = await arrange(type, [LIVE_ON], ON);
        expect((await d.read()).item).toMatchObject({ label: 'liveOn' });
    });

    it('CONTROL: translation is no sealed type: another package\'s row is an edit the read serves, as before', async () => {
        const d = await arrange('translation', [LIVE_ON], OFF);
        d.engine.registry.enablePackage(OFF);
        expect((await d.read()).item).toMatchObject({ label: 'liveOn' });
    });

    it.each(['position', 'capability'])('CONTROL: %s: the cold boot still finds another package\'s row beside the shipper, and refuses it', async (catalogType) => {
        for (const [row, shipper] of [[LIVE_OFF, ON], [LIVE_ON, OFF]] as const) {
            const d = await arrange(catalogType, [row], shipper);
            expect(findEnvironmentHeldSecurityCatalogNames(d.engine.registry)).toEqual([
                { catalogType, name: NAME, incomingPackageId: shipper, existingHolder: { kind: 'environment' } },
            ]);
        }
    });
});

describe('[#44158] beside two enabled packages\' rows, a disabled package\'s row changes no answer that names no package', () => {
    const LIVE_ENV: Seed = ['env', 'active', null];
    const LIVE_OFF: Seed = ['liveOff', 'active', OFF];
    const LIVE_ON: Seed = ['liveOn', 'active', ON];
    const LIVE_THIRD: Seed = ['liveThird', 'active', THIRD];
    /** The disabled package's row at every place among `seeds`. */
    const withOff = (seeds: readonly Seed[]): Seed[][] => [...seeds, null].map((_, i) => [...seeds.slice(0, i), LIVE_OFF, ...seeds.slice(i)]);
    const cells: Seed[][] = [
        [LIVE_ON, LIVE_THIRD], [LIVE_THIRD, LIVE_ON],
        [LIVE_ENV, LIVE_ON, LIVE_THIRD], [LIVE_THIRD, LIVE_ENV, LIVE_ON], [LIVE_ON, LIVE_THIRD, LIVE_ENV],
    ];
    const answer = (run: () => Promise<any>, of: (value: any) => unknown) => run().then(of, (error) => `${error?.status} ${error?.code}`);
    async function answers(type: string, seeds: readonly Seed[]) {
        const d = await arrange(type, seeds);
        const packages = (error: any) => (error?.refusal?.candidates ?? []).map((c: any) => c.packageId);
        const read = await answer(d.read, (r) => r?.item?.label ?? null);
        const named = await d.read().then(() => [], packages);
        const listed = (await d.list()).map((i: any) => i.label).sort();
        // The refusals come first on both doors, so nothing is written.
        const before = d.stored();
        const save = await answer(() => d.put(), () => 'saved');
        const remove = await answer(() => d.remove(), () => 'removed');
        expect(d.stored()).toEqual(before);
        return { read, named, listed, save, remove };
    }

    it.each(['view', 'translation', 'position', 'capability', 'doc', 'form'])('%s: the row stored first of the others is read; the save and the delete are refused', async (type) => {
        for (const seeds of cells) {
            const without = await answers(type, seeds);
            expect(without).toMatchObject({ read: seeds[0][0], save: '409 RESOURCE_CONFLICT', remove: '409 RESOURCE_CONFLICT' });
            for (const order of withOff(seeds)) expect(await answers(type, order), order.map(([label]) => label).join()).toEqual(without);
        }
    }, 60_000);

    it.each(['action', 'skill', 'page', 'flow'])('%s: the read is refused naming the two enabled packages, never the disabled one', async (type) => {
        for (const seeds of cells) {
            for (const order of withOff(seeds)) {
                expect(await answers(type, order), order.map(([label]) => label).join()).toEqual({
                    read: '409 RESOURCE_CONFLICT', named: [ON, THIRD], listed: ['liveOn', 'liveThird'], save: '409 RESOURCE_CONFLICT', remove: '409 RESOURCE_CONFLICT',
                });
            }
        }
    }, 60_000);

    it.each(['view', 'translation', 'position', 'capability', 'doc', 'form'])('%s: a draft one of the two or no package stores is shown as with no disabled package\'s row; with none, or a hidden one, the preview is the published read', async (type) => {
        const DRAFT_ON: Seed = ['draftOn', 'draft', ON];
        const DRAFT_ENV: Seed = ['draftEnv', 'draft', null];
        const drafted = async (seeds: readonly Seed[]) => {
            const d = await arrange(type, seeds);
            return { draft: await answer(d.readDraft, (r) => r?.item?.label), preview: await answer(d.preview, (r) => r?.item?.label) };
        };
        for (const seeds of [[LIVE_ON, LIVE_THIRD], [LIVE_THIRD, LIVE_ON]]) {
            for (const drafts of [[], [DRAFT_ON], [DRAFT_ENV], [DRAFT_ENV, DRAFT_ON]]) {
                const without = await drafted([...seeds, ...drafts]);
                expect(without.preview).toBe(drafts[0]?.[0] ?? seeds[0][0]);
                for (const order of withOff(seeds)) {
                    const label = [...order, ...drafts].map(([l]) => l).join();
                    expect(await drafted([...order, ...drafts]), label).toEqual(without);
                    if (drafts.length === 0) expect(await drafted([...order, HIDDEN]), label).toEqual(without);
                }
            }
        }
    }, 60_000);

    it.each(['view', 'translation', 'position', 'doc'])('%s: the discard removes the draft of no package beside a row of the disabled package\'s pair, which counts as no holder of a draft', async (type) => {
        for (const live of [[LIVE_OFF, LIVE_ON], [LIVE_ON, LIVE_OFF]]) {
            const d = await arrange(type, [...live, ['pairRow', 'active', PAIR], ['draftEnv', 'draft', null]]);
            expect((await d.readDraft()).item).toMatchObject({ label: 'draftEnv' });
            await d.discard();
            expect(d.stored().filter((row) => row.startsWith('draft:'))).toEqual([]);
            expect(d.stored()).toHaveLength(3);
        }
    });

    it('CONTROL: skill, a type read by package: a row of the one enabled package\'s own pair makes no second package, so the read is not refused', async () => {
        for (const seeds of [[LIVE_OFF, ['onPairRow', 'active', `${ON}.custom`], LIVE_ON], [['onPairRow', 'active', `${ON}.custom`], LIVE_OFF, LIVE_ON]] as Seed[][]) {
            const d = await arrange('skill', seeds);
            expect((await d.read()).item).toMatchObject({ label: 'onPairRow' });
        }
    });
});

describe('[#43184, #44156] beside an enabled holder, a request naming no package answers as if the disabled package\'s rows and drafts, and its pair\'s, were not stored', () => {
    const ON_PAIR = `${ON}.custom`;
    const [liveOff, liveOn, liveThird, env, pairRow]: Seed[] = [['liveOff', 'active', OFF], ['liveOn', 'active', ON], ['liveThird', 'active', THIRD], ['env', 'active', null], ['pairRow', 'active', PAIR]];
    const [draftOn, draftThird, draftEnv, draftPair]: Seed[] = [['draftOn', 'draft', ON], ['draftThird', 'draft', THIRD], ['draftEnv', 'draft', null], ['draftPair', 'draft', PAIR]];
    const orders = (seeds: readonly Seed[]): Seed[][] => seeds.length < 2 ? [[...seeds]]
        : seeds.flatMap((seed, i) => orders([...seeds.slice(0, i), ...seeds.slice(i + 1)]).map((rest) => [seed, ...rest]));
    type Holder = 'row' | 'registered' | 'shipped';
    const HIDDEN_PACKAGES = [OFF, PAIR];
    const hiddenOf = (seeds: readonly Seed[]) => seeds.filter(([, , packageId]) => HIDDEN_PACKAGES.includes(packageId ?? ''));

    async function build(type: string, seeds: readonly Seed[], holder: Holder) {
        const d = await arrange(type, seeds, holder === 'shipped' ? ON : undefined, holder === 'registered' ? ON : undefined);
        // The package that owns `acmeoff_task`, which a saved view or action names.
        d.engine.registry.installPackage({ id: 'test-package', name: 'testpackage', version: '1.0.0', type: 'app' } as any, 'authored');
        if (holder !== 'shipped') d.engine.registry.installPackage({ id: ON, name: 'acmeon', version: '1.0.0', namespace: 'acmeon', type: 'app', dependencies: { 'test-package': '^1.0.0' } } as any, 'authored');
        return d;
    }
    const DOORS = { save: (d: any) => d.put(), 'draft save': (d: any) => d.save(), publish: (d: any) => d.publish(), discard: (d: any) => d.discard(), delete: (d: any) => d.remove() };
    const outcome = (run: Promise<any>, of: (value: any) => unknown = () => 'done') => run.then(of, (error) => `${error?.status} ${error?.code}`);
    /** What every door naming no package answers over `seeds`, with the rows it leaves, less the ones the rule leaves out, which stay as they were. */
    async function answers(type: string, seeds: readonly Seed[], holder: Holder) {
        const hidden = hiddenOf(seeds).map(([label, state, packageId]) => `${state}:${label}@${packageId}`);
        const shown: Record<string, unknown> = {};
        const read = await build(type, seeds, holder);
        const body = (r: any) => r?.item?.label ?? null;
        shown['draft read'] = await outcome(read.readDraft(), body);
        shown.preview = await outcome(read.preview(), body);
        for (const [door, act] of Object.entries(DOORS)) {
            const d = await build(type, seeds, holder);
            const answer = await outcome(act(d));
            const left = d.stored();
            expect(left, `${door} over ${seeds.map(([label]) => label).join()}`).toEqual(expect.arrayContaining(hidden));
            shown[door] = [answer, ...left.filter((row) => !hidden.includes(row))];
        }
        return shown;
    }
    /**
     * In every load order of the published rows: the answers over the seeds that are not hidden, loaded in that order. Returns the last.
     * One address differs: where the published rows are all hidden and an enabled package ships the item, what a save, a draft save
     * and a publish store is bound to that package, never to none (epic ruling 6781691009).
     */
    async function expectAsNotStored(type: string, live: readonly Seed[], drafts: readonly Seed[], holder: Holder) {
        const hiddenAlone = holder !== 'row' && live.length > 0 && hiddenOf(live).length === live.length;
        const written = ['active:new@null', 'draft:new@null', 'active:draftEnv@null'];
        const bound = (rows: unknown) => (rows as string[]).map((row) => (written.includes(row) ? row.replace(/@null$/, `@${ON}`) : row));
        const known = new Map<string, Record<string, unknown>>();
        let without: Record<string, unknown> = {};
        for (const order of orders(live)) {
            const seeds = [...order, ...drafts];
            const counted = seeds.filter((seed) => hiddenOf([seed]).length === 0);
            const key = counted.map(([label]) => label).join();
            without = known.get(key) ?? await answers(type, counted, holder);
            if (hiddenAlone) without = { ...without, save: bound(without.save), 'draft save': bound(without['draft save']), publish: bound(without.publish) };
            known.set(key, without);
            expect(await answers(type, seeds, holder), seeds.map(([label]) => label).join()).toEqual(without);
        }
        return without;
    }

    // The three cells of #43184: the disabled package has the only published row, the enabled one holds the name in the registry.
    it.each(['dashboard', 'view'])('%s, the enabled package\'s draft, with or without the disabled one\'s: every door acts on it', async (type) => {
        for (const drafts of [[draftOn], [draftOn, HIDDEN]]) {
            expect(await expectAsNotStored(type, [liveOff], drafts, 'registered')).toMatchObject({
                'draft read': 'draftOn', 'draft save': ['done', `draft:new@${ON}`], discard: ['done'],
            });
        }
        const d = await build(type, [liveOff, draftOn, HIDDEN], 'registered');
        await d.publish();
        expect(d.stored()).toEqual([`active:draftOn@${ON}`, `active:liveOff@${OFF}`, `draft:hidden@${OFF}`]);
    }, 30_000);

    it.each(['dashboard', 'view'])('%s, the disabled package\'s draft alone: no door finds a draft, and the draft save stores one for the enabled package', async (type) => {
        expect(await expectAsNotStored(type, [liveOff], [HIDDEN], 'registered')).toMatchObject({
            'draft read': '404 NO_DRAFT', publish: ['404 NO_DRAFT'], discard: ['done'], 'draft save': ['done', `draft:new@${ON}`], save: ['done', `active:new@${ON}`],
        });
    }, 30_000);

    // [Epic ruling 6781691009] Over a row of no package there, the save would be accepted once the package is enabled again, and would edit that row.
    it.each(['dashboard', 'view'])('%s, only the disabled package\'s row, or its pair\'s with it: the save is bound to the enabled package and leaves them; enabled again, the save, and the read of a type read by package, are refused naming both', async (type) => {
        for (const seeds of [[liveOff], ...orders([liveOff, pairRow])]) {
            const d = await build(type, seeds, 'registered');
            const before = d.stored();
            await d.put();
            expect(d.stored()).toEqual([`active:new@${ON}`, ...before].sort());
            expect((await d.read()).item).toMatchObject({ label: 'new' });
            d.engine.registry.enablePackage(OFF);
            for (const door of type === 'dashboard' ? [d.put, d.read] : [d.put]) {
                const refusal = await refused(() => door());
                expect(refusal).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                for (const id of [ON, OFF]) expect(refusal.message).toContain(id);
            }
            expect(d.stored()).toEqual([`active:new@${ON}`, ...before].sort());
        }
    });

    // …and so are the draft save and the publish: every draft door takes that one address.
    describe('only the disabled package\'s row, or its pair\'s with it, and the enabled package ships the item: the draft path', () => {
        const lives = [[liveOff], ...orders([liveOff, pairRow])];

        it.each(['dashboard', 'view'])('%s: the draft save and its publish store the enabled package\'s draft and row; enabled again, both saves are refused naming both', async (type) => {
            for (const live of lives) for (const drafts of [[], [draftEnv], [HIDDEN], [draftPair], [draftEnv, HIDDEN]]) {
                const cell = [...live, ...drafts].map(([label]) => label).join();
                const d = await build(type, [...live, ...drafts], 'registered');
                const kept = d.stored().filter((row) => row !== 'draft:draftEnv@null');
                await d.save();
                expect(d.stored(), cell).toEqual([`draft:new@${ON}`, ...kept].sort());
                expect((await d.readDraft()).item, cell).toMatchObject({ label: 'new' });
                expect((await d.preview()).item, cell).toMatchObject({ label: 'new' });
                expect((await d.protocol.getMetaItemLayered({ type, name: NAME }, { withDraft: true })).draft, cell).toMatchObject({ label: 'new' });
                await d.publish();
                const published = [`active:new@${ON}`, ...kept].sort();
                expect(d.stored(), cell).toEqual(published);
                expect((await d.read()).item, cell).toMatchObject({ label: 'new' });
                d.engine.registry.enablePackage(OFF);
                for (const door of [d.put, d.save]) {
                    const refusal = await refused(() => door());
                    expect(refusal, cell).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
                    for (const id of [ON, OFF]) expect(refusal.message).toContain(id);
                }
                expect(d.stored(), cell).toEqual(published);
            }
        }, 60_000);

        it.each(['dashboard', 'view'])('%s: a draft already stored under no package is the one every door reaches, and is published into the enabled package', async (type) => {
            for (const live of lives) {
                const seeds = [...live, draftEnv, HIDDEN];
                const cell = seeds.map(([label]) => label).join();
                const d = await build(type, seeds, 'registered');
                const kept = d.stored().filter((row) => row !== 'draft:draftEnv@null');
                expect((await d.readDraft()).item, cell).toMatchObject({ label: 'draftEnv' });
                expect((await d.preview()).item, cell).toMatchObject({ label: 'draftEnv' });
                await d.publish();
                expect(d.stored(), cell).toEqual([`active:draftEnv@${ON}`, ...kept].sort());
                const other = await build(type, seeds, 'registered');
                await other.discard();
                expect(other.stored(), cell).toEqual(kept);
            }
        }, 60_000);

        it.each(['dashboard', 'view'])('%s: the version each draft read answers is the one the next save and discard accept', async (type) => {
            for (const drafts of [[draftOn], [draftEnv], [draftEnv, draftOn]]) {
                const d = await build(type, [liveOff, ...drafts, HIDDEN], 'registered');
                const save = (parentVersion: unknown, label: string) => d.protocol.saveMetaItem({ type, name: NAME, item: BODIES[type](label), mode: 'draft', parentVersion });
                const first = await d.readDraft();
                expect(first.version).toEqual(expect.any(String));
                await save(first.version, 'second');
                const second = await d.readDraft();
                expect(second.item).toMatchObject({ label: 'second' });
                expect(await refused(() => save(first.version, 'stale'))).toMatchObject({ status: 409, code: 'METADATA_CONFLICT' });
                const discard = (parentVersion: unknown) => d.protocol.deleteMetaItem({ type, name: NAME, state: 'draft', parentVersion });
                expect(await refused(() => discard(first.version))).toMatchObject({ status: 409, code: 'METADATA_CONFLICT' });
                await discard(second.version);
                // A draft of no package beside the enabled package's own is not its address, and stays.
                expect(d.stored()).toEqual([`active:liveOff@${OFF}`, `draft:hidden@${OFF}`, ...(drafts.length > 1 ? ['draft:draftEnv@null'] : [])].sort());
            }
        }, 60_000);

        it.each(['dashboard', 'view'])('%s: the draft of a third package is reached by naming it, as beside the enabled package\'s own row', async (type) => {
            const d = await build(type, [liveOff, draftThird], 'registered');
            const before = d.stored();
            for (const door of [d.readDraft, d.publish]) expect(await refused(() => door())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
            await d.discard();
            expect(d.stored()).toEqual(before);
            await d.save();
            expect(d.stored()).toEqual([...before, `draft:new@${ON}`].sort());
            await d.publish();
            expect(d.stored()).toEqual([`active:liveOff@${OFF}`, `active:new@${ON}`, `draft:draftThird@${THIRD}`]);
        });

        it('two enabled packages\' drafts: the shipper\'s is the address', async () => {
            const d = await build('dashboard', [liveOff, draftThird, draftOn, HIDDEN], 'registered');
            expect((await d.readDraft()).item).toMatchObject({ label: 'draftOn' });
            await d.publish();
            expect(d.stored()).toEqual([`active:draftOn@${ON}`, `active:liveOff@${OFF}`, `draft:draftThird@${THIRD}`, `draft:hidden@${OFF}`]);
        });

        it.each(['action', 'app'])('%s, which no save naming no package customizes in the package that ships it: every write is refused, and a draft of no package stays', async (type) => {
            for (const drafts of [[], [draftEnv]]) {
                const seeds = [liveOff, ...drafts];
                for (const door of ['put', 'save', 'publish'] as const) {
                    const d = await build(type, seeds, 'shipped');
                    const before = d.stored();
                    expect(await refused(() => d[door]())).toMatchObject({ status: door === 'publish' && drafts.length === 0 ? 404 : 403 });
                    expect(d.stored()).toEqual(before);
                }
            }
        });
    });

    it.each(['view', 'action', 'translation', 'doc', 'skill', 'page'])('%s, the draft of the disabled package\'s pair beside one enabled package\'s row: no door reaches it', async (type) => {
        expect(await expectAsNotStored(type, [liveOff, liveOn], [draftPair], 'row')).toMatchObject({
            'draft read': '404 NO_DRAFT', preview: 'liveOn', publish: ['404 NO_DRAFT', `active:liveOn@${ON}`], discard: ['done', `active:liveOn@${ON}`],
            'draft save': ['done', `active:liveOn@${ON}`, `draft:new@${ON}`], save: ['done', `active:new@${ON}`], delete: ['done'],
        });
        const d = await build(type, [pairRow, liveOn, liveOff, draftPair, draftOn], 'row');
        const before = d.stored();
        expect((await d.readDraft()).item).toMatchObject({ label: 'draftOn' });
        await d.publish();
        expect(d.stored()).toEqual(before.map((row) => (row === `active:liveOn@${ON}` ? `active:draftOn@${ON}` : row)).filter((row) => row !== `draft:draftOn@${ON}`).sort());
    }, 30_000);

    it.each(['dashboard', 'view', 'action'])('%s, a draft or a row of no package among them: every door answers as without the disabled package', async (type) => {
        for (const [live, drafts, holder] of [
            [[liveOff, liveOn], [draftEnv, HIDDEN], 'row'], [[liveOff, env], [HIDDEN], 'shipped'],
            // An action's publish there is refused as into the package that ships it (above).
            ...(type === 'action' ? [] : [[[liveOff], [draftEnv, HIDDEN], 'registered']]),
        ] as [Seed[], Seed[], Holder][]) await expectAsNotStored(type, live, drafts, holder);
    }, 30_000);

    it.each(['dashboard', 'view'])('%s, two enabled packages: refused naming the two alone', async (type) => {
        for (const door of ['put', 'save', 'remove'] as const) {
            const d = await build(type, [liveOff, liveOn, liveThird, HIDDEN], 'row');
            const { message } = await refused(() => d[door]());
            expect(message).toContain(ON);
            expect(message).toContain(THIRD);
            expect(message).not.toContain(OFF);
        }
    }, 60_000);

    it.each(['translation', 'dashboard'])('%s: the version a draft read answers is the one the draft save at its address accepts, and a stale one is a conflict', async (type) => {
        for (const seeds of [[liveOff, draftOn, HIDDEN], [liveOff, draftEnv, HIDDEN]]) {
            const d = await build(type, seeds, 'registered');
            const save = (parentVersion: unknown, label: string) => d.protocol.saveMetaItem({ type, name: NAME, item: BODIES[type](label), mode: 'draft', parentVersion });
            const { version } = await d.readDraft();
            expect(version).toEqual(expect.any(String));
            const before = d.stored();
            expect(await refused(() => save('sha-hidden', 'stale'))).toMatchObject({ status: 409, code: 'METADATA_CONFLICT' });
            expect(d.stored()).toEqual(before);
            await save(version, 'second');
            const next = await d.readDraft();
            expect(next.item).toMatchObject({ label: 'second' });
            await save(next.version, 'third');
            expect(d.stored()).toContain(`draft:hidden@${OFF}`);
            expect(await refused(() => save(version, 'stale'))).toMatchObject({ status: 409, code: 'METADATA_CONFLICT' });
        }
    }, 20_000);

    describe('an action on the disabled package\'s object, while the enabled package uses the name on another', () => {
        const elsewhere = { objectName: 'acmeoff_invoice' };
        const onInvoice: Seed = ['liveOn', 'active', ON, elsewhere];
        const forms: ReadonlyArray<readonly [string, Seed[], string | undefined, object, object]> = [
            ['its stored row', [onInvoice], undefined, { status: 409, code: 'RESOURCE_CONFLICT' }, { status: 409, code: 'RESOURCE_CONFLICT' }],
            ['its code', [], ON, { status: 403, code: 'NOT_OVERRIDABLE' }, { status: 403, code: 'NOT_OVERRIDABLE' }],
        ];

        it.each(forms)('the enabled package holds it by %s: the read and the list show that one alone, and neither save writes the hidden rows, in every load order', async (_form, on, shipper, put, draft) => {
            for (const order of orders([env, liveOff, ...on])) {
                const d = await arrange('action', order, shipper, undefined, shipper ? elsewhere : undefined);
                const label = shipper ? 'shipped' : 'liveOn';
                const at = order.map(([seed]) => seed).join();
                expect((await d.read()).item, at).toMatchObject({ label, ...elsewhere });
                expect((await d.list()).map((item: any) => item.label), at).toEqual([label]);
                const before = d.stored();
                for (const [save, answer] of [[d.put, put], [d.save, draft]] as const) {
                    const error = await refused(() => save());
                    expect(error, at).toMatchObject(answer);
                    expect(error.message).not.toContain(OFF);
                    expect(d.stored()).toEqual(before);
                }
            }
        }, 20_000);

        it('CONTROL: the environment\'s own action, on an object no package uses the name on: read first, and the save edits it', async () => {
            const own: Seed = ['env', 'active', null, elsewhere];
            for (const order of orders([own, liveOff, liveOn])) {
                const d = await build('action', order, 'row');
                expect((await d.read()).item).toMatchObject({ label: 'env' });
                await d.protocol.saveMetaItem({ type: 'action', name: NAME, item: { ...BODIES.action('new'), ...elsewhere } });
                expect(d.stored()).toEqual([`active:liveOff@${OFF}`, `active:liveOn@${ON}`, 'active:new@null']);
            }
        });
    });

    it.each(['dashboard', 'translation'])('CONTROL: %s, nothing disabled, or the package named: the disabled package\'s rows are reached as before', async (type) => {
        const enabled = await build(type, [liveOff, liveOn, HIDDEN], 'row');
        enabled.engine.registry.enablePackage(OFF);
        expect((await refused(() => enabled.put())).message).toContain(OFF);
        const named = await build(type, [liveOff, liveOn, HIDDEN], 'row');
        await named.publish(OFF);
        expect(named.stored()).toEqual([`active:hidden@${OFF}`, `active:liveOn@${ON}`]);
        await named.save(OFF);
        await named.discard(OFF);
        await named.remove(OFF);
        expect(named.stored()).toEqual([`active:liveOn@${ON}`]);
    });

    // A draft makes the enabled package no holder beside a published row of the disabled one: every refusal of a lone hidden name stays.
    it.each(['dashboard', 'translation'])('CONTROL: %s, the enabled package stores a draft alone beside the disabled package\'s row: refused as with every holder disabled', async (type) => {
        const d = await build(type, [liveOff, draftOn], 'row');
        const before = d.stored();
        expect(await refused(d.readDraft)).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        for (const write of [d.put, d.save, d.remove]) expect(await refused(() => write())).toMatchObject({ status: 409, code: 'RESOURCE_CONFLICT' });
        expect(await refused(() => d.publish())).toMatchObject({ status: 404, code: 'NO_DRAFT' });
        expect(d.stored()).toEqual(before);
    });

    // Only a published row makes the disabled package a holder, whose pair is left out with it.
    it.each(['page', 'skill'])('CONTROL: %s, the disabled package stores a draft alone: its pair\'s row still counts, for the draft read as for the draft save', async (type) => {
        for (const order of orders([pairRow, liveOn])) {
            const d = await build(type, [...order, draftEnv, HIDDEN], 'row');
            for (const door of [d.readDraft, d.save]) {
                const { status, message } = await refused(() => door());
                expect(status).toBe(409);
                for (const id of [ON, PAIR]) expect(message).toContain(id);
            }
        }
    });

    it.each(['view'])('%s, a row of the enabled package\'s own pair beside its row and draft: the doors answer as without the disabled package', async (type) => {
        await expectAsNotStored(type, [liveOff, liveOn, ['onPairRow', 'active', ON_PAIR]], [draftOn, HIDDEN], 'row');
    }, 60_000);
});
