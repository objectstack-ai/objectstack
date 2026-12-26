// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

// [#44111, ADR-0048 §3.3, ADR-0146 D2] crm ships the view `qa_obj.qa_view` in
// code; hr, another package that depends on nothing, holds a published row of
// that literal name of its own. That row is hr's own view: the list naming hr
// and the read naming hr serve it under hr's `_packageId`, and the list naming
// no package has one entry for each holder. Before, both reads naming hr
// served it under crm's stamp (the artifact lookup at hr falls back to crm's
// artifact), and the list naming no package left hr's row out.
//
// Real ObjectQL + SqlDriver (better-sqlite3) + the real protocol, because the
// stamp comes from the artifact registry and the stored row together. Every
// case runs in both registration orders: crm's artifact registered before the
// stored rows hydrate, and after.
//
// Controls, which must keep crm's stamp: a row of crm's customization pair
// (`com.qa.crm.custom`) and a row of a package that depends on crm (ADR-0146
// D2) are customizations of crm's view, not views of their own; and a row
// bound to an App whose module ships the view (ADR-0130 D4) overlays the
// module's view and keeps the module's stamp.

import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadataAuditObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { getMetadataCreateSeed } from '@objectstack/spec/kernel';

const CASE_MS = 60_000;
const CRM = 'com.qa.crm', HR = 'com.qa.hr', PAIR = 'com.qa.crm.custom', DEP = 'com.qa.dep';
/** An App that ships nothing, and its module, which declares the App and ships `VIEW` (ADR-0130 D4). */
const SUITE = 'com.qa.suite', MODULE = 'com.qa.suite.service';
const VIEW = 'qa_obj.qa_view';
const ORDERS = ['shipped first', 'shipped last'] as const;
type Order = (typeof ORDERS)[number];

let cleanup: Array<() => unknown> = [];
afterEach(async () => {
    for (const step of cleanup.reverse()) await step();
    cleanup = [];
});

const viewBody = (label: string) => ({
    ...(getMetadataCreateSeed('view') as Record<string, unknown>),
    name: VIEW, label, object: 'qa_obj',
    config: { type: 'grid', columns: [], data: { provider: 'object', object: 'qa_obj' } },
});

/**
 * A protocol over a fresh SQLite file, with crm, hr, crm's pair and a package
 * depending on crm installed; `rows` are stored as published rows of `VIEW`,
 * each bound to its package, and crm's artifact registers `order`.
 */
async function compose(order: Order, rows: ReadonlyArray<readonly [string, string]>, shipper: string = CRM) {
    const dir = mkdtempSync(join(tmpdir(), 'os-44111-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const driver = new SqlDriver({ client: 'better-sqlite3', connection: { filename: join(dir, 'meta.sqlite') }, useNullAsDefault: true });
    const objects = [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject] as any[];
    await driver.initObjects(objects);
    const engine = new ObjectQL();
    engine.registerDriver(driver as any, true);
    await engine.init();
    cleanup.push(() => engine.destroy());
    for (const object of objects) engine.registry.registerObject(object, 'com.objectstack.platform');
    const protocol: any = new ObjectStackProtocolImplementation(engine as any, () => new Map() as any, undefined, 'package-author');
    for (const [id, namespace, dependencies] of [
        [CRM, 'crm', undefined], [HR, 'hr', undefined],
        [PAIR, 'crm_custom', { [CRM]: '^1.0.0' }], [DEP, 'dep', { [CRM]: '^1.0.0' }],
    ] as const) {
        await protocol.installPackage({ manifest: { id, name: namespace, namespace, version: '1.0.0', type: 'app', ...(dependencies ? { dependencies } : {}) } });
    }
    await protocol.installPackage({ manifest: { id: SUITE, name: 'suite', namespace: 'suite', version: '1.0.0', type: 'app' } });
    await protocol.installPackage({ manifest: { id: MODULE, name: 'suite-service', namespace: 'suite', version: '1.0.0', type: 'module', dependencies: { [SUITE]: '^1.0.0' } } });
    const ship = () => engine.registry.registerItem('view' as any, viewBody(shipper === CRM ? 'shipped by crm' : 'shipped by module') as any, 'name' as any, shipper);
    if (order === 'shipped first') ship();
    for (const [pkg, label] of rows) {
        await (engine as any).insert('sys_metadata', {
            type: 'view', name: VIEW, package_id: pkg, state: 'active',
            metadata: JSON.stringify(viewBody(label)), version: 1, checksum: `sha256:${label}`,
        }, { context: { isSystem: true } });
    }
    await protocol.loadMetaFromDb();
    if (order === 'shipped last') ship();
    const stamp = (item: any) => `${item?.label}@${item?._packageId}`;
    return {
        protocol,
        /** Each entry of `VIEW` the list answers, as `label@_packageId`. */
        list: async (packageId?: string): Promise<string[]> =>
            (await protocol.getMetaItems({ type: 'view', ...(packageId ? { packageId } : {}) })).items
                .filter((item: any) => item.name === VIEW).map(stamp),
        /** The item the read by name answers, as `label@_packageId`. */
        read: async (packageId?: string): Promise<string> =>
            stamp((await protocol.getMetaItem({ type: 'view', name: VIEW, ...(packageId ? { packageId } : {}) })).item),
    };
}

describe('[#44111] a package\'s own published view of a name another package ships', () => {
    for (const order of ORDERS) {
        it(`the list and the read naming hr serve hr's own view under hr's stamp, and the list naming no package lists each holder (${order})`, async () => {
            const { list, read } = await compose(order, [[HR, 'hr own']]);
            expect(await list(HR)).toEqual([`hr own@${HR}`]);
            expect(await read(HR)).toBe(`hr own@${HR}`);
            expect(await list()).toEqual([`shipped by crm@${CRM}`, `hr own@${HR}`]);
            // crm's own reads are answered as before.
            expect(await list(CRM)).toEqual([`shipped by crm@${CRM}`]);
            expect(await read(CRM)).toBe(`shipped by crm@${CRM}`);
        }, CASE_MS);

        it(`a view saved naming hr is hr's own view (${order})`, async () => {
            const { protocol, list, read } = await compose(order, []);
            await protocol.saveMetaItem({ type: 'view', name: VIEW, packageId: HR, item: viewBody('hr saved') });
            expect(await list(HR)).toEqual([`hr saved@${HR}`]);
            expect(await read(HR)).toBe(`hr saved@${HR}`);
            expect(await list()).toEqual([`shipped by crm@${CRM}`, `hr saved@${HR}`]);
        }, CASE_MS);

        it(`a row of crm's customization pair or of a package depending on crm keeps crm's stamp (${order})`, async () => {
            const { list, read } = await compose(order, [[PAIR, 'pair row'], [DEP, 'dep row']]);
            expect(await list(PAIR)).toEqual([`pair row@${CRM}`]);
            expect(await read(PAIR)).toBe(`pair row@${CRM}`);
            expect(await list(DEP)).toEqual([`dep row@${CRM}`]);
            expect(await read(DEP)).toBe(`dep row@${CRM}`);
            expect(await list()).toEqual([`shipped by crm@${CRM}`]);
        }, CASE_MS);

        it(`CONTROL: a row bound to the App a shipping module is composed into overlays the module's view, served at the module (${order})`, async () => {
            const { list, read } = await compose(order, [[SUITE, 'app row']], MODULE);
            expect(await list(SUITE)).toEqual([`app row@${MODULE}`]);
            expect(await read(SUITE)).toBe(`app row@${MODULE}`);
            // One entry, the module's: the App's row is no holder of its own (which body the
            // bare list picks by registration order is the read's as before, not pinned here).
            expect((await list()).map((entry) => entry.split('@')[1])).toEqual([MODULE]);
        }, CASE_MS);
    }
});
