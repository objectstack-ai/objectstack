// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#39401, ADR-0087 stored-row section: "Writes stay gated; reads diagnose,
 * never drop"] A stored `object_extension` row that a v19 `FieldSchema`
 * narrowing now refuses is registered at boot, not dropped.
 *
 * The business case: before v19 an administrator added "Score" (`precision: 0`)
 * or "Tier" (two options sharing one value) to the vendor's Account in Studio.
 * The row sits in `sys_metadata`. After the upgrade the boot used to fail the
 * row's strict parse and skip it, so every field the extension adds vanished
 * from the object. Now the boot registers the row with the refused field as
 * stored, serves its fields, and logs one `error` line naming the row, the
 * path and the upgrade entry to follow; the next save of the same body is
 * still refused, because writes stay gated.
 *
 * ## The rig
 *
 * The rig of `meta-object-extension-item.test.ts`, without the HTTP door: a
 * real better-sqlite3 `:memory:` store behind the real `ObjectQL` engine, the
 * real `sys_metadata*` objects and a real `ObjectStackProtocolImplementation`
 * over its `SchemaRegistry`. The base is a code package (`registerApp`), the
 * pair is installed through the protocol's package door. The pre-v19 row is
 * inserted straight into the store, as an older release left it: the save
 * door that would refuse it today never sees it.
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
    home = mkdtempSync(join(tmpdir(), 'os-object-extension-narrowing-'));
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
const TARGET = 'crm_account';
const TYPE = 'object_extension';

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
        objects: [{ name: TARGET, label: 'Account', fields: { name: { name: 'name', label: 'Name', type: 'text' } } }],
    });
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map()) as any;
    await protocol.installPackage({
        manifest: { id: PAIR, name: 'crm-custom', version: '0.1.0', type: 'app', namespace: 'crm_custom', dependencies: { [BASE]: '^3' } },
    });
    /** The row an older release stored: straight into the store, past today's door. */
    const storeLegacyRow = (body: Record<string, unknown>) => engine.insert('sys_metadata', {
        type: TYPE, name: TARGET, package_id: PAIR, state: 'active', metadata: JSON.stringify(body),
    }, { context: { isSystem: true } });
    const registryFields = () => ((engine.registry.getObject(TARGET) as any)?.fields ?? {}) as Record<string, any>;
    const servedFields = async () => ((await protocol.getMetaItem({ type: 'object', name: TARGET }))?.item?.fields ?? {}) as Record<string, any>;
    const extenders = () => engine.registry.getObjectContributors(TARGET)
        .filter((c: any) => c.ownership === 'extend').map((c: any) => c.packageId);
    return { engine, protocol, storeLegacyRow, registryFields, servedFields, extenders };
}

/** Every console line a call printed at each level, joined per line. */
function captureConsole() {
    const errorLines: string[] = [];
    const warnLines: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errorLines.push(a.map(String).join(' ')); });
    vi.spyOn(console, 'warn').mockImplementation((...a: unknown[]) => { warnLines.push(a.map(String).join(' ')); });
    return { errorLines, warnLines };
}

const CASES = [
    {
        entry: 'field-precision-zero-refused',
        field: 'score__c',
        declaration: { type: 'number', label: 'Score', precision: 0 },
        path: 'fields.score__c.precision',
        /** The refused declaration, kept as stored. */
        kept: (f: any) => expect(f.precision).toBe(0),
    },
    {
        entry: 'field-option-value-repeated-refused',
        field: 'tier__c',
        declaration: {
            type: 'select', label: 'Tier',
            options: [{ label: 'Gold', value: 'gold' }, { label: 'Silver', value: 'silver' }, { label: 'Gold (old)', value: 'gold' }],
        },
        path: 'fields.tier__c.options.2.value',
        kept: (f: any) => expect((f.options ?? []).map((o: any) => o.value)).toEqual(['gold', 'silver', 'gold']),
    },
] as const;

describe('[#39401] a stored object_extension row a v19 FieldSchema narrowing refuses is registered at boot, never dropped', () => {
    for (const c of CASES) {
        describe(c.entry, () => {
            const body = () => ({
                extend: TARGET,
                fields: { region__c: { type: 'text', label: 'Region' }, [c.field]: c.declaration },
            });

            it('the row registers: every field it adds is in the registry and on the object read, the refused one as stored', async () => {
                const rig = await boot();
                await rig.storeLegacyRow(body());
                const { errorLines } = captureConsole();

                const result = await rig.protocol.loadMetaFromDb();

                expect(result.errors, errorLines.join('\n')).toBe(0);
                expect(rig.extenders()).toEqual([PAIR]);
                const registered = rig.registryFields();
                expect(Object.keys(registered)).toEqual(expect.arrayContaining(['name', 'region__c', c.field]));
                c.kept(registered[c.field]);
                const served = await rig.servedFields();
                expect(Object.keys(served)).toEqual(expect.arrayContaining(['region__c', c.field]));
            }, 60_000);

            it('one error-level [metadata_spec_invalid] line names the row, the path and the entry id; no hydrate-failure line contradicts it', async () => {
                const rig = await boot();
                await rig.storeLegacyRow(body());
                const { errorLines, warnLines } = captureConsole();

                await rig.protocol.loadMetaFromDb();

                const lines = errorLines.filter((l) => l.includes('[metadata_spec_invalid]'));
                expect(lines, errorLines.join('\n')).toHaveLength(1);
                expect(lines[0]).toContain(`${TYPE}/${TARGET}`);
                expect(lines[0]).toContain(PAIR);
                expect(lines[0]).toContain(c.path);
                expect(lines[0]).toContain(c.entry);
                expect(lines[0]).toContain(`PUT /api/v1/meta/${TYPE}/${TARGET}`);
                // The generic `warn` and the hydrate failure are the two lines that used to say opposite things.
                expect(warnLines.filter((l) => l.includes(`${TYPE}/${TARGET}`))).toEqual([]);
            }, 60_000);

            it('writes stay gated: a re-save of the same body is still refused 422 at the path', async () => {
                const rig = await boot();
                await rig.storeLegacyRow(body());
                captureConsole();
                await rig.protocol.loadMetaFromDb();

                let caught: any;
                try {
                    await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: body(), packageId: PAIR });
                } catch (e) {
                    caught = e;
                }
                expect(caught, 'the save was admitted').toBeDefined();
                expect(caught.status).toBe(422);
                expect((caught.issues ?? []).map((i: any) => i.path)).toContain(c.path);
            }, 60_000);
        });
    }

    // [#39401 S1] A row the REGISTRY refuses gets one not-registered line, never
    // the "Registered anyway" receipt followed by a contradiction.
    const NOT_REGISTERED = [
        {
            label: 'a field with no `type` (the registry refuses the whole contribution)',
            body: { extend: TARGET, fields: { region__c: { type: 'text', label: 'Region' }, score__c: { label: 'Score', precision: 0 } } },
        },
    ] as const;
    for (const c of NOT_REGISTERED) {
        it(`a row the registry does not take — ${c.label} — prints ONE not-registered error line and no receipt`, async () => {
            const rig = await boot();
            await rig.storeLegacyRow(c.body as Record<string, unknown>);
            const { errorLines, warnLines } = captureConsole();

            const result = await rig.protocol.loadMetaFromDb();

            expect(result.errors).toBe(1);
            // The pair's layer holds the mark that the row counts as not read, and nothing of the row.
            const def = rig.engine.registry.getObjectContributors(TARGET)
                .find((c: any) => c.ownership === 'extend')?.definition as Record<string, unknown> | undefined;
            expect(def, 'no extend layer stands for the pair').toBeDefined();
            const { name: _name, ...layer } = def!;
            expect(Object.keys(layer).filter((key) => !key.startsWith('_'))).toEqual([]);
            expect(layer).toMatchObject({ _unreadableBody: true, _provenance: 'org' });
            expect(Object.keys(rig.registryFields())).not.toContain('region__c');
            const named = [...errorLines, ...warnLines].filter((l) => l.includes(`${TYPE}/${TARGET}`));
            expect(named, [...errorLines, ...warnLines].join('\n')).toHaveLength(1);
            expect(errorLines.filter((l) => l.includes(`${TYPE}/${TARGET}`))).toHaveLength(1);
            expect(named[0]).toContain('[metadata_extension_not_registered]');
            expect(named[0]).toContain('is NOT registered');
            expect(named[0]).not.toContain('Registered anyway');
            expect(named[0]).toContain(`PUT /api/v1/meta/${TYPE}/${TARGET}`);
        }, 60_000);
    }

    // [ADR-0168 D4.7] A pair row with no `extend` is not dropped as not
    // registered: its target is the row's name, and it is served closed.
    it('a pair row with no `extend` is served closed under its row name: one unreadable error line, no receipt, its fields absent', async () => {
        const rig = await boot();
        await rig.storeLegacyRow({ fields: { region__c: { type: 'text', label: 'Region' } } });
        const { errorLines, warnLines } = captureConsole();

        const result = await rig.protocol.loadMetaFromDb();

        expect(result).toMatchObject({ errors: 0, invalid: 1 });
        expect(rig.extenders()).toEqual([PAIR]);
        expect(Object.keys(rig.registryFields())).not.toContain('region__c');
        expect((rig.engine.registry.getObject(TARGET) as any)?.sharingModel).toBe('private');
        const named = [...errorLines, ...warnLines].filter((l) => l.includes(`${TYPE}/${TARGET}`));
        expect(named, [...errorLines, ...warnLines].join('\n')).toHaveLength(1);
        expect(errorLines.filter((l) => l.includes(`${TYPE}/${TARGET}`))).toHaveLength(1);
        expect(named[0]).toContain('[metadata_extension_unreadable]');
        expect(named[0]).not.toContain('Registered anyway');
        expect(named[0]).toContain(`DELETE /api/v1/meta/${TYPE}/${TARGET}`);
    }, 60_000);

    // [#39401 S2] Writes stay gated, a restore included: a rollback to a stored
    // version the current schema refuses is not served by the write-through.
    it('a rollback to a stored version a narrowing refuses is not registered by the write-through', async () => {
        const rig = await boot();
        const clean = { extend: TARGET, fields: { region__c: { type: 'text', label: 'Region' } } };
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: clean, packageId: PAIR });
        await rig.protocol.saveMetaItem({ type: TYPE, name: TARGET, item: { ...clean, label: 'Account' }, packageId: PAIR });
        const history = ((await rig.engine.find('sys_metadata_history', { where: { type: TYPE, name: TARGET }, context: { isSystem: true } })) ?? []) as any[];
        const oldest = history.reduce((a, b) => (Number(a.version) <= Number(b.version) ? a : b));
        // A version stored before the narrowing landed.
        const refused = { ...clean, fields: { ...clean.fields, score__c: { type: 'number', label: 'Score', precision: 0 } } };
        await rig.engine.update('sys_metadata_history', { id: oldest.id, metadata: JSON.stringify(refused) }, { context: { isSystem: true } } as any);
        const { warnLines, errorLines } = captureConsole();

        await rig.protocol.rollbackMetaItem({ type: TYPE, name: TARGET, toVersion: Number(oldest.version) }).catch(() => undefined);

        expect(Object.keys(rig.registryFields()), [...warnLines, ...errorLines].join('\n')).not.toContain('score__c');
    }, 60_000);

    it('CONTROL — a row the schema admits registers with no line', async () => {
        const rig = await boot();
        await rig.storeLegacyRow({ extend: TARGET, fields: { region__c: { type: 'text', label: 'Region' } } });
        const { errorLines, warnLines } = captureConsole();

        const result = await rig.protocol.loadMetaFromDb();

        expect(result).toMatchObject({ errors: 0, invalid: 0 });
        expect(Object.keys(rig.registryFields())).toContain('region__c');
        expect([...errorLines, ...warnLines].filter((l) => l.includes(`${TYPE}/${TARGET}`))).toEqual([]);
    }, 60_000);
});
