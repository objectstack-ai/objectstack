// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35120] A `/meta` type segment spelled like an inherited object property
 * (`constructor`, `toString`, `__proto__`) at each `RestServer` door, read
 * against `fieldz` at the SAME door.
 *
 * The card's rule: such a segment "is an unknown metadata type, and is refused
 * `400 INVALID_REQUEST` exactly as `fieldz` is". `fieldz` is the control, so
 * every case below reads what `fieldz` answers at that door first and then
 * reads the inherited name against it. `fieldz` does not answer `400` at every
 * door, so neither can an inherited name: the single-item read answers `404
 * RESOURCE_NOT_FOUND` for an invented type (`meta-item-read-gate.ts`, "Not the
 * single-item doors"), and the delete answers `200` "nothing to delete".
 *
 * ## What each door answers, measured here
 *
 *   door                         | `fieldz`                 | inherited name
 *   ---------------------------- | ------------------------ | ------------------------------
 *   `GET  /meta/:type`           | 400 INVALID_REQUEST      | 400 INVALID_REQUEST (#35120)
 *   `PUT  /meta/:type/:name`     | 400 INVALID_REQUEST      | 400 INVALID_REQUEST (#35120)
 *   `GET  /meta/:type/:name`     | 404 RESOURCE_NOT_FOUND   | 404 RESOURCE_NOT_FOUND (#40481)
 *   `DELETE /meta/:type/:name`   | 200 nothing to delete    | 200 nothing to delete (#40481)
 *   `POST /meta/:type/:name/publish` | 404 NO_DRAFT         | 404 NO_DRAFT (#40481)
 *   `GET  /meta/:type/:name/diff`    | 200 empty diff       | 200 empty diff (#40481)
 *
 * The last two rows were a residue of #35120: the spelling verdict in
 * `@objectstack/spec` (`metadata-url-spelling.ts`) let both doors past, and
 * `@objectstack/metadata-protocol` then indexed the manifest collection maps
 * (`PLURAL_TO_SINGULAR` / `SINGULAR_TO_PLURAL`) with the raw segment
 * (`readItemActiveRows`, `deleteMetaItem`'s `singularTypeForRepo`). Those are
 * plain objects, so the lookup answered `Object` or a prototype method, the
 * store refused the non-string filter and both doors answered 503 SERVICE_UNAVAILABLE
 * with nothing read, written or deleted. #40481 folds the segment by own key
 * (`pluralToSingular`, `singularToPlural`, `otherCollectionSpelling`), so an
 * inherited name is an unknown word there too and both rows answer what
 * `fieldz` answers.
 *
 * The publish and diff rows were the same residue one table further on. The
 * publish read the draftable verdict and the draft address with the raw
 * `PLURAL_TO_SINGULAR` index and answered 503 SERVICE_UNAVAILABLE; the diff
 * looked the type's redactor up in `@objectstack/spec`'s built-in redactor
 * table by raw index, ran the `Object` function it found as a redactor and
 * answered 500 INTERNAL_ERROR. Both now read by own key.
 *
 * Before the spelling fix (measured by reverting it): both list and save rows
 * answered 503 SERVICE_UNAVAILABLE, and the item read and delete rows 500
 * INTERNAL_ERROR.
 *
 * Driven on the real stack: a better-sqlite3 `:memory:` engine, the real
 * `sys_metadata*` objects, a real `ObjectStackProtocolImplementation` and the
 * real routes. The stub is the auth boundary (`resolveExecCtx`).
 *
 * ⚠️ `@objectstack/metadata-protocol` and `@objectstack/spec` resolve to their
 * `dist/`: rebuild them before reading a result here.
 *
 * Every refusal is read by the wire `status` and the ADR-0112 `code` together.
 * The DELETE rows are not refusals: they read the `status` and the body
 * (`success: true`, `reset: false`) and that no row was stored.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { SysMetadata, SysMetadataHistoryObject, SysMetadataAuditObject } from '@objectstack/platform-objects/metadata';
import { RestServer } from './rest-server.js';

/** `registry.registerObject` requires a package id (see the sibling real-stack tests). */
const TEST_PACKAGE_ID = 'objectstack-test';
const META = '/api/v1/meta';
const LIST = `${META}/:type`;
const ITEM = `${META}/:type/:name`;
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

function createMockServer() {
    const noop = () => {};
    return { get: noop, post: noop, put: noop, delete: noop, patch: noop, use: noop, listen: async () => {}, close: async () => {} };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = (code: number) => { res.statusCode = code; return res; };
    res.json = (body: any) => { res.body = body; return res; };
    res.send = () => res;
    res.end = () => res;
    res.header = () => res;
    res.setHeader = () => {};
    res.write = () => true;
    return res;
}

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
    const config = { api: { requireAuth: false }, metadata: { enableCache: false } };
    const rest: any = new RestServer(createMockServer() as any, protocol as any, config as any);
    // An author: `manage_metadata` reaches every door below.
    rest.resolveExecCtx = async () => ({ userId: 'u_author', systemPermissions: ['manage_metadata'] });
    rest.registerRoutes();

    const call = async (method: string, routePath: string, params: Record<string, string>, body?: unknown) => {
        const route = rest.getRoutes().find((r: any) => r.method === method && r.path === routePath);
        if (!route) throw new Error(`${method} ${routePath} is not registered`);
        const res = makeRes();
        await route.handler({ method, headers: {}, query: {}, params, body }, res);
        // RestServer's list and write refusals carry `code` at the top; the
        // item read's 404 nests it under `error` (ADR-0112's nested form).
        return { status: res.statusCode as number, code: res.body?.code ?? res.body?.error?.code, body: res.body };
    };
    const storedRows = async () => (await engine.find('sys_metadata', {})) ?? [];
    return { call, storedRows };
}

describe('[#35120] RestServer /meta doors: an inherited object-property name answers what `fieldz` answers', () => {
    it.each(INHERITED)('GET /meta/%s (list) is refused 400 INVALID_REQUEST, as `fieldz` is', async (type) => {
        const { call } = await boot();
        const control = await call('GET', LIST, { type: CONTROL });
        expect([control.status, control.code]).toEqual([400, 'INVALID_REQUEST']);

        const answer = await call('GET', LIST, { type });
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(String(answer.body?.error)).toContain(`'${type}' is not a metadata type`);
    });

    it.each(INHERITED)('PUT /meta/%s/:name is refused 400 INVALID_REQUEST, as `fieldz` is, and writes nothing', async (type) => {
        const { call, storedRows } = await boot();
        const control = await call('PUT', ITEM, { type: CONTROL, name: NAME }, { name: NAME });
        expect([control.status, control.code]).toEqual([400, 'INVALID_REQUEST']);

        const answer = await call('PUT', ITEM, { type, name: NAME }, { name: NAME });
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(await storedRows()).toHaveLength(0);
    });
});

describe('[#40481] the single-item read and the delete answer what `fieldz` answers', () => {
    // #40481 closed the #35120 residue: `@objectstack/metadata-protocol` now
    // folds the raw segment through the own-key `pluralToSingular` /
    // `singularToPlural` instead of indexing `PLURAL_TO_SINGULAR` /
    // `SINGULAR_TO_PLURAL` with it, so an inherited member is an unknown word
    // there too and each door answers what it answers for `fieldz`.
    it.each(INHERITED)('GET /meta/%s/:name answers 404 RESOURCE_NOT_FOUND, as `fieldz` does', async (type) => {
        const { call } = await boot();
        const control = await call('GET', ITEM, { type: CONTROL, name: NAME });
        expect([control.status, control.code]).toEqual([404, 'RESOURCE_NOT_FOUND']);

        const answer = await call('GET', ITEM, { type, name: NAME });
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(answer.body?.item).toBeUndefined();
    });

    it.each(INHERITED)('DELETE /meta/%s/:name answers 200 nothing to delete, as `fieldz` does, and deletes nothing', async (type) => {
        const { call, storedRows } = await boot();
        const control = await call('DELETE', ITEM, { type: CONTROL, name: NAME });
        expect(control.status).toBe(200);
        expect(control.body).toMatchObject({ success: true, reset: false });

        const answer = await call('DELETE', ITEM, { type, name: NAME });
        expect(answer.status).toBe(control.status);
        expect(answer.body).toMatchObject({ success: true, reset: false });
        expect(await storedRows()).toHaveLength(0);
    });
});

describe('[#40481] the publish and the diff answer what `fieldz` answers', () => {
    const PUBLISH = `${ITEM}/publish`;
    const DIFF = `${ITEM}/diff`;

    it.each(INHERITED)('POST /meta/%s/:name/publish answers 404 NO_DRAFT, as `fieldz` does, and writes nothing', async (type) => {
        const { call, storedRows } = await boot();
        const control = await call('POST', PUBLISH, { type: CONTROL, name: NAME }, {});
        expect([control.status, control.code]).toEqual([404, 'NO_DRAFT']);

        const answer = await call('POST', PUBLISH, { type, name: NAME }, {});
        expect([answer.status, answer.code]).toEqual([control.status, control.code]);
        expect(await storedRows()).toHaveLength(0);
    });

    it.each(INHERITED)('GET /meta/%s/:name/diff answers 200 with the body `fieldz` gets', async (type) => {
        const { call } = await boot();
        const control = await call('GET', DIFF, { type: CONTROL, name: NAME });
        expect(control.status).toBe(200);

        const answer = await call('GET', DIFF, { type, name: NAME });
        expect(answer.status).toBe(control.status);
        expect(answer.code).toBeUndefined();
        expect({ ...answer.body, type: undefined }).toEqual({ ...control.body, type: undefined });
    });
});
