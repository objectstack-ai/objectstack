// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33401, review#2 on PR #33995] The doors beside the by-name read, for a
 * package-less row of a name whose every holder is disabled, on a real engine
 * over an in-memory store (the driver of `environment-overlay-email-locale-restart.test.ts`).
 *
 * The fixture: `com.acme.mail` ships `acme.welcome` in `en-US` and `zh-CN`,
 * and the environment stores a package-less row at `fr-FR`, a member the
 * package never shipped. With the package disabled the by-name read naming no
 * package withholds that row (seat ruling 6882483833 on #32814: it is the
 * holder's customization). Pinned here:
 *
 *  - S1: the list naming no package and the execution list leave it out too,
 *    whether the row was hydrated at boot or saved after it.
 *  - S3: a package-less save of that member while the package is disabled is
 *    refused 409 with the `?package=` remedy, naming no package, and stores
 *    no row (#34144 ruling A, #34262: a disabled package holds no name, so a
 *    save naming none has no row to write). Re-enabled, the same save is
 *    kept. With the package disabled again, a save and a delete of the
 *    stored package-less row are refused 409 with the enable as the remedy
 *    and the row is left as it was (ADR-0150 D3, the 2026-11-26 note: the
 *    row is the holder's customization, hidden with it; the delete removed
 *    it). Re-enabled, the row is served again and the delete removes it. A
 *    save at a member the package ships is refused, as before.
 *  - S5: while an ENABLED package holds the name through a stored row the
 *    registry has not read, the row is served and listed as on `main`, in
 *    either read order.
 */

import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ObjectStackProtocolImplementation, resetEnvWritableMetadataTypes } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const PKG = 'com.acme.mail';
const OTHER = 'com.acme.other';
const NAME = 'acme.welcome';
const template = (locale: string, subject: string): Record<string, unknown> => ({
    name: NAME, label: 'Welcome', locale, subject, bodyHtml: `<p>${subject}</p>`,
});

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

type Stores = Map<string, Map<string, Record<string, unknown>>>;

/** One boot: engine, the package (and `OTHER`, which ships no template), protocol, then the boot hydration. */
async function boot(stores: Stores, withOther = false) {
    const engine = new ObjectQL();
    engine.registerDriver(makeMemoryDriver(stores), true);
    await engine.init();
    for (const o of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    engine.registerApp({
        id: PKG, name: 'acme_mail', version: '1.0.0', namespace: 'acmemail',
        emailTemplates: [template('en-US', 'PKG en'), template('zh-CN', 'PKG zh')],
    });
    if (withOther) engine.registerApp({ id: OTHER, name: 'acme_other', version: '1.0.0', namespace: 'acmeother' });
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map(), 'env_prod');
    await protocol.loadMetaFromDb();
    return { engine, protocol };
}

/** A package-less row as a release before the #28576 close stored it, straight to the overlay store. */
async function seedPackagelessRow(protocol: ObjectStackProtocolImplementation, body: Record<string, unknown>) {
    await (protocol as any).getOverlayRepo().put({ type: 'email_template', name: NAME, org: 'env' }, body, {
        parentVersion: null, actor: null, source: 'older-release', intent: 'override-artifact', packageId: null,
    });
}

/** The subject the read naming no package serves at `member`, or `undefined` when it serves no item. */
const subjectAt = async (protocol: ObjectStackProtocolImplementation, member?: string) =>
    ((await protocol.getMetaItem({ type: 'email_template', name: NAME, ...(member ? { member } : {}) } as any)) as any)?.item?.subject as string | undefined;
/** `locale:subject` of every `acme.welcome` item the list and the execution list carry. */
const listed = async (protocol: ObjectStackProtocolImplementation) => {
    const pick = (res: any) => ((res?.items ?? []) as any[]).filter((i) => i?.name === NAME).map((i) => `${i.locale}:${i.subject}`).sort();
    return {
        list: pick(await protocol.getMetaItems({ type: 'email_template' })),
        execution: pick(await protocol.getMetaItemsForExecution({ type: 'email_template' })),
    };
};
const packagelessRows = (stores: Stores) => Array.from(stores.get('sys_metadata')?.values() ?? [])
    .filter((r) => r.name === NAME && r.state === 'active' && (r.package_id ?? null) === null)
    .map((r) => String(r.bundle_member ?? null));

const savedWritable = process.env.OS_METADATA_WRITABLE;
beforeEach(() => {
    delete process.env.OS_METADATA_WRITABLE;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
});
afterEach(() => {
    if (savedWritable === undefined) delete process.env.OS_METADATA_WRITABLE;
    else process.env.OS_METADATA_WRITABLE = savedWritable;
    ObjectStackProtocolImplementation.resetEnvWritableCache();
    resetEnvWritableMetadataTypes();
});

describe('[#33401, review#2 S1] the lists leave out the package-less row the by-name read withholds', () => {
    it.each([['saved after boot', false], ['hydrated at boot', true]] as const)('row %s: with the package disabled, neither list carries it, as neither carries any item of the name; re-enabled, both do', async (_when, hydrated) => {
        const stores: Stores = new Map();
        let { engine, protocol } = await boot(stores);
        await seedPackagelessRow(protocol, template('fr-FR', 'ENV fr'));
        if (hydrated) ({ engine, protocol } = await boot(stores));
        engine.registry.disablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBeUndefined();
        // BASE: `fr-FR:ENV fr` on both lists.
        expect(await listed(protocol)).toEqual({ list: [], execution: [] });
        // CONTROL — re-enabled: the row is listed again, untouched.
        engine.registry.enablePackage(PKG);
        const all = ['en-US:PKG en', 'fr-FR:ENV fr', 'zh-CN:PKG zh'];
        expect(await listed(protocol)).toEqual({ list: all, execution: all });
        expect(await subjectAt(protocol, 'fr-FR')).toBe('ENV fr');
    });
});

describe('[#33401, review#2 S3] a package-less save and delete while every holder is disabled', () => {
    it('a save at a member the package never ships is refused naming no package and stores no row; re-enabled it is kept; disabled again, a save and a delete of that row are refused with the enable as the remedy and the row stays; re-enabled, the delete removes it; a save at a shipped member is refused, as before', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        engine.registry.disablePackage(PKG);
        // FROM (#33995): accepted (`success: true, state: 'active'`), stored
        // package-less at `fr-FR`, hidden until the package is enabled again.
        // TO (#34144 ruling A, #34262): refused 409 with the `?package=`
        // remedy, naming no package, and no row is stored.
        const refused: any = await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any)
            .then(() => undefined, (error: unknown) => error);
        expect([refused?.status, refused?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message)).toContain('?package=');
        expect(String(refused?.message)).not.toContain(PKG);
        expect(packagelessRows(stores)).toEqual([]);
        expect(await subjectAt(protocol, 'fr-FR')).toBeUndefined();
        expect(await listed(protocol)).toEqual({ list: [], execution: [] });
        // CONTROL — unchanged: a shipped member's save naming no package is refused.
        await expect(protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('en-US', 'SAVED en') } as any))
            .rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        // CONTROL — re-enabled: the same save is accepted and kept.
        engine.registry.enablePackage(PKG);
        expect(await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any))
            .toMatchObject({ success: true, state: 'active' });
        expect(packagelessRows(stores)).toEqual(['fr-FR']);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('SAVED fr');
        // FROM (`main` 5dbcc02b): with the package disabled again, a delete
        // naming no package removed the row (`success: true`), and a save
        // edited it unseen. TO (ADR-0150 D3, the 2026-11-26 note): the row is
        // the holder's customization, hidden with it, so both are refused 409
        // with the enable as the remedy, never `?package=`, and the row stays.
        engine.registry.disablePackage(PKG);
        const storedRow = () => JSON.stringify(Array.from(stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.name === NAME && r.state === 'active').map((r) => [r.package_id ?? null, r.bundle_member ?? null, r.metadata, r.version]));
        const before = storedRow();
        for (const write of [
            () => protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'EDITED fr') } as any),
            () => protocol.deleteMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any),
        ]) {
            const hidden: any = await write().then(() => undefined, (error: unknown) => error);
            expect([hidden?.status, hidden?.code], String(hidden?.message)).toEqual([409, 'RESOURCE_CONFLICT']);
            expect(String(hidden?.message).startsWith('Enable the package that holds email_template ')).toBe(true);
            expect(String(hidden?.message)).not.toContain(PKG);
        }
        expect(storedRow()).toBe(before);
        // CONTROL — re-enabled: the row is served as it was, and the delete removes it, as before.
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('SAVED fr');
        expect(await protocol.deleteMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any))
            .toMatchObject({ success: true });
        expect(packagelessRows(stores)).toEqual([]);
        expect(await subjectAt(protocol, 'fr-FR')).toBeUndefined();
    });
});

describe('[#33401, review#2 S5] an enabled package holding the name through an unhydrated stored row keeps the package-less row served', () => {
    it.each([['the by-name read first', false], ['the list first', true]] as const)('%s: the package-less row is served and listed, beside that package\'s own; `_env` still refuses, marked', async (_order, listFirst) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores, true);
        await seedPackagelessRow(protocol, template('fr-FR', 'ENV fr'));
        // `OTHER` holds the name only through this row, which the registry has not read.
        stores.get('sys_metadata')!.set('row_other', {
            id: 'row_other', type: 'email_template', name: NAME, state: 'active', package_id: OTHER, bundle_member: null,
            metadata: JSON.stringify(template('en-US', 'OTHER en')), organization_id: null, environment_id: null,
        });
        engine.registry.disablePackage(PKG);
        // [#44110] `OTHER`'s own template is an item, so both lists carry it too, as the by-name read below serves it.
        const all = ['en-US:OTHER en', 'fr-FR:ENV fr'];
        const lists = { list: all, execution: all };
        if (listFirst) expect(await listed(protocol)).toEqual(lists);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('ENV fr');
        expect(await subjectAt(protocol)).toBe('OTHER en');
        if (!listFirst) expect(await listed(protocol)).toEqual(lists);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('ENV fr');
        // The door's judging read serves an item, so the refusal it marks stands at `_env` (409).
        let refusal: any;
        try { protocol.admitEnvironmentQualifier({ type: 'email_template', name: NAME, member: 'fr-FR' }); } catch (error) { refusal = error; }
        expect([refusal?.status, refusal?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(refusal?.[Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal')]).toBe(true);
    });
});

describe('[#44110 R1] a bare save beside a disabled holder writes where the read serves', () => {
    /** The active rows of the name as `member@binding=subject`, the store's order. */
    const activeRows = (stores: Stores) => Array.from(stores.get('sys_metadata')?.values() ?? [])
        .filter((r) => r.name === NAME && r.state === 'active')
        .map((r) => `${String(r.bundle_member ?? 'base')}@${String(r.package_id ?? 'env')}=${JSON.parse(String(r.metadata)).subject}`)
        .sort();

    it("beside a disabled package's OWN item, the save edits the package-unbound row the read serves, never the disabled own row", async () => {
        // THE GUARD'S CELL. `PKG` ships the name (enabled) and the environment
        // stores a package-less `fr-FR` row the read serves as its customization.
        // `OTHER`, disabled, holds its own `fr-FR` item (a name holder row) beside
        // it. The save naming no package edits the package-unbound row; `OTHER`'s
        // own row and no `PKG` row is written.
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores, true);
        await seedPackagelessRow(protocol, template('fr-FR', 'ENV fr'));
        stores.get('sys_metadata')!.set('row_other_fr', {
            id: 'row_other_fr', type: 'email_template', name: NAME, state: 'active', package_id: OTHER, bundle_member: 'fr-FR',
            metadata: JSON.stringify(template('fr-FR', 'OTHER fr')), organization_id: null, environment_id: null,
        });
        await protocol.loadMetaFromDb();
        engine.registry.disablePackage(OTHER);
        expect(await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'EDITED fr') } as any))
            .toMatchObject({ success: true });
        expect(activeRows(stores)).toEqual([`fr-FR@${OTHER}=OTHER fr`, 'fr-FR@env=EDITED fr']);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('EDITED fr');
    });

    it("beside a disabled SHIPPER's stored row, the save binds to the served shipper, as on main, never onto the package-unbound row", async () => {
        // THE TWO-SHIPPER CELL. `PKG` and `OTHER` both ship the name; `OTHER`,
        // disabled, keeps a stored `fr-FR` row — its shipped item, no name holder.
        // A package-less `fr-FR` row sits at the served address. `OTHER`'s row is
        // no own item, so the save binds to the served shipper `PKG`, as on
        // `main` — the guard must not move the write onto the package-unbound row.
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        engine.registerApp({
            id: OTHER, name: 'acme_other', version: '1.0.0', namespace: 'acmeother',
            emailTemplates: [template('en-US', 'OTHER ships en')],
        });
        await seedPackagelessRow(protocol, template('fr-FR', 'ENV fr'));
        stores.get('sys_metadata')!.set('row_other_fr', {
            id: 'row_other_fr', type: 'email_template', name: NAME, state: 'active', package_id: OTHER, bundle_member: 'fr-FR',
            metadata: JSON.stringify(template('fr-FR', 'OTHER fr')), organization_id: null, environment_id: null,
        });
        await protocol.loadMetaFromDb();
        engine.registry.disablePackage(OTHER);
        expect(await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'EDITED fr') } as any))
            .toMatchObject({ success: true });
        // main: a row bound to the served shipper PKG; the package-unbound row stays.
        expect(activeRows(stores)).toEqual([`fr-FR@${PKG}=EDITED fr`, `fr-FR@${OTHER}=OTHER fr`, 'fr-FR@env=ENV fr']);
    });
});

describe('[ADR-0150 D3, the 2026-11-26 note] the per-item publish and the rollback naming no package, while every holder is disabled', () => {
    /** Every stored row of the name, active and draft, as the store holds it. */
    const storedRows = (stores: Stores) => JSON.stringify(Array.from(stores.get('sys_metadata')?.values() ?? [])
        .filter((r) => r.name === NAME)
        .map((r) => [r.state, r.package_id ?? null, r.bundle_member ?? null, r.metadata, r.version])
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    const refusalOf = (pending: Promise<unknown>): Promise<any> => pending.then(() => undefined, (error: unknown) => error);

    it.each([['beside the stored package-less row', true], ['with no row stored', false]] as const)('publish, a package-less draft %s: refused 409 with the enable as the remedy, nothing written; re-enabled, the row is served as it was and the same publish goes live', async (_cell, withRow) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        // `fr-FR` is a member the package never ships: the ADR-0146 D11 close
        // leaves this cell open, so the disabled-holders judgment answers.
        if (withRow) await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'DRAFT fr'), mode: 'draft' } as any);
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        // FROM (`main` 56c9cae6): `success: true`, the draft promoted into the
        // package-less active row the disabled package hides. TO: refused as
        // the save and the delete are, and nothing is written.
        const refused = await refusalOf(protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Enable the package that holds email_template ')).toBe(true);
        expect(String(refused?.message)).not.toContain(PKG);
        expect(storedRows(stores)).toBe(before);
        // CONTROL — re-enabled: the row is served byte-identical, and the publish goes live.
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBe(withRow ? 'SAVED fr' : undefined);
        expect(await protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)).toMatchObject({ success: true });
        expect(await subjectAt(protocol, 'fr-FR')).toBe('DRAFT fr');
    });

    it.each([['beside the stored package-less row', true], ['with no package-less row stored', false]] as const)('publish, the package\'s own draft %s: refused 409 with the `?package=` remedy, nothing written; the publish naming the package promotes it, the package-less row byte-identical', async (_cell, withRow) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        if (withRow) await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'PKG DRAFT fr'), mode: 'draft', packageId: PKG } as any);
        engine.registry.disablePackage(PKG);
        const packageless = () => JSON.stringify(Array.from(stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.name === NAME && (r.package_id ?? null) === null).map((r) => [r.state, r.bundle_member ?? null, r.metadata, r.version]));
        const before = storedRows(stores);
        const packagelessBefore = packageless();
        // FROM (`main` 73d5e347): `success: true`, the draft promoted into the
        // disabled package's active row, which the next enable serves.
        // TO (#37851 ruling A): refused as the bare save of the item is, with
        // the `?package=` remedy (the promotion addresses the package's own
        // draft and row, which the publish naming the package reaches), and
        // nothing is written.
        const refused = await refusalOf(protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Name the package this publish is for, then send it again')).toBe(true);
        expect(String(refused?.message)).not.toContain(PKG);
        expect(storedRows(stores)).toBe(before);
        // CONTROL — the remedy: the publish naming the package promotes the
        // draft into the package's own row, as on `main`, and leaves the
        // package-less row byte-identical.
        expect(await protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR', packageId: PKG } as any)).toMatchObject({ success: true });
        expect(packageless()).toBe(packagelessBefore);
        expect(Array.from(stores.get('sys_metadata')?.values() ?? [])
            .filter((r) => r.name === NAME && r.state === 'active').map((r) => r.package_id ?? null).sort())
            .toEqual((withRow ? [PKG, null] : [PKG]).sort());
    });

    it('publish, the package\'s own draft, re-enabled: the bare publish promotes it as on `main`', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'PKG DRAFT fr'), mode: 'draft', packageId: PKG } as any);
        engine.registry.disablePackage(PKG);
        expect((await refusalOf(protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)))?.status).toBe(409);
        engine.registry.enablePackage(PKG);
        expect(await protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)).toMatchObject({ success: true });
        expect(await subjectAt(protocol, 'fr-FR')).toBe('PKG DRAFT fr');
    });

    it('publish with no draft stored, beside the stored package-less row: `NO_DRAFT` as on `main`, nothing written', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any);
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        const missing = await refusalOf(protocol.publishMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any));
        expect([missing?.status, missing?.code], String(missing?.message ?? 'no refusal')).toEqual([404, 'NO_DRAFT']);
        expect(storedRows(stores)).toBe(before);
    });

    it('rollback of the package-less row: refused 409 with the enable as the remedy, nothing written; re-enabled, the row is served as it was and the same rollback restores the version', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 1') } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 2') } as any);
        const events = (await protocol.historyMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)).events;
        expect(events).toHaveLength(2);
        const first = Math.min(...events.map((e: any) => e.version as number));
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        // FROM (`main` 56c9cae6): `success: true`, the hidden row rewritten
        // to the first version's body. TO: refused, nothing written.
        const refused = await refusalOf(protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Enable the package that holds email_template ')).toBe(true);
        expect(String(refused?.message)).not.toContain(PKG);
        expect(storedRows(stores)).toBe(before);
        // CONTROL — re-enabled: the row is served byte-identical, and the rollback restores the version.
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('SAVED fr 2');
        expect(await protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any))
            .toMatchObject({ success: true, restoredFromVersion: first });
        expect(await subjectAt(protocol, 'fr-FR')).toBe('SAVED fr 1');
    });

    it('rollback with the package-less row\'s history but no row stored: refused 409 with the enable as the remedy, no row inserted; re-enabled, the same rollback restores the version', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 1') } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 2') } as any);
        const events = (await protocol.historyMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)).events;
        const first = Math.min(...events.map((e: any) => e.version as number));
        await protocol.deleteMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any);
        expect(packagelessRows(stores)).toEqual([]);
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        // FROM (`main` 73d5e347): `success: true`, a new package-unbound
        // active row inserted with the first version's body, which the next
        // enable serves. TO (#37851 ruling A): refused, the enable as the
        // remedy (the restore writes the package-unbound row, the disabled
        // holder's customization, which naming the package does not reach),
        // and no row is inserted.
        const refused = await refusalOf(protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Enable the package that holds email_template ')).toBe(true);
        expect(String(refused?.message)).not.toContain(PKG);
        expect(storedRows(stores)).toBe(before);
        // CONTROL — re-enabled: nothing is served at the member, and the same rollback restores the version.
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBeUndefined();
        expect(await protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any))
            .toMatchObject({ success: true, restoredFromVersion: first });
        expect(await subjectAt(protocol, 'fr-FR')).toBe('SAVED fr 1');
    });

    it('rollback of the package\'s own row: refused 409 with the `?package=` remedy, nothing written; the rollback naming the package restores the version', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'PKG fr 1'), packageId: PKG } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'PKG fr 2'), packageId: PKG } as any);
        const events = (await protocol.historyMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR', packageId: PKG } as any)).events;
        expect(events).toHaveLength(2);
        const first = Math.min(...events.map((e: any) => e.version as number));
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        const refused = await refusalOf(protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Name the package this rollback is for, then send it again')).toBe(true);
        expect(String(refused?.message)).not.toContain(PKG);
        expect(storedRows(stores)).toBe(before);
        // CONTROL — the remedy: the rollback naming the package restores the package's row, as on `main`.
        expect(await protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR', packageId: PKG } as any))
            .toMatchObject({ success: true, restoredFromVersion: first });
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'fr-FR')).toBe('PKG fr 1');
    });
});

describe('[#37915, ADR-0150 D3] the history read naming no package, while every holder is disabled', () => {
    const refusalOf = (pending: Promise<unknown>): Promise<any> => pending.then(() => undefined, (error: unknown) => error);
    const versions = async (protocol: ObjectStackProtocolImplementation, extra: Record<string, unknown> = {}) =>
        (await protocol.historyMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR', ...extra } as any)).events.length;

    it.each([['the package-less row', undefined], ['the package\'s own row', PKG]] as const)('%s: the bare history is the by-name read\'s absence (404 RESOURCE_NOT_FOUND); re-enabled, it lists the versions again', async (_cell, packageId) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        for (const subject of ['SAVED fr 1', 'SAVED fr 2']) {
            await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', subject), ...(packageId ? { packageId } : {}) } as any);
        }
        expect(await versions(protocol)).toBe(2);
        engine.registry.disablePackage(PKG);
        // The by-name read naming no package serves nothing at the member.
        expect(await subjectAt(protocol, 'fr-FR')).toBeUndefined();
        // FROM (`main` ee9fd3d4): `{ events }` with both versions. TO: the missing name.
        const absent = await refusalOf(versions(protocol));
        expect([absent?.status, absent?.code], String(absent?.message ?? 'no refusal')).toEqual([404, 'RESOURCE_NOT_FOUND']);
        // CONTROL — re-enabled: both versions are listed again.
        engine.registry.enablePackage(PKG);
        expect(await versions(protocol)).toBe(2);
    });

    it('the history of a deleted package-less row is withheld the same way; re-enabled, it is listed again', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 1') } as any);
        await protocol.deleteMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any);
        expect(packagelessRows(stores)).toEqual([]);
        const listed = await versions(protocol);
        expect(listed).toBeGreaterThan(0);
        engine.registry.disablePackage(PKG);
        const absent = await refusalOf(versions(protocol));
        expect([absent?.status, absent?.code], String(absent?.message ?? 'no refusal')).toEqual([404, 'RESOURCE_NOT_FOUND']);
        engine.registry.enablePackage(PKG);
        expect(await versions(protocol)).toBe(listed);
    });

    it('the history naming the package is unchanged: the package\'s own row lists its versions, the package-less row keeps its 409, disabled or not', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        for (const subject of ['PKG fr 1', 'PKG fr 2']) {
            await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', subject), packageId: PKG } as any);
        }
        const other: Stores = new Map();
        const packageless = await boot(other);
        await packageless.protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr') } as any);
        const named = async () => ({
            own: await versions(protocol, { packageId: PKG }),
            ownRead: await protocol.getMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR', packageId: PKG } as any)
                .then((r: any) => r?.item?.subject as string | undefined),
            packageless: await refusalOf(versions(packageless.protocol, { packageId: PKG })).then((e) => [e?.status, e?.code]),
        });
        expect(await named()).toEqual({ own: 2, ownRead: 'PKG fr 2', packageless: [409, 'RESOURCE_CONFLICT'] });
        engine.registry.disablePackage(PKG);
        packageless.engine.registry.disablePackage(PKG);
        // Pinned as measured on `main` ee9fd3d4: the named history still lists
        // the package's own versions while the named by-name read serves no item.
        expect(await named()).toEqual({ own: 2, ownRead: undefined, packageless: [409, 'RESOURCE_CONFLICT'] });
    });

    it('CONTROL — the rollback naming no package keeps its own refusal, the enable as the remedy', async () => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 1') } as any);
        await protocol.saveMetaItem({ type: 'email_template', name: NAME, item: template('fr-FR', 'SAVED fr 2') } as any);
        const first = Math.min(...(await protocol.historyMetaItem({ type: 'email_template', name: NAME, member: 'fr-FR' } as any)).events.map((e: any) => e.version as number));
        engine.registry.disablePackage(PKG);
        const refused = await refusalOf(protocol.rollbackMetaItem({ type: 'email_template', name: NAME, toVersion: first, member: 'fr-FR' } as any));
        expect([refused?.status, refused?.code]).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith('Enable the package that holds email_template ')).toBe(true);
    });
});

/** [#36090, #40874] The `_env` door and the stored row the restart pins below share. */
const MARK = Symbol.for('objectstack.metadata-protocol.disabledHoldersOnlyRefusal');
const JUDGE = Symbol.for('objectstack.metadata-protocol.environmentReadRefusal');
/**
 * The `_env` door's answer for the plain read, as the runtime dispatcher
 * and `RestServer`'s qualified route admit it: the admission, then for a
 * marked refusal the read naming no package (its 404 is `_env`'s), judged
 * by the refusal's judgment when that read serves an item or fails.
 */
const envDoor = async (protocol: ObjectStackProtocolImplementation, type: string, name: string) => {
    const read = () => protocol.getMetaItem({ type, name } as any).then((answer) => ({ answer }), (error: unknown) => ({ error }));
    try {
        protocol.admitEnvironmentQualifier({ type, name });
    } catch (refusal: any) {
        if (refusal?.[MARK] !== true) return { status: refusal?.status, code: refusal?.code, reason: refusal?.refusal?.reason, packages: refusal?.refusal?.candidates?.map((c: any) => c.packageId) };
        const outcome: any = await read();
        const withheld = outcome.error === undefined && outcome.answer?.item == null;
        if (!withheld) {
            const restated: any = refusal[JUDGE](outcome);
            if (restated !== undefined) return { status: restated.status, code: restated.code, reason: restated.refusal.reason, packages: restated.refusal.candidates.map((c: any) => c.packageId) };
        }
    }
    const outcome: any = await read();
    if (outcome.error !== undefined) return { status: outcome.error?.status };
    return outcome.answer?.item == null ? { status: 404 } : { status: 200, packageId: outcome.answer.packageId ?? null };
};
const row = (type: string, name: string, packageId: string | null): Record<string, unknown> => ({
    id: `row_${type}_${name}`, type, name, state: 'active', package_id: packageId, bundle_member: null,
    metadata: JSON.stringify(type === 'email_template' ? { ...template('en-US', `${name} en`), name } : { name, label: name }),
    organization_id: null, environment_id: null,
});

/**
 * [#36090, ADR-0150 D5, ruling 7303972758; folded reading 7314765441] `_env`
 * of a row stamped to an installed package that ships nothing of the name,
 * across a restart. Before the restart the registry has not read the row, so
 * no package holds the name there (the zero-holder arrangement); after it the
 * hydrated row is that package's. FROM (`main` 5a715a87): 200 serving the
 * package's row before the restart, 409 naming it after. TO: 409 naming the
 * package both times. A package-less row of the same types is the
 * environment's own, 200 both times.
 */
describe('[#36090] `_env` of a row stamped to an installed package that ships nothing of the name, before and after a restart', () => {
    it.each(['dashboard', 'email_template'])('%s: 409 naming the package before and after a restart; a package-less row 200 both times', async (type) => {
        const stores: Stores = new Map();
        let { engine, protocol } = await boot(stores, true);
        const metadata = () => { let s = stores.get('sys_metadata'); if (!s) { s = new Map(); stores.set('sys_metadata', s); } return s; };
        for (const r of [row(type, 'stamped', OTHER), row(type, 'packageless', null)]) metadata().set(r.id as string, r);
        // The zero-holder arrangement: before the restart no package holds either name in the registry.
        expect(engine.registry.packageScopedHoldersOf(type as never, 'stamped', null, { includeDisabledPackages: true }) ?? []).toEqual([]);
        const answers = async () => ({
            stamped: await envDoor(protocol, type, 'stamped'),
            packageless: await envDoor(protocol, type, 'packageless'),
        });
        const expected = { stamped: { status: 409, code: 'RESOURCE_CONFLICT', reason: 'not-held-by-qualifier', packages: [OTHER] }, packageless: { status: 200, packageId: null } };
        expect(await answers()).toEqual(expected);
        ({ engine, protocol } = await boot(stores, true));
        expect(await answers()).toEqual(expected);
    });
});

/**
 * [#40874, ADR-0150 D5, ruling 7622379767] `_env` of a row stamped to a
 * package that is NOT installed (an uninstall left it behind, or an import
 * brought it from another environment), across a restart. Before the
 * restart the registry has not read the row, so no package holds the name
 * there; after it the hydrated row is that package's. FROM (`main` 1c9fff1a):
 * 200 serving the row before the restart, 409 naming the package after. TO:
 * 409 naming the package both times. The row is still served at its own
 * package address (`?package=` that package) and by the read naming no
 * package, both times. A package-less row is the environment's own, 200 both
 * times.
 */
describe('[#40874] `_env` of a row stamped to a package that is not installed, before and after a restart', () => {
    const GONE = 'com.acme.gone';
    const served = async (read: Promise<unknown>) => {
        const answer = (await read) as any;
        return answer?.item == null ? { status: 404 } : { status: 200, packageId: answer.packageId ?? null };
    };

    it.each(['dashboard', 'email_template'])('%s: 409 naming the package before and after a restart; `?package=` that package and the read naming no package serve it both times; a package-less row 200 both times', async (type) => {
        const stores: Stores = new Map();
        let { engine, protocol } = await boot(stores);
        const metadata = () => { let s = stores.get('sys_metadata'); if (!s) { s = new Map(); stores.set('sys_metadata', s); } return s; };
        for (const r of [row(type, 'left_behind', GONE), row(type, 'packageless', null)]) metadata().set(r.id as string, r);
        // The package is not installed, and before the restart no package holds the name in the registry.
        expect(engine.registry.getPackage(GONE)).toBeUndefined();
        expect(engine.registry.packageScopedHoldersOf(type as never, 'left_behind', null, { includeDisabledPackages: true }) ?? []).toEqual([]);
        const answers = async () => ({
            env: await envDoor(protocol, type, 'left_behind'),
            ownPackage: await served(protocol.getMetaItem({ type, name: 'left_behind', packageId: GONE } as any)),
            namingNoPackage: await served(protocol.getMetaItem({ type, name: 'left_behind' } as any)),
            packageless: await envDoor(protocol, type, 'packageless'),
        });
        const expected = {
            env: { status: 409, code: 'RESOURCE_CONFLICT', reason: 'not-held-by-qualifier', packages: [GONE] },
            ownPackage: { status: 200, packageId: GONE },
            namingNoPackage: { status: 200, packageId: GONE },
            packageless: { status: 200, packageId: null },
        };
        expect(await answers()).toEqual(expected);
        ({ engine, protocol } = await boot(stores));
        expect(engine.registry.getPackage(GONE)).toBeUndefined();
        expect(await answers()).toEqual(expected);
    });
});

/**
 * [#42036, ADR-0150 D3, the 2026-11-26 note; ADR-0146 D11] The CLOSE's sentence
 * over a disabled base. At a member the package ships (`en-US`) the D11 close
 * answers before the disabled-holders judgment, `403 NOT_OVERRIDABLE`, whether
 * the package is enabled or not. Where a package-less row or draft is stored
 * there and every holder is disabled, that row is the hidden customization: the
 * pair write the close prescribes would succeed unseen and replace it on the
 * next enable, so the sentence gives the enable and names no pair. In every
 * other cell over the disabled base the sentence gives the enable too, and
 * names neither the package nor its pair: the request names no package.
 */
describe('[#42036] the ADR-0146 D11 close over a disabled base, where a package-less row or draft is stored', () => {
    const PAIR = `${PKG}.custom`;
    /** What a door's client message is cut at (`CLIENT_MESSAGE_MAX`, `@objectstack/types`). */
    const CLIENT_MESSAGE_MAX = 500;
    const address = { type: 'email_template', name: NAME, member: 'en-US' };
    const DOORS = [
        ['save', 'save', (p: ObjectStackProtocolImplementation) => p.saveMetaItem({ type: 'email_template', name: NAME, item: template('en-US', 'EDITED en') } as any)],
        ['draft save', 'save', (p: ObjectStackProtocolImplementation) => p.saveMetaItem({ type: 'email_template', name: NAME, item: template('en-US', 'EDITED en'), mode: 'draft' } as any)],
        ['publish', 'publish', (p: ObjectStackProtocolImplementation) => p.publishMetaItem(address as any)],
        ['delete', 'delete', (p: ObjectStackProtocolImplementation) => p.deleteMetaItem(address as any)],
        ['rollback', 'rollback', (p: ObjectStackProtocolImplementation) => p.rollbackMetaItem({ ...address, toVersion: 1 } as any)],
    ] as const;
    const CELLS = [['a row', ['active']], ['a draft only', ['draft']], ['a row and a draft', ['active', 'draft']]] as const;

    /** Every stored row, whole, as the store holds it. */
    const storedRows = (stores: Stores) => JSON.stringify(Array.from(stores.get('sys_metadata')?.entries() ?? []));
    const refusalOf = (pending: Promise<unknown>): Promise<any> => pending.then(() => undefined, (error: unknown) => error);
    /** The close's sentence over a disabled base whose hidden customization is not at the address: the enable, and no id of `packageId` or its pair. */
    const expectShipsInDisabled = (refused: any, packageId: string) => {
        const message = String(refused?.message);
        expect(message).toContain('ships in a disabled package');
        expect(message).toContain('PATCH /api/v1/packages/:id/enable');
        expect(`${message} ${JSON.stringify({ ...refused })}`).not.toContain(packageId);
        expect(message.length).toBeLessThanOrEqual(CLIENT_MESSAGE_MAX);
    };
    const seeded = async (states: readonly ('active' | 'draft')[]) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        for (const state of states) {
            await (protocol as any).getOverlayRepo().put({ type: 'email_template', name: NAME, org: 'env' }, template('en-US', `ENV ${state}`), {
                parentVersion: null, actor: null, source: 'older-release', intent: 'override-artifact', packageId: null, state,
            });
        }
        return { stores, engine, protocol };
    };

    it.each(CELLS.flatMap(([cell, states]) => DOORS.map(([door, verb, write]) => [door, cell, verb, states, write] as const)))('%s, %s stored: 403 with the enable as the remedy and no pair, nothing written; re-enabled, the same request answers the close\'s own sentence', async (_door, _cell, verb, states, write) => {
        const { stores, engine, protocol } = await seeded(states);
        const before = storedRows(stores);
        // CONTROL — enabled: the close's own sentence, read before the disable.
        const enabled = await refusalOf(write(protocol));
        expect([enabled?.status, enabled?.code], String(enabled?.message ?? 'no refusal')).toEqual([403, 'NOT_OVERRIDABLE']);
        expect(String(enabled?.message)).toContain(`?package=${PAIR}`);

        engine.registry.disablePackage(PKG);
        expect(await subjectAt(protocol, 'en-US')).toBeUndefined();
        const refused = await refusalOf(write(protocol));
        const message = String(refused?.message ?? 'no refusal');
        expect([refused?.status, refused?.code], message).toEqual([403, 'NOT_OVERRIDABLE']);
        expect(message.startsWith(`Enable the package that holds email_template '${NAME}' first (`), message).toBe(true);
        expect(message).toContain('PATCH /api/v1/packages/:id/enable');
        expect(message).toContain(verb === 'delete' ? 'Nothing was deleted.' : 'Nothing was written.');
        // Neither the pair nor the package is named, so no `?package=ID` is offered.
        expect(message).not.toContain(PKG);
        expect(message.length).toBeLessThanOrEqual(CLIENT_MESSAGE_MAX);
        expect(storedRows(stores)).toBe(before);

        // CONTROL — re-enabled: what the sentence promises. The row is served as
        // stored, and the same request reads the close's own sentence, which
        // says where the row goes.
        engine.registry.enablePackage(PKG);
        expect(await subjectAt(protocol, 'en-US')).toBe((states as readonly string[]).includes('active') ? 'ENV active' : 'PKG en');
        const again = await refusalOf(write(protocol));
        expect([again?.status, again?.code, again?.message]).toEqual([403, 'NOT_OVERRIDABLE', enabled.message]);
        expect(String(again?.message)).toContain('`os migrate packageless-overlays`');
        expect(storedRows(stores)).toBe(before);
    });

    it.each(DOORS)('%s with nothing stored: the same 403 gives the enable as the remedy, and names neither the package nor its pair', async (_door, verb, write) => {
        const { stores, engine, protocol } = await seeded([]);
        const enabled = await refusalOf(write(protocol));
        engine.registry.disablePackage(PKG);
        const refused = await refusalOf(write(protocol));
        expect([enabled?.status, enabled?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expect(String(enabled?.message)).toContain(`?package=${PAIR}`);
        expect([refused?.status, refused?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expectShipsInDisabled(refused, PKG);
        expect(String(refused?.message)).toContain(verb === 'delete' ? 'Nothing was deleted.' : 'Nothing was written.');
        expect(storedRows(stores)).toBe('[]');
    });

    it('a package-less row at another member only is not the row the write addresses: the sentence is that of nothing stored', async () => {
        const { stores, engine, protocol } = await seeded([]);
        await seedPackagelessRow(protocol, template('fr-FR', 'ENV fr'));
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        const refused = await refusalOf(DOORS[0][2](protocol));
        expect([refused?.status, refused?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expectShipsInDisabled(refused, PKG);
        expect(storedRows(stores)).toBe(before);
    });

    it.each(CELLS)('CONTROL — the draft discard, %s stored: 409 with the enable as the remedy, as before', async (_cell, states) => {
        const { stores, engine, protocol } = await seeded(states);
        engine.registry.disablePackage(PKG);
        const before = storedRows(stores);
        const refused = await refusalOf(protocol.deleteMetaItem({ ...address, state: 'draft' } as any));
        expect([refused?.status, refused?.code], String(refused?.message ?? 'no refusal')).toEqual([409, 'RESOURCE_CONFLICT']);
        expect(String(refused?.message).startsWith(`Enable the package that holds email_template '${NAME}' first, then send this delete again`)).toBe(true);
        expect(storedRows(stores)).toBe(before);
    });

    /** One packaged item of each other overlay type, as `environment-overlay-five-types.test.ts` ships them. */
    const OTHER_TYPES = {
        dashboard: { name: 'probe_dashboard', body: (label: string) => ({ name: 'probe_dashboard', label, widgets: [] }) },
        report: {
            name: 'probe_report',
            body: (label: string) => ({ name: 'probe_report', label, type: 'summary', dataset: 'probe_metrics', rows: ['month'], values: ['amount_sum'] }),
        },
        view: {
            name: 'probe_obj.probe_list',
            body: (label: string) => ({
                name: 'probe_obj.probe_list', object: 'probe_obj', viewKind: 'list', label,
                config: { type: 'grid', data: { provider: 'object', object: 'probe_obj' }, columns: [{ field: 'name' }] },
            }),
        },
        translation: {
            name: 'probe_translation',
            body: (label: string) => ({ name: 'probe_translation', label, locale: 'zh-CN', messages: { probeSave: '保存' } }),
        },
    } as const;
    const CATALOG = 'com.acme.catalog';
    /** A read-only package shipping the four, one package-less row stored for `type`, and that row's save naming no package. */
    const seededOther = async (type: keyof typeof OTHER_TYPES) => {
        const stores: Stores = new Map();
        const { engine, protocol } = await boot(stores);
        engine.registerApp({
            id: CATALOG, name: 'acme_catalog', version: '1.0.0', namespace: 'acmecatalog',
            objects: [{
                name: 'probe_obj', label: 'Probe Object', sharingModel: 'private',
                fields: { name: { name: 'name', label: 'Name', type: 'text' }, amount: { name: 'amount', label: 'Amount', type: 'number' } },
            }],
            views: [{
                object: 'probe_obj',
                listViews: { probe_list: { label: 'PKG', type: 'grid', data: { provider: 'object', object: 'probe_obj' }, columns: [{ field: 'name' }] } },
            }],
            datasets: [{
                name: 'probe_metrics', label: 'Probe Metrics', object: 'probe_obj',
                dimensions: [{ name: 'month', label: 'Month', field: 'created_at', type: 'date' }],
                measures: [{ name: 'amount_sum', label: 'Amount', aggregate: 'sum', field: 'amount' }],
            }],
            dashboards: [OTHER_TYPES.dashboard.body('PKG')],
            reports: [OTHER_TYPES.report.body('PKG')],
        });
        // No stack collection carries a `translation` item; this is the registry's own package seam.
        engine.registry.registerItem('translation', OTHER_TYPES.translation.body('PKG'), 'name', CATALOG);
        const { name, body } = OTHER_TYPES[type];
        await (protocol as any).getOverlayRepo().put({ type, name, org: 'env' }, body('ENV'), {
            parentVersion: null, actor: null, source: 'older-release', intent: 'override-artifact', packageId: null,
        });
        return { stores, engine, save: () => refusalOf(protocol.saveMetaItem({ type, name, item: body('EDITED') } as any)) };
    };

    it.each(['dashboard', 'report'] as const)('a %s, a row stored: the save gives the enable as the remedy too, nothing written', async (type) => {
        const { stores, engine, save } = await seededOther(type);
        const enabled = await save();
        expect([enabled?.status, enabled?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expect(String(enabled?.message)).toContain(`?package=${CATALOG}.custom`);
        engine.registry.disablePackage(CATALOG);
        const before = storedRows(stores);
        const refused = await save();
        expect([refused?.status, refused?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expect(String(refused?.message).startsWith(`Enable the package that holds ${type} '${OTHER_TYPES[type].name}' first (`), String(refused?.message)).toBe(true);
        expect(String(refused?.message)).not.toContain(CATALOG);
        expect(storedRows(stores)).toBe(before);
    });

    // The disabled-holders judgment is asked of the types the registry reads by
    // package, and these two are not among them: a write naming no package of
    // either is not judged by it at any door yet (#42953). So the close does not
    // say that the stored row is hidden; it gives the enable, and no id.
    it.each(['view', 'translation'] as const)('a %s, a row stored: the disabled-holders judgment does not cover the type (#42953), and the close still gives the enable and no id', async (type) => {
        const { stores, engine, save } = await seededOther(type);
        const enabled = await save();
        engine.registry.disablePackage(CATALOG);
        const before = storedRows(stores);
        const refused = await save();
        expect(String(enabled?.message)).toContain(`?package=${CATALOG}.custom`);
        expect([refused?.status, refused?.code]).toEqual([403, 'NOT_OVERRIDABLE']);
        expectShipsInDisabled(refused, CATALOG);
        expect(storedRows(stores)).toBe(before);
    });
});
