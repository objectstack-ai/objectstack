// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0159 D7, card ⑤a] The stored-form ceremony's census over the real
 * protocol and the real `ObjectQL` engine (the harness of
 * `protocol-packageless-overlay-migration.test.ts`): `listStoredForms`, the
 * read-only half `os migrate stored-forms` prints (`listStoredFormsOf`).
 *
 *  - a package-less old-shape row over a base's linked form is listed as
 *    moving into the base's pair as a declared override, `basedOn` the base's
 *    version, and the census writes nothing (no row, no pair);
 *  - a body the projection cannot read holds the upgrade;
 *  - a base whose App declares no namespace holds it, the cause the App
 *    author's, the ensure door's refusal repeated;
 *  - an internal record form over an unlinked base is listed for removal;
 *  - beside a row bound to a base that ships no form of the name, the pair's
 *    declared override is the only body the read serves, and the census
 *    plans one move, the bound row behind it;
 *  - a row the read serves at another address than the package it is bound
 *    to is planned where it is served, as that base's declared override: at
 *    each address when two serve it, and with a withdrawal it holds read
 *    today in its own package's layer (ruling record 7254350842).
 *
 * The planner's every outcome on its own fixture is pinned in
 * `packages/metadata-protocol/src/protocol-stored-form-migration.test.ts`.
 *
 * Test-path resolution: the protocol is `@objectstack/metadata-protocol`'s
 * `dist/`, so a change there is read here after that package is rebuilt.
 */
// Pays the lint root's first load at collection, never inside a clocked case.
import './__fixtures__/lint-root-preload.testkit.js';
import { describe, expect, it, vi } from 'vitest';
import type { ServiceObject } from '@objectstack/spec/data';
import { ObjectStackProtocolImplementation, applyStoredFormsOf, censusFormsServedBeforeTheSwitchOf, listStoredFormsOf } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject } from '@objectstack/metadata-core';
import { ObjectQL } from './engine.js';

const BASE = 'com.example.forms';
const PAIR = 'com.example.forms.custom';
const NO_NAMESPACE = 'com.example.nonamespace';
const OBJECT = 'forms_inquiry';
const NAME = `${OBJECT}.contact`;
const SLUG = 'contact-37111';
const LONE_OBJECT = 'lone_inquiry';

const sysMetadataObject: ServiceObject = {
    name: 'sys_metadata',
    label: 'System Metadata',
    fields: {
        id: { name: 'id', label: 'ID', type: 'text' as const },
        type: { name: 'type', label: 'Type', type: 'text' as const, required: true },
        name: { name: 'name', label: 'Name', type: 'text' as const, required: true },
        organization_id: { name: 'organization_id', label: 'Org', type: 'text' as const },
        package_id: { name: 'package_id', label: 'Package', type: 'text' as const },
        bundle_member: { name: 'bundle_member', label: 'Bundle Member', type: 'text' as const, maxLength: 100 },
        metadata: { name: 'metadata', label: 'Body', type: 'textarea' as const },
        draft_changes: { name: 'draft_changes', label: 'Draft Changes', type: 'textarea' as const },
        checksum: { name: 'checksum', label: 'Checksum', type: 'text' as const, maxLength: 71 },
        state: { name: 'state', label: 'State', type: 'text' as const },
        version: { name: 'version', label: 'Version', type: 'number' as const },
        created_at: { name: 'created_at', label: 'Created', type: 'datetime' as const },
        updated_at: { name: 'updated_at', label: 'Updated', type: 'datetime' as const },
    },
};

function makeMemoryDriver() {
    const stores = new Map<string, Map<string, Record<string, unknown>>>();
    const storeFor = (obj: string) => {
        let s = stores.get(obj);
        if (!s) { s = new Map(); stores.set(obj, s); }
        return s;
    };
    let nextId = 0;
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
            return typeof ast?.limit === 'number' ? rows.slice(0, ast.limit) : rows;
        },
        async findOne(object: string, ast: any) {
            for (const r of storeFor(object).values()) if (matchesWhere(r, ast?.where)) return r;
            return null;
        },
        async create(object: string, data: Record<string, unknown>) {
            nextId += 1;
            const id = (data.id as string) ?? `r_${nextId}`;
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
    return { driver, stores };
}

const sharing = (enabled: boolean) => ({ sharing: { publicLink: `/forms/${SLUG}`, enabled, allowAnonymous: true } });
const formBody = (object: string, extra: Record<string, unknown> = {}) => ({
    type: 'simple', sections: [{ fields: ['name'] }], data: { provider: 'object', object }, ...extra,
});
const objectOf = (name: string) => ({
    name, label: name, sharingModel: 'private',
    fields: { name: { name: 'name', label: 'Name', type: 'text' } },
});

async function boot() {
    const engine = new ObjectQL();
    const { driver, stores } = makeMemoryDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject, 'test-package');
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    // The base ships a linked form `NAME` (formViews.contact) and an unlinked default record form.
    engine.registerApp({
        id: BASE, name: 'forms', version: '1.2.0', namespace: 'forms',
        objects: [objectOf(OBJECT)],
        views: [{ object: OBJECT, form: formBody(OBJECT), formViews: { contact: formBody(OBJECT, sharing(true)) } }],
    });
    // An App with no namespace: its pair cannot be ensured, and only its author can fix that.
    engine.registerApp({
        id: NO_NAMESPACE, name: 'lone', version: '1.0.0',
        objects: [objectOf(LONE_OBJECT)],
        views: [{ object: LONE_OBJECT, formViews: { contact: formBody(LONE_OBJECT, sharing(true)) } }],
    } as any);
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
    const snapshot = () => JSON.stringify([...(stores.get('sys_metadata')?.values() ?? [])]);
    return { engine, protocol, snapshot, stores };
}

/**
 * An App that ships no form, and its module that ships `SUITE_NAME`, linked and open, in the old shape;
 * `second`, a second module that ships it too; `moduleAs: 'form'`, the module ships it as a `form` item
 * instead; `appShipsForm`, the App ships it as a `form` item as well, carrying `appForm` beside its body;
 * `appOwnsObject`, the App owns the object in the module's place; `moduleForm`, what the module's old-shape
 * form carries beside its sections.
 */
const SUITE = 'com.example.suite';
const MODULE = 'com.example.suite.service';
const SECOND = 'com.example.suite.sales';
const SUITE_PAIR = 'com.example.suite.custom';
const SUITE_OBJECT = 'suite_ticket';
const SUITE_NAME = `${SUITE_OBJECT}.contact`;
// A stored form whose view `data` names the view-level provider retired in
// @objectstack/spec 18 (ADR-0049): a legacy row the census must flag as
// schema-refused, not an authored view. The value is spelled through this
// const, never inline on the `data` block, so the spec tree-walk pin
// (`view-data-api-provider-retirement`) does not read this fixture as an
// authored retired-provider block and fail.
const RETIRED_VIEW_PROVIDER = 'api';

async function bootSuite({ second = false, moduleAs = 'view', appShipsForm = false, appOwnsObject = false, moduleForm = sharing(true), appForm = sharing(true) }: {
    second?: boolean; moduleAs?: 'view' | 'form'; appShipsForm?: boolean; appOwnsObject?: boolean; moduleForm?: Record<string, unknown>; appForm?: Record<string, unknown>;
} = {}) {
    const engine = new ObjectQL();
    const { driver, stores } = makeMemoryDriver();
    engine.registerDriver(driver, true);
    await engine.init();
    engine.registry.registerObject(sysMetadataObject, 'test-package');
    for (const o of [SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) {
        engine.registry.registerObject(o as any, 'test-package');
    }
    const formItem = { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Shipped form', type: 'simple', sections: [{ fields: ['name'] }], ...sharing(true) };
    engine.registerApp({
        id: SUITE, name: 'suite', version: '3.0.0', type: 'app', namespace: 'suite',
        ...(appOwnsObject ? { objects: [objectOf(SUITE_OBJECT)] } : {}),
        ...(appShipsForm ? { forms: [{ ...formItem, sharing: undefined, ...appForm }] } : {}),
    } as any);
    engine.registerApp({
        id: MODULE, name: 'suite-service', version: '3.1.0', type: 'module', namespace: 'suite',
        dependencies: { [SUITE]: '^3.0.0' },
        ...(appOwnsObject ? {} : { objects: [objectOf(SUITE_OBJECT)] }),
        ...(moduleAs === 'form'
            ? { forms: [formItem] }
            : { views: [{ object: SUITE_OBJECT, formViews: { contact: formBody(SUITE_OBJECT, moduleForm) } }] }),
    } as any);
    if (second) {
        engine.registerApp({
            id: SECOND, name: 'suite-sales', version: '3.2.0', type: 'module', namespace: 'suite',
            dependencies: { [SUITE]: '^3.0.0' },
            views: [{ object: SUITE_OBJECT, formViews: { contact: formBody(SUITE_OBJECT, sharing(true)) } }],
        } as any);
    }
    const protocol = new ObjectStackProtocolImplementation(engine, () => new Map());
    const snapshot = () => JSON.stringify([...(stores.get('sys_metadata')?.values() ?? [])]);
    return { engine, protocol, snapshot };
}

const storeRow = (engine: ObjectQL, name: string, body: Record<string, unknown>, packageId: string | null = null, type: 'view' | 'form' = 'view') =>
    engine.insert('sys_metadata', {
        type, name, organization_id: null, package_id: packageId,
        metadata: JSON.stringify(body), state: 'active', version: 1,
    }, { context: { isSystem: true } });

const viewItem = (name: string, object: string, extra: Record<string, unknown> = {}) => ({
    name, object, viewKind: 'form', label: 'Contact us', config: formBody(object, extra),
});

const census = (protocol: ObjectStackProtocolImplementation): Promise<any> => listStoredFormsOf(protocol);

/**
 * "What the read serves today", in the census's own reading: the forms served
 * before the switch, the projected items included (the list `listStoredForms`
 * plans from). ⛔ Never a served read of the major: that one serves no
 * projected item, so a premise read through it and the plan would disagree.
 */
const servedToday = async (protocol: ObjectStackProtocolImplementation): Promise<any[]> =>
    (await censusFormsServedBeforeTheSwitchOf(protocol)) as any[];

describe('[ADR-0159 D7] listStoredForms over the real protocol', () => {
    it('lists a package-less old-shape row over the base\'s linked form as moving into the pair, and writes nothing', async () => {
        const { engine, protocol, snapshot } = await boot();
        await storeRow(engine, NAME, viewItem(NAME, OBJECT, sharing(false)));
        const before = snapshot();
        const result = await census(protocol);
        const plan = result.forms.find((f: any) => f.form === NAME && f.address.kind === 'base' && f.address.packageId === BASE);
        expect(plan).toMatchObject({
            outcome: 'move',
            destination: { kind: 'pair_override', base: BASE, pair: PAIR, basedOn: '1.2.0' },
            served: { type: 'view', name: NAME, holds: 'form', link: SLUG, withdraws: SLUG },
        });
        expect(result.precheck.canSwitch).toBe(true);
        expect(snapshot()).toBe(before);
        expect((engine.registry as any).getPackage(PAIR)).toBeUndefined();
    });

    it('a body the projection cannot read holds the upgrade, its links named', async () => {
        const { engine, protocol } = await boot();
        await storeRow(engine, `${OBJECT}.broken`, { name: `${OBJECT}.broken`, viewKind: 'form', ...sharing(true) });
        const result = await census(protocol);
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.unreadable).toEqual([expect.objectContaining({
            cause: 'unreadable',
            row: expect.objectContaining({ name: `${OBJECT}.broken` }),
        })]);
        expect(result.unreadable[0].refusal).toContain(`/forms/${SLUG}`);
    });

    it('a base whose App declares no namespace holds the upgrade: the App author\'s cause, the ensure door\'s refusal repeated', async () => {
        const { engine, protocol } = await boot();
        const lone = `${LONE_OBJECT}.contact`;
        await storeRow(engine, lone, viewItem(lone, LONE_OBJECT, sharing(false)));
        const result = await census(protocol);
        const plan = result.forms.find((f: any) => f.form === lone);
        expect(plan).toMatchObject({ outcome: 'hold', cause: 'app_author', address: { kind: 'base', packageId: NO_NAMESPACE } });
        expect(plan.refusal).toContain('com.example.nonamespace.custom');
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.holds).toEqual([expect.objectContaining({ base: NO_NAMESPACE, cause: 'app_author' })]);
    });

    it('an internal record form over the base\'s unlinked default form is listed for removal, and does not hold the upgrade', async () => {
        const { engine, protocol } = await boot();
        // The base's container copied as stored (its own name, the object's), its default form edited.
        await storeRow(engine, OBJECT, { name: OBJECT, object: OBJECT, form: formBody(OBJECT, { label: 'Edited' }), formViews: { contact: formBody(OBJECT, sharing(true)) } });
        const result = await census(protocol);
        const plan = result.forms.find((f: any) => f.form === `${OBJECT}.form`);
        expect(plan).toMatchObject({ outcome: 'remove', object: OBJECT, address: { kind: 'base', packageId: BASE } });
        expect(result.precheck.canSwitch).toBe(true);
    });

    it('beside a row bound to a base that ships no form of the name, the read serves the pair\'s override alone, and the census plans one move with the bound row behind it (D7-d, ruling 7250977204)', async () => {
        const { engine, protocol, snapshot } = await boot();
        const name = `${OBJECT}.legacy`; // no package ships a form of this name
        await storeRow(engine, name, { ...viewItem(name, OBJECT, sharing(true)), label: 'Bound to the base' }, BASE);
        await storeRow(engine, name, {
            ...viewItem(name, OBJECT, sharing(false)), label: 'Override in the pair', overrides: { package: BASE, basedOn: '1.2.0' },
        }, PAIR);
        const before = snapshot();
        // The read today: the bound row seats the base's address, and the override is
        // the body served there and at the pair's; the bound row's body is served nowhere.
        const served = (await servedToday(protocol)).filter((item: any) => item?.name === name);
        expect(served.map((item: any) => [item._packageId, item.label]).sort()).toEqual([
            [BASE, 'Override in the pair'],
            [PAIR, 'Override in the pair'],
        ]);
        // The plan: one, at the base's address. The override is the body kept, in the pair it stands in.
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === name)).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: BASE },
            outcome: 'move',
            destination: { kind: 'pair_form', base: BASE, pair: PAIR },
            served: expect.objectContaining({ type: 'view', packageId: PAIR, overrideOf: BASE }),
            behind: [expect.objectContaining({ type: 'view', packageId: BASE })],
            newlyClosed: false,
        })]);
        expect(result.precheck.canSwitch).toBe(true);
        expect(snapshot()).toBe(before);
    });
});

describe('[ADR-0159 D7, ruling 7254350842] a row the read serves at another address than the package it is bound to, over the real protocol', () => {
    /** The effective `form` items of the name: the package each is served under, and its label. */
    const servedForms = async (protocol: ObjectStackProtocolImplementation): Promise<Array<[string, string]>> =>
        (await servedToday(protocol))
            .filter((item: any) => item?.name === SUITE_NAME)
            .map((item: any) => [item._packageId, item.label] as [string, string]);
    const switchedOff = { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(false)), label: 'Switched off' };
    const declaring = (base: string) => ({ overrides: { package: base, basedOn: '3.0.0' } });
    const plansOf = async (protocol: ObjectStackProtocolImplementation): Promise<any[]> =>
        (await census(protocol)).forms.filter((f: any) => f.form === SUITE_NAME);

    for (const shape of ['bound to the App', 'a pair\'s override declaring the App'] as const) {
        it(`${shape}: the read serves it at the module, and the census moves it into that module's pair as its declared override, writing nothing`, async () => {
            const { engine, protocol, snapshot } = await bootSuite();
            if (shape === 'bound to the App') await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
            else await storeRow(engine, SUITE_NAME, { ...switchedOff, ...declaring(SUITE) }, SUITE_PAIR);
            const before = snapshot();
            // The read today: the stored body is the one served at the module's address.
            expect(await servedForms(protocol)).toEqual([[MODULE, 'Switched off']]);
            const result = await census(protocol);
            expect(result.forms.filter((f: any) => f.form === SUITE_NAME)).toEqual([expect.objectContaining({
                address: { kind: 'base', packageId: MODULE },
                outcome: 'move',
                destination: { kind: 'pair_override', base: MODULE, pair: SUITE_PAIR, basedOn: '3.1.0' },
            })]);
            expect(result.precheck.canSwitch).toBe(true);
            expect(snapshot()).toBe(before);
        });
    }

    it('served at two modules: the read serves the stored body at each, and the census holds the upgrade at each address, the row named once (ruling record 7265816895)', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ second: true });
        // No link of its own: at each address the row stands over that module's linked form.
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'No link' }, SUITE);
        const before = snapshot();
        expect((await servedForms(protocol)).sort()).toEqual([[SECOND, 'No link'], [MODULE, 'No link']]);
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === SUITE_NAME).map((f: any) => [f.address.packageId, f.outcome, f.cause]).sort()).toEqual([
            [SECOND, 'hold', 'app_author'],
            [MODULE, 'hold', 'app_author'],
        ]);
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: SUITE }), cause: 'app_author' })]);
        // Nothing written, and both addresses answer as they did.
        expect(snapshot()).toBe(before);
        expect((await servedForms(protocol)).sort()).toEqual([[SECOND, 'No link'], [MODULE, 'No link']]);
    });

    it('a withdrawal it holds behind the module\'s own open override is read today in its own package\'s layer: the census carries it and does not name the form newly closed', async () => {
        const { engine, protocol } = await bootSuite();
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Open override', ...declaring(MODULE) }, SUITE_PAIR);
        await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
        // The read today: the override is the body served, and the per-package layer the doors
        // judge a withdrawal against holds the bound row's switched-off body under the App.
        expect(await servedForms(protocol)).toEqual([[MODULE, 'Open override']]);
        const layer = ((await protocol.getMetaItemsPerPackage({ type: 'form' })) as any).items.filter((item: any) => item?.name === SUITE_NAME);
        expect(layer.filter((item: any) => item._packageId === SUITE).map((item: any) => [item.label, item.sharing?.enabled])).toEqual([['Switched off', false]]);
        expect(await plansOf(protocol)).toEqual([expect.objectContaining({
            address: { kind: 'base', packageId: MODULE },
            served: expect.objectContaining({ packageId: SUITE_PAIR, overrideOf: MODULE }),
            behind: [expect.objectContaining({ packageId: SUITE, withdraws: SLUG })],
            carries: expect.objectContaining({ slug: SLUG }),
            newlyClosed: false,
        })]);
    });
    it('ruling record 7250977204 stands for every row its premise holds for: the read serves the row at the package it is bound to, and the census plans it there; the module ships the name as a `form` item, so the pair\'s own row is sealed (ADR-0131 D6) and the row holds there', async () => {
        const { engine, protocol } = await bootSuite({ moduleAs: 'form' });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Stored' }, SUITE);
        // The read today: the stored body under the App it is bound to, the module's own form at the module.
        expect((await servedForms(protocol)).sort()).toEqual([[SUITE, 'Stored'], [MODULE, 'Shipped form']]);
        const plans = await plansOf(protocol);
        expect(plans.map((f) => [f.address.packageId, f.served.packageId, f.outcome, 'cause' in f ? f.cause : undefined])).toEqual([
            [SUITE, SUITE, 'hold', 'app_author'],
        ]);
        expect((plans[0] as { refusal?: string }).refusal).toContain(`'${MODULE}'`);
    });

    it('a stored `form` row the read serves at the package it is bound to is planned there', async () => {
        const { engine, protocol } = await bootSuite();
        await storeRow(engine, SUITE_NAME, { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Stored form', type: 'simple', sections: [{ fields: ['name'] }] }, SUITE, 'form');
        expect((await servedForms(protocol)).map(([pkg]) => pkg).sort()).toEqual([SUITE, MODULE]);
        expect((await servedForms(protocol)).find(([pkg]) => pkg === SUITE)).toEqual([SUITE, 'Stored form']);
        expect((await plansOf(protocol)).map((f) => [f.address.packageId, f.served.packageId, f.destination?.kind])).toEqual([[SUITE, SUITE, 'pair_form']]);
    });

    it('served at its own package as well: the read serves the stored body at both, and the census holds the upgrade at each, the row named once (ruling record 7265816895)', async () => {
        const { engine, protocol } = await bootSuite({ appShipsForm: true });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'No link' }, SUITE);
        expect((await servedForms(protocol)).sort()).toEqual([[SUITE, 'No link'], [MODULE, 'No link']]);
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === SUITE_NAME).map((f: any) => [f.address.packageId, f.outcome, f.cause]).sort()).toEqual([
            [SUITE, 'hold', 'app_author'],
            [MODULE, 'hold', 'app_author'],
        ]);
        expect(result.precheck).toMatchObject({ canSwitch: false, holds: [{ row: { packageId: SUITE }, cause: 'app_author' }] });
    });
    it('a member of a stored container is read at the package the container is bound to: the read serves the module\'s shipped form at the module, and the census plans the member at its own address; a form no door serves today is left in place by the upgrade', async () => {
        const { engine, protocol } = await bootSuite({ appOwnsObject: true, moduleForm: {} });
        await storeRow(engine, SUITE_OBJECT, { name: SUITE_OBJECT, object: SUITE_OBJECT, formViews: { contact: formBody(SUITE_OBJECT, { layout: 'horizontal' }) } }, SUITE);
        // The read today: one form of the name, the module's own, under the module.
        const served = (await servedToday(protocol)).filter((item: any) => item?.name === SUITE_NAME);
        expect(served.map((item: any) => [item._packageId, item.layout])).toEqual([[MODULE, undefined]]);
        expect((await plansOf(protocol)).map((f) => [f.address.packageId, f.served.packageId, f.served.grain, f.outcome, f.destination])).toEqual([
            [SUITE, SUITE, 'expansion', 'left_in_place', undefined],
        ]);
        expect((await plansOf(protocol))[0]).toMatchObject({ reason: 'served_by_no_door' });
    });

    it('the pair\'s own row of the name, beside a row the census plans into that pair: today the module serves the bound row and the pair\'s own per-package layer reads its own row, and the census holds the upgrade at both (ruling record 7265816895)', async () => {
        for (const type of ['view', 'form'] as const) {
            const { engine, protocol, snapshot } = await bootSuite();
            const own = type === 'view'
                ? { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Pair own' }
                : { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Pair own', type: 'simple', sections: [{ fields: ['name'] }], ...sharing(true) };
            await storeRow(engine, SUITE_NAME, own, SUITE_PAIR, type);
            await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
            const before = snapshot();
            // The read today: the row bound to the App is served at the module, and the pair's own row is
            // read in the pair's own per-package layer.
            expect(await servedForms(protocol)).toContainEqual([MODULE, 'Switched off']);
            const perPackage = ((await protocol.getMetaItemsPerPackage({ type: 'form' })) as any).items
                .filter((item: any) => item?.name === SUITE_NAME)
                .map((item: any) => [item._packageId, item.label]);
            expect(perPackage).toContainEqual([SUITE_PAIR, 'Pair own']);
            const result = await census(protocol);
            expect((await plansOf(protocol)).map((f: any) => [f.address.packageId, f.outcome, f.served.packageId, f.cause]).sort()).toEqual([
                [MODULE, 'hold', SUITE, 'app_author'],
                [SUITE_PAIR, 'hold', SUITE_PAIR, 'app_author'],
            ].sort());
            expect(result.precheck.canSwitch).toBe(false);
            expect(snapshot()).toBe(before);
        }
    });

    it('served at two modules, left in place at one (an internal form ahead of a linked row) and moved at the other: the census holds the upgrade at both, the row named once (ruling record 7265816895)', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ second: true, moduleForm: {} });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal override', isDefault: true, ...declaring(SUITE) }, SUITE_PAIR);
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Linked' }, SUITE);
        const before = snapshot();
        // The read today: the override's body at both modules.
        expect((await servedForms(protocol)).sort()).toEqual([[SECOND, 'Internal override'], [MODULE, 'Internal override']]);
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === SUITE_NAME).map((f: any) => [f.address.packageId, f.outcome, f.served.packageId]).sort()).toEqual([
            [SECOND, 'hold', SUITE_PAIR],
            [MODULE, 'hold', SUITE_PAIR],
        ]);
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ packageId: SUITE_PAIR }), cause: 'app_author' })]);
        expect(snapshot()).toBe(before);
    });

    it('served at the App and at the module, removed at one and left in place at the other (an internal form ahead of a linked row): the census changes it at neither and holds the upgrade at both (ruling record 7265816895)', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ appShipsForm: true, appForm: {}, appOwnsObject: true, moduleForm: {} });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal', isDefault: true }, SUITE);
        await storeRow(engine, SUITE_OBJECT, { name: SUITE_OBJECT, object: SUITE_OBJECT, formViews: { contact: formBody(SUITE_OBJECT, { label: 'Member', ...sharing(true) }) } }, SUITE);
        const before = snapshot();
        // The read today: the internal row's body at the App and at the module.
        expect((await servedForms(protocol)).sort()).toEqual([[SUITE, 'Internal'], [MODULE, 'Internal']]);
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === SUITE_NAME).map((f: any) => [f.address.packageId, f.outcome, f.served.packageId]).sort()).toEqual([
            [SUITE, 'hold', SUITE],
            [MODULE, 'hold', SUITE],
        ]);
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.counts.remove).toBe(0);
        expect(snapshot()).toBe(before);
    });

    it('a package-less row served at addresses of two Apps, moved at one App\'s base and left in place at the other\'s (an internal form ahead of a linked row): the census holds the upgrade at both, the row named once (ruling record 7265816895)', async () => {
        const { engine, protocol, snapshot } = await boot();
        // A second App that ships no form of the name, and its module that ships it with no link.
        engine.registerApp({ id: 'com.example.other', name: 'other', version: '2.0.0', type: 'app', namespace: 'other' } as any);
        engine.registerApp({
            id: 'com.example.other.desk', name: 'other-desk', version: '2.1.0', type: 'module', namespace: 'other',
            dependencies: { 'com.example.other': '^2.0.0' },
            views: [{ object: OBJECT, formViews: { contact: formBody(OBJECT) } }],
        } as any);
        await storeRow(engine, NAME, { ...viewItem(NAME, OBJECT), label: 'Internal', isDefault: true });
        await storeRow(engine, NAME, { ...viewItem(NAME, OBJECT, sharing(true)), label: 'Linked' }, 'com.example.other');
        const before = snapshot();
        // The read today: the package-less row's body at both Apps' addresses.
        const served = (await servedToday(protocol))
            .filter((item: any) => item?.name === NAME)
            .map((item: any) => [item._packageId, item.label]);
        expect(served.sort()).toEqual([[BASE, 'Internal'], ['com.example.other.desk', 'Internal']]);
        const result = await census(protocol);
        expect(result.forms.filter((f: any) => f.form === NAME).map((f: any) => [f.address.packageId, f.outcome, f.served.packageId]).sort()).toEqual([
            [BASE, 'hold', undefined],
            ['com.example.other.desk', 'hold', undefined],
        ]);
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.counts.move).toBe(0);
        expect(result.precheck.holds).toEqual([expect.objectContaining({ row: expect.objectContaining({ name: NAME }), cause: 'app_author' })]);
        // The action names both Apps, and does not read as if there were one.
        expect(result.precheck.holds[0].action).toContain(`the Apps '${BASE}' and 'com.example.other'`);
        expect(snapshot()).toBe(before);
    });

    it('the linked row behind an internal form left in place stays there too (ruling record 7249158572): where the App\'s own address serves it and would move it, the census holds the upgrade at both', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ appShipsForm: true, appOwnsObject: true, moduleForm: {} });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal', isDefault: true });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Linked' }, SUITE);
        const before = snapshot();
        // The read today: the internal row at the module, the linked row at the App.
        expect((await servedForms(protocol)).sort()).toEqual([[SUITE, 'Linked'], [MODULE, 'Internal']].sort());
        const result = await census(protocol);
        expect((await plansOf(protocol)).map((f: any) => [f.address.packageId, f.outcome, f.served.packageId]).sort()).toEqual([
            [MODULE, 'hold', undefined],
            [SUITE, 'hold', SUITE],
        ].sort());
        expect(result.precheck.canSwitch).toBe(false);
        expect(result.precheck.counts.move).toBe(0);
        expect(snapshot()).toBe(before);
    });

    /** The stored container whose member is `SUITE_NAME`, bound to the App, and the row ahead of it at the App's address. */
    const memberBehind = async (engine: ObjectQL, shape: 'bound to the App' | 'a pair\'s override declaring the App', member: boolean, ahead: boolean) => {
        await storeRow(engine, SUITE_OBJECT, { name: SUITE_OBJECT, object: SUITE_OBJECT, formViews: { contact: formBody(SUITE_OBJECT, { label: 'Member', ...sharing(member) }) } }, SUITE);
        const row = { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(ahead)), label: 'Ahead' };
        if (shape === 'bound to the App') await storeRow(engine, SUITE_NAME, row, SUITE);
        else await storeRow(engine, SUITE_NAME, { ...row, ...declaring(SUITE) }, SUITE_PAIR);
    };
    /** The per-package `form` layer of the name: the package each item is listed under, and its label. */
    const layerOf = async (protocol: ObjectStackProtocolImplementation): Promise<Array<[string, string]>> =>
        ((await protocol.getMetaItemsPerPackage({ type: 'form' })) as any).items
            .filter((item: any) => item?.name === SUITE_NAME && item._packageId !== MODULE)
            .map((item: any) => [item._packageId, item.label] as [string, string]);

    for (const shape of ['bound to the App', 'a pair\'s override declaring the App'] as const) {
        it(`a member of a stored container behind a row ${shape}: the read serves that row at the module and the member at no address, and the census folds the member behind it there (D7-d)`, async () => {
            const { engine, protocol, snapshot } = await bootSuite({ appOwnsObject: true });
            await memberBehind(engine, shape, true, false);
            const before = snapshot();
            // The read today: the row ahead at the module, and the member's body at no address.
            expect(await servedForms(protocol)).toEqual([[MODULE, 'Ahead']]);
            // The plan: one, at the module's address, the member behind the row served there.
            expect((await plansOf(protocol)).map((f) => [f.address.packageId, f.outcome, f.destination, f.served.grain, f.behind.map((r: any) => [r.packageId, r.grain])])).toEqual([
                [MODULE, 'move', { kind: 'pair_override', base: MODULE, pair: SUITE_PAIR, basedOn: '3.1.0' }, 'item', [[SUITE, 'expansion']]],
            ]);
            expect(snapshot()).toBe(before);
        });
    }

    for (const [shape, layer, newlyClosed] of [
        ['bound to the App', [SUITE, 'Ahead'], true],
        ['a pair\'s override declaring the App', [SUITE, 'Member'], false],
    ] as const) {
        it(`a withdrawal the member carries behind a row ${shape} closes the form newly only where the App's own layer does not read the member today`, async () => {
            const { engine, protocol } = await bootSuite({ appOwnsObject: true });
            await memberBehind(engine, shape, false, true);
            // The read today: the open row ahead at the module, and what the App's per-package layer holds.
            expect(await servedForms(protocol)).toEqual([[MODULE, 'Ahead']]);
            expect((await layerOf(protocol)).filter(([pkg]) => pkg === SUITE)).toEqual([layer]);
            expect(await plansOf(protocol)).toEqual([expect.objectContaining({
                address: { kind: 'base', packageId: MODULE },
                behind: [expect.objectContaining({ packageId: SUITE, grain: 'expansion', withdraws: SLUG })],
                carries: expect.objectContaining({ slug: SLUG }),
                newlyClosed,
            })]);
        });
    }
});

/**
 * [ADR-0159 D7; ruling records 7142585849 (items 2 and 3) and 7250977204] The
 * ceremony's write half over the real protocol: `applyStoredFormsOf`, the
 * `--apply` the major's upgrade command calls. The move, the fold, the
 * removal, all or nothing with the switch, and a second run that moves
 * nothing.
 */
describe('[ADR-0159 D7] applyStoredForms over the real protocol', () => {
    const LIST_BODY = { type: 'grid', columns: ['name'], data: { provider: 'object', object: OBJECT } };
    const stored = async (engine: ObjectQL, type: string, name: string): Promise<Array<{ packageId: string | null; body: any }>> =>
        ((await engine.find('sys_metadata', { where: { type, name, state: 'active' } }, { context: { isSystem: true } })) as any[])
            .map((r) => ({ packageId: r.package_id ?? null, body: typeof r.metadata === 'string' ? JSON.parse(r.metadata) : r.metadata }));
    const formsAt = async (protocol: ObjectStackProtocolImplementation, name: string): Promise<Array<[string | undefined, unknown]>> =>
        (await servedToday(protocol))
            .filter((item: any) => item?.name === name)
            .map((item: any) => [item._packageId, item.sharing?.enabled]);
    const apply = (protocol: ObjectStackProtocolImplementation): Promise<any> => applyStoredFormsOf(protocol, { actor: null });

    it('moves a package-less old-shape row over the base\'s linked form into the pair as its declared override, deletes the old row once the copy reads back, and a second run moves nothing', async () => {
        const { engine, protocol, snapshot } = await boot();
        await storeRow(engine, NAME, viewItem(NAME, OBJECT, sharing(false)));
        // The read today: the base's linked form, switched off by the stored row.
        expect(await formsAt(protocol, NAME)).toEqual([[BASE, false]]);
        const result = await apply(protocol);
        expect(result).toMatchObject({
            applied: true,
            pairsEnsured: [PAIR],
            written: [{ form: NAME, row: { type: 'form', name: NAME, packageId: PAIR }, destination: { kind: 'pair_override', base: BASE, pair: PAIR, basedOn: '1.2.0' } }],
            removed: [],
            rowsChanged: [{ type: 'view', name: NAME, change: 'deleted' }],
        });
        expect(await stored(engine, 'view', NAME)).toEqual([]);
        const [moved] = await stored(engine, 'form', NAME);
        expect(moved).toMatchObject({ packageId: PAIR, body: { name: NAME, overrides: { package: BASE, basedOn: '1.2.0' }, sharing: { publicLink: `/forms/${SLUG}`, enabled: false } } });
        // The address answers as before: the form, switched off.
        expect(await formsAt(protocol, NAME)).toEqual([[BASE, false]]);
        // Idempotent: the second run finds the row at its destination and writes nothing.
        const after = snapshot();
        const again = await apply(protocol);
        expect(again).toMatchObject({ applied: true, pairsEnsured: [], written: [], removed: [], rowsChanged: [] });
        expect(again.census.forms.filter((f: any) => f.form === NAME).map((f: any) => f.outcome)).toEqual(['keep']);
        expect(snapshot()).toBe(after);
    });

    it('a container with lists and forms: the internal record form is removed, the public one moves, and the container is re-saved with its list byte-equal', async () => {
        const { engine, protocol } = await boot();
        await storeRow(engine, OBJECT, {
            name: OBJECT, object: OBJECT, list: LIST_BODY,
            form: formBody(OBJECT, { label: 'Edited' }), formViews: { contact: formBody(OBJECT, sharing(false)) },
        });
        const result = await apply(protocol);
        expect(result.applied).toBe(true);
        expect(result.removed).toEqual([expect.objectContaining({
            form: `${OBJECT}.form`, object: OBJECT, objectHasFieldGroups: false,
            body: expect.objectContaining({ label: 'Edited' }),
        })]);
        expect(result.written.map((w: any) => [w.form, w.row.packageId])).toEqual([[NAME, PAIR]]);
        expect(result.rowsChanged).toEqual([{ type: 'view', name: OBJECT, change: 'resaved' }]);
        const [container] = await stored(engine, 'view', OBJECT);
        expect(container!.body).toEqual({ name: OBJECT, object: OBJECT, list: LIST_BODY });
        expect(JSON.stringify(container!.body.list)).toBe(JSON.stringify(LIST_BODY));
        expect((await apply(protocol))).toMatchObject({ written: [], removed: [], rowsChanged: [] });
    });

    it('an item-shaped internal record form is deleted, its body in the report, and no history row is rewritten', async () => {
        const { engine, protocol } = await boot();
        const name = `${OBJECT}.form`;
        await storeRow(engine, name, { name, object: OBJECT, viewKind: 'form', isDefault: true, label: 'Internal', config: formBody(OBJECT, { label: 'Internal' }) });
        await engine.insert('sys_metadata_history', {
            id: 'h_seed', type: 'view', name, organization_id: null, package_id: null, version: 1,
            metadata: JSON.stringify({ name, label: 'Older' }), checksum: 'seed', operation_type: 'create', recorded_at: '2026-01-01T00:00:00.000Z',
        }, { context: { isSystem: true } }).catch(() => undefined);
        const historyBefore = JSON.stringify(((await engine.find('sys_metadata_history', {}, { context: { isSystem: true } })) as any[]).filter((r) => r.id === 'h_seed'));
        const result = await apply(protocol);
        expect(result.removed).toEqual([expect.objectContaining({ form: name, object: OBJECT, body: expect.objectContaining({ label: 'Internal' }) })]);
        expect(result.rowsChanged).toEqual([{ type: 'view', name, change: 'deleted' }]);
        expect(await stored(engine, 'view', name)).toEqual([]);
        expect(await stored(engine, 'form', name)).toEqual([]);
        expect(JSON.stringify(((await engine.find('sys_metadata_history', {}, { context: { isSystem: true } })) as any[]).filter((r) => r.id === 'h_seed'))).toBe(historyBefore);
    });

    it('all or nothing: beside a row that holds the upgrade, nothing is written and no pair is ensured; with the cause removed, every row moves (ablate: move what can be moved and report the rest)', async () => {
        const { engine, protocol, snapshot } = await boot();
        await storeRow(engine, NAME, viewItem(NAME, OBJECT, sharing(false)));
        const broken = `${OBJECT}.broken`;
        await storeRow(engine, broken, { name: broken, viewKind: 'form', ...sharing(true) });
        const before = snapshot();
        const held = await apply(protocol);
        expect(held).toMatchObject({ applied: false, pairsEnsured: [], written: [], removed: [], rowsChanged: [] });
        expect(held.census.precheck.canSwitch).toBe(false);
        expect(held.census.precheck.holds).toEqual([expect.objectContaining({ cause: 'unreadable', row: expect.objectContaining({ name: broken }) })]);
        expect(snapshot()).toBe(before);
        expect((engine.registry as any).getPackage(PAIR)).toBeUndefined();
        expect(await formsAt(protocol, NAME)).toEqual([[BASE, false]]);
        // The cause removed (the unreadable row gone), the run moves every row.
        await protocol.deleteMetaItem({ type: 'view', name: broken } as any);
        const moved = await apply(protocol);
        expect(moved).toMatchObject({ applied: true, written: [{ form: NAME, row: { packageId: PAIR } }] });
        expect(await stored(engine, 'view', NAME)).toEqual([]);
        expect(await formsAt(protocol, NAME)).toEqual([[BASE, false]]);
    });
});

/**
 * [ADR-0159 D7; ruling records 7265816895 (step 5), 7249158572] A row the
 * census holds: `--apply` writes nothing, every stored row byte-equal, and
 * every address of the name serves what it served before the refused run.
 * Each shape is a held-row shape the census pins above name; the last two are
 * the engine half of the planner's pins of a row kept as stored behind an
 * internal form (S14), and the third-address shape.
 */
describe('[ADR-0159 D7] a held row: applyStoredForms writes nothing at any address', () => {
    /** Every effective `form` item of `name`: the package it is served under, and its body. */
    const servedAt = async (protocol: ObjectStackProtocolImplementation, name: string): Promise<string> =>
        JSON.stringify((await servedToday(protocol))
            .filter((item: any) => item?.name === name)
            .map((item: any) => [item._packageId, item])
            .sort((a: any, b: any) => String(a[0]).localeCompare(String(b[0]))));
    const declaring = (base: string) => ({ overrides: { package: base, basedOn: '3.0.0' } });
    /** Run `--apply` over a held store: refused, nothing written, both the store and every address as before. */
    const refusedRun = async (protocol: ObjectStackProtocolImplementation, snapshot: () => string, name: string, holdsAt: number) => {
        const before = snapshot();
        const served = await servedAt(protocol, name);
        const plans = (await census(protocol)).forms.filter((f: any) => f.form === name);
        expect(plans.filter((f: any) => f.outcome === 'hold')).toHaveLength(holdsAt);
        const result = await applyStoredFormsOf(protocol, { actor: null });
        expect(result).toMatchObject({ applied: false, written: [], removed: [], rowsChanged: [], pairsEnsured: [] });
        expect(result.census.precheck.canSwitch).toBe(false);
        expect(snapshot()).toBe(before);
        expect(await servedAt(protocol, name)).toBe(served);
        return plans;
    };

    it('served at two modules (ruling record 7265816895, step 5)', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ second: true });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'No link' }, SUITE);
        await refusedRun(protocol, snapshot, SUITE_NAME, 2);
    });

    it('served at its own package and at the module (ruling record 7265816895, step 5)', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ appShipsForm: true });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'No link' }, SUITE);
        await refusedRun(protocol, snapshot, SUITE_NAME, 2);
    });

    for (const type of ['view', 'form'] as const) {
        it(`a pair slot two plans claim, the pair's own ${type} row beside a row planned into it (ruling record 7265816895, every contested slot)`, async () => {
            const { engine, protocol, snapshot } = await bootSuite();
            const own = type === 'view'
                ? { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Pair own' }
                : { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Pair own', type: 'simple', sections: [{ fields: ['name'] }], ...sharing(true) };
            await storeRow(engine, SUITE_NAME, own, SUITE_PAIR, type);
            await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(false)), label: 'Switched off' }, SUITE);
            await refusedRun(protocol, snapshot, SUITE_NAME, 2);
        });
    }

    it('served at two modules, left in place at one and moved at the other', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ second: true, moduleForm: {} });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal override', isDefault: true, ...declaring(SUITE) }, SUITE_PAIR);
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Linked' }, SUITE);
        await refusedRun(protocol, snapshot, SUITE_NAME, 2);
    });

    it('S14 over the real read: a package-less internal row ahead of a package-less container whose member is linked, kept as stored at one App\'s address, behind the row bound to another App that would move: that move holds, the kept rows listed apart (ruling record 7249158572)', async () => {
        const { engine, protocol, snapshot } = await boot();
        registerOther(engine, 'com.example.other', formBody(OBJECT));
        await storeRow(engine, NAME, { ...viewItem(NAME, OBJECT), label: 'Internal', isDefault: true });
        await storeRow(engine, OBJECT, { name: OBJECT, object: OBJECT, formViews: { contact: formBody(OBJECT, sharing(true)) } });
        await storeRow(engine, NAME, { ...viewItem(NAME, OBJECT, sharing(true)), label: 'Linked' }, BASE);
        const plans = await refusedRun(protocol, snapshot, NAME, 1);
        const held = plans.find((f: any) => f.outcome === 'hold');
        expect(held).toMatchObject({ address: { kind: 'base', packageId: BASE }, cause: 'app_author', behind: [] });
        expect(held.heldApart.map((r: any) => [r.packageId, r.grain])).toEqual([[undefined, 'item'], [undefined, 'expansion']]);
        expect(held.refusal).toContain('7249158572');
    });

    it('the third-address shape: a row kept behind an internal form left in place at one address, served and moved at another, the internal row served apart at a third: every plan of the name holds and nothing is written', async () => {
        const { engine, protocol, snapshot } = await bootSuite({ appShipsForm: true, appOwnsObject: true, moduleForm: {} });
        // A further App that ships the form linked: the package-less internal row is read there too, apart.
        engine.registerApp({
            id: 'com.example.other', name: 'other', version: '2.0.0', type: 'app', namespace: 'other',
            forms: [{ name: SUITE_NAME, object: SUITE_OBJECT, label: 'Other', type: 'simple', sections: [{ fields: ['name'] }], ...sharing(true) }],
        } as any);
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal', isDefault: true });
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(true)), label: 'Linked' }, SUITE);
        const plans = await refusedRun(protocol, snapshot, SUITE_NAME, 3);
        expect(plans.map((f: any) => [f.address.packageId, f.outcome, f.served?.packageId]).sort()).toEqual([
            ['com.example.other', 'hold', undefined],
            [MODULE, 'hold', undefined],
            [SUITE, 'hold', SUITE],
        ].sort());
    });
});

describe('[ADR-0159 D7, ruling record 7249158572] N33: a container member kept as stored beside a sibling member that moves', () => {
    it('the kept member reads back byte-equal after --apply, the moved sibling is gone from the container, and the container keeps nothing else', async () => {
        const { engine, protocol } = await bootSuite({ moduleForm: {} });
        const INTAKE = `${SUITE_OBJECT}.intake`;
        // At the module: a package-less internal form ahead of the container's linked member, both left in place.
        await storeRow(engine, SUITE_NAME, { ...viewItem(SUITE_NAME, SUITE_OBJECT), label: 'Internal', isDefault: true });
        const contact = formBody(SUITE_OBJECT, { label: 'Kept member', ...sharing(true) });
        const intake = formBody(SUITE_OBJECT, { label: 'Moved member', sharing: { publicLink: '/forms/intake-37111', enabled: true, allowAnonymous: true } });
        await storeRow(engine, SUITE_OBJECT, { name: SUITE_OBJECT, object: SUITE_OBJECT, formViews: { contact, intake } });
        const before = (await census(protocol)).forms;
        expect(before.filter((f: any) => f.form === SUITE_NAME).map((f: any) => f.outcome)).toEqual(['left_in_place']);
        expect(before.filter((f: any) => f.form === INTAKE).map((f: any) => [f.outcome, f.destination])).toEqual([['move', { kind: 'environment_form' }]]);
        const result = await applyStoredFormsOf(protocol, { actor: null });
        expect(result.applied).toBe(true);
        expect(result.written.map((w: any) => w.form)).toEqual([INTAKE]);
        const rows = ((await engine.find('sys_metadata', { where: { type: 'view', name: SUITE_OBJECT, state: 'active' } }, { context: { isSystem: true } })) as any[]);
        expect(rows).toHaveLength(1);
        const kept = JSON.parse(rows[0].metadata);
        expect(JSON.stringify(kept.formViews.contact)).toBe(JSON.stringify(contact));
        expect(kept.formViews).not.toHaveProperty('intake');
        // The internal row ahead of it is left in place as well.
        expect(((await engine.find('sys_metadata', { where: { type: 'view', name: SUITE_NAME, state: 'active' } }, { context: { isSystem: true } })) as any[])).toHaveLength(1);
    });
});

describe('[ADR-0159 D7-c, ADR-0146 D3] N13: the pair door\'s refusals and the draft read, through the real protocol', () => {
    const switchedOff = { ...viewItem(SUITE_NAME, SUITE_OBJECT, sharing(false)), label: 'Switched off' };
    const planOf = async (protocol: ObjectStackProtocolImplementation) => (await census(protocol)).forms.filter((f: any) => f.form === SUITE_NAME);

    it('control: with the pair\'s namespace free, the row bound to the App moves into the pair', async () => {
        const { engine, protocol } = await bootSuite();
        await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
        expect((await planOf(protocol)).map((f: any) => [f.outcome, f.destination?.kind])).toEqual([['move', 'pair_override']]);
    });

    it('the per-package pair an earlier version created for a member of the App holds the namespace: the door\'s 409, read as that pair (administrator, no command on this release), and --apply writes nothing', async () => {
        const { engine, protocol, snapshot } = await bootSuite();
        engine.registerApp({
            id: `${MODULE}.custom`, name: 'suite-service-custom', version: '0.1.0', type: 'app', namespace: 'suite_custom',
            dependencies: { [MODULE]: '^3.1.0' },
        } as any);
        await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
        const [plan] = await planOf(protocol);
        expect(plan).toMatchObject({ outcome: 'hold', cause: 'administrator' });
        expect(plan.refusal).toContain('re-identified as the App\'s pair');
        // Read as the earlier pair: the action names no command that clears it.
        expect(plan.action).toContain('no command on this release does that');
        const before = snapshot();
        expect(await applyStoredFormsOf(protocol, { actor: null })).toMatchObject({ applied: false, written: [], pairsEnsured: [] });
        expect(snapshot()).toBe(before);
    });

    it('a package outside the App holds the namespace: the door\'s 422, read as the administrator\'s, not as an earlier pair', async () => {
        const { engine, protocol } = await bootSuite();
        engine.registerApp({ id: 'com.example.squatter', name: 'squatter', version: '1.0.0', type: 'app', namespace: 'suite_custom' } as any);
        await storeRow(engine, SUITE_NAME, switchedOff, SUITE);
        const [plan] = await planOf(protocol);
        expect(plan).toMatchObject({ outcome: 'hold', cause: 'administrator' });
        expect(plan.refusal).toContain('already owned by package \'com.example.squatter\'');
        expect(plan.action).not.toContain('no command on this release does that');
        expect(plan.action).toContain('Remove the cause the refusal names');
    });

    it('an old-shape draft is listed, and --apply leaves it as stored (ruling record 7250982640)', async () => {
        const { engine, protocol } = await bootSuite();
        await engine.insert('sys_metadata', {
            type: 'view', name: SUITE_NAME, organization_id: null, package_id: SUITE,
            metadata: JSON.stringify(switchedOff), state: 'draft', version: 1,
        }, { context: { isSystem: true } });
        expect((await census(protocol)).drafts).toEqual([{ type: 'view', name: SUITE_NAME, packageId: SUITE }]);
        const drafts = async () => ((await engine.find('sys_metadata', { where: { type: 'view', name: SUITE_NAME, state: 'draft' } }, { context: { isSystem: true } })) as any[]).map((r) => r.metadata);
        const before = await drafts();
        expect((await applyStoredFormsOf(protocol, { actor: null })).applied).toBe(true);
        expect(await drafts()).toEqual(before);
    });
});

/** A second App and its module, which ships `formViews.contact` on {@link OBJECT} with `contact` as given. */
function registerOther(engine: ObjectQL, id: string, contact: Record<string, unknown>) {
    engine.registerApp({ id, name: id.split('.').pop(), version: '2.0.0', type: 'app', namespace: id.split('.').pop() } as any);
    engine.registerApp({
        id: `${id}.desk`, name: `${id.split('.').pop()}-desk`, version: '2.1.0', type: 'module', namespace: id.split('.').pop(),
        dependencies: { [id]: '^2.0.0' },
        views: [{ object: OBJECT, formViews: { contact } }],
    } as any);
}

/**
 * [#42852, ADR-0159 D6 rule 7] The repair of a stored form that cannot be
 * read, where an installed package ships a `form` item of the row's name: the
 * save door takes that name in the shipping package's customization pair
 * alone, by a body declaring the override, so the text names that package.
 * Each step is read out of the printed text and followed through the real
 * doors. The texts' own pins: `protocol-form-reads-repair-text-42852.test.ts`
 * in `packages/metadata-protocol`.
 */
describe('[#42852] the repair of an unreadable form whose name an installed package ships, followed through the real save door', () => {
    const OTHER = 'com.example.other';
    const link = (slug: string) => ({ sharing: { publicLink: `/forms/${slug}`, enabled: true, allowAnonymous: true } });
    const content = { type: 'simple', sections: [{ fields: ['name'] }] };

    /** The server's own line about the row, and the census's part for a protocol-19 server. */
    async function texts(protocol: any): Promise<{ line: string; action: string }> {
        const lines: string[] = [];
        const spy = vi.spyOn(console, 'error').mockImplementation((line: unknown) => { lines.push(String(line)); });
        try {
            await protocol.getUnreadableFormBodies();
        } finally {
            spy.mockRestore();
        }
        return {
            line: lines.find((l) => l.startsWith('[Protocol] The stored view'))!,
            action: (await census(protocol)).unreadable[0].action.split('If it still runs 18.x')[0],
        };
    }

    it.each([
        // The flattened 18.x overlay: the body's own keys, sent back without `viewKind`.
        { shape: 'a flattened overlay, package-less', packageId: null, slug: 'repair-42852-a',
            row: { name: SUITE_NAME, object: SUITE_OBJECT, viewKind: 'form', label: 'Ours', ...content, ...link('repair-42852-a') } },
        { shape: 'an item that names no object, bound to the shipping package', packageId: MODULE, slug: 'repair-42852-b',
            row: { name: SUITE_NAME, viewKind: 'form', label: 'Ours', config: { ...content, ...link('repair-42852-b') } } },
    ])('$shape: every other package is refused, and the package the text names takes the save, by the declaration it names', async ({ packageId, slug, row }) => {
        const { engine, protocol: typed } = await bootSuite({ moduleAs: 'form' });
        const protocol = typed as any;
        await protocol.installPackage({ manifest: { id: OTHER, name: 'other', version: '1.0.0', type: 'app', namespace: 'other' } });
        await storeRow(engine, SUITE_NAME, row, packageId);
        const { line, action } = await texts(protocol);

        const form = { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Ours', ...content, ...link(slug) };
        const save = (into: string | undefined, extra: Record<string, unknown> = {}) =>
            protocol.saveMetaItem({ type: 'form', name: SUITE_NAME, item: { ...form, ...extra }, ...(into !== undefined ? { packageId: into } : {}) });
        // What the text used to ask for: any package that accepts saves.
        await expect(save(OTHER)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        await expect(save(undefined)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });

        for (const text of [line, action]) {
            const [, into] = /PUT \/api\/v1\/meta\/form\/\S+\?package=([\w.]*\w)/.exec(text)!;
            const [, ensured] = /POST \/api\/v1\/packages\/(\S+)\/ensure-customization/.exec(text)!;
            const [, base, basedOn] = /`overrides` \{ package: '([^']+)', basedOn: '([^']+)' \}/.exec(text)!;
            expect({ into, ensured, base, basedOn }).toEqual({ into: SUITE_PAIR, ensured: MODULE, base: MODULE, basedOn: '3.1.0' });
        }
        // The pair does not exist yet: the text says to create it first.
        const overrides = { package: MODULE, basedOn: '3.1.0' };
        await expect(save(SUITE_PAIR, { overrides })).rejects.toMatchObject({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(await protocol.ensureCustomizationPackage({ basePackageId: MODULE })).toMatchObject({ packageId: SUITE_PAIR, created: true });
        // Once it exists, the text no longer says so.
        expect((await census(protocol)).unreadable[0].action).not.toContain('ensure-customization');

        await expect(save(SUITE_PAIR)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(await save(SUITE_PAIR, { overrides })).toMatchObject({ success: true });
        expect(await protocol.deleteMetaItem({ type: 'view', name: SUITE_NAME, ...(packageId !== null ? { packageId } : {}) })).toMatchObject({ success: true });

        const after = await census(protocol);
        expect(after.unreadable).toEqual([]);
        expect(after.precheck.canSwitch).toBe(true);
        expect((await protocol.getMetaItem({ type: 'form', name: SUITE_NAME })).item).toMatchObject({ label: 'Ours', ...link(slug) });
    });

    it('[#47977] a form the package still ships in its `views`: every other package is refused, and the package the text names takes the save, by the declaration it names', async () => {
        const { engine, protocol: typed } = await bootSuite();
        const protocol = typed as any;
        const DEPENDENT = 'com.example.dependent';
        await protocol.installPackage({ manifest: { id: OTHER, name: 'other', version: '1.0.0', type: 'app', namespace: 'other' } });
        await protocol.installPackage({ manifest: { id: DEPENDENT, name: 'dependent', version: '1.0.0', type: 'app', namespace: 'dependent', dependencies: { [MODULE]: '^3.1.0' } } });
        await storeRow(engine, SUITE_NAME, { name: SUITE_NAME, object: SUITE_OBJECT, viewKind: 'form', ...content, ...link('repair-42852-c') }, MODULE);
        const save = (packageId: string, extra: Record<string, unknown> = {}) =>
            protocol.saveMetaItem({ type: 'form', name: SUITE_NAME, item: { name: SUITE_NAME, object: SUITE_OBJECT, label: 'Ours', ...content, ...extra }, packageId });
        // A package that neither holds the object nor declares the one that does…
        await expect(save(OTHER)).rejects.toMatchObject({ code: 'INVALID_METADATA', issues: [expect.objectContaining({ rule: 'form-object-outside-closure' })] });
        // …and one that declares it, which cannot bear the name of a form its base ships.
        await expect(save(DEPENDENT)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', status: 403 });

        let declared: { package: string; basedOn: string } | undefined;
        for (const text of Object.values(await texts(protocol))) {
            const [, into] = /PUT \/api\/v1\/meta\/form\/\S+\?package=([\w.]*\w)/.exec(text)!;
            const [, ensured] = /POST \/api\/v1\/packages\/(\S+)\/ensure-customization/.exec(text)!;
            const [, base, basedOn] = /`overrides` \{ package: '([^']+)', basedOn: '([^']+)' \}/.exec(text)!;
            expect({ into, ensured }).toEqual({ into: SUITE_PAIR, ensured: MODULE });
            expect(text).not.toContain('the only package');
            declared = { package: base, basedOn };
        }
        await protocol.ensureCustomizationPackage({ basePackageId: MODULE });
        await expect(save(SUITE_PAIR)).rejects.toMatchObject({ code: 'NOT_OVERRIDABLE', message: expect.stringContaining('adding overrides') });
        expect(await save(SUITE_PAIR, { overrides: declared })).toMatchObject({ success: true });
        expect(await protocol.deleteMetaItem({ type: 'view', name: SUITE_NAME, packageId: MODULE })).toMatchObject({ success: true });
        expect((await census(protocol)).unreadable).toEqual([]);
    });

    it('a form that reads and that the `form` schema refuses: the census names the same package for its corrected save', async () => {
        const { engine, protocol } = await bootSuite({ moduleAs: 'form' });
        await storeRow(engine, SUITE_NAME, { name: SUITE_NAME, object: SUITE_OBJECT, viewKind: 'form', config: { ...content, data: { provider: RETIRED_VIEW_PROVIDER, object: SUITE_OBJECT } } });
        const { bodyRefusals } = await census(protocol);
        expect(bodyRefusals).toHaveLength(1);
        const [on19] = bodyRefusals[0].action.split('If it still runs 18.x');
        expect(on19).toContain(`PUT /api/v1/meta/form/${SUITE_NAME}?package=${SUITE_PAIR}`);
        expect(on19).toContain(`\`overrides\` { package: '${MODULE}', basedOn: '3.1.0' }`);
        expect(on19).not.toContain('PACKAGE is a package that accepts saves');
    });
});
