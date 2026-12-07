// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#40125] The permission-set clone door's save is a CREATE, and it says so
 * (`createOnly`), on the REAL metadata save.
 *
 * The copy's save carried only the first-write pin (`parentVersion: null`),
 * which asks for no row of the written lifecycle: the published one. A
 * pending DRAFT of the new name in the landing package passed it, and the copy
 * was published beside that draft, whose later publish would replace the
 * copy. With `createOnly` the save refuses a row of the name in the landing
 * package in either lifecycle, so the door answers its own name-taken 409 and
 * nothing is stored.
 *
 * The rig: better-sqlite3 `:memory:`, the real `ObjectQL` engine with the real
 * `sys_metadata*` objects and a real `ObjectStackProtocolImplementation` (as
 * `automation-flow-clone-custom-package.test.ts` composes them). The source
 * set is read from a bound test catalog, which holds no row of the target
 * name: the draft is seen by the save alone. Asserted: the envelope (status
 * and code) and the rows read back from the store, never a sentence.
 */

// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case.
import '@objectstack/metadata';
import { afterEach, describe, expect, it } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { HttpDispatcher, type HttpProtocolContext } from '../http-dispatcher.js';
import { bindTestSecurityCatalog } from '../security/security-catalog.testkit.js';

/** `registry.registerObject` requires a package id. */
const TEST_PACKAGE_ID = 'objectstack-test';
/** A writable package the copy is told to land in. */
const EXT = { id: 'com.acme.ext', name: 'Ext', version: '1.0.0', type: 'module', namespace: 'ext' };
/** An environment-authored set granting on nothing: no object-reach question to answer. */
const SOURCE = { name: 'env_auditor', label: 'Env Auditor', objects: {} };

const liveEngines: ObjectQL[] = [];
afterEach(async () => {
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
    await engine.syncSchemas();
    (engine.registry as unknown as { logLevel: string }).logLevel = 'silent';
    engine.registry.installPackage(EXT as any, 'code');
    bindTestSecurityCatalog(engine, { permissions: [SOURCE] });

    const protocol = new ObjectStackProtocolImplementation(engine as any, () => new Map());
    const services: Record<string, unknown> = { protocol, objectql: engine, data: engine };
    const get = (name: string) => services[name] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (name: string) => get(name) };
    const dispatcher = new HttpDispatcher(kernel);
    const holder = { request: {}, environmentId: 'platform', executionContext: { userId: 'u_admin', positions: [], systemPermissions: ['manage_metadata'] } } as unknown as HttpProtocolContext;

    const clone = async (body: Record<string, unknown>) => {
        const res: any = await dispatcher.handleSecurity(`/permission-sets/${SOURCE.name}/clone`, 'POST', body, {}, holder);
        return { status: res?.response?.status, code: res?.response?.body?.error?.code, body: res?.response?.body };
    };
    /** Every stored row of a set, read back from the store. */
    const rows = async (name: string) => {
        const found = (await engine.find('sys_metadata', { where: { type: 'permission', name }, context: { isSystem: true } })) ?? [];
        return [...found].map((row: any) => ({ package_id: row.package_id ?? null, state: row.state, item: JSON.parse(String(row.metadata)) }));
    };
    return { protocol, clone, rows };
}

describe('[#40125] the permission-set clone is a create: a pending draft of the new name in the landing package takes it', () => {
    it('refuses the copy 409 RESOURCE_CONFLICT and leaves the draft as it was, with no published row beside it', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({
            type: 'permission', name: 'held_auditor', item: { name: 'held_auditor', label: 'Held draft', objects: {} }, mode: 'draft', packageId: EXT.id,
        } as any);
        const before = await rig.rows('held_auditor');
        expect(before.map((r) => [r.package_id, r.state])).toEqual([[EXT.id, 'draft']]);

        const answer = await rig.clone({ name: 'held_auditor', label: 'Copy over a draft', package: EXT.id });

        expect(answer.status, JSON.stringify(answer.body)).toBe(409);
        expect(answer.code).toBe('RESOURCE_CONFLICT');
        expect(await rig.rows('held_auditor')).toEqual(before);
    }, 60_000);

    it('CONTROL — a name the landing package holds no row of is copied and published there', async () => {
        const rig = await boot();
        await rig.protocol.saveMetaItem({
            type: 'permission', name: 'other_auditor', item: { name: 'other_auditor', label: 'Other draft', objects: {} }, mode: 'draft', packageId: EXT.id,
        } as any);

        const answer = await rig.clone({ name: 'fresh_auditor', label: 'Fresh copy', package: EXT.id });

        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect((await rig.rows('fresh_auditor')).map((r) => [r.package_id, r.state])).toEqual([[EXT.id, 'active']]);
    }, 60_000);
});
