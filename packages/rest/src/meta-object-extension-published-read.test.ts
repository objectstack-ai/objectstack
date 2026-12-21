// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [ADR-0106 D1 · #42472] A caller who cannot read a field does not receive its
// name from an `object_extension` read, as with the object document — on the
// REST `/meta/:type/:name/published` door, which answers what the plain read
// answers. (`/diff`, `/history` and `/audit` admit only an authoring caller,
// whom ADR-0106 D4 exempts from field projection.)

import { describe, expect, it, vi } from 'vitest';
// Loaded at module top so collection, not a clocked case, pays the transform
// of the dependency `rest-server.ts` reaches lazily (`check:test-source-alias`).
import '@objectstack/objectql';
import { ObjectSchemaMaskEvaluationError, type ObjectSchemaMaskPosture } from '@objectstack/metadata-core';
import { RestServer } from './rest-server.js';

const PUBLISHED = '/api/v1/meta/:type/:name/published';

const ACCOUNT = { name: 'account', fields: { name: { type: 'text' }, secret_score: { type: 'number' } } };

const EXTENSION = {
    name: 'account_ext',
    extend: 'account',
    fields: { tier: { type: 'text' }, hidden_rating: { type: 'number' } },
    fieldPatches: { secret_score: { label: 'Score' } },
    validations: [{ name: 'score_positive', type: 'script', condition: 'secret_score < 0', message: 'Positive' }],
    place: [
        { field: 'hidden_rating', group: 'basic' },
        { list: 'invoice', columns: ['number', 'margin'] },
    ],
};

const DENIED = /secret_score|hidden_rating|margin/;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** A posture on `account` for a caller reading `readable` there, and `invoice` per `invoiceReadable`. */
function posture(readable: string[] | 'undetermined', invoiceReadable?: string[]): ObjectSchemaMaskPosture {
    if (readable === 'undetermined') return { kind: 'undetermined' };
    return {
        kind: 'project',
        readable: new Set(readable),
        relate: async (object) => (object === 'invoice' && invoiceReadable ? new Set(invoiceReadable) : undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn(); res.send = vi.fn();
    return res;
}

/**
 * A server whose protocol holds the extension as its runtime-published overlay
 * and `account` as its one object; the caller's posture on `account` is
 * `account`, and every other object is not applicable.
 */
function readPublished(account: ObjectSchemaMaskPosture | 'mask-fault', type = 'object_extension', name = 'account_ext', store?: object) {
    const protocol = {
        getMetaItems: async ({ type }: any) => (String(type).startsWith('object_extension')
            ? { type, items: [clone(EXTENSION)] }
            : { type, items: [clone(ACCOUNT)] }),
        getMetaItemLayered: async ({ type, name }: any) => (name === 'account_ext' && String(type).startsWith('object_extension')
            ? { code: undefined, overlay: clone(EXTENSION), effective: clone(EXTENSION) }
            : { code: undefined, overlay: undefined, effective: undefined }),
    };
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest = new RestServer(server as any, protocol as any, { api: { requireAuth: false } } as any);
    (rest as any).resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: [] });
    (rest as any).resolveObjectMasker = async (_env: unknown, _req: unknown, metaType: string) =>
        async (objectName: string): Promise<ObjectSchemaMaskPosture> => {
            if (metaType !== 'object' || objectName !== 'account') return { kind: 'passthrough', reason: 'not-applicable' };
            if (account === 'mask-fault') {
                throw new ObjectSchemaMaskEvaluationError('account', new Error('security store down'));
            }
            return account;
        };
    // A code/package store, so a name with nothing published answers this door's 404.
    if (store) (rest as any).resolveMetadataService = async () => store;
    rest.registerRoutes();
    return async () => {
        const res = makeRes();
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === PUBLISHED);
        if (!route) throw new Error(`GET ${PUBLISHED} route not registered`);
        await route.handler({ method: 'GET', params: { type, name }, query: {}, headers: {} } as any, res);
        return res;
    };
}

describe('[#42472] REST /published serves an object_extension without the names a caller cannot read', () => {
    it('a denied name is gone from every position; list columns are judged on the child', async () => {
        const res = await readPublished(posture(['name', 'tier'], ['number']))();
        expect(res.statusCode).toBe(200);
        expect(JSON.stringify(res.body)).not.toMatch(DENIED);
        expect(Object.keys(res.body.fields)).toEqual(['tier']);
        expect(res.body.place).toEqual([{ list: 'invoice', columns: ['number'] }]);
        expect(res.body.extend).toBe('account');
    });

    it('the plural spelling `object_extensions`, which the protocol resolves to the type, is projected the same way', async () => {
        const res = await readPublished(posture(['name', 'tier'], ['number']), 'object_extensions')();
        expect(res.statusCode).toBe(200);
        expect(JSON.stringify(res.body)).not.toMatch(DENIED);
        expect(Object.keys(res.body.fields)).toEqual(['tier']);
    });

    it('a caller who reads every name is served the item unchanged', async () => {
        const res = await readPublished(posture(['name', 'secret_score', 'tier', 'hidden_rating'], ['number', 'margin']))();
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual(EXTENSION);
    });

    it('a caller exempt from field projection is served the item unchanged', async () => {
        const res = await readPublished({ kind: 'passthrough', reason: 'exempt' } as ObjectSchemaMaskPosture)();
        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual(EXTENSION);
    });

    it('fails closed on an undetermined posture on the extended object', async () => {
        const res = await readPublished(posture('undetermined'))();
        expect(res.statusCode).toBe(200);
        expect(res.body.fields).toEqual({});
        expect(JSON.stringify(res.body)).not.toMatch(/secret_score|hidden_rating|tier|margin|number/);
    });

    it('answers the field-visibility fault, never the body, when the posture cannot be evaluated', async () => {
        const res = await readPublished('mask-fault')();
        expect(res.statusCode).toBe(503);
        expect(JSON.stringify(res.body)).toContain('FIELD_VISIBILITY_UNRESOLVED');
        expect(JSON.stringify(res.body)).not.toMatch(/hidden_rating|tier/);
    });
});

describe('[ADR-0106, ruling record 6787890900] REST /published: an object_extension follows its extended object', () => {
    const hidden = (fields: ObjectSchemaMaskPosture = posture(['name', 'tier'], ['number'])): ObjectSchemaMaskPosture =>
        ({ kind: 'hidden', fields } as ObjectSchemaMaskPosture);

    for (const type of ['object_extension', 'object_extensions']) {
        it(`${type}: an extension of a hidden object answers as this door answers the object itself`, async () => {
            const store = { getPublished: async () => undefined };
            const extension = await readPublished(hidden(), type, 'account_ext', store)();
            const object = await readPublished(hidden(), 'object', 'account', store)();
            expect(extension.statusCode).toBe(404);
            expect(extension.statusCode).toBe(object.statusCode);
            expect(extension.body).toEqual(object.body);
        });
    }

    it('hidden with an undetermined field half is still not served (fail closed)', async () => {
        const res = await readPublished(hidden({ kind: 'undetermined' }))();
        expect(res.statusCode).toBe(404);
        expect(JSON.stringify(res.body)).not.toMatch(/tier|account_ext/);
    });

    it('a served object: the extension is served, shaped by the field rule', async () => {
        const res = await readPublished(posture(['name', 'tier'], ['number']))();
        expect(res.statusCode).toBe(200);
        expect(Object.keys(res.body.fields)).toEqual(['tier']);
    });
});
