// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39731, ruling 7411414171 (B) term (3) as amended by reading 7415462403]
 * A customer's validation rule stored unsuffixed in a `.custom` package's
 * `object_extension` row, before the save door refused such a name, is
 * renamed `NAME` → `NAME__c` by the stored pass (`migrateStoredMetadata`,
 * `os migrate meta --stored`); a vendor's row is never touched.
 *
 * The business case: an administrator added "big deal" (`big_deal`) and a
 * stricter copy of the vendor's `credit_cap` to the vendor's Account in Studio
 * before the upgrade. After it, the copy of `credit_cap` does not run (the
 * package's rule does), and every later save of the extension, Studio's Fields
 * tab included, answers 400 until someone renames both by hand. The pass
 * renames them, the save door admits the renamed row, and both customer
 * checks run again.
 *
 * ## The rig
 *
 * The rig of `meta-object-extension-stored-narrowing-39401.test.ts`: a real
 * better-sqlite3 `:memory:` store behind the real `ObjectQL` engine, the real
 * `sys_metadata*` objects and a real `ObjectStackProtocolImplementation`. The
 * base is a code package shipping `credit_cap`; the customer's pair and a
 * vendor's writable package are installed through the protocol's package
 * door. Each pre-upgrade row is inserted straight into the store.
 */

import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';

let home: string;
let priorHome: string | undefined;
beforeAll(() => {
    priorHome = process.env.OS_HOME;
    home = mkdtempSync(join(tmpdir(), 'os-pair-rule-rename-'));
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
const VENDOR = 'com.partner.crm-ext';
const TARGET = 'crm_account';
const TYPE = 'object_extension';

const rule = (name: string, condition = 'record.amount > 100') => ({ type: 'script', name, message: `${name} says no.`, condition });

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    while (liveEngines.length) {
        try { await liveEngines.pop()?.destroy(); } catch { /* noop */ }
    }
});

async function boot() {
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
        id: BASE, name: 'crm', version: '3.4.1', type: 'app', namespace: 'crm',
        objects: [{
            name: TARGET, label: 'Account',
            fields: { name: { name: 'name', label: 'Name', type: 'text' }, amount: { name: 'amount', label: 'Amount', type: 'number', required: true } },
            validations: [rule('credit_cap', 'record.amount > 1000000')],
        }],
    });
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    await protocol.installPackage({
        manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    await protocol.installPackage({
        manifest: { id: VENDOR, name: 'crm-ext', version: '1.0.0', type: 'app', namespace: 'crm_ext', dependencies: { [BASE]: '^3' } },
    });
    /** The row an older release stored: straight into the store, past today's door. */
    const storeLegacyRow = (packageId: string, body: Record<string, unknown>) => engine.insert('sys_metadata', {
        type: TYPE, name: TARGET, package_id: packageId, state: 'active', metadata: JSON.stringify(body),
    }, { context: { isSystem: true } });
    const storedBody = async (packageId: string) => {
        const rows = await engine.find('sys_metadata', { where: { type: TYPE, name: TARGET, package_id: packageId, state: 'active' }, context: { isSystem: true } });
        return (rows as any[]).map((r) => (typeof r.metadata === 'string' ? r.metadata : JSON.stringify(r.metadata)));
    };
    const servedRuleNames = () => (((engine.registry.getObject(TARGET) as any)?.validations ?? []) as any[]).map((r) => r.name);
    return { engine, protocol, storeLegacyRow, storedBody, servedRuleNames };
}

/** The customer's row before the upgrade: a rule of its own and a stricter copy of the package's `credit_cap`. */
const customerRow = () => ({
    extend: TARGET,
    fields: { region__c: { type: 'text', label: 'Region' } },
    validations: [rule('big_deal'), rule('credit_cap', 'record.amount > 500')],
});
/** A vendor's row with an unsuffixed rule: a package's own name, never the customer's to rename. */
const vendorRow = () => ({ extend: TARGET, validations: [rule('partner_check')] });

/** The extension as Studio's Fields tab sends it back: the stored body plus one field. */
const withAddedField = (body: Record<string, any>) => ({ ...body, fields: { ...body.fields, tier__c: { type: 'text', label: 'Tier' } } });

async function refusalOf(call: Promise<unknown>): Promise<any> {
    try {
        await call;
    } catch (e) {
        return e;
    }
    return undefined;
}

describe('[#39731] before the pass: a stored unsuffixed customer rule refuses every later save of its extension', () => {
    it('the Fields tab\'s save of the stored body plus a field answers 400 VALIDATION_ERROR at each stored rule', async () => {
        const rig = await boot();
        await rig.storeLegacyRow(PAIR, customerRow());
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await rig.protocol.loadMetaFromDb();

        const err = await refusalOf(rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: withAddedField(customerRow()), packageId: PAIR }));
        expect(err, 'the save was admitted').toBeDefined();
        expect({ code: err.code, status: err.status }).toEqual({ code: 'VALIDATION_ERROR', status: 400 });
        expect((err.issues ?? []).map((i: any) => i.path)).toEqual(['validations[0].name', 'validations[1].name']);
    }, 60_000);
});

describe('[#39731] the stored pass renames the customer\'s row and leaves the vendor\'s untouched', () => {
    it('preview: the customer row is pending with one rename per rule, the vendor row is not listed, nothing is written', async () => {
        const rig = await boot();
        await rig.storeLegacyRow(PAIR, customerRow());
        await rig.storeLegacyRow(VENDOR, vendorRow());
        const before = { pair: await rig.storedBody(PAIR), vendor: await rig.storedBody(VENDOR) };

        const report = await rig.protocol.migrateStoredMetadata({ types: [TYPE] });

        const rows = report.rows.filter((r: any) => r.type === TYPE);
        expect(rows.map((r: any) => [r.packageId, r.outcome])).toEqual([[PAIR, 'pending']]);
        expect(rows[0].notices.map((n: any) => [n.conversionId, n.from, n.to, n.path])).toEqual([
            ['pair-validation-rule-suffix', 'big_deal', 'big_deal__c', 'validations[0].name'],
            ['pair-validation-rule-suffix', 'credit_cap', 'credit_cap__c', 'validations[1].name'],
        ]);
        expect({ pair: await rig.storedBody(PAIR), vendor: await rig.storedBody(VENDOR) }).toEqual(before);
    }, 60_000);

    it('apply: the customer row is stored renamed, the vendor row byte-identical; the extension saves again and both customer rules run', async () => {
        const rig = await boot();
        await rig.storeLegacyRow(PAIR, customerRow());
        await rig.storeLegacyRow(VENDOR, vendorRow());
        const vendorBefore = await rig.storedBody(VENDOR);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await rig.protocol.loadMetaFromDb();

        const report = await rig.protocol.migrateStoredMetadata({ types: [TYPE], apply: true });

        const rows = report.rows.filter((r: any) => r.type === TYPE);
        expect(rows.map((r: any) => [r.packageId, r.outcome, r.reason])).toEqual([[PAIR, 'rewritten', undefined]]);
        const [stored] = await rig.storedBody(PAIR);
        expect(JSON.parse(stored!).validations.map((r: any) => [r.name, r.condition])).toEqual([
            ['big_deal__c', 'record.amount > 100'],
            ['credit_cap__c', 'record.amount > 500'],
        ]);
        expect(await rig.storedBody(VENDOR)).toEqual(vendorBefore);
        // The package's rule and both of the customer's run: the stricter copy is no longer held.
        expect(rig.servedRuleNames()).toEqual(expect.arrayContaining(['credit_cap', 'big_deal__c', 'credit_cap__c']));

        const renamed = JSON.parse(stored!);
        await expect(rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: withAddedField(renamed), packageId: PAIR }))
            .resolves.toBeDefined();
    }, 60_000);

    it('a second run renames nothing: the customer row is canonical', async () => {
        const rig = await boot();
        await rig.storeLegacyRow(PAIR, customerRow());
        await rig.storeLegacyRow(VENDOR, vendorRow());
        await rig.protocol.migrateStoredMetadata({ types: [TYPE], apply: true });
        const after = await rig.storedBody(PAIR);

        const again = await rig.protocol.migrateStoredMetadata({ types: [TYPE], apply: true });

        expect(again.rows.filter((r: any) => r.type === TYPE)).toEqual([]);
        expect(again.canonical).toBe(again.scanned);
        expect(await rig.storedBody(PAIR)).toEqual(after);
    }, 60_000);
});
