// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35120] The dispatcher's `/meta` doors, for a type segment spelled like an
 * inherited object property (`constructor`, `toString`, `__proto__`), read
 * against `fieldz` at the SAME door.
 *
 * The card's rule: such a segment "is an unknown metadata type, and is refused
 * `400 INVALID_REQUEST` exactly as `fieldz` is". `fieldz` is the control: each
 * case reads what `fieldz` answers at the door first, then holds the inherited
 * name to that answer. Measured here:
 *
 *   door                   | `fieldz` and an inherited name, alike
 *   ---------------------- | -------------------------------------------------
 *   `GET    /meta/:type`   | 400 INVALID_REQUEST (`refuseUnknownMetaListType`)
 *   `PUT    /meta/:t/:n`   | 400 INVALID_REQUEST (the protocol's save verdict)
 *   `GET    /meta/:t/:n`   | 404 RESOURCE_NOT_FOUND (an invented type's item read)
 *   `DELETE /meta/:t/:n`   | 405 METHOD_NOT_ALLOWED (this door deletes nothing)
 *
 * `RestServer`'s doors are pinned beside this one
 * (`packages/rest/src/meta-inherited-name-unknown-type-35120.test.ts`).
 *
 * Driven through the real `HttpDispatcher` over a real store: better-sqlite3
 * `:memory:`, the real `sys_metadata*` objects and a real
 * `ObjectStackProtocolImplementation`. The stub is the auth boundary
 * (`timedResolveExecutionContext`).
 *
 * ⚠️ `@objectstack/metadata-protocol` and `@objectstack/spec` resolve to their
 * `dist/`: rebuild them before reading a result here.
 *
 * Every assertion reads the wire `status` and the ADR-0112 `code` together.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
// Pays `@objectstack/metadata`'s first load at collection, never inside a clocked case
// (the source under test imports it lazily; `check:test-source-alias`).
import '@objectstack/metadata';

import { HttpDispatcher } from '../http-dispatcher.js';

/** `registry.registerObject` requires a package id (see the sibling real-stack tests). */
const TEST_PACKAGE_ID = 'objectstack-test';
const NAME = 'probe_item';

/** The control: a name in no spelling map, no registry and no store. */
const CONTROL = 'fieldz';
/** Names every plain object inherits, the card's class. */
const INHERITED = ['constructor', 'toString', '__proto__'];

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
    engine.registry.installPackage({ id: TEST_PACKAGE_ID, name: TEST_PACKAGE_ID, version: '1.0.0' } as any, 'code');
    await engine.syncSchemas();
    const protocol = new ObjectStackProtocolImplementation(engine as any);

    const services: Record<string, unknown> = { protocol, objectql: engine };
    const resolve = (name: string): unknown => services[name] ?? null;
    const kernel: any = { getService: resolve, getServiceAsync: async (name: string) => resolve(name), context: { getService: resolve } };
    const dispatcher = new HttpDispatcher(kernel);
    // An author: `manage_metadata` reaches every door below.
    (dispatcher as any).timedResolveExecutionContext = async () => ({ userId: 'u_author', systemPermissions: ['manage_metadata'] });

    const call = async (method: string, path: string, body?: unknown) => {
        const res = await dispatcher.dispatch(method, path, body, {}, { request: { headers: {} } } as any);
        return { status: res.response?.status, code: res.response?.body?.error?.code, body: res.response?.body };
    };
    const storedRows = async () => (await engine.find('sys_metadata', {})) ?? [];
    return { call, storedRows };
}

describe('[#35120] dispatcher /meta doors: an inherited object-property name answers what `fieldz` answers', () => {
    it.each(INHERITED)('GET /meta/%s (list) is refused 400 INVALID_REQUEST, as `fieldz` is', async (type) => {
        const { call } = await boot();
        const control = await call('GET', `/meta/${CONTROL}`);
        expect([control.status, control.code]).toEqual([400, 'INVALID_REQUEST']);

        const answer = await call('GET', `/meta/${type}`);
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(String(answer.body?.error?.message)).toContain(`'${type}' is not a metadata type`);
    });

    it.each(INHERITED)('PUT /meta/%s/:name is refused 400 INVALID_REQUEST, as `fieldz` is, and writes nothing', async (type) => {
        const { call, storedRows } = await boot();
        const control = await call('PUT', `/meta/${CONTROL}/${NAME}`, { name: NAME });
        expect([control.status, control.code]).toEqual([400, 'INVALID_REQUEST']);

        const answer = await call('PUT', `/meta/${type}/${NAME}`, { name: NAME });
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(await storedRows()).toHaveLength(0);
    });

    it.each(INHERITED)('GET /meta/%s/:name answers 404 RESOURCE_NOT_FOUND, as `fieldz` does', async (type) => {
        const { call } = await boot();
        const control = await call('GET', `/meta/${CONTROL}/${NAME}`);
        expect([control.status, control.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);

        const answer = await call('GET', `/meta/${type}/${NAME}`);
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
    });

    it.each(INHERITED)('DELETE /meta/%s/:name answers 405 METHOD_NOT_ALLOWED, as `fieldz` does', async (type) => {
        const { call } = await boot();
        const control = await call('DELETE', `/meta/${CONTROL}/${NAME}`);
        expect([control.status, control.code]).toEqual([405, 'METHOD_NOT_ALLOWED']);

        const answer = await call('DELETE', `/meta/${type}/${NAME}`);
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
    });
});
