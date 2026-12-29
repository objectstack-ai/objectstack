// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#28574, ADR-0146 D10 / D2 / D3] An object extension is an authorable item
 * of a writable package: saved and published through the doors every item
 * uses, registered as the package's `'extend'` contributor of its target,
 * withdrawn when the row or the package goes, and exported as the package's
 * `objectExtensions`.
 *
 * The business case: an administrator adds "Region" to the vendor's Account.
 * The field is stored in `<base>.custom`, served on every read of the object,
 * stores values, travels with the pair's export and re-installs from it, and
 * leaves when the row or the pair does.
 *
 * ## The rig
 *
 * A REAL store and protocol (the rig of `automation-flow-clone-custom-package.test.ts`):
 * better-sqlite3 `:memory:` behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects, a real `ObjectStackProtocolImplementation` over its
 * `SchemaRegistry`, and the real package export door (`HttpDispatcher`). The
 * base is a code package registered through `registerApp` (the manifest
 * door), so its object has a packaged owner and its table is real. The pair
 * and the outside package are installed through the protocol's package door.
 *
 * Refusals assert the envelope (`code` + `status`) and that no row was left;
 * the closure and suffix refusals also name the key (`issues[].path`).
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { ObjectExtensionSchema } from '@objectstack/spec/data';
import { runAuthoringRules } from '@objectstack/lint';
import { HttpDispatcher } from '../http-dispatcher.js';
// The [#29594] rehearsal boots the real dispatcher, whose package door reaches
// `import('@objectstack/metadata')` in standalone-stack.ts; pay that load
// during collection, never inside a clocked case (check:test-source-alias).
import '@objectstack/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-object-extension-item-'));
    process.env.OS_HOME = home;
});
afterAll(() => {
    if (priorHome === undefined) delete process.env.OS_HOME;
    else process.env.OS_HOME = priorHome;
    rmSync(home, { recursive: true, force: true });
});

const TEST_PACKAGE_ID = 'objectstack-test';
const BASE = 'com.acme.crm';
const PAIR = 'com.acme.crm.custom';
/** A writable package that does not depend on the base: the account is outside its closure. */
const OTHER = 'com.acme.other';
const TARGET = 'crm_account';
const TYPE = 'object_extension';

const baseManifest = (extraObjects: readonly Record<string, unknown>[] = []) => ({
    id: BASE,
    name: 'crm',
    version: '3.4.1',
    type: 'app',
    namespace: 'crm',
    objects: [{
        name: TARGET,
        label: 'Account',
        fields: { name: { name: 'name', label: 'Name', type: 'text' } },
    }, ...extraObjects],
});

/** Studio's add-field body: an extension in the pair, its field suffixed. */
const regionBody = (extra: Record<string, unknown> = {}) => ({
    extend: TARGET,
    fields: { region__c: { type: 'text', label: 'Region' } },
    ...extra,
});

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function freshEngine(extraObjects: readonly Record<string, unknown>[] = []): Promise<ObjectQL> {
    const engine = new ObjectQL();
    liveEngines.push(engine);
    engine.registerDriver(new SqlDriver({
        client: 'better-sqlite3',
        connection: { filename: ':memory:' },
        useNullAsDefault: true,
    }), true);
    await engine.init();
    engine.registry.registerObject(SysMetadata as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataHistoryObject as any, TEST_PACKAGE_ID);
    engine.registry.registerObject(SysMetadataAuditObject as any, TEST_PACKAGE_ID);
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registerApp(baseManifest(extraObjects));
    await engine.syncSchemas();
    return engine;
}

async function boot(extraObjects: readonly Record<string, unknown>[] = []) {
    const engine = await freshEngine(extraObjects);
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const p = protocol as any;
    await p.installPackage({
        manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    await p.installPackage({ manifest: { id: OTHER, name: 'other', version: '0.1.0', type: 'app', namespace: 'other' } });

    const named: Record<string, unknown> = { protocol, objectql: engine };
    const get = (name: string) => named[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);

    /** A draft save naming the package, then the per-item publish naming it. */
    const saveAndPublish = async (packageId: string, item: unknown, name = TARGET) => {
        await p.saveMetaItem({ type: TYPE, name, item, mode: 'draft', packageId });
        return p.publishMetaItem({ type: TYPE, name, packageId });
    };
    /** Every stored row of the type, read back from the store. */
    const rows = async () => ((await engine.find('sys_metadata', { where: { type: TYPE }, context: { isSystem: true } })) ?? [])
        .map((r: any) => ({ name: r.name, package_id: r.package_id ?? null, state: r.state }));
    /** The fields of the target on the three object reads and the registry. */
    const fieldsOn = async () => {
        const byName = (await p.getMetaItem({ type: 'object', name: TARGET }))?.item;
        const listed = ((await p.getMetaItems({ type: 'object' }))?.items ?? []).find((o: any) => o?.name === TARGET);
        const layered = await p.getMetaItemLayered({ type: 'object', name: TARGET });
        return {
            byName: Object.keys(byName?.fields ?? {}).sort(),
            listed: Object.keys(listed?.fields ?? {}).sort(),
            layered: Object.keys(layered?.effective?.fields ?? {}).sort(),
            registry: Object.keys((engine.registry.getObject(TARGET) as any)?.fields ?? {}).sort(),
        };
    };
    const extenders = () => engine.registry.getObjectContributors(TARGET)
        .filter((c: any) => c.ownership === 'extend').map((c: any) => c.packageId);
    const exportOf = async (id: string): Promise<Record<string, any>> => {
        const reader: any = {
            request: {},
            executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['studio.access'] },
        };
        const r = await dispatcher.handlePackages(`/${encodeURIComponent(id)}/export`, 'GET', undefined, {}, reader);
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(200);
        return r.response?.body?.data;
    };
    return { engine, protocol: p, dispatcher, saveAndPublish, rows, fieldsOn, extenders, exportOf };
}

const has = (list: string[]) => list.includes('region__c');

describe('[#28574] a writable pair saves and publishes an extension of the base\'s object', () => {
    it('the field is on the by-name, list and layered object reads, with the pair as its source', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());

        const seen = await rig.fieldsOn();
        expect(has(seen.byName), JSON.stringify(seen)).toBe(true);
        expect(has(seen.listed), JSON.stringify(seen)).toBe(true);
        expect(has(seen.layered), JSON.stringify(seen)).toBe(true);
        expect(has(seen.registry), JSON.stringify(seen)).toBe(true);
        expect(rig.extenders()).toEqual([PAIR]);
        // The base field stays where it is.
        expect(seen.byName).toContain('name');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
    }, 60_000);

    it('a draft is not live: the field appears only on publish', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody(), mode: 'draft', packageId: PAIR });
        expect(has((await rig.fieldsOn()).registry)).toBe(false);
        await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR });
        expect(has((await rig.fieldsOn()).registry)).toBe(true);
    }, 60_000);

    it('a record stores a value in the field (the target\'s table gains the column on publish)', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());

        const created: any = await rig.engine.insert(TARGET, { name: 'Acme', region__c: 'EMEA', organization_id: 'org_1' }, { context: { isSystem: true } });
        const back: any = await rig.engine.findOne(TARGET, { where: { id: created.id }, context: { isSystem: true } });
        expect(back?.region__c).toBe('EMEA');
    }, 60_000);

    it('the whole parsed body is registered: an extension\'s `validations` reach the object', async () => {
        const rig = await boot();
        // [#33154] `record.`-scoped, as a rule declared on the account must be:
        // the door now judges an extension's rules by the object's own rule
        // pass, which refuses the bare `region__c` this fixture used to carry.
        const rule = { name: 'region_required__c', type: 'script', condition: 'record.region__c == null', message: 'Region is required', events: ['insert'] };
        await rig.saveAndPublish(PAIR, regionBody({ validations: [rule] }));

        const names = ((rig.engine.registry.getObject(TARGET) as any)?.validations ?? []).map((v: any) => v?.name);
        expect(names).toContain('region_required__c');
    }, 60_000);

    it('a boot re-reads the stored row and registers it the same way', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());
        // The registry forgets the contribution, as a fresh process would.
        (rig.engine.registry as any).withdrawObjectExtension?.(TARGET, PAIR);
        rig.engine.registry.unregisterObjectsByPackage(PAIR, true);
        expect(has((await rig.fieldsOn()).registry)).toBe(false);

        const result = await rig.protocol.loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect(has((await rig.fieldsOn()).registry)).toBe(true);
        expect(rig.extenders()).toEqual([PAIR]);
    }, 60_000);
});

describe('[#28574] the pair\'s export carries the extension, and it re-installs', () => {
    it('`GET /packages/<pair>/export` carries the row as an `objectExtensions` entry that parses', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());

        const manifest = await rig.exportOf(PAIR);
        expect(manifest.objectExtensions, JSON.stringify(manifest)).toHaveLength(1);
        const [entry] = manifest.objectExtensions;
        expect(entry.extend).toBe(TARGET);
        expect(Object.keys(entry.fields)).toEqual(['region__c']);
        const reparsed = ObjectExtensionSchema.safeParse(entry);
        expect(reparsed.success, JSON.stringify(reparsed.error?.issues)).toBe(true);
    }, 60_000);

    it('the base\'s export is unchanged: it carries no extension', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());

        const manifest = await rig.exportOf(BASE);
        expect(manifest.objectExtensions).toBeUndefined();
    }, 60_000);

    it('re-installing the export into a fresh kernel registers the same field', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());
        const manifest = await rig.exportOf(PAIR);

        const fresh = await freshEngine();
        expect(Object.keys((fresh.registry.getObject(TARGET) as any)?.fields ?? {})).not.toContain('region__c');
        fresh.registerApp({ ...manifest, namespace: 'crm_custom', dependencies: { [BASE]: '^3' } });
        expect(Object.keys((fresh.registry.getObject(TARGET) as any)?.fields ?? {})).toContain('region__c');
        expect(fresh.registry.getObjectContributors(TARGET).filter((c: any) => c.ownership === 'extend').map((c: any) => c.packageId))
            .toEqual([PAIR]);
    }, 60_000);
});

describe('[#28574] withdrawal: deleting the row, or uninstalling the pair, removes the field from every read', () => {
    it('deleting the row', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());
        const before = await rig.fieldsOn();
        expect([before.byName, before.listed, before.layered, before.registry].every(has), JSON.stringify(before)).toBe(true);

        await rig.protocol.deleteMetaItem({ type: TYPE, name: TARGET, packageId: PAIR });

        const seen = await rig.fieldsOn();
        expect(has(seen.byName) || has(seen.listed) || has(seen.layered) || has(seen.registry), JSON.stringify(seen)).toBe(false);
        expect(seen.registry).toContain('name');
        expect(rig.extenders()).toEqual([]);
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('uninstalling the pair', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, regionBody());
        const before = await rig.fieldsOn();
        expect([before.byName, before.listed, before.layered, before.registry].every(has), JSON.stringify(before)).toBe(true);

        await rig.protocol.deletePackage({ packageId: PAIR });

        const seen = await rig.fieldsOn();
        expect(has(seen.byName) || has(seen.listed) || has(seen.layered) || has(seen.registry), JSON.stringify(seen)).toBe(false);
        expect(rig.extenders()).toEqual([]);
    }, 60_000);
});

describe('[#28574] refused at the door, leaving no row', () => {
    const refusals: Array<[string, string, Record<string, unknown>, string, number, string | undefined]> = [
        ['a target outside the package\'s closure', OTHER, { extend: TARGET, fields: { region: { type: 'text', label: 'Region' } } }, 'VALIDATION_ERROR', 400, 'extend'],
        ['an unknown target', PAIR, { extend: 'crm_nowhere', fields: { region__c: { type: 'text', label: 'Region' } } }, 'VALIDATION_ERROR', 400, 'extend'],
        ['a `.custom` field without `__c` (N-23b)', PAIR, { extend: TARGET, fields: { region: { type: 'text', label: 'Region' } } }, 'VALIDATION_ERROR', 400, 'fields.region'],
        ['`defaultRowScope` on the body', PAIR, regionBody({ defaultRowScope: 'owner' }), 'VALIDATION_ERROR', 400, 'defaultRowScope'],
        ['`membershipKeys` on the body', PAIR, regionBody({ membershipKeys: [] }), 'VALIDATION_ERROR', 400, 'membershipKeys'],
    ];

    it.each(refusals)('%s', async (_label, packageId, body, code, status, path) => {
        const rig = await boot();
        const name = typeof body.extend === 'string' ? body.extend : TARGET;
        let caught: any;
        try {
            await rig.protocol.saveMetaItem({ type: TYPE, name, item: body, mode: 'draft', packageId });
        } catch (e) {
            caught = e;
        }
        expect(caught, 'the save was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code, status });
        if (path !== undefined) expect((caught.issues ?? []).map((i: any) => i.path)).toContain(path);
        expect(await rig.rows()).toEqual([]);
        expect(rig.extenders()).toEqual([]);
    }, 60_000);

    it('a read-only package: the base itself', async () => {
        const rig = await boot();
        let caught: any;
        try {
            await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody(), mode: 'draft', packageId: BASE });
        } catch (e) {
            caught = e;
        }
        expect(caught, 'the save was admitted').toBeDefined();
        expect(caught.status).toBeGreaterThanOrEqual(400);
        expect(caught.status).toBeLessThan(500);
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('a package-less write: an extension is an item of a package, so a save naming none is refused', async () => {
        const rig = await boot();
        let caught: any;
        try {
            await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody(), mode: 'draft' });
        } catch (e) {
            caught = e;
        }
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(String(caught?.message)).toContain('names none');
        expect(await rig.rows()).toEqual([]);
        expect(rig.extenders()).toEqual([]);
    }, 60_000);

    it('a row filed under a name other than its target', async () => {
        const rig = await boot();
        let caught: any;
        try {
            await rig.protocol.saveMetaItem({ type: TYPE, name: 'crm_contact', item: regionBody(), mode: 'draft', packageId: PAIR });
        } catch (e) {
            caught = e;
        }
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('the `excluded` override disposition does not close the type: the pair\'s save is admitted', async () => {
        const rig = await boot();
        await expect(rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody(), mode: 'draft', packageId: PAIR }))
            .resolves.toBeDefined();
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
    }, 60_000);
});

describe('[#33072] the publish door judges an extension field\'s formula as `os build` does', () => {
    /** Studio's add-field body for a computed field on the account. */
    const scoreBody = (expression: string) => ({
        extend: TARGET,
        fields: { score__c: { type: 'formula', label: 'Score', expression } },
    });
    const WHERE = "object 'crm_account' · objectExtensions[0] · field 'score__c' expression";

    it('⭐ LIT — a formula calling an unregistered function is refused with the build\'s rule id and location; the field is not served', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: scoreBody('sqrt(record.name)'), mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);

        expect(err, 'the publish was admitted').toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue, JSON.stringify(err.issues)).toBeDefined();
        expect({ where: issue.where, path: issue.path }).toEqual({ where: WHERE, path: WHERE });
        expect((await rig.fieldsOn()).registry).not.toContain('score__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
    }, 60_000);

    it('⭐ LIT — a formula reading a field the account does not serve is refused, judged against the extended object', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: scoreBody("record.nmae + '!'"), mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);

        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue?.where, JSON.stringify(err.issues)).toBe(WHERE);
        expect(issue.message).toContain('nmae');
    }, 60_000);

    it('⭐ CONTROL — a valid formula over the account\'s own field publishes and is served', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, scoreBody("record.name + '!'"));

        expect((await rig.fieldsOn()).registry).toContain('score__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
    }, 60_000);

    // [#33072 r1] A REPUBLISH replaces the package's stored extension, so the
    // target is judged without it: the written body is the package's whole
    // extension, exactly as `os build` sees its one `objectExtensions` entry.
    // Judging against the target as served BEFORE the write read the stored
    // self as well, which erred both ways — the two pins below.
    const totalBody = (fields: Record<string, unknown> = {}, extend = TARGET) => ({
        extend,
        fields: { ...fields, total__c: { type: 'formula', label: 'Total', expression: 'record.bonus__c + 1' } },
    });
    const BONUS = { bonus__c: { type: 'number', label: 'Bonus' } };

    it('⭐ LIT (republish, lenient direction) — dropping a field the extension\'s own formula still reads is refused', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, totalBody(BONUS));
        expect((await rig.fieldsOn()).registry).toEqual(expect.arrayContaining(['bonus__c', 'total__c']));

        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: totalBody(), mode: 'draft', packageId: PAIR, force: true });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);

        expect({ code: err?.code, status: err?.status }, 'the stored self still lent bonus__c').toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue?.where, JSON.stringify(err.issues))
            .toBe("object 'crm_account' · objectExtensions[0] · field 'total__c' expression");
        expect(issue.message).toContain('bonus__c');
        // The served extension is the one published before, untouched.
        expect((await rig.fieldsOn()).registry).toContain('bonus__c');
    }, 60_000);

    it('⭐ LIT (republish, strict direction) — re-targeting the extension\'s own lookup is judged over its new target', async () => {
        const region = { name: 'crm_region', label: 'Region', fields: { code: { name: 'code', label: 'Code', type: 'text' } } };
        const rig = await boot([region]);
        await rig.saveAndPublish(PAIR, {
            extend: TARGET,
            fields: { ref__c: { type: 'lookup', label: 'Ref', reference: 'crm_region' } },
        });

        const out = await rig.saveAndPublish(PAIR, {
            extend: TARGET,
            fields: {
                ref__c: { type: 'lookup', label: 'Ref', reference: TARGET },
                via__c: { type: 'formula', label: 'Via', expression: 'record.ref__c.name' },
            },
        }).catch((e: any) => e);

        expect(out, JSON.stringify((out as any)?.issues ?? out?.message)).not.toBeInstanceOf(Error);
        expect((await rig.fieldsOn()).registry).toContain('via__c');
    }, 60_000);

    it('⭐ LIT (republish, target with a stored object row) — the stored fold leaves the written package\'s extension out too', async () => {
        const rig = await boot();
        const LEAD = 'crm_custom_lead';
        await rig.protocol.saveMetaItem({
            type: 'object', name: LEAD, mode: 'draft', packageId: PAIR,
            item: { name: LEAD, label: 'Lead', sharingModel: 'private', fields: { title: { name: 'title', label: 'Title', type: 'text' } } },
        });
        await rig.protocol.publishMetaItem({ type: 'object', name: LEAD, packageId: PAIR });
        await rig.saveAndPublish(PAIR, totalBody(BONUS, LEAD), LEAD);

        await rig.protocol.saveMetaItem({ type: TYPE, name: LEAD, item: totalBody({}, LEAD), mode: 'draft', packageId: PAIR, force: true });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: LEAD, packageId: PAIR }).catch((e: any) => e);

        expect({ code: err?.code, status: err?.status }, 'the stored row\'s fold still lent bonus__c').toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue?.where, JSON.stringify(err.issues))
            .toBe(`object '${LEAD}' · objectExtensions[0] · field 'total__c' expression`);
    }, 60_000);
});

describe('[#33152] a package-wide publish judges each draft with the batch\'s own extension drafts folded onto their targets', () => {
    // The card's measured shape: the pair drafts an extension of the region
    // that adds `tier__c`, and a draft whose formula reads `tier__c` across a
    // lookup to the region. `os build` accepts the package; the batch door
    // read the region as served live (without `tier__c`), refused `unknown
    // field`, and rolled every draft back. Publishing the region's extension
    // first through the per-item door worked.
    const region = { name: 'crm_region', label: 'Region', fields: { code: { name: 'code', label: 'Code', type: 'text' } } };
    /** A base object with a lookup to the region, which the pair extends. */
    const SITE = 'crm_site';
    const site = {
        name: SITE,
        label: 'Site',
        fields: {
            name: { name: 'name', label: 'Name', type: 'text' },
            region: { name: 'region', label: 'Region', type: 'lookup', reference: 'crm_region' },
        },
    };
    const tierBody = (field = 'tier__c') => ({ extend: 'crm_region', fields: { [field]: { type: 'text', label: 'Tier' } } });
    /** The site's extension: a formula hopping across the base lookup into `tier__c`. */
    const siteBody = {
        extend: SITE,
        fields: { tier_label__c: { type: 'formula', label: 'Tier label', expression: "record.region.tier__c + '!'" } },
    };
    const draft = (p: any, type: string, name: string, item: unknown) =>
        p.saveMetaItem({ type, name, item, mode: 'draft', packageId: PAIR });
    const states = async (engine: ObjectQL) => ((await engine.find('sys_metadata', { where: { package_id: PAIR }, context: { isSystem: true } })) ?? [])
        .filter((r: any) => r.type !== 'package')
        .map((r: any) => `${r.type}/${r.name}:${r.state}`).sort();
    const fieldsOf = (engine: ObjectQL, name: string) => Object.keys((engine.registry.getObject(name) as any)?.fields ?? {});

    it('⭐ LIT — an extension draft whose formula hops into a field a sibling extension draft adds publishes in one batch', async () => {
        const rig = await boot([region, site]);
        await draft(rig.protocol, TYPE, 'crm_region', tierBody());
        await draft(rig.protocol, TYPE, SITE, siteBody);

        const res = await rig.protocol.publishPackageDrafts({ packageId: PAIR });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
        expect(await states(rig.engine)).toEqual([`${TYPE}/crm_region:active`, `${TYPE}/${SITE}:active`]);
        expect(fieldsOf(rig.engine, 'crm_region')).toContain('tier__c');
        expect(fieldsOf(rig.engine, SITE)).toContain('tier_label__c');
    }, 60_000);

    it('⭐ LIT — an object draft whose formula hops into a field a sibling extension draft adds publishes in one batch', async () => {
        const rig = await boot([region]);
        const DEAL = 'crm_custom_deal';
        await draft(rig.protocol, TYPE, 'crm_region', tierBody());
        await draft(rig.protocol, 'object', DEAL, {
            name: DEAL, label: 'Deal', sharingModel: 'private',
            fields: {
                title: { name: 'title', label: 'Title', type: 'text' },
                region: { name: 'region', label: 'Region', type: 'lookup', reference: 'crm_region' },
                tier_label: { name: 'tier_label', label: 'Tier label', type: 'formula', expression: "record.region.tier__c + '!'" },
            },
        });

        const res = await rig.protocol.publishPackageDrafts({ packageId: PAIR });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published', publishedCount: 2 });
        expect(await states(rig.engine)).toEqual([`object/${DEAL}:active`, `${TYPE}/crm_region:active`]);
    }, 60_000);

    it('⭐ CONTROL — a hop into a field no sibling adds is still refused, and the whole batch stays drafts', async () => {
        const rig = await boot([region, site]);
        // The sibling adds `tir__c`, not `tier__c`: the fold makes the batch's
        // own fields resolvable and nothing else.
        await draft(rig.protocol, TYPE, 'crm_region', tierBody('tir__c'));
        await draft(rig.protocol, TYPE, SITE, siteBody);

        const res = await rig.protocol.publishPackageDrafts({ packageId: PAIR });

        expect(res).toMatchObject({ success: false, outcome: 'refused', publishedCount: 0 });
        const causal = res.failed.find((f: any) => f.name === SITE);
        expect(causal?.code, JSON.stringify(res.failed)).toBe('INVALID_METADATA');
        expect(JSON.stringify(causal), 'the refusal does not name the missing field').toContain('tier__c');
        expect(await states(rig.engine)).toEqual([`${TYPE}/crm_region:draft`, `${TYPE}/${SITE}:draft`]);
        expect(fieldsOf(rig.engine, 'crm_region')).not.toContain('tir__c');
    }, 60_000);
});

describe('[#33154] the publish door judges an extension\'s validation rule as `os build` does', () => {
    /** Studio's body for an extension adding one validation rule (and fields) to the account. */
    const ruleBody = (condition: string, fields: Record<string, unknown> = {}) => ({
        extend: TARGET,
        fields,
        validations: [{ name: 'no_blocked__c', type: 'script', condition, message: 'Blocked.' }],
    });
    const WHERE = "object 'crm_account' · objectExtensions[0] · validation 'no_blocked__c'";
    const servedRules = (rig: Awaited<ReturnType<typeof boot>>) =>
        ((rig.engine.registry.getObject(TARGET) as any)?.validations ?? []).map((r: any) => r?.name);

    it('⭐ LIT — a rule reading a field the account does not serve is refused with the build\'s rule id and location; the rule is not served', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: ruleBody("record.nmae == 'blocked'"), mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);

        expect(err, 'the publish was admitted').toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue, JSON.stringify(err.issues)).toBeDefined();
        expect({ where: issue.where, path: issue.path })
            .toEqual({ where: WHERE, path: 'objectExtensions[0].validations[0].condition' });
        expect(issue.message).toContain('nmae');
        expect(servedRules(rig)).not.toContain('no_blocked__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
    }, 60_000);

    it('⭐ CONTROL — a valid rule over the account\'s own field publishes and is served on the account', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, ruleBody("record.name != null && record.name == 'blocked'"));

        expect(servedRules(rig)).toContain('no_blocked__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
    }, 60_000);

    it('⭐ PARITY — an unguarded ordering over the injected `created_at` publishes at the door, as `os build` accepts the same entry; one over a declared nullable field is refused at both', async () => {
        /** `os build`'s findings at the extension, over the account as authored. */
        const atBuild = (item: unknown) => {
            const stack = { objects: baseManifest().objects, objectExtensions: [item] };
            return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
                .filter((f) => f.where.includes('objectExtensions'))
                .map((f) => ({ rule: f.rule, where: f.where, path: f.path }));
        };
        const since = ruleBody("record.created_at > timestamp('2020-01-01T00:00:00Z')");
        expect(atBuild(since)).toEqual([]);

        const rig = await boot();
        // Served, the account declares the columns the registry injects.
        expect((await rig.fieldsOn()).registry).toContain('created_at');
        await rig.saveAndPublish(PAIR, since);
        expect(servedRules(rig)).toContain('no_blocked__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);

        // The null-guard gate still judges a field the account declares nullable.
        const unguarded = ruleBody('record.bonus__c > 100', { bonus__c: { type: 'number', label: 'Bonus' } });
        const refusedAtBuild = atBuild(unguarded);
        expect(refusedAtBuild).toHaveLength(1);
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: unguarded, mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect((err.issues ?? []).map((i: any) => ({ rule: i.rule, where: i.where, path: i.path }))).toEqual(refusedAtBuild);
    }, 60_000);

    it('⭐ LIT (republish) — dropping a field the extension\'s own rule still reads is refused: the stored self lends it nothing', async () => {
        const rig = await boot();
        const BONUS = { bonus__c: { type: 'number', label: 'Bonus' } };
        const condition = 'record.bonus__c != null && record.bonus__c > 100';
        await rig.saveAndPublish(PAIR, ruleBody(condition, BONUS));
        expect(servedRules(rig)).toContain('no_blocked__c');

        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: ruleBody(condition), mode: 'draft', packageId: PAIR, force: true });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);

        expect({ code: err?.code, status: err?.status }, 'the stored self still lent bonus__c').toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (err.issues ?? []).find((i: any) => i.rule === 'expression-invalid');
        expect(issue?.where, JSON.stringify(err.issues)).toBe(WHERE);
        expect(issue.message).toContain('bonus__c');
        // The served extension is the one published before, untouched.
        expect((await rig.fieldsOn()).registry).toContain('bonus__c');
    }, 60_000);
});

describe('[#33216] the publish door judges the one-hop leaf through a lookup the extension adds, as `os build` does', () => {
    /** The lookup's target, a second object of the base. */
    const contact = {
        name: 'crm_contact',
        label: 'Contact',
        fields: { daily_hours: { name: 'daily_hours', label: 'Daily Hours', type: 'number' } },
    };
    const MANAGER = { manager__c: { type: 'lookup', label: 'Manager', reference: 'crm_contact' } };
    /** A rule reading `record.manager__c.LEAF`, gated on the reference as the traversal check prescribes and on the leaf as the null guard does. */
    const ruleBody = (leaf: string) => ({
        extend: TARGET,
        fields: { ...MANAGER },
        validations: [{
            name: 'long_day__c', type: 'conditional', message: 'Refused.',
            when: 'record.manager__c != null',
            then: { name: 'hours', type: 'script', condition: `record.manager__c.${leaf} != null && record.manager__c.${leaf} > 12`, message: 'Refused.' },
        }],
    });
    const formulaBody = (leaf: string) => ({
        extend: TARGET,
        fields: { ...MANAGER, hours__c: { type: 'formula', label: 'Hours', expression: `record.manager__c.${leaf}` } },
    });
    /** `os build`'s expression findings at the extension, over the base as authored. */
    const atBuild = (item: unknown) => {
        const stack = { objects: baseManifest([contact]).objects, objectExtensions: [item] };
        return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
            .filter((f) => f.where.includes('objectExtensions') && f.rule === 'expression-invalid')
            .map((f) => ({ rule: f.rule, where: f.where, path: f.path }));
    };
    const refusedAtDoor = async (rig: Awaited<ReturnType<typeof boot>>, item: unknown) => {
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'draft', packageId: PAIR });
        return rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
    };

    for (const [label, body, where, path] of [
        [
            'a rule',
            ruleBody,
            "object 'crm_account' · objectExtensions[0] · validation rule 'long_day__c' then → 'hours'",
            'objectExtensions[0].validations[0].then.condition',
        ],
        [
            'a formula',
            formulaBody,
            "object 'crm_account' · objectExtensions[0] · field 'hours__c' expression",
            "object 'crm_account' · objectExtensions[0] · field 'hours__c' expression",
        ],
    ] as const) {
        it(`⭐ LIT — ${label} reading a misspelt leaf through the added lookup is refused with the build's rule id, location and path`, async () => {
            const expected = [{ rule: 'expression-invalid', where, path }];
            expect(atBuild(body('daly_hours'))).toEqual(expected);

            const rig = await boot([contact]);
            const err: any = await refusedAtDoor(rig, body('daly_hours'));
            expect(err, 'the publish was admitted').toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = (err.issues ?? []).filter((i: any) => i.rule === 'expression-invalid');
            expect(issues.map((i: any) => ({ rule: i.rule, where: i.where, path: i.path })), JSON.stringify(err.issues)).toEqual(expected);
            expect(issues[0].message).toContain('daly_hours');
            expect(issues[0].message).toContain('crm_contact');
            expect((await rig.fieldsOn()).registry).not.toContain('manager__c');
            expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
        }, 60_000);

        it(`⭐ CONTROL — ${label} reading the leaf the target declares, through the added lookup, publishes`, async () => {
            expect(atBuild(body('daily_hours'))).toEqual([]);

            const rig = await boot([contact]);
            await rig.saveAndPublish(PAIR, body('daily_hours'));
            expect((await rig.fieldsOn()).registry).toContain('manager__c');
            expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
        }, 60_000);
    }
});

describe('[#33153] the publish door refuses a formula cycle the extension adds, as `os build` does', () => {
    const formula = (expression: string, label = 'F') => ({ type: 'formula', label, expression, returnType: 'number' });
    const where = (field: string) => `object 'crm_account' · objectExtensions[0] · field '${field}' expression`;
    /** `os build`'s cycle findings at the extension, over the base as authored. */
    const atBuild = (item: unknown) => {
        const stack = { objects: baseManifest().objects, objectExtensions: [item] };
        return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
            .filter((f) => f.rule === 'expression-invalid' && f.message.includes('reads its own value'))
            .map((f) => ({ rule: f.rule, where: f.where, path: f.path }));
    };

    for (const [label, fields, members] of [
        ['a formula reading itself', { a__c: formula('record.a__c') }, ['a__c']],
        ['two formulas reading each other', { a__c: formula('record.b__c', 'A'), b__c: formula('record.a__c', 'B') }, ['a__c', 'b__c']],
    ] as const) {
        it(`⭐ LIT — ${label} is refused with the build's rule id and location on each member; no field is served`, async () => {
            const item = { extend: TARGET, fields };
            const expected = members.map((m) => ({ rule: 'expression-invalid', where: where(m), path: where(m) }));
            expect(atBuild(item)).toEqual(expected);

            const rig = await boot();
            await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'draft', packageId: PAIR });
            const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
            expect(err, 'the publish was admitted').toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
            const issues = (err.issues ?? []).filter((i: any) => i.rule === 'expression-invalid');
            expect(issues.map((i: any) => ({ rule: i.rule, where: i.where, path: i.path })), JSON.stringify(err.issues)).toEqual(expected);
            expect((await rig.fieldsOn()).registry).not.toContain('a__c');
            expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
        }, 60_000);
    }

    it('⭐ CONTROL — a chain of formulas the extension adds publishes and is served', async () => {
        const item = { extend: TARGET, fields: { b__c: formula('record.a__c * 2', 'B'), a__c: formula('1 + 1', 'A') } };
        expect(atBuild(item)).toEqual([]);

        const rig = await boot();
        await rig.saveAndPublish(PAIR, item);
        expect((await rig.fieldsOn()).registry).toContain('b__c');
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
    }, 60_000);
});

describe('[#33494] the publish door serves the winner `os build` serves when another package extends the same field', () => {
    const formula = (expression: string, label = 'F') => ({ type: 'formula', label, expression, returnType: 'number' });
    const number = { type: 'number', label: 'Sibling' };
    /** A third package, registered as an extender of the account at the priority given. */
    const SIBLING = 'com.acme.sibling';
    const withSibling = async (fields: Record<string, unknown>, priority: number) => {
        const rig = await boot();
        rig.engine.registry.registerObjectExtension({ extend: TARGET, priority, fields }, SIBLING);
        return rig;
    };
    /** `os build`'s cycle findings over the base and both packages' entries, sibling first. */
    const atBuild = (sibling: Record<string, unknown>, siblingPriority: number, written: unknown) => {
        const stack = {
            objects: baseManifest().objects,
            packages: [
                { manifest: { objectExtensions: [{ extend: TARGET, priority: siblingPriority, fields: sibling }] } },
                { manifest: { objectExtensions: [written] } },
            ],
        };
        return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
            .filter((f) => f.rule === 'expression-invalid' && f.message.includes('reads its own value'))
            .map((f) => f.where);
    };

    for (const [label, siblingPriority] of [['a tie (200/200)', 200], ['an outranked entry (sibling 300, written 200)', 300]] as const) {
        it(`⭐ LIT — ${label}: the written self-reading formula is not served, so it publishes, as \`os build\` accepts it`, async () => {
            const item = { extend: TARGET, priority: 200, fields: { s__c: formula('record.s__c * 2') } };
            expect(atBuild({ s__c: number }, siblingPriority, item)).toEqual([]);

            const rig = await withSibling({ s__c: number }, siblingPriority);
            await rig.saveAndPublish(PAIR, item);
            expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
        }, 60_000);
    }

    it('⭐ LIT — a higher sibling\'s formula closing a cycle through the entry\'s other field is refused on that field, as `os build` refuses it', async () => {
        const sibling = { s__c: formula('record.a__c + 1', 'S') };
        const item = { extend: TARGET, priority: 200, fields: { s__c: number, a__c: formula('record.s__c * 2', 'A') } };
        const where = "object 'crm_account' · objectExtensions[0] · field 'a__c' expression";
        expect(atBuild(sibling, 300, item)).toContain(where.replace('objectExtensions[0]', 'packages[1].manifest.objectExtensions[0]'));

        const rig = await withSibling(sibling, 300);
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
        expect(err, 'the publish was admitted').toBeInstanceOf(Error);
        expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issues = (err.issues ?? []).filter((i: any) => i.rule === 'expression-invalid');
        expect(issues.map((i: any) => i.where), JSON.stringify(err.issues)).toEqual([where]);
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
    }, 60_000);

    it('⭐ CONTROL — an entry that outranks the sibling (written 300 over 200) with a self-reading formula is still refused', async () => {
        const item = { extend: TARGET, priority: 300, fields: { s__c: formula('record.s__c * 2') } };
        const rig = await withSibling({ s__c: number }, 200);
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'draft', packageId: PAIR });
        const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect((err.issues ?? []).filter((i: any) => i.rule === 'expression-invalid').map((i: any) => i.where))
            .toEqual(["object 'crm_account' · objectExtensions[0] · field 's__c' expression"]);
    }, 60_000);
});

describe('[#44107] the publish door judges the labels an extension\'s `fieldPatches` leave on the object, as `os build` does', () => {
    const LEAD = 'crm_lead';
    const SIBLING = 'com.acme.sibling';
    const lead = {
        name: LEAD,
        label: 'Lead',
        fields: {
            status: { name: 'status', label: 'Status', type: 'text' },
            stage: { name: 'stage', label: 'Stage', type: 'text' },
        },
    };
    /** One package patches the vendor's `stage` into the label `status` shows. */
    const patchIntoTaken = { extend: LEAD, fieldPatches: { stage: { label: 'Status' } } };
    /** One package adds a field under `Status` and patches the vendor's `status` away from it. */
    const addAndPatchAway = {
        extend: LEAD,
        fields: { status_two__c: { type: 'text', label: 'Status' } },
        fieldPatches: { status: { label: 'Vendor status' } },
    };
    const atBuild = (...entries: readonly unknown[]) => {
        const stack = { objects: [lead], packages: entries.map((entry) => ({ manifest: { objectExtensions: [entry] } })) };
        return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
            .filter((f) => f.rule === 'field-label-duplicate')
            .map((f) => f.message);
    };
    /** Publish `item` from the pair, beside a sibling's registered extension when one is given. */
    const publish = async (item: unknown, sibling?: Record<string, unknown>) => {
        const rig = await boot([lead]);
        if (sibling) rig.engine.registry.registerObjectExtension(sibling as any, SIBLING);
        const err: any = await rig.saveAndPublish(PAIR, item, LEAD).then(() => undefined, (e: any) => e);
        const fields = (rig.engine.registry.getObject(LEAD) as any).fields;
        return {
            err,
            messages: (err?.issues ?? []).filter((i: any) => i.rule === 'field-label-duplicate').map((i: any) => i.message),
            served: Object.fromEntries(['status', 'stage', 'status_two__c'].filter((n) => fields[n]).map((n) => [n, fields[n].label])),
        };
    };

    it('⭐ LIT — a patch into a label the object already shows is refused, with the build\'s message; the vendor\'s label stays served', async () => {
        const built = atBuild(patchIntoTaken);
        expect(built).toHaveLength(1);
        const { err, messages, served } = await publish(patchIntoTaken);
        expect({ code: err?.code, status: err?.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(messages).toEqual(built);
        expect(served).toEqual({ status: 'Status', stage: 'Stage' });
    }, 60_000);

    it('⭐ LIT — a field added under a taken label whose holder the same entry patches away publishes, and the object serves no clash', async () => {
        expect(atBuild(addAndPatchAway)).toEqual([]);
        const { err, served } = await publish(addAndPatchAway);
        expect(err, JSON.stringify(err?.issues)).toBeUndefined();
        expect(served).toEqual({ status: 'Vendor status', stage: 'Stage', status_two__c: 'Status' });
    }, 60_000);

    it('⭐ LIT — another package\'s patch of the same label decides by priority: outranked or tied, the entry is not charged', async () => {
        for (const priority of [300, 200]) {
            const sibling = { extend: LEAD, priority, fieldPatches: { stage: { label: 'Phase' } } };
            expect(atBuild(sibling, patchIntoTaken)).toEqual([]);
            const { err, served } = await publish(patchIntoTaken, sibling);
            expect(err, JSON.stringify(err?.issues)).toBeUndefined();
            // At 300 the sibling wins outright; a tie is registration order's.
            if (priority === 300) expect(served).toEqual({ status: 'Status', stage: 'Phase' });
        }
        // The control: a sibling the entry outranks saves nothing.
        const { messages } = await publish(patchIntoTaken, { extend: LEAD, priority: 150, fieldPatches: { stage: { label: 'Phase' } } });
        expect(messages).toHaveLength(1);
    }, 60_000);
});

describe('[#33217] the publish door judges an extension\'s `format` regex and `json_schema` schema as `os build` does', () => {
    const ruleBody = (rule: Record<string, unknown>) => ({
        extend: TARGET,
        fields: { code__c: { type: 'text', label: 'Code' }, config__c: { type: 'json', label: 'Config' } },
        validations: [rule],
    });
    const BAD_REGEX = { name: 'code_shape__c', type: 'format', field: 'code__c', regex: '([', message: 'Refused.' };
    const BAD_SCHEMA = { name: 'config_shape__c', type: 'json_schema', field: 'config__c', schema: { type: 'not-a-type' }, message: 'Refused.' };
    const ARTIFACT_IDS = ['validation-rule-regex-uncompilable', 'validation-rule-json-schema-uncompilable'];
    const atBuild = (item: unknown) => {
        const stack = { objects: baseManifest().objects, objectExtensions: [item] };
        return runAuthoringRules('build', { normalized: stack, parsed: stack } as any)
            .filter((f) => ARTIFACT_IDS.includes(f.rule))
            .map((f) => ({ rule: f.rule, where: f.where, path: f.path }));
    };
    const servedRules = (rig: Awaited<ReturnType<typeof boot>>) =>
        ((rig.engine.registry.getObject(TARGET) as any)?.validations ?? []).map((r: any) => r?.name);

    for (const [label, rule, rid, slot] of [
        ['an invalid `regex`', BAD_REGEX, 'validation-rule-regex-uncompilable', 'regex'],
        ['an uncompilable `schema`', BAD_SCHEMA, 'validation-rule-json-schema-uncompilable', 'schema'],
    ] as const) {
        it(`⭐ LIT — ${label} is refused with the build's rule id and a locator at the extension's rule; the rule is not served`, async () => {
            const expected = [{
                rule: rid,
                where: `object 'crm_account' · objectExtensions[0] · validation '${rule.name}'`,
                path: `objectExtensions[0].validations.${rule.name}.${slot}`,
            }];
            expect(atBuild(ruleBody(rule))).toEqual(expected);

            const rig = await boot();
            await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: ruleBody(rule), mode: 'draft', packageId: PAIR });
            const err: any = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }).catch((e: any) => e);
            expect(err, 'the publish was admitted').toBeInstanceOf(Error);
            expect({ code: err.code, status: err.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
            expect((err.issues ?? []).filter((i: any) => ARTIFACT_IDS.includes(i.rule))
                .map((i: any) => ({ rule: i.rule, where: i.where, path: i.path })), JSON.stringify(err.issues)).toEqual(expected);
            expect(servedRules(rig)).not.toContain(rule.name);
            expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
        }, 60_000);
    }

    it('⭐ CONTROL — a valid regex and a valid schema publish and are served on the account', async () => {
        const body = {
            ...ruleBody({ name: 'code_ok__c', type: 'format', field: 'code__c', regex: '^[A-Z]{3}$', message: 'Refused.' }),
        };
        body.validations.push({ name: 'config_ok__c', type: 'json_schema', field: 'config__c', schema: { type: 'object' }, message: 'Refused.' } as any);
        expect(atBuild(body)).toEqual([]);

        const rig = await boot();
        await rig.saveAndPublish(PAIR, body);
        expect(servedRules(rig)).toEqual(expect.arrayContaining(['code_ok__c', 'config_ok__c']));
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'active' }]);
    }, 60_000);
});

describe('[ADR-0146 D10] a module\'s extension that re-declares the base\'s field beyond its display properties', () => {
    /** A writable module package that depends on the base: the account is inside its closure. */
    const MODULE = 'com.acme.module';
    const bootWithModule = async () => {
        const rig = await boot();
        await rig.protocol.installPackage({
            manifest: { id: MODULE, name: 'module', version: '0.1.0', type: 'module', namespace: 'module', dependencies: { [BASE]: '^3' } },
        });
        return rig;
    };

    it('a type change is refused at the save door, VALIDATION_ERROR / 400 at `fields.name`, leaving no row', async () => {
        const rig = await bootWithModule();
        let caught: any;
        try {
            await rig.protocol.saveMetaItem({
                type: TYPE, name: TARGET, mode: 'draft', packageId: MODULE,
                item: { extend: TARGET, fields: { name: { type: 'textarea', label: 'Name' } } },
            });
        } catch (e) {
            caught = e;
        }
        expect(caught, 'the save was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect((caught.issues ?? []).map((i: any) => i.path)).toEqual(['fields.name']);
        expect(String(caught.message)).toContain('`fieldPatches`');
        expect(await rig.rows()).toEqual([]);
        expect(rig.extenders()).toEqual([]);
    }, 60_000);

    it('a draft stored before the rule is refused at publish, and stays a draft', async () => {
        const rig = await bootWithModule();
        await rig.engine.insert('sys_metadata', {
            type: TYPE, name: TARGET, package_id: MODULE, state: 'draft',
            metadata: JSON.stringify({ extend: TARGET, fields: { name: { type: 'textarea', label: 'Name' } } }),
        }, { context: { isSystem: true } });
        let caught: any;
        try {
            await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: MODULE });
        } catch (e) {
            caught = e;
        }
        expect(caught, 'the publish was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: MODULE, state: 'draft' }]);
        expect(rig.extenders()).toEqual([]);
    }, 60_000);

    it('lit control: a display-only re-declaration saves and publishes', async () => {
        const rig = await bootWithModule();
        await rig.saveAndPublish(MODULE, { extend: TARGET, fields: { name: { name: 'name', type: 'text', label: 'Company name' } } });
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: MODULE, state: 'active' }]);
        expect(rig.extenders()).toEqual([MODULE]);
    }, 60_000);
});

/**
 * [ruling record 6691022506, ADR-0146 D3 as amended] The HotCRM rehearsal, on
 * an in-repo fixture of HotCRM's shape (the HotCRM repository is not part of
 * this tree): the App `app.objectstack.hotcrm` and three modules that declare
 * it, all `namespace: 'crm'`, all held as code. The ensure door is asked for
 * each — one `app.objectstack.hotcrm.custom` — and a MODULE's object is then
 * extended in that pair and read back on every object read.
 */
describe('[#29594] the App unit: HotCRM and three modules share one pair, and a module object is customized in it', () => {
    const APP = 'app.objectstack.hotcrm';
    const APP_PAIR = `${APP}.custom`;
    const MODULES = ['service', 'revenue', 'marketing'] as const;
    const CASE = 'crm_service_case';
    const ADMIN_CTX: any = {
        request: {},
        environmentId: 'hotcrm-app-unit',
        executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
    };

    async function hotcrm() {
        const engine = new ObjectQL();
        liveEngines.push(engine);
        engine.registerDriver(new SqlDriver({
            client: 'better-sqlite3',
            connection: { filename: ':memory:' },
            useNullAsDefault: true,
        }), true);
        await engine.init();
        engine.registry.registerObject(SysMetadata as any, TEST_PACKAGE_ID);
        engine.registry.registerObject(SysMetadataHistoryObject as any, TEST_PACKAGE_ID);
        engine.registry.registerObject(SysMetadataAuditObject as any, TEST_PACKAGE_ID);
        (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
        engine.registerApp({
            id: APP, name: 'hotcrm', version: '6.1.0', type: 'app', namespace: 'crm',
            objects: [{ name: 'crm_account', label: 'Account', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
        });
        for (const m of MODULES) {
            engine.registerApp({
                id: `${APP}.${m}`, name: `hotcrm-${m}`, version: '6.1.0', type: 'module', namespace: 'crm',
                dependencies: { [APP]: '^6.1.0' },
                objects: [{ name: `crm_${m}_case`, label: `${m} case`, fields: { subject: { name: 'subject', label: 'Subject', type: 'text' } } }],
            });
        }
        await engine.syncSchemas();
        const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map());
        const named: Record<string, unknown> = { protocol, objectql: engine };
        const get = (name: string) => named[name] ?? null;
        const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
        const dispatcher = new HttpDispatcher(kernel);
        const ensure = (id: string) =>
            dispatcher.handlePackages(`/${encodeURIComponent(id)}/ensure-customization`, 'POST', undefined, {}, ADMIN_CTX) as Promise<any>;
        return { engine, protocol, ensure };
    }

    it('ensure on the App and each module answers one app.objectstack.hotcrm.custom; a module object extended there reads back', async () => {
        const { engine, protocol, ensure } = await hotcrm();
        const answers: Array<[string, number, string]> = [];
        for (const id of [APP, ...MODULES.map((m) => `${APP}.${m}`)]) {
            const r = await ensure(id);
            answers.push([id, r.response.status, r.response.body?.data?.packageId]);
        }
        expect(answers).toEqual([
            [APP, 201, APP_PAIR],
            [`${APP}.service`, 200, APP_PAIR],
            [`${APP}.revenue`, 200, APP_PAIR],
            [`${APP}.marketing`, 200, APP_PAIR],
        ]);
        const pairs = engine.registry.getAllPackages().map((p: any) => p.manifest?.id).filter((id: string) => id.endsWith('.custom'));
        expect(pairs).toEqual([APP_PAIR]);

        // Customize a MODULE's object in the App's pair: Studio's add-field body.
        await protocol.saveMetaItem({
            type: TYPE, name: CASE, mode: 'draft', packageId: APP_PAIR,
            item: { extend: CASE, fields: { sla_tier__c: { type: 'text', label: 'SLA tier' } } },
        });
        await protocol.publishMetaItem({ type: TYPE, name: CASE, packageId: APP_PAIR });

        const byName = (await protocol.getMetaItem({ type: 'object', name: CASE }))?.item;
        const layered = await protocol.getMetaItemLayered({ type: 'object', name: CASE });
        expect(Object.keys(byName?.fields ?? {})).toEqual(expect.arrayContaining(['subject', 'sla_tier__c']));
        expect(Object.keys(layered?.effective?.fields ?? {})).toContain('sla_tier__c');
        expect(Object.keys((engine.registry.getObject(CASE) as any)?.fields ?? {})).toContain('sla_tier__c');
        expect(engine.registry.getObjectContributors(CASE).filter((c: any) => c.ownership === 'extend').map((c: any) => c.packageId))
            .toEqual([APP_PAIR]);
        // A record stores a value in the field.
        const created: any = await engine.insert(CASE, { subject: 'Outage', sla_tier__c: 'gold', organization_id: 'org_1' }, { context: { isSystem: true } });
        const back: any = await engine.findOne(CASE, { where: { id: created.id }, context: { isSystem: true } });
        expect(back?.sla_tier__c).toBe('gold');
    }, 60_000);
});

describe('an unchanged owner object re-saved at the public door while an extension adds a column', () => {
    // The owner is a stored object of the pair; a third package that depends on
    // the pair extends it with a stored column. The owner's author then PUTs the
    // owner's own body back unchanged. The destructive-change diff must judge the
    // owner's layer, so the extension's column is no field this save drops.
    const LEAD = 'crm_custom_lead';
    const EXT = 'com.acme.leadext';
    const leadBody = (fields: Record<string, unknown> = { title: { name: 'title', label: 'Title', type: 'text' }, score: { name: 'score', label: 'Score', type: 'number' } }) => ({
        name: LEAD, label: 'Lead', sharingModel: 'private', fields,
    });
    const AUTHOR: any = {
        request: {}, environmentId: 'platform',
        executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
    };

    async function extendedLead() {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: 'object', name: LEAD, mode: 'draft', packageId: PAIR, item: leadBody() });
        await rig.protocol.publishMetaItem({ type: 'object', name: LEAD, packageId: PAIR });
        await rig.protocol.installPackage({
            manifest: { id: EXT, name: 'lead-ext', version: '0.1.0', type: 'app', namespace: 'leadext', dependencies: { [PAIR]: '^0.1.0' } },
        });
        await rig.saveAndPublish(EXT, { extend: LEAD, fields: { leadext_region: { type: 'text', label: 'Region' } } }, LEAD);
        // Precondition: the extension's column is served on the owner.
        expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toContain('leadext_region');
        const put = (item: unknown) => rig.dispatcher.handleMetadata(`/object/${LEAD}`, AUTHOR, 'PUT', item, { package: PAIR });
        const stored = async () => {
            const row: any = await rig.engine.findOne('sys_metadata', { where: { type: 'object', name: LEAD, package_id: PAIR, state: 'active' }, context: { isSystem: true } });
            const body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
            return Object.keys(body?.fields ?? {}).sort();
        };
        return { ...rig, put, stored };
    }

    it('answers 200 and keeps the extension\'s column served', async () => {
        const rig = await extendedLead();

        const res: any = await rig.put(leadBody());

        expect({ status: res.response?.status, code: res.response?.body?.error?.code }, JSON.stringify(res.response?.body)).toEqual({ status: 200, code: undefined });
        expect(await rig.stored(), 'the owner row holds only its own fields').toEqual(['score', 'title']);
        expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toEqual(expect.arrayContaining(['title', 'score', 'leadext_region']));
    }, 60_000);

    it('CONTROL: a save that drops the owner\'s own column is still refused 409 DESTRUCTIVE_CHANGE naming that column alone', async () => {
        const rig = await extendedLead();

        const res: any = await rig.put(leadBody({ title: { name: 'title', label: 'Title', type: 'text' } }));

        expect({ status: res.response?.status, code: res.response?.body?.error?.code }).toEqual({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
        const issues = (res.response?.body?.error?.details?.issues ?? []).map((i: any) => `${i.code}:${i.field}`);
        expect(issues).toEqual(['field_removed:score']);
        expect(await rig.stored(), 'nothing was written').toEqual(['score', 'title']);
    }, 60_000);
});

describe('an extension save that removes or retypes a live field asks first, as an object save does', () => {
    // An administrator's own fields on the vendor's Account live in the pair's
    // extension. A write that loses one answers the object save's refusal
    // (409 DESTRUCTIVE_CHANGE, the same `issues`), is compared with the live
    // extension alone, and `force` lifts it.
    const REGION = { type: 'text', label: 'Region' };
    const TIER = { type: 'text', label: 'Tier' };
    const live = () => ({ extend: TARGET, fields: { region__c: { ...REGION }, tier__c: { ...TIER } } });
    const withFields = (fields: Record<string, unknown>) => ({ extend: TARGET, fields });
    const AUTHOR: any = {
        request: {}, environmentId: 'platform',
        executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
    };

    async function extended(extraObjects: readonly Record<string, unknown>[] = []) {
        const rig = await boot(extraObjects);
        await rig.saveAndPublish(PAIR, live());
        /** One extension save; the refusal's envelope, or `ok`. */
        const save = async (item: unknown, extra: Record<string, unknown> = {}) => {
            try {
                await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'publish', packageId: PAIR, ...extra });
                return { outcome: 'ok' as const, error: undefined as any };
            } catch (error: any) {
                return { outcome: 'refused' as const, error };
            }
        };
        const stored = async (state = 'active') => {
            const row: any = await rig.engine.findOne('sys_metadata', { where: { type: TYPE, name: TARGET, package_id: PAIR, state }, context: { isSystem: true } });
            const body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
            return body?.fields as Record<string, { type?: string; label?: string }> | undefined;
        };
        return { ...rig, save, stored };
    }
    const envelope = (error: any) => ({ code: error?.code, status: error?.status, issues: (error?.issues ?? []).map((i: any) => `${i.code}:${i.field}`) });

    it('a published save that drops a live field is refused, naming that field alone, and nothing is written', async () => {
        const rig = await extended();
        const { error } = await rig.save(withFields({ region__c: REGION }));

        expect(envelope(error)).toEqual({ code: 'DESTRUCTIVE_CHANGE', status: 409, issues: ['field_removed:tier__c'] });
        expect(error.issues[0].stillShownBy, 'computed, and nothing here shows the field').toEqual([]);
        expect(error.message).toContain('re-submit with ?force=true to proceed.');
        expect(Object.keys((await rig.stored())!).sort()).toEqual(['region__c', 'tier__c']);
        expect((await rig.fieldsOn()).registry).toContain('tier__c');
    }, 60_000);

    it('a retype is refused as `field_type_change`, and the stored type stays', async () => {
        const rig = await extended();
        const { error } = await rig.save(withFields({ region__c: REGION, tier__c: { type: 'number', label: 'Tier' } }));

        expect(envelope(error)).toEqual({ code: 'DESTRUCTIVE_CHANGE', status: 409, issues: ['field_type_change:tier__c'] });
        expect((await rig.stored())!.tier__c!.type).toBe('text');
    }, 60_000);

    it('a draft save is judged against the live extension too, and leaves no draft', async () => {
        const rig = await extended();
        const { error } = await rig.save({ extend: TARGET, fields: {} }, { mode: 'draft' });

        expect(envelope(error)).toEqual({ code: 'DESTRUCTIVE_CHANGE', status: 409, issues: ['field_removed:region__c', 'field_removed:tier__c'] });
        expect(await rig.stored('draft')).toBeUndefined();
    }, 60_000);

    it('`force` passes it, and the field leaves the object', async () => {
        const rig = await extended();
        expect((await rig.save(withFields({ region__c: REGION }), { force: true })).outcome).toBe('ok');

        expect(Object.keys((await rig.stored())!)).toEqual(['region__c']);
        expect((await rig.fieldsOn()).registry).not.toContain('tier__c');
    }, 60_000);

    it('the refusal names a view that still shows the field', async () => {
        const rig = await extended();
        await rig.protocol.saveMetaItem({
            type: 'view', name: `${TARGET}.by_tier`, mode: 'publish', packageId: PAIR,
            item: { name: `${TARGET}.by_tier`, object: TARGET, viewKind: 'list', label: 'By tier', config: { type: 'grid', columns: ['name', 'tier__c'] } },
        });
        const { error } = await rig.save(withFields({ region__c: REGION }));

        expect(envelope(error).issues).toEqual(['field_removed:tier__c']);
        expect(error.issues[0].stillShownBy).toEqual([expect.objectContaining({ type: 'view', name: `${TARGET}.by_tier`, where: ['config.columns[1]'] })]);
    }, 60_000);

    it.each([
        ['the same body again', withFields({ region__c: REGION, tier__c: TIER })],
        ['a new label and a new field', withFields({ region__c: { type: 'text', label: 'Sales region' }, tier__c: TIER, size__c: { type: 'number', label: 'Size' } })],
        ['a live field made required', withFields({ region__c: REGION, tier__c: { ...TIER, required: true } })],
    ])('a save that loses no field answers as before: %s', async (_what, item) => {
        const rig = await extended();
        const { outcome, error } = await rig.save(item);
        expect(outcome, error?.message).toBe('ok');
    }, 60_000);

    it('another package\'s extension drops none of the pair\'s fields, and may take its relabel of an app field out again', async () => {
        const rig = await extended();
        const ACCEXT = 'com.acme.accext';
        await rig.protocol.installPackage({
            manifest: { id: ACCEXT, name: 'acc-ext', version: '0.1.0', type: 'app', namespace: 'accext', dependencies: { [BASE]: '^3' } },
        });
        const note = { accext_note: { type: 'text', label: 'Note' } };
        // Its first extension, compared with none of its own; it also relabels the app's `name`.
        const first = await rig.save(withFields({ ...note, name: { type: 'text', label: 'Company' } }), { packageId: ACCEXT });
        expect(first.outcome, first.error?.message).toBe('ok');
        expect((await rig.fieldsOn()).registry).toEqual(expect.arrayContaining(['accext_note', 'region__c', 'tier__c']));

        // The app still declares `name`, so nothing leaves the records.
        const back = await rig.save(withFields(note), { packageId: ACCEXT });
        expect(back.outcome, back.error?.message).toBe('ok');
        expect((await rig.fieldsOn()).registry).toContain('name');
        // CONTROL: its own field is a loss.
        const { error } = await rig.save({ extend: TARGET, fields: {} }, { packageId: ACCEXT });
        expect(envelope(error)).toEqual({ code: 'DESTRUCTIVE_CHANGE', status: 409, issues: ['field_removed:accext_note'] });
    }, 60_000);

    it('the public door answers 409 with the findings in `details.issues`', async () => {
        const rig = await extended();
        const res: any = await rig.dispatcher.handleMetadata(`/${TYPE}/${TARGET}`, AUTHOR, 'PUT', withFields({ region__c: REGION }), { package: PAIR });

        expect({ status: res.response?.status, code: res.response?.body?.error?.code }).toEqual({ status: 409, code: 'DESTRUCTIVE_CHANGE' });
        expect((res.response?.body?.error?.details?.issues ?? []).map((i: any) => `${i.code}:${i.field}`)).toEqual(['field_removed:tier__c']);
        expect(Object.keys((await rig.stored())!).sort()).toEqual(['region__c', 'tier__c']);
    }, 60_000);
});

describe('[ADR-0146 D10] a validation rule in the pair\'s extension runs on record save, and outlasts a reinstall and a restart', () => {
    // Studio's Validations tab of an installed object writes a customer's rule
    // here (`pairValidations.ts` in app-shell): the pair's extension, never the base.
    const RULE = { name: 'no_blocked__c', type: 'script', condition: "record.name == 'Blocked'", message: 'Blocked is not a name', events: ['insert', 'update'] };
    const insert = async (engine: ObjectQL, name: string) => {
        try {
            await engine.insert(TARGET, { name, organization_id: 'org_1' }, { context: { isSystem: true } });
            return { ok: true };
        } catch (err: any) {
            return { ok: false, code: err?.code, message: err?.message };
        }
    };
    const refused = { ok: false, code: 'VALIDATION_FAILED', message: RULE.message };

    it('refuses a matching insert and lets another through, then keeps refusing after the base registers again and after a reboot read', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, { extend: TARGET, validations: [RULE] });
        expect(await insert(rig.engine, 'Blocked')).toEqual(refused);
        expect(await insert(rig.engine, 'Acme')).toEqual({ ok: true });

        // A reinstall of the base replays its manifest; the pair's rule stays.
        rig.engine.registerApp(baseManifest());
        expect(await insert(rig.engine, 'Blocked')).toEqual(refused);

        // A restart: the registry forgets the pair, and the boot reads the stored row back.
        (rig.engine.registry as any).withdrawObjectExtension?.(TARGET, PAIR);
        rig.engine.registry.unregisterObjectsByPackage(PAIR, true);
        expect(await insert(rig.engine, 'Blocked')).toEqual({ ok: true });
        expect((await rig.protocol.loadMetaFromDb()).errors).toBe(0);
        expect(await insert(rig.engine, 'Blocked')).toEqual(refused);
    }, 60_000);
});

describe('[#39698] two packages extend one object: history serves both holders\' versions, a rollback is refused naming both', () => {
    // A second writer of the account's extension: a partner package whose
    // closure reaches the base, beside the customer's pair. The type is not
    // stored per (package, name) for history (`PACKAGE_SLOTTED_METADATA_TYPES`),
    // so one name's versions are numbered across both packages' rows.
    const PARTNER = 'com.acme.partner';
    const partnerBody = () => ({ extend: TARGET, fields: { partner_tier: { type: 'text', label: 'Partner tier' } } });
    const fieldNames = (metadata: unknown) => Object.keys(
        (typeof metadata === 'string' ? JSON.parse(metadata) : metadata as any)?.fields ?? {},
    ).sort();

    async function twoWriters() {
        const rig = await boot();
        await rig.protocol.installPackage({
            manifest: { id: PARTNER, name: 'partner', version: '0.1.0', type: 'app', namespace: 'partner', dependencies: { [BASE]: '^3' } },
        });
        await rig.saveAndPublish(PAIR, regionBody());
        await rig.saveAndPublish(PAIR, regionBody({ fields: { region__c: { type: 'text', label: 'Region' }, tier__c: { type: 'text', label: 'Tier' } } }));
        return rig;
    }
    /** The name's stored versions, each with the fields its body carries. */
    const versions = async (rig: Awaited<ReturnType<typeof boot>>) =>
        ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: TARGET }, context: { isSystem: true } })) as any[])
            .map((row) => ({ version: Number(row.version), fields: fieldNames(row.metadata) }))
            .sort((a, b) => a.version - b.version);
    /** Every stored row of the name: whose it is, and the fields its body carries. */
    const stored = async (rig: Awaited<ReturnType<typeof boot>>) =>
        ((await rig.engine.find('sys_metadata', { where: { type: TYPE, name: TARGET }, context: { isSystem: true } })) as any[])
            .map((row) => ({ package_id: row.package_id ?? null, state: row.state, fields: fieldNames(row.metadata) }))
            .sort((a, b) => String(a.package_id).localeCompare(String(b.package_id)));
    const refusalOf = async (run: () => Promise<unknown>) => {
        try {
            await run();
        } catch (e) {
            return e as any;
        }
        return undefined;
    };
    /** The earliest version of the pair's that carried `region__c` alone. */
    const regionOnly = async (rig: Awaited<ReturnType<typeof boot>>) => {
        const v = (await versions(rig)).find((row) => row.fields.join() === 'region__c')?.version;
        expect(v, JSON.stringify(await versions(rig))).toBeDefined();
        return v!;
    };

    it('history naming no package answers the name\'s whole log, both packages\' versions numbered as one sequence; `package` is refused', async () => {
        const rig = await twoWriters();
        await rig.saveAndPublish(PARTNER, partnerBody());

        const { events } = await rig.protocol.historyMetaItem({ type: TYPE, name: TARGET });
        const served = events.map((e: any) => e.version).filter((v: unknown) => typeof v === 'number').sort((a: number, b: number) => a - b);
        const log = await versions(rig);
        // Every stored version is served, the pair's and the partner's alike,
        // and no version number is shared between them.
        expect(served).toEqual(log.map((row) => row.version));
        expect(new Set(served).size).toBe(served.length);
        expect(log.some((row) => row.fields.includes('region__c')), JSON.stringify(log)).toBe(true);
        expect(log.some((row) => row.fields.includes('partner_tier')), JSON.stringify(log)).toBe(true);

        const caught = await refusalOf(() => rig.protocol.historyMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }));
        expect(caught, 'the package selector was accepted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
    }, 60_000);

    it('a rollback is refused 409 naming both packages, and neither row moves', async () => {
        const rig = await twoWriters();
        await rig.saveAndPublish(PARTNER, partnerBody());
        const toVersion = await regionOnly(rig);
        const rowsBefore = await stored(rig);
        const logBefore = await versions(rig);
        const fieldsBefore = await rig.fieldsOn();
        expect(rowsBefore).toEqual([
            { package_id: PAIR, state: 'active', fields: ['region__c', 'tier__c'] },
            { package_id: PARTNER, state: 'active', fields: ['partner_tier'] },
        ]);

        const caught = await refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion }));
        expect(caught, 'the rollback was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(caught.message).toContain(`'${PAIR}'`);
        expect(caught.message).toContain(`'${PARTNER}'`);
        expect(await stored(rig)).toEqual(rowsBefore);
        expect(await versions(rig)).toEqual(logBefore);
        expect(await rig.fieldsOn()).toEqual(fieldsBefore);
        expect(fieldsBefore.registry).toEqual(expect.arrayContaining(['partner_tier', 'region__c', 'tier__c']));
    }, 60_000);

    it('with one holder left, the same rollback restores the pair\'s earlier version', async () => {
        const rig = await twoWriters();
        await rig.saveAndPublish(PARTNER, partnerBody());
        const toVersion = await regionOnly(rig);
        expect(await refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion }))).toBeDefined();

        await rig.protocol.deleteMetaItem({ type: TYPE, name: TARGET, packageId: PARTNER });
        await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', fields: ['region__c'] }]);
        const registry = (await rig.fieldsOn()).registry;
        expect(registry).toContain('region__c');
        expect(registry).not.toContain('tier__c');
        expect(registry).not.toContain('partner_tier');
    }, 60_000);
});

describe('[#40349] one of two holders deleted: a rollback restores only the remaining holder\'s own versions', () => {
    // Ruling A (7517889498): each history version of the type records the
    // package whose row it is a snapshot of, and a rollback of the name's one
    // remaining row refuses a version recorded as another package's,
    // `404 VERSION_NOT_FOUND` naming the writer, nothing written. A version
    // recorded before the column was written for the type (attributed to no
    // package) is the sole holder's, the slotted family's rule.
    const PARTNER = 'com.acme.partner';
    /**
     * The partner's extension carries no field and no rule: the pair's `__c`
     * judges admit its body, so only the writer says it is not the pair's.
     */
    const partnerBody = () => ({ extend: TARGET, description: 'Accounts the partner resells' });
    const fieldNames = (metadata: unknown) => Object.keys(
        (typeof metadata === 'string' ? JSON.parse(metadata) : metadata as any)?.fields ?? {},
    ).sort();

    /** The pair writes twice, the partner once, and the partner's row is deleted. */
    async function partnerDeleted() {
        const rig = await boot();
        await rig.protocol.installPackage({
            manifest: { id: PARTNER, name: 'partner', version: '0.1.0', type: 'app', namespace: 'partner', dependencies: { [BASE]: '^3' } },
        });
        await rig.saveAndPublish(PAIR, regionBody());
        await rig.saveAndPublish(PARTNER, partnerBody());
        await rig.saveAndPublish(PAIR, regionBody({ fields: { region__c: { type: 'text', label: 'Region' }, tier__c: { type: 'text', label: 'Tier' } } }));
        await rig.protocol.deleteMetaItem({ type: TYPE, name: TARGET, packageId: PARTNER });
        return rig;
    }
    /** The name's stored versions: number, recorded writer, operation and the fields its body carries. */
    const log = async (rig: Awaited<ReturnType<typeof boot>>) =>
        ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: TARGET }, context: { isSystem: true } })) as any[])
            .map((row) => ({
                id: String(row.id),
                version: Number(row.version),
                package_id: row.package_id ?? null,
                op: String(row.operation_type),
                fields: row.metadata == null ? null : fieldNames(row.metadata),
                description: row.metadata == null ? null : (JSON.parse(String(row.metadata)).description ?? null),
            }))
            .sort((a, b) => a.version - b.version);
    const stored = async (rig: Awaited<ReturnType<typeof boot>>) =>
        ((await rig.engine.find('sys_metadata', { where: { type: TYPE, name: TARGET }, context: { isSystem: true } })) as any[])
            .map((row) => ({
                package_id: row.package_id ?? null,
                state: row.state,
                fields: fieldNames(row.metadata),
                description: JSON.parse(String(row.metadata)).description ?? null,
            }))
            .sort((a, b) => String(a.package_id).localeCompare(String(b.package_id)));
    const refusalOf = async (run: () => Promise<unknown>) => {
        try {
            await run();
        } catch (e) {
            return e as any;
        }
        return undefined;
    };
    const versionWith = async (rig: Awaited<ReturnType<typeof boot>>, fields: string) => {
        const entries = await log(rig);
        const v = entries.find((row) => row.op !== 'delete' && row.fields?.join() === fields)?.version;
        expect(v, JSON.stringify(entries)).toBeDefined();
        return v!;
    };

    it('every version records the package whose row it is of, the delete tombstone included', async () => {
        const rig = await partnerDeleted();
        const entries = await log(rig);
        expect(entries.map(({ package_id, op, fields }) => ({ package_id, op, fields }))).toEqual(
            expect.arrayContaining([
                { package_id: PAIR, op: expect.any(String), fields: ['region__c'] },
                { package_id: PARTNER, op: expect.any(String), fields: [] },
                { package_id: PAIR, op: expect.any(String), fields: ['region__c', 'tier__c'] },
                { package_id: PARTNER, op: 'delete', fields: null },
            ]),
        );
        expect(entries.every((row) => row.package_id === PAIR || row.package_id === PARTNER), JSON.stringify(entries)).toBe(true);
    }, 60_000);

    it('a rollback of the remaining row to the deleted holder\'s version is refused 404 naming that holder, nothing written', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, '');
        const rowsBefore = await stored(rig);
        const logBefore = await log(rig);
        const fieldsBefore = await rig.fieldsOn();
        expect(rowsBefore).toEqual([{ package_id: PAIR, state: 'active', fields: ['region__c', 'tier__c'], description: null }]);

        const caught = await refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion }));
        expect(caught, 'the rollback was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        expect(caught.message).toContain(`that version belongs to package '${PARTNER}'`);
        expect(await stored(rig)).toEqual(rowsBefore);
        expect(await log(rig)).toEqual(logBefore);
        expect(await rig.fieldsOn()).toEqual(fieldsBefore);
    }, 60_000);

    it('a rollback to the remaining holder\'s own version restores it, and the revert records that holder', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'region__c');

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', fields: ['region__c'], description: null }]);
        const entries = await log(rig);
        expect(entries[entries.length - 1]).toMatchObject({ package_id: PAIR, fields: ['region__c'] });
        expect((await rig.fieldsOn()).registry).not.toContain('tier__c');
    }, 60_000);

    it('a version recorded before the writer was (no package_id) restores into the sole holder\'s row', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'region__c');
        const unrecorded = (await log(rig)).find((row) => row.version === toVersion)!;
        await rig.engine.update('sys_metadata_history', { id: unrecorded.id, package_id: null }, { context: { isSystem: true } } as any);
        expect((await log(rig)).find((row) => row.version === toVersion)?.package_id).toBeNull();

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', fields: ['region__c'], description: null }]);
    }, 60_000);

    it('the ruled residue: a deleted holder\'s version recorded before the writer was restores into the sole holder\'s row', async () => {
        // Ruling A takes no back-fill and no inference: a version with no
        // recorded writer (and no package named in its body) is the sole
        // holder's, whoever wrote it. Only versions written after the column
        // was recorded for the type are refused.
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, '');
        const unrecorded = (await log(rig)).find((row) => row.version === toVersion)!;
        await rig.engine.update('sys_metadata_history', { id: unrecorded.id, package_id: null }, { context: { isSystem: true } } as any);

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion });

        expect(await stored(rig)).toEqual([{ package_id: PAIR, state: 'active', fields: [], description: 'Accounts the partner resells' }]);
    }, 60_000);

    it('[#43919] with no holder left, a version goes back into the package it records, its own or the other\'s', async () => {
        for (const [fields, holder] of [['region__c', PAIR], ['', PARTNER]] as const) {
            const rig = await partnerDeleted();
            const toVersion = await versionWith(rig, fields);
            await rig.protocol.deleteMetaItem({ type: TYPE, name: TARGET, packageId: PAIR });

            await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion });
            expect(await stored(rig), `the version with [${fields}]`).toEqual([
                expect.objectContaining({ package_id: holder, state: 'active', fields: fields === '' ? [] : [fields] }),
            ]);
        }
    }, 60_000);
});

describe('[#46695] a field an extension adds must point at an object that exists, at every door that makes it live', () => {
    const NOWHERE = 'crm_acount';
    const lookup = (reference: string) => ({ ref__c: { type: 'lookup', label: 'Ref', reference } });
    const plain = (label: string) => ({ label, sharingModel: 'public_read_write', fields: { name: { type: 'text', label: 'Name' } } });
    const refusalOf = async (run: () => Promise<unknown>): Promise<any> => {
        try { await run(); } catch (e) { return e; }
        return undefined;
    };
    const expectRefused = (caught: any, key: string) => {
        expect({ code: caught?.code, status: caught?.status }, caught?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
        const issue = (caught.issues ?? []).find((i: any) => String(i.message).includes('object-reference-unknown') || i.rule === 'object-reference-unknown');
        expect(issue, JSON.stringify(caught.issues)).toBeDefined();
        expect(issue.path).toMatch(new RegExp(`fields\\.ref__c\\.${key.replace('.', '\\.')}$`));
        expect(issue.message).toContain(`"${NOWHERE}" is not a published object of this deployment`);
    };

    it.each([
        ['a lookup', lookup(NOWHERE), 'reference'],
        ['a master-detail', { ref__c: { type: 'master_detail', label: 'Ref', reference: NOWHERE } }, 'reference'],
        ['a roll-up', { ref__c: { type: 'summary', label: 'Ref', summaryOperations: { object: NOWHERE, function: 'count' } } }, 'summaryOperations.object'],
    ])('%s: the publish and the direct save are refused, and the draft stays a draft', async (_kind, fields, key) => {
        const rig = await boot();
        const item = regionBody({ fields });
        // The draft is taken: the object may be a draft of the same package, saved next.
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'draft', packageId: PAIR });
        expectRefused(await refusalOf(() => rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR })), key);
        expectRefused(await refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item, mode: 'publish', packageId: PAIR })), key);
        expect(await rig.rows()).toEqual([{ name: TARGET, package_id: PAIR, state: 'draft' }]);
        expect((await rig.fieldsOn()).registry).not.toContain('ref__c');
    }, 60_000);

    it('[#46731] CONTROL: an object of the base publishes; one of a package this one does not declare does not, until it is declared', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: 'object', name: 'other_thing', item: { name: 'other_thing', ...plain('Thing') }, mode: 'publish', packageId: OTHER });
        await rig.saveAndPublish(PAIR, regionBody({ fields: lookup(TARGET) }));
        for (const run of [
            () => rig.saveAndPublish(PAIR, regionBody({ fields: lookup('other_thing') })),
            () => rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody({ fields: lookup('other_thing') }), mode: 'publish', packageId: PAIR }),
        ]) {
            const caught = await refusalOf(run);
            expect({ code: caught?.code, status: caught?.status }, caught?.message).toEqual({ code: 'INVALID_METADATA', status: 422 });
            expect(caught.issues.map((i: any) => [i.rule, i.path])).toEqual([['field-target-outside-closure', expect.stringMatching(/fields\.ref__c\.reference$/)]]);
            expect(caught.issues[0].message).toContain(`"other_thing" is an object of package "${OTHER}"`);
        }
        rig.protocol.updatePackage({ packageId: PAIR, patch: { dependencies: { [BASE]: '^3', [OTHER]: '*' } } });
        await rig.saveAndPublish(PAIR, regionBody({ fields: lookup('other_thing') }));
        expect((rig.engine.registry.getObject(TARGET) as any).fields.ref__c.reference).toBe('other_thing');
        // Live now, so it stays saveable where the declaration goes again.
        rig.protocol.updatePackage({ packageId: PAIR, patch: { dependencies: { [BASE]: '^3' } } });
        await rig.saveAndPublish(PAIR, regionBody({ fields: { ...lookup('other_thing'), region__c: { type: 'text', label: 'Region' } } }));
        expect((await rig.fieldsOn()).registry).toEqual(expect.arrayContaining(['ref__c', 'region__c']));
    }, 60_000);

    it('a package-wide publish takes the object and the field that points at it together', async () => {
        const rig = await boot();
        const name = 'crm_custom_thing';
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody({ fields: lookup(name) }), mode: 'draft', packageId: PAIR });
        await rig.protocol.saveMetaItem({ type: 'object', name, item: { name, ...plain('Thing') }, mode: 'draft', packageId: PAIR });
        // The field alone: its target is still a draft, and the sentence says so instead of denying the draft.
        const alone = await refusalOf(() => rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR }));
        expect(alone?.issues?.[0]?.message).toContain('a draft does not count');
        expect(alone?.issues?.[0]?.message).not.toMatch(/exists nowhere|saved object/);
        const result = await rig.protocol.publishPackageDrafts({ packageId: PAIR });
        expect(result.failed, JSON.stringify(result)).toEqual([]);
        expect((rig.engine.registry.getObject(TARGET) as any).fields.ref__c.reference).toBe(name);
    }, 60_000);

    it('a package-wide publish names the extension in failed[] and publishes nothing', async () => {
        const rig = await boot();
        const name = 'crm_custom_thing';
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: regionBody({ fields: lookup(NOWHERE) }), mode: 'draft', packageId: PAIR });
        await rig.protocol.saveMetaItem({ type: 'object', name, item: { name, ...plain('Thing') }, mode: 'draft', packageId: PAIR });
        const result = await rig.protocol.publishPackageDrafts({ packageId: PAIR });
        const named = result.failed.find((f: any) => f.type === TYPE && f.name === TARGET);
        expect(named, JSON.stringify(result.failed)).toMatchObject({ code: 'INVALID_METADATA' });
        expect(result.publishedCount).toBe(0);
        expect((await rig.fieldsOn()).registry).not.toContain('ref__c');
        expect(rig.engine.registry.getObject(name)).toBeUndefined();
    }, 60_000);

    it('once the object is gone, the package\'s other fields can still be saved, and no new field may point there', async () => {
        const rig = await boot();
        const gone = 'other_thing';
        await rig.protocol.saveMetaItem({ type: 'object', name: gone, item: { name: gone, ...plain('Thing') }, mode: 'publish', packageId: OTHER });
        rig.protocol.updatePackage({ packageId: PAIR, patch: { dependencies: { [BASE]: '^3', [OTHER]: '*' } } });
        await rig.saveAndPublish(PAIR, regionBody({ fields: lookup(gone) }));
        await rig.protocol.deletePackage({ packageId: OTHER });
        expect(rig.engine.registry.getObject(gone)).toBeUndefined();

        await rig.saveAndPublish(PAIR, regionBody({ fields: { ...lookup(gone), region__c: { type: 'text', label: 'Region' } } }));
        expect((await rig.fieldsOn()).registry).toEqual(expect.arrayContaining(['ref__c', 'region__c']));
        const caught = await refusalOf(() => rig.saveAndPublish(PAIR, regionBody({
            fields: { ...lookup(gone), region__c: { type: 'text', label: 'Region' }, second__c: { type: 'lookup', label: 'Second', reference: gone } },
        })));
        expect(caught?.issues?.map((i: any) => i.path)).toEqual([expect.stringMatching(/fields\.second__c\.reference$/)]);
    }, 60_000);
});
