// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#33378] An object's own formula may read a field its OWN package's
 * published extension of that object adds, at the publish door as in
 * `os build`.
 *
 * The business case: a package owns "Lead" and also publishes an extension of
 * it that adds "Tier" (the shape `examples/app-showcase` ships for its
 * account). Its author then saves Lead with a formula over Tier. `os build`
 * folds the package's extension onto the object and accepts it; the door
 * judged the written body alone and answered 422 `unknown field`.
 *
 * ## The rig
 *
 * The real store and protocol of `meta-object-extension-item.test.ts` (copied,
 * not imported: a test file exports nothing): better-sqlite3 `:memory:`
 * behind the real `ObjectQL` engine, a real `ObjectStackProtocolImplementation`
 * and the real `HttpDispatcher` metadata door. Refusals assert the envelope
 * (`code` + `status`) and name the field.
 */


import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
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

const AUTHOR: any = {
    request: {}, environmentId: 'platform',
    executionContext: { userId: 'u_admin', systemPermissions: ['manage_metadata', 'studio.access', 'setup.access'] },
};
const LEAD = 'crm_custom_lead';
/** A writable package depending on the pair: it extends the pair's object. */
const EXT = 'com.acme.leadext';
const title = { name: 'title', label: 'Title', type: 'text' };
const formula = (expression: string) => ({ name: 'tier_label', label: 'Tier label', type: 'formula', expression });
const leadBody = (extra: Record<string, unknown> = {}) => ({
    name: LEAD, label: 'Lead', sharingModel: 'private', fields: { title, ...extra },
});
const tierExtension = { extend: LEAD, fields: { tier__c: { type: 'text', label: 'Tier' } } };
const verdict = (res: any) => ({ status: res.response?.status, code: res.response?.body?.error?.code });

/** The pair owns Lead and publishes its own extension of it, adding `tier__c`. */
async function leadWithOwnExtension() {
    const rig = await boot();
    await rig.protocol.saveMetaItem({ type: 'object', name: LEAD, mode: 'draft', packageId: PAIR, item: leadBody() });
    await rig.protocol.publishMetaItem({ type: 'object', name: LEAD, packageId: PAIR });
    await rig.saveAndPublish(PAIR, tierExtension, LEAD);
    // Precondition: the extension's field is served on the object.
    expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toContain('tier__c');
    const put = (item: unknown) => rig.dispatcher.handleMetadata(`/object/${LEAD}`, AUTHOR, 'PUT', item, { package: PAIR });
    const stored = async () => {
        const row: any = await rig.engine.findOne('sys_metadata', { where: { type: 'object', name: LEAD, package_id: PAIR, state: 'active' }, context: { isSystem: true } });
        const body = typeof row?.metadata === 'string' ? JSON.parse(row.metadata) : row?.metadata;
        return Object.keys(body?.fields ?? {}).sort();
    };
    return { ...rig, put, stored };
}

describe('[#33378] the object door judges an object with its own package\'s extension of it folded on', () => {
    it('⭐ LIT — a formula over the field the package\'s published extension adds is saved; the stored body stays as written', async () => {
        const rig = await leadWithOwnExtension();

        const res: any = await rig.put(leadBody({ tier_label: formula("record.tier__c + '!'") }));

        expect(verdict(res), JSON.stringify(res.response?.body)).toEqual({ status: 200, code: undefined });
        expect(await rig.stored(), 'the fold is for judging only: the row holds the body as written').toEqual(['tier_label', 'title']);
        expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toEqual(expect.arrayContaining(['tier__c', 'tier_label']));
    }, 60_000);

    it('⭐ CONTROL — a formula over a field nothing declares is still refused, naming it', async () => {
        const rig = await leadWithOwnExtension();

        const res: any = await rig.put(leadBody({ tier_label: formula("record.tir__c + '!'") }));

        expect(verdict(res)).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(JSON.stringify(res.response?.body?.error?.details?.issues)).toContain('tir__c');
        expect(await rig.stored(), 'nothing was written').toEqual(['title']);
    }, 60_000);

    it('⭐ LIT (batch) — an object draft whose formula reads the field its own extension draft adds publishes in one batch', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: 'object', name: LEAD, mode: 'draft', packageId: PAIR, item: leadBody() });
        await rig.protocol.publishMetaItem({ type: 'object', name: LEAD, packageId: PAIR });
        await rig.protocol.saveMetaItem({ type: TYPE, name: LEAD, mode: 'draft', packageId: PAIR, item: tierExtension });
        await rig.protocol.saveMetaItem({ type: 'object', name: LEAD, mode: 'draft', packageId: PAIR, item: leadBody({ tier_label: formula("record.tier__c + '!'") }) });

        const res = await rig.protocol.publishPackageDrafts({ packageId: PAIR });

        expect(res.failed, JSON.stringify(res.failed)).toEqual([]);
        expect(res).toMatchObject({ success: true, outcome: 'published' });
        expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toEqual(expect.arrayContaining(['tier__c', 'tier_label']));
    }, 60_000);

    it('⭐ CONTROL (bound) — a field ANOTHER package\'s extension adds is still refused: the build of the owner cannot see it either', async () => {
        const rig = await leadWithOwnExtension();
        await rig.protocol.installPackage({
            manifest: { id: EXT, name: 'lead-ext', version: '0.1.0', type: 'app', namespace: 'leadext', dependencies: { [PAIR]: '^0.1.0' } },
        });
        await rig.saveAndPublish(EXT, { extend: LEAD, fields: { leadext_region: { type: 'text', label: 'Region' } } }, LEAD);
        expect(Object.keys((rig.engine.registry.getObject(LEAD) as any)?.fields ?? {})).toContain('leadext_region');

        const res: any = await rig.put(leadBody({ tier_label: formula("record.leadext_region + '!'") }));

        expect(verdict(res)).toEqual({ status: 422, code: 'INVALID_METADATA' });
        expect(JSON.stringify(res.response?.body?.error?.details?.issues)).toContain('leadext_region');
    }, 60_000);
});
