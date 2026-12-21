// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0106 D1 · #42472] A caller who cannot read a field does not receive its
// name from an `object_extension` read, as with the object document — on the
// DEFAULT `GET /meta/object_extension/:name` door, the cached arm
// (`enableCache` defaults to true), whose validator varies with what was
// withheld.

import { describe, expect, it, vi } from 'vitest';
import { ObjectSchemaMaskEvaluationError, type ObjectSchemaMaskPosture } from '@objectstack/metadata-core';
import { RestServer } from './rest-server';
// Paid at collection, not inside a case's clock: the routes' reach loads it lazily.
import '@objectstack/objectql';

const ACCOUNT = { name: 'account', fields: { name: { type: 'text' }, secret_score: { type: 'number' } } };

const EXTENSION = {
    name: 'account_ext',
    extend: 'account',
    fields: { tier: { type: 'text' }, hidden_rating: { type: 'number' } },
    fieldPatches: { secret_score: { label: 'Score' } },
    place: [{ field: 'hidden_rating', group: 'basic' }],
};

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const NOT_APPLICABLE = { kind: 'passthrough', reason: 'not-applicable' } as ObjectSchemaMaskPosture;
const ALL = ['name', 'secret_score', 'tier', 'hidden_rating'];

function mockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(), listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function mockRes() {
    const headers: Record<string, string> = {};
    return {
        headers,
        statusCode: 200,
        json: vi.fn(),
        send: vi.fn(),
        status: vi.fn(function (this: any, code: number) { this.statusCode = code; return this; }),
        header: vi.fn((name: string, value: string) => { headers[name] = value; }),
    };
}

/** A posture on `account` for a caller reading `readable` there (`undetermined` when it cannot be evaluated). */
function posture(readable: string[] | 'undetermined'): ObjectSchemaMaskPosture {
    if (readable === 'undetermined') return { kind: 'undetermined' };
    return { kind: 'project', readable: new Set(readable), relate: async () => undefined };
}

/** The cached door, for a caller whose posture on `account` is `account`. */
function boot(account: ObjectSchemaMaskPosture | 'fault') {
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => (type === 'object' ? [copy(ACCOUNT)] : [])),
        getMetaItem: vi.fn(async ({ type, name }: any) => ({ type, name, item: copy(EXTENSION), lock: 'none' })),
        getMetaItemCached: vi.fn(async () => ({
            data: copy(EXTENSION),
            etag: { value: 'shared-validator', weak: false },
            cacheControl: { directives: ['private', 'no-cache'] },
            notModified: false,
        })),
    };
    const rest = new RestServer(mockServer() as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: [] });
    (rest as any).resolveObjectMasker = async (_env: unknown, _req: unknown, type: string) => async (name: string) => {
        if (type !== 'object' || name !== 'account') return NOT_APPLICABLE;
        if (account === 'fault') throw new ObjectSchemaMaskEvaluationError('account', new Error('unevaluable'));
        return account;
    };
    rest.registerRoutes();
    const route = (rest as any).getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
    return { route, protocol };
}

async function read(account: ObjectSchemaMaskPosture | 'fault', headers: Record<string, string> = {}, type = 'object_extension') {
    const { route, protocol } = boot(account);
    const res = mockRes();
    await route.handler({ params: { type, name: 'account_ext' }, query: {}, headers }, res);
    expect(protocol.getMetaItemCached).toHaveBeenCalled();
    return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0], etag: res.headers.ETag };
}

describe('[#42472] the cached object_extension read withholds the names a caller cannot read', () => {
    it('a denied name is gone from the served item', async () => {
        const { status, body } = await read(posture(['name', 'tier']));
        expect(status).toBe(200);
        expect(JSON.stringify(body.item)).not.toMatch(/secret_score|hidden_rating/);
        expect(Object.keys(body.item.fields)).toEqual(['tier']);
    });

    it('the plural spelling `object_extensions`, which the protocol resolves to the type, is projected the same way', async () => {
        const { status, body } = await read(posture(['name', 'tier']), {}, 'object_extensions');
        expect(status).toBe(200);
        expect(JSON.stringify(body.item)).not.toMatch(/secret_score|hidden_rating/);
        expect(Object.keys(body.item.fields)).toEqual(['tier']);
    });

    it('a caller who reads every name is served the cached item unchanged, under the protocol validator', async () => {
        const { body, etag } = await read(posture(ALL));
        expect(body.item).toEqual(EXTENSION);
        expect(etag).toBe('"shared-validator"');
        expect((await read(posture(ALL), { 'if-none-match': etag! })).status).toBe(304);
    });

    it('two callers denied different names are handed different validators, and neither revalidates the other', async () => {
        const reader = await read(posture(ALL));
        const denied = await read(posture(['name', 'tier']));
        expect(denied.etag).toBeDefined();
        expect(denied.etag).not.toBe(reader.etag);
        const crossed = await read(posture(['name', 'tier']), { 'if-none-match': reader.etag! });
        expect(crossed.status).toBe(200);
        expect(JSON.stringify(crossed.body.item)).not.toMatch(/secret_score|hidden_rating/);
        expect((await read(posture(['name', 'tier']), { 'if-none-match': denied.etag! })).status).toBe(304);
    });

    it('fails closed on an undetermined posture on the extended object', async () => {
        const { body } = await read(posture('undetermined'));
        expect(body.item.fields).toEqual({});
        expect(JSON.stringify(body.item)).not.toMatch(/secret_score|hidden_rating|tier/);
    });

    it('answers the field-visibility fault when the extended object cannot be evaluated', async () => {
        const { status, body } = await read('fault');
        expect(status).toBe(503);
        expect(JSON.stringify(body)).toContain('FIELD_VISIBILITY_UNRESOLVED');
        expect(JSON.stringify(body)).not.toMatch(/secret_score|hidden_rating/);
    });
});

describe('[ADR-0106, ruling record 6787890900] the cached object_extension read follows its extended object', () => {
    const hidden = (fields: ObjectSchemaMaskPosture = posture(['name', 'tier'])): ObjectSchemaMaskPosture =>
        ({ kind: 'hidden', fields } as ObjectSchemaMaskPosture);

    /** The same caller's read of the extended object itself, on the same door. */
    async function readObject(account: ObjectSchemaMaskPosture) {
        const { route } = boot(account);
        const res = mockRes();
        await route.handler({ params: { type: 'object', name: 'account' }, query: {}, headers: {} }, res);
        return { status: res.statusCode, body: res.json.mock.calls.at(-1)?.[0] };
    }

    for (const type of ['object_extension', 'object_extensions']) {
        it(`${type}: an extension of a hidden object answers exactly as the object read answers that object`, async () => {
            const extension = await read(hidden(), {}, type);
            const object = await readObject(hidden());
            expect(extension.status).toBe(404);
            expect(extension.body).toEqual(object.body);
            expect(object.status).toBe(404);
            expect(extension.etag).toBeUndefined();
        });
    }

    it('no validator a served caller holds revalidates for a hidden caller', async () => {
        const reader = await read(posture(ALL));
        const denied = await read(posture(['name', 'tier']));
        for (const etag of [reader.etag!, denied.etag!]) {
            const crossed = await read(hidden(), { 'if-none-match': etag });
            expect(crossed.status).toBe(404);
            expect(JSON.stringify(crossed.body)).not.toMatch(/tier|secret_score|hidden_rating/);
        }
    });

    it('hidden with an undetermined field half is still absent (fail closed)', async () => {
        expect((await read(hidden({ kind: 'undetermined' }))).status).toBe(404);
    });
});
