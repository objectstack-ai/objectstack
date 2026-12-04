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
    picklists: [{ name: 'lead_source', label: 'Lead source', options: [{ value: 'web', label: 'Web' }] }],
    objects: [{
        name: TARGET,
        label: 'Account',
        fields: { name: { name: 'name', label: 'Name', type: 'text' }, source: { name: 'source', label: 'Source', type: 'select', picklist: 'lead_source' } },
        validations: [{ name: 'name_not_x', type: 'script', condition: "record.name == 'X'", message: 'base says no X', events: ['insert', 'update'] }],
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


const ADMIN: any = { request: {}, executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['manage_metadata', 'studio.access'] } };
const RULE = { name: 'no_blocked', type: 'script', condition: "record.name == 'Blocked'", message: 'Blocked is not a name', events: ['insert', 'update'] };
const ruleNames = (e: ObjectQL) => (((e.registry.getObject(TARGET) as any)?.validations ?? []) as any[]).map((r) => r?.name);
async function tryInsert(e: ObjectQL, name: string) {
    try {
        const r: any = await e.insert(TARGET, { name, organization_id: 'org_1' }, { context: { isSystem: true } });
        return { ok: true, id: r?.id };
    } catch (err: any) {
        return { ok: false, code: err?.code, status: err?.status ?? err?.statusCode, message: String(err?.message).slice(0, 200) };
    }
}
const log = (label: string, v: unknown) => console.log(`PROBE ${label} :: ${JSON.stringify(v)}`);

describe('probe-39471', () => {
    it('V: a rule in the pair extension fires on record save, survives base re-register and a reboot read', async () => {
        const rig = await boot();
        const published: any = await rig.saveAndPublish(PAIR, { extend: TARGET, validations: [RULE] });
        log('V.publish', { success: published?.success });
        log('V.served-rules', ruleNames(rig.engine));
        log('V.insert-blocked', await tryInsert(rig.engine, 'Blocked'));
        log('V.insert-fine', await tryInsert(rig.engine, 'Fine'));
        // reinstall: the base re-registers (an upgrade / reinstall replays its manifest)
        rig.engine.registerApp(baseManifest());
        log('V.after-base-reregister.rules', ruleNames(rig.engine));
        log('V.after-base-reregister.insert-blocked', await tryInsert(rig.engine, 'Blocked'));
        // restart: the registry forgets the pair; the boot re-reads the stored row
        (rig.engine.registry as any).withdrawObjectExtension?.(TARGET, PAIR);
        rig.engine.registry.unregisterObjectsByPackage(PAIR, true);
        log('V.after-forget.rules', ruleNames(rig.engine));
        const loaded = await rig.protocol.loadMetaFromDb();
        log('V.loadMetaFromDb.errors', loaded?.errors);
        log('V.after-reload.rules', ruleNames(rig.engine));
        log('V.after-reload.insert-blocked', await tryInsert(rig.engine, 'Blocked'));
        // the pair's export carries it
        const manifest = await rig.exportOf(PAIR);
        log('V.export.objectExtensions', manifest.objectExtensions);
    }, 120_000);

    it('V2: a pair rule that takes a package rule\'s name', async () => {
        const rig = await boot();
        log('V2.base-rules', ruleNames(rig.engine));
        log('V2.base-insert-X', await tryInsert(rig.engine, 'X'));
        const r: any = await rig.saveAndPublish(PAIR, { extend: TARGET, validations: [{ name: 'name_not_x', type: 'script', condition: "record.name == 'Y'", message: 'pair says no Y', events: ['insert', 'update'], active: false }] }).catch((e: any) => ({ code: e?.code, status: e?.status, message: String(e?.message).slice(0, 200) }));
        log('V2.publish', r?.success ?? r);
        log('V2.rules', (((rig.engine.registry.getObject(TARGET) as any)?.validations ?? []) as any[]).map((v) => ({ name: v.name, condition: v.condition, active: v.active, message: v.message })));
        log('V2.insert-X', await tryInsert(rig.engine, 'X'));
        log('V2.insert-Y', await tryInsert(rig.engine, 'Y'));
    }, 120_000);

    it('P: the doors a picklistExtensions entry in the pair could go through', async () => {
        const rig = await boot();
        log('P.base-options', rig.engine.registry.resolvePicklistOptions('lead_source'));
        const ext = { extend: 'lead_source', options: [{ value: 'expo_shanghai', label: 'Expo' }] };
        // P1 PATCH /packages/<pair> with picklistExtensions alone
        const p1 = await rig.dispatcher.handlePackages(`/${encodeURIComponent(PAIR)}`, 'PATCH', { picklistExtensions: [ext] }, {}, ADMIN);
        log('P1.PATCH-alone', { status: p1.response?.status, body: p1.response?.body });
        // P1b PATCH with a name beside it: is the key kept?
        const p1b = await rig.dispatcher.handlePackages(`/${encodeURIComponent(PAIR)}`, 'PATCH', { name: 'crm-custom', picklistExtensions: [ext] }, {}, ADMIN);
        log('P1b.PATCH-with-name', { status: p1b.response?.status, keys: Object.keys(p1b.response?.body?.data?.manifest ?? p1b.response?.body?.data ?? {}) });
        log('P1b.options-after', rig.engine.registry.resolvePicklistOptions('lead_source'));
        log('P1b.stored-manifest-has-key', 'picklistExtensions' in ((rig.engine.registry as any).getPackage(PAIR)?.manifest ?? {}));
        // P2 a picklist item saved in the pair (the list's own type)
        try {
            const r = await rig.protocol.saveMetaItem({ type: 'picklist', name: 'lead_source', item: { name: 'lead_source', label: 'Lead source', options: [{ value: 'web', label: 'Web' }, ext.options[0]] }, mode: 'draft', packageId: PAIR });
            log('P2.save-picklist', { ok: true, r });
        } catch (err: any) { log('P2.save-picklist', { code: err?.code, status: err?.status, message: String(err?.message).slice(0, 300) }); }
        // P3 a stored item of a hypothetical type
        try {
            const r = await rig.protocol.saveMetaItem({ type: 'picklist_extension', name: 'lead_source', item: ext, mode: 'draft', packageId: PAIR });
            log('P3.save-picklist_extension', { ok: true, r });
        } catch (err: any) { log('P3.save-picklist_extension', { code: err?.code, status: err?.status, message: String(err?.message).slice(0, 300) }); }
        // P4 the object_extension's fieldPatches on the base select (D10 whitelist)
        try {
            await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: { extend: TARGET, fieldPatches: { source: { options: [{ value: 'web', label: 'Web' }, ext.options[0]] } } }, mode: 'draft', packageId: PAIR });
            const r = await rig.protocol.publishMetaItem({ type: TYPE, name: TARGET, packageId: PAIR });
            log('P4.fieldPatches-options', { ok: true, success: r?.success, options: rig.engine.registry.resolvePicklistOptions('lead_source') });
        } catch (err: any) { log('P4.fieldPatches-options', { code: err?.code, status: err?.status, message: String(err?.message).slice(0, 300) }); }
        // P5 the install door: a pair manifest that carries the entry from the start
        const fresh = await freshEngine();
        const p2 = new ObjectStackProtocolImplementation(fresh as any, () => new Map()) as any;
        try {
            await p2.installPackage({ manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' }, picklistExtensions: [ext] } });
            log('P5.install-with-entry', { options: fresh.registry.resolvePicklistOptions('lead_source'), field: (fresh.registry.getObject(TARGET) as any)?.fields?.source?.options });
        } catch (err: any) { log('P5.install-with-entry', { code: err?.code, status: err?.status, message: String(err?.message).slice(0, 300) }); }
    }, 120_000);
});
