// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39536, ruling 7406020670] A picklist extension is an authorable item of a
 * writable package — the twin of the object-extension item
 * (`meta-object-extension-item.test.ts`): saved and published through the
 * doors every item uses, registered as the package's contribution to the list
 * it names, withdrawn when the row or the package goes, exported as the
 * package's `picklistExtensions`, and every value it adds ends in `__c`.
 *
 * The business case: a customer of an installed CRM adds the lead source
 * "Trade show" to the vendor's shared list. The value is stored in
 * `<base>.custom`, served on every field bound to the list, travels with the
 * pair's export, and survives the vendor's next version shipping its own
 * `trade_show`.
 *
 * ## The rig
 *
 * The object-extension item's: better-sqlite3 `:memory:` behind the real
 * `ObjectQL` engine, the real `sys_metadata*` objects, a real
 * `ObjectStackProtocolImplementation` over its `SchemaRegistry`, and the real
 * package export door (`HttpDispatcher`). The base is a code package
 * registered through `registerApp`, so its list has a packaged owner; the pair
 * and the outside package are installed through the protocol's package door.
 *
 * Refusals assert the envelope (`code` + `status`), the located key where the
 * gate names one, and that no row was left and nothing was registered.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { PicklistExtensionSchema } from '@objectstack/spec/data';
import { HttpDispatcher } from '../http-dispatcher.js';
// The export door boots the real dispatcher, whose package door reaches
// `import('@objectstack/metadata')`; pay that load during collection, never
// inside a clocked case (check:test-source-alias).
import '@objectstack/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-picklist-extension-item-'));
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
/** A writable package that does not depend on the base: the list is outside its closure. */
const OTHER = 'com.acme.other';
/** A writable package that depends on the base: a second writer the list is reachable from. */
const PARTNER = 'com.acme.partner';
/** A second code package holding a list of the base's list name: two holders environment-wide. */
const RIVAL = 'com.acme.rival';
const LIST = 'lead_source';
const TYPE = 'picklist_extension';

const baseManifest = (values: readonly string[] = ['web', 'referral'], version = '3.4.1') => ({
    id: BASE,
    name: 'crm',
    version,
    type: 'app',
    namespace: 'crm',
    picklists: [{ name: LIST, label: 'Lead Source', options: values.map((value) => ({ label: value, value })) }],
    objects: [{
        name: 'crm_lead',
        label: 'Lead',
        fields: {
            name: { name: 'name', label: 'Name', type: 'text' },
            source: { name: 'source', label: 'Source', type: 'select', picklist: LIST },
        },
    }],
});

/** Studio's 「添加选项」 body: the pair's extension of the vendor's list, its value suffixed. */
const tradeShow = (values: readonly string[] = ['trade_show__c']) => ({
    extend: LIST,
    options: values.map((value) => ({ label: 'Trade show', value })),
});

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function freshEngine(): Promise<ObjectQL> {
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
    engine.registerApp(baseManifest());
    await engine.syncSchemas();
    return engine;
}

async function boot() {
    const engine = await freshEngine();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const p = protocol as any;
    await p.installPackage({
        manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    await p.installPackage({ manifest: { id: OTHER, name: 'other', version: '0.1.0', type: 'app', namespace: 'other' } });
    await p.installPackage({
        manifest: { id: PARTNER, name: 'partner', version: '0.1.0', type: 'app', namespace: 'partner', dependencies: { [BASE]: '^3' } },
    });

    const named: Record<string, unknown> = { protocol, objectql: engine };
    const get = (name: string) => named[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);

    /** A draft save naming the package, then the per-item publish naming it. */
    const saveAndPublish = async (packageId: string, item: unknown, name = LIST) => {
        await p.saveMetaItem({ type: TYPE, name, item, mode: 'draft', packageId });
        return p.publishMetaItem({ type: TYPE, name, packageId });
    };
    /** Every stored row of the type, read back from the store. */
    const rows = async () => ((await engine.find('sys_metadata', { where: { type: TYPE }, context: { isSystem: true } })) ?? [])
        .map((r: any) => ({ name: r.name, package_id: r.package_id ?? null, state: r.state }));
    /** The list's values, on the registry and on the bound field of the served object. */
    const values = async () => {
        const served = (await p.getMetaItem({ type: 'object', name: 'crm_lead' }))?.item;
        return {
            registry: ((engine.registry as any).resolvePicklistOptions(LIST) ?? []).map((o: any) => o.value),
            served: (served?.fields?.source?.options ?? []).map((o: any) => o.value),
        };
    };
    const exportOf = async (id: string): Promise<Record<string, any>> => {
        const reader: any = {
            request: {},
            executionContext: { userId: 'u_admin', isSystem: false, systemPermissions: ['studio.access'] },
        };
        const r = await dispatcher.handlePackages(`/${encodeURIComponent(id)}/export`, 'GET', undefined, {}, reader);
        expect(r.response?.status, JSON.stringify(r.response?.body)).toBe(200);
        return r.response?.body?.data;
    };
    const refusalOf = async (write: () => Promise<unknown>) => {
        try {
            await write();
        } catch (e) {
            return e as any;
        }
        return undefined;
    };
    return { engine, protocol: p, saveAndPublish, rows, values, exportOf, refusalOf };
}

const VENDOR = ['web', 'referral'];

describe('[#39536] a writable pair saves and publishes an extension of the base\'s list', () => {
    it('the value is served on the bound field and resolved by the registry', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        expect(await rig.values()).toEqual({
            registry: [...VENDOR, 'trade_show__c'],
            served: [...VENDOR, 'trade_show__c'],
        });
        expect(await rig.rows()).toEqual([{ name: LIST, package_id: PAIR, state: 'active' }]);
    }, 60_000);

    it('a draft is not live: the value appears only on publish', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft', packageId: PAIR });
        expect((await rig.values()).registry).toEqual(VENDOR);
        await rig.protocol.publishMetaItem({ type: TYPE, name: LIST, packageId: PAIR });
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
    }, 60_000);

    it('a re-publish replaces the package\'s values: a value it drops leaves the list', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow(['trade_show__c', 'webinar__c']));
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c', 'webinar__c']);

        await rig.saveAndPublish(PAIR, tradeShow(['webinar__c']));
        expect(await rig.values()).toEqual({ registry: [...VENDOR, 'webinar__c'], served: [...VENDOR, 'webinar__c'] });
    }, 60_000);

    it('a rollback restores the earlier version\'s values', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow(['trade_show__c']));
        await rig.saveAndPublish(PAIR, tradeShow(['webinar__c']));
        const versions = ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: LIST }, context: { isSystem: true } })) as any[])
            .filter((row) => JSON.stringify(JSON.parse(String(row.metadata)).options).includes('trade_show__c'))
            .map((row) => Number(row.version));
        expect(versions.length, 'one stored version carrying trade_show__c').toBeGreaterThanOrEqual(1);

        // No `package` selector: like its twin `object_extension`, the type is
        // not stored per (package, name) for history (`PACKAGE_SLOTTED_METADATA_TYPES`),
        // so the door refuses one; the rollback restores the row the read serves.
        await rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion: Math.min(...versions) });
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
    }, 60_000);

    // [#39536, L2 S2] Two writers of one list: the type is not slotted, so a
    // version number does not say whose row it belongs to. Refused while two
    // packages hold a row, never written into either.
    it('with two packages each holding a row of the list, a rollback is refused naming both, and neither row moves', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow(['trade_show__c']));
        await rig.saveAndPublish(PAIR, tradeShow(['webinar__c']));
        await rig.saveAndPublish(PARTNER, { extend: LIST, options: [{ label: 'Partner', value: 'partner__c' }] });
        const before = await rig.values();
        const versions = ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: LIST }, context: { isSystem: true } })) as any[])
            .filter((row) => JSON.stringify(JSON.parse(String(row.metadata)).options).includes('trade_show__c'))
            .map((row) => Number(row.version));
        expect(versions.length, 'one stored version carrying trade_show__c').toBeGreaterThanOrEqual(1);

        const caught = await rig.refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion: Math.min(...versions) }));
        expect(caught, 'the rollback was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'RESOURCE_CONFLICT', status: 409 });
        expect(caught.message).toContain(`'${PAIR}'`);
        expect(caught.message).toContain(`'${PARTNER}'`);
        expect(await rig.values()).toEqual(before);
        expect(before.registry).toEqual([...VENDOR, 'webinar__c', 'partner__c']);
    }, 60_000);

    it('a boot re-reads the stored row and registers it the same way', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());
        // The registry forgets the contribution, as a fresh process would.
        (rig.engine.registry as any).storedPicklistExtension({ op: 'withdraw', name: LIST, packageId: PAIR });
        expect((await rig.values()).registry).toEqual(VENDOR);

        const result = await rig.protocol.loadMetaFromDb();
        expect(result.errors).toBe(0);
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
    }, 60_000);

    it('the vendor\'s next version may ship `trade_show` beside the customer\'s `trade_show__c`', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        rig.engine.registerApp(baseManifest([...VENDOR, 'trade_show'], '3.5.0'));
        expect((rig.engine.registry as any).getPackage(BASE)?.manifest?.version).toBe('3.5.0');
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show', 'trade_show__c']);
    }, 60_000);
});

describe('[#39536] the pair\'s export carries the extension, and it re-installs', () => {
    it('`GET /packages/<pair>/export` carries the row as a `picklistExtensions` entry that parses', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        const manifest = await rig.exportOf(PAIR);
        expect(manifest.picklistExtensions, JSON.stringify(manifest)).toEqual([tradeShow()]);
        const reparsed = PicklistExtensionSchema.safeParse(manifest.picklistExtensions[0]);
        expect(reparsed.success, JSON.stringify(reparsed.error?.issues)).toBe(true);
    }, 60_000);

    it('the base\'s export is unchanged: it carries no extension', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        expect((await rig.exportOf(BASE)).picklistExtensions).toBeUndefined();
    }, 60_000);

    it('the export, saved and published into a fresh environment\'s pair, serves the same value', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());
        const [entry] = (await rig.exportOf(PAIR)).picklistExtensions;

        // The pair install writes each entry through the save door
        // (`planCustomizationPairInstall`, @objectstack/cloud-connection).
        const fresh = await boot();
        expect((await fresh.values()).registry).toEqual(VENDOR);
        await fresh.saveAndPublish(PAIR, entry, entry.extend);
        expect((await fresh.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
    }, 60_000);
});

describe('[#39536] withdrawal: deleting the row, or uninstalling the pair, removes the value from every read', () => {
    it('deleting the row', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        await rig.protocol.deleteMetaItem({ type: TYPE, name: LIST, packageId: PAIR });

        expect(await rig.values()).toEqual({ registry: VENDOR, served: VENDOR });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('deleting one package\'s row leaves another package\'s extension of the same list', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());
        await rig.saveAndPublish(PARTNER, { extend: LIST, options: [{ label: 'Partner', value: 'partner__c' }] });

        await rig.protocol.deleteMetaItem({ type: TYPE, name: LIST, packageId: PAIR });

        expect((await rig.values()).registry).toEqual([...VENDOR, 'partner__c']);
    }, 60_000);

    it('uninstalling the pair', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow());

        await rig.protocol.deletePackage({ packageId: PAIR });

        expect(await rig.values()).toEqual({ registry: VENDOR, served: VENDOR });
    }, 60_000);
});

describe('[#39536] refused at the door, leaving no row and registering nothing', () => {
    const refusals: Array<[string, string, Record<string, unknown>, string, number, string | undefined]> = [
        ['a value without `__c` (the ruling\'s rider)', PAIR, tradeShow(['trade_show']), 'VALIDATION_ERROR', 400, 'options.0.value'],
        ['an unknown list', PAIR, { extend: 'crm_nowhere', options: [{ label: 'X', value: 'x__c' }] }, 'VALIDATION_ERROR', 400, 'extend'],
        ['a list outside the package\'s closure', OTHER, tradeShow(), 'VALIDATION_ERROR', 400, 'extend'],
        ['a value repeated inside the item', PAIR, tradeShow(['trade_show__c', 'trade_show__c']), 'VALIDATION_ERROR', 400, 'options'],
    ];

    it.each(refusals)('%s', async (_label, packageId, body, code, status, path) => {
        const rig = await boot();
        const name = typeof body.extend === 'string' ? body.extend : LIST;
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name, item: body, mode: 'draft', packageId }));
        expect(caught, 'the save was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code, status });
        if (path !== undefined) expect((caught.issues ?? []).map((i: any) => i.path)).toContain(path);
        expect(await rig.rows()).toEqual([]);
        expect((await rig.values()).registry).toEqual(VENDOR);
    }, 60_000);

    it('a value another package\'s extension already carries', async () => {
        const rig = await boot();
        await rig.saveAndPublish(PARTNER, tradeShow());
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft', packageId: PAIR }));
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(String(caught?.message)).toContain('trade_show__c');
        expect(await rig.rows()).toEqual([{ name: LIST, package_id: PARTNER, state: 'active' }]);
    }, 60_000);

    it('a package-less write: an extension is an item of a package', async () => {
        const rig = await boot();
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft' }));
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect(String(caught?.message)).toContain('names none');
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('a row filed under a name other than its target list', async () => {
        const rig = await boot();
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: 'industry', item: tradeShow(), mode: 'draft', packageId: PAIR }));
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect((caught?.issues ?? []).map((i: any) => i.path)).toContain('extend');
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('a body the schema refuses (a `label` on the list): the shape gate\'s INVALID_METADATA / 422', async () => {
        const rig = await boot();
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: { ...tradeShow(), label: 'Sources' }, mode: 'draft', packageId: PAIR }));
        expect(caught, 'the save was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'INVALID_METADATA', status: 422 });
        expect(String(caught.message)).toContain('`label`');
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('a body carrying `overrides`: an extension takes no override, edited under the list\'s name (NOT_OVERRIDABLE / 403)', async () => {
        const rig = await boot();
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: { ...tradeShow(), overrides: { package: BASE, basedOn: '3.4.1' } }, mode: 'draft', packageId: PAIR }));
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'NOT_OVERRIDABLE', status: 403 });
        expect(String(caught?.message)).toContain(`edit the picklist_extension '${LIST}' itself`);
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    it('a read-only package: the base itself (WRITABLE_PACKAGE_REQUIRED / 422)', async () => {
        const rig = await boot();
        const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft', packageId: BASE }));
        expect(caught, 'the save was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'WRITABLE_PACKAGE_REQUIRED', status: 422 });
        expect(await rig.rows()).toEqual([]);
    }, 60_000);

    // [#39536, L2 S1] Two installed packages each hold a list of the name.
    // The pair reaches one of them through its closure, but the registry
    // resolves an extension's target caller-less (ADR-0150 D3), where the name
    // is ambiguous: the item could never be served. The door asks the
    // registry's own arrival judgement before storing anything, sealed or not.
    it.each([['as booted', false], ['after the vocabulary is sealed', true]] as const)(
        'a list two installed packages each hold, %s: refused with the registry\'s sentence, nothing stored or registered',
        async (_label, seal) => {
            const rig = await boot();
            rig.engine.registerApp({
                id: RIVAL, name: 'rival', version: '1.0.0', type: 'app', namespace: 'rival',
                picklists: [{ name: LIST, label: 'Rival Source', options: [{ label: 'Fair', value: 'fair' }] }],
            } as any);
            if (seal) (rig.engine.registry as any).sealPicklistVocabulary();
            const caught = await rig.refusalOf(() => rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft', packageId: PAIR }));
            expect(caught, 'the save was admitted').toBeDefined();
            expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
            const registrySentence = (rig.engine.registry as any).picklistArrivalRefusal(
                [{ id: PAIR, picklistExtensions: [tradeShow()] }],
                { replaces: false, ownRefusals: 'ambiguous', act: 'register', subject: `a \`picklist_extension\` item of package '${PAIR}' extending picklist '${LIST}'` },
            )?.message;
            expect(registrySentence, 'the registry itself judges the target ambiguous').toBeTruthy();
            expect(caught.message).toBe(registrySentence);
            expect(await rig.rows()).toEqual([]);
            expect((rig.engine.registry as any).storedPicklistExtension({ op: 'extenders', name: LIST })).toEqual([]);
        },
        60_000,
    );

    it('a draft whose value another package took before it was published is refused at publish', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({ type: TYPE, name: LIST, item: tradeShow(), mode: 'draft', packageId: PAIR });
        await rig.saveAndPublish(PARTNER, tradeShow());
        const caught = await rig.refusalOf(() => rig.protocol.publishMetaItem({ type: TYPE, name: LIST, packageId: PAIR }));
        expect({ code: caught?.code, status: caught?.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
        expect((await rig.rows()).filter((r) => r.state === 'active')).toEqual([{ name: LIST, package_id: PARTNER, state: 'active' }]);
    }, 60_000);
});

describe('[#40349] one of two holders deleted: a rollback restores only the remaining holder\'s own versions', () => {
    // Ruling A (7517889498), the twin of the object-extension item's pins:
    // each version records the package whose row it is of, and a rollback of
    // the one remaining row refuses a version recorded as another package's,
    // `404 VERSION_NOT_FOUND` naming the writer, nothing written. A version
    // attributed to no package (recorded before the column was written for the
    // type) is the sole holder's.
    /** The name's stored versions: number, recorded writer, operation and the values its body carries. */
    const log = async (rig: Awaited<ReturnType<typeof boot>>) =>
        ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: LIST }, context: { isSystem: true } })) as any[])
            .map((row) => ({
                id: String(row.id),
                version: Number(row.version),
                package_id: row.package_id ?? null,
                op: String(row.operation_type),
                values: row.metadata == null ? null : (JSON.parse(String(row.metadata)).options ?? []).map((o: any) => o.value),
            }))
            .sort((a, b) => a.version - b.version);
    const versionWith = async (rig: Awaited<ReturnType<typeof boot>>, values: string) => {
        const entries = await log(rig);
        const v = entries.find((row) => row.values?.join() === values)?.version;
        expect(v, JSON.stringify(entries)).toBeDefined();
        return v!;
    };
    /** The pair writes twice, the partner once, and the partner's row is deleted. */
    async function partnerDeleted() {
        const rig = await boot();
        await rig.saveAndPublish(PAIR, tradeShow(['trade_show__c']));
        await rig.saveAndPublish(PARTNER, { extend: LIST, options: [{ label: 'Partner', value: 'partner__c' }] });
        await rig.saveAndPublish(PAIR, tradeShow(['webinar__c']));
        await rig.protocol.deleteMetaItem({ type: TYPE, name: LIST, packageId: PARTNER });
        return rig;
    }

    it('every version records the package whose row it is of, the delete tombstone included', async () => {
        const rig = await partnerDeleted();
        const entries = await log(rig);
        expect(entries.map(({ package_id, op, values }) => ({ package_id, op, values }))).toEqual(
            expect.arrayContaining([
                { package_id: PAIR, op: expect.any(String), values: ['trade_show__c'] },
                { package_id: PARTNER, op: expect.any(String), values: ['partner__c'] },
                { package_id: PAIR, op: expect.any(String), values: ['webinar__c'] },
                { package_id: PARTNER, op: 'delete', values: null },
            ]),
        );
        expect(entries.every((row) => row.package_id === PAIR || row.package_id === PARTNER), JSON.stringify(entries)).toBe(true);
    }, 60_000);

    it('a rollback of the remaining row to the deleted holder\'s version is refused 404 naming that holder, nothing written', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'partner__c');
        const rowsBefore = await rig.rows();
        const logBefore = await log(rig);
        const before = await rig.values();
        expect(before.registry).toEqual([...VENDOR, 'webinar__c']);

        const caught = await rig.refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion }));
        expect(caught, 'the rollback was admitted').toBeDefined();
        expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VERSION_NOT_FOUND', status: 404 });
        expect(caught.message).toContain(`that version belongs to package '${PARTNER}'`);
        expect(await rig.rows()).toEqual(rowsBefore);
        expect(await log(rig)).toEqual(logBefore);
        expect(await rig.values()).toEqual(before);
    }, 60_000);

    it('a rollback to the remaining holder\'s own version restores it, and the revert records that holder', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'trade_show__c');

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion });

        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
        const entries = await log(rig);
        expect(entries[entries.length - 1]).toMatchObject({ package_id: PAIR, values: ['trade_show__c'] });
    }, 60_000);

    it('a version recorded before the writer was (no package_id) restores into the sole holder\'s row', async () => {
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'trade_show__c');
        const unrecorded = (await log(rig)).find((row) => row.version === toVersion)!;
        await rig.engine.update('sys_metadata_history', { id: unrecorded.id, package_id: null }, { context: { isSystem: true } } as any);
        expect((await log(rig)).find((row) => row.version === toVersion)?.package_id).toBeNull();

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion });

        expect((await rig.values()).registry).toEqual([...VENDOR, 'trade_show__c']);
    }, 60_000);

    it('the ruled residue: a deleted holder\'s version recorded before the writer was restores into the sole holder\'s row', async () => {
        // Ruling A takes no back-fill and no inference: a version with no
        // recorded writer (and no package named in its body) is the sole
        // holder's, whoever wrote it. Only versions written after the column
        // was recorded for the type are refused.
        const rig = await partnerDeleted();
        const toVersion = await versionWith(rig, 'partner__c');
        const unrecorded = (await log(rig)).find((row) => row.version === toVersion)!;
        await rig.engine.update('sys_metadata_history', { id: unrecorded.id, package_id: null }, { context: { isSystem: true } } as any);

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion });

        expect((await rig.values()).registry).toEqual([...VENDOR, 'partner__c']);
    }, 60_000);

    it('with no holder left, a rollback answers as before (400, the write names no package), its own version or another\'s, nothing written', async () => {
        for (const values of ['trade_show__c', 'partner__c']) {
            const rig = await partnerDeleted();
            const toVersion = await versionWith(rig, values);
            await rig.protocol.deleteMetaItem({ type: TYPE, name: LIST, packageId: PAIR });
            const logBefore = await log(rig);

            const caught = await rig.refusalOf(() => rig.protocol.rollbackMetaItem({ type: TYPE, name: LIST, toVersion }));
            expect(caught, `the rollback to [${values}] was admitted`).toBeDefined();
            expect({ code: caught.code, status: caught.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
            expect(await rig.rows()).toEqual([]);
            expect(await log(rig)).toEqual(logBefore);
        }
    }, 60_000);
});
