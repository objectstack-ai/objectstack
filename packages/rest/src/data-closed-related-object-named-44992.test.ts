// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#44992] A list filtered by a related object that is not served names THAT
 * object in the answer's `object`, on the REST door over a real engine,
 * protocol and HTTP server: the exposure codes did, the disabled package's
 * `404 OBJECT_PACKAGE_DISABLED` named the LISTED object beside a sentence
 * naming the related one. The console's list tells whose refusal it is by that
 * member (`refusedRelatedCondition`).
 *
 * Controls: the listed object itself closed, or in a disabled package, is still
 * the one named, and a served related object still filters.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { SysMetadataAuditObject, SysMetadataCommitObject, SysMetadataHistoryObject, SysMetadataObject } from '@objectstack/metadata-core';
import { ObjectQL } from '@objectstack/objectql';
import { SqlDriver } from '@objectstack/driver-sql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { HonoHttpServer } from '@objectstack/plugin-hono-server';
import { RestServer } from './rest-server.js';
import { installDefaultOrganization } from './default-organization.testkit.js';

const PACKAGE = { deals: 'com.test.crn-deals', parts: 'com.test.crn-parts', off: 'com.test.crn-off' };
const name = { name: 'name', type: 'text', label: 'Name' };
const lookup = (field: string, reference: string) => ({ name: field, type: 'lookup', label: field, reference });

const OBJECTS: Array<[string, Record<string, unknown>]> = [
    [PACKAGE.deals, {
        name: 'crn_deal', label: 'Deal',
        fields: { name, open: lookup('open', 'crn_open'), hidden: lookup('hidden', 'crn_hidden'), getonly: lookup('getonly', 'crn_getonly'), off: lookup('off', 'crn_off') },
    }],
    [PACKAGE.parts, { name: 'crn_open', label: 'Open', fields: { name, off: lookup('off', 'crn_off') } }],
    [PACKAGE.parts, { name: 'crn_hidden', label: 'Hidden', enable: { apiEnabled: false }, fields: { name } }],
    [PACKAGE.parts, { name: 'crn_getonly', label: 'Get only', enable: { apiMethods: ['get'] }, fields: { name } }],
    [PACKAGE.off, { name: 'crn_off', label: 'Off', fields: { name } }],
];

describe('[#44992] the REST data door names the related object a filter could not use', () => {
    let engine: ObjectQL;
    let app: { fetch: (request: Request) => Response | Promise<Response> };

    beforeAll(async () => {
        engine = new ObjectQL();
        engine.registerDriver(new SqlDriver({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true }), true);
        await engine.init();
        for (const id of Object.values(PACKAGE)) engine.registry.installPackage({ id, name: id, version: '1.0.0', type: 'app' } as any, 'code');
        // The exposure gate reads the listed object's `enable` through the metadata store.
        for (const object of [SysMetadataObject, SysMetadataHistoryObject, SysMetadataAuditObject, SysMetadataCommitObject]) engine.registry.registerObject(object as any, 'com.objectstack.metadata-objects', undefined, 'own');
        for (const [packageId, object] of OBJECTS) engine.registry.registerObject(object as any, packageId, undefined, 'own');
        await engine.syncSchemas();
        await installDefaultOrganization(engine);
        await engine.insert('crn_open', { id: 'o1', name: 'yes' });
        await engine.insert('crn_deal', { id: 'd1', name: 'one', open: 'o1' });
        await engine.insert('crn_deal', { id: 'd2', name: 'two' });
        engine.registry.disablePackage(PACKAGE.off);

        const server = new HonoHttpServer(0);
        const rest = new RestServer(server as any, new ObjectStackProtocolImplementation(engine as any) as any, { api: { requireAuth: false } } as any);
        (rest as any).resolveExecCtx = async () => ({ userId: 'u_crn' });
        rest.registerRoutes();
        app = server.getRawApp();
    });

    afterAll(async () => { await engine?.destroy(); });

    const list = async (object: string, filter?: unknown) => {
        const query = filter === undefined ? '' : `?filter=${encodeURIComponent(JSON.stringify(filter))}`;
        const response = await app.fetch(new Request(`http://local/api/v1/data/${object}${query}`));
        return { status: response.status, body: await response.json() as any };
    };
    const query = async (object: string, where: unknown) => {
        const response = await app.fetch(new Request(`http://local/api/v1/data/${object}/query`, {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ where }),
        }));
        return { status: response.status, body: await response.json() as any };
    };
    const named = (answer: { status: number; body: any }) => ({ status: answer.status, code: answer.body.code, object: answer.body.object });

    it.each([
        ['of a disabled package', { off: { name: 'x' } }, 404, 'OBJECT_PACKAGE_DISABLED', 'crn_off'],
        ['of a disabled package, two lookups away', { open: { off: { name: 'x' } } }, 404, 'OBJECT_PACKAGE_DISABLED', 'crn_off'],
        ['closed to the data API', { hidden: { name: 'x' } }, 404, 'OBJECT_API_DISABLED', 'crn_hidden'],
        ['whose methods leave the list out', { getonly: { name: 'x' } }, 405, 'OBJECT_API_METHOD_NOT_ALLOWED', 'crn_getonly'],
    ])('a related object %s', async (_what, where, status, code, object) => {
        for (const answer of [await list('crn_deal', where), await query('crn_deal', where)]) {
            expect(named(answer), JSON.stringify(answer.body)).toEqual({ status, code, object });
        }
    });

    it.each([
        ['of a disabled package', 'crn_off', 404, 'OBJECT_PACKAGE_DISABLED'],
        ['closed to the data API', 'crn_hidden', 404, 'OBJECT_API_DISABLED'],
        ['whose methods leave the list out', 'crn_getonly', 405, 'OBJECT_API_METHOD_NOT_ALLOWED'],
    ])('CONTROL: the listed object itself, %s, is the one named', async (_what, object, status, code) => {
        const answer = await list(object);
        expect(named(answer), JSON.stringify(answer.body)).toEqual({ status, code, object });
    });

    it('CONTROL: a served related object still filters', async () => {
        const answer = await list('crn_deal', { open: { name: 'yes' } });
        expect(answer.status, JSON.stringify(answer.body)).toBe(200);
        expect(answer.body.records.map((row: { id: string }) => row.id)).toEqual(['d1']);
    });
});
