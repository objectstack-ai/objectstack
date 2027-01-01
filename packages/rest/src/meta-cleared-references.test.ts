// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#47369] `clearedReferences` beside an object: the fields of OTHER objects a
 * delete empties. A field name is what an object's ADR-0106 mask withholds, so
 * the pin of this file is that no door names one to a caller it is masked from:
 * the cached default read, the uncached read and the app bundle, each asked by
 * a full reader FIRST and by a member after, on the same server, so nothing one
 * caller was served can reach the other.
 */

import { describe, it, expect, vi } from 'vitest';
import { AppMetadataBundleResponseSchema, GetMetaItemResponseSchema } from '@objectstack/spec/api';
// `RestServer` imports the engine inside some handlers: its first load is paid here, not in a case's clock.
import '@objectstack/objectql';
import { createMetaItemAnswer, type MetaItemAnswerSources } from './meta-item-read-gate.js';
import { RestServer } from './rest-server.js';

const META = '/api/v1/meta';
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

const lookup = (label: string) => ({ type: 'lookup', label, reference: 'company' });
const OBJECTS: Record<string, any> = {
    company: { name: 'company', label: 'Company', fields: { name: { type: 'text', label: 'Name' } } },
    contact: { name: 'contact', label: 'Contact', fields: { company: lookup('Company'), secret_backer: lookup('Backer') } },
    hidden_deal: { name: 'hidden_deal', label: 'Deal', fields: { company: lookup('Company') } },
};
const APP = { name: 'crm', label: 'CRM', navigation: [{ id: 'n', type: 'object', label: 'Companies', objectName: 'company' }] };

const ALL = [
    { object: 'contact', field: 'company' },
    { object: 'contact', field: 'secret_backer' },
    { object: 'hidden_deal', field: 'company' },
];
const MEMBERS_OWN = [{ object: 'contact', field: 'company' }];
const WITHHELD = ['secret_backer', 'hidden_deal'];

const READABLE = {
    reader: { company: ['name'], contact: ['company', 'secret_backer'], hidden_deal: ['company'] },
    member: { company: ['name'], contact: ['company'], hidden_deal: ['company'] },
} as const;
type Who = keyof typeof READABLE;

interface Options {
    cached?: boolean;
    /** What the engine answers; the default is every reference. */
    engine?: unknown;
    /** `cascadeDeleteObjects` as the producer resolved it. */
    cascade?: string[] | null;
    fields?: (object: string, who: Who) => unknown;
}

/** One server, whose caller each request names. */
function setup({ cached = true, engine = { getClearedReferences: () => clone(ALL) }, cascade = [], fields }: Options = {}) {
    let who: Who = 'reader';
    const item = (type: string, name: string) => (type === 'app' ? (name === 'crm' ? APP : undefined) : type === 'object' ? OBJECTS[name] : undefined);
    const beside = (type: string) => (type === 'object' && cascade !== null ? { cascadeDeleteObjects: cascade } : {});
    const protocol: any = {
        getMetaTypes: vi.fn(async () => ({ types: ['app', 'object'] })),
        getMetaItems: vi.fn(async ({ type }: any) => ({ type, items: clone(type === 'object' ? Object.values(OBJECTS) : type === 'app' ? [APP] : []) })),
        getMetaItem: vi.fn(async ({ type, name, state }: any) => ({
            type, name, item: clone(item(type, name)), ...(state === 'draft' ? {} : beside(type)),
        })),
        ...(cached ? {
            getMetaItemCached: vi.fn(async ({ type, name }: any) => ({
                data: clone(item(type, name)), ...beside(type), etag: { value: 'etag', weak: false }, notModified: false,
            })),
        } : {}),
    };
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol, { metadata: { enableCache: cached } } as any);
    rest.resolveExecCtx = async () => ({ userId: `u_${who}`, systemPermissions: [] });
    rest.securityServiceProvider = async () => ({
        resolvePermissionSetNames: async () => [],
        getMetadataReadableFields: async (object: string) => (fields ? fields(object, who) : (READABLE[who] as any)[object] ?? []),
        canReadObject: async (object: string) => who === 'reader' || object !== 'hidden_deal',
    });
    rest.serviceExistsProvider = () => true;
    rest.objectQLProvider = async () => engine;
    rest.registerRoutes();
    const read = async (as: Who, path: string, params: Record<string, string>, headers: Record<string, string> = {}, query: Record<string, string> = {}) => {
        who = as;
        const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: any) => { res.body = b; return res; };
        res.send = () => res;
        res.header = (k: string, v: string) => { res.headers[k] = v; return res; };
        res.setHeader = () => {}; res.write = () => {}; res.end = () => {};
        await rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === path)
            .handler({ method: 'GET', path, params, query, body: {}, headers }, res);
        return res;
    };
    return {
        protocol,
        company: (as: Who, headers?: Record<string, string>, query?: Record<string, string>) =>
            read(as, `${META}/:type/:name`, { type: 'object', name: 'company' }, headers, query),
        bundle: (as: Who, headers?: Record<string, string>) => read(as, `${META}/app/:appId/bundle`, { appId: 'crm' }, headers),
    };
}

const companyOf = (res: any) => res.body.objects.find((o: any) => o.name === 'company');

describe('[#47369] a masked field\'s name never reaches a caller it is masked from', () => {
    for (const cached of [true, false]) {
        it(`${cached ? 'the cached default' : 'the uncached'} read: a full reader first, then a member`, async () => {
            const { company, protocol } = setup({ cached });
            const reader = await company('reader');
            expect(reader.statusCode).toBe(200);
            expect(reader.body.clearedReferences).toEqual(ALL);
            expect(reader.body.item).not.toHaveProperty('clearedReferences');
            expect(GetMetaItemResponseSchema.safeParse(reader.body).success).toBe(true);

            const member = await company('member');
            expect(member.statusCode).toBe(200);
            expect(member.body.clearedReferences).toEqual(MEMBERS_OWN);
            for (const name of WITHHELD) expect(JSON.stringify(member.body)).not.toContain(name);
            // Non-vacuity: the arm this row names is the one that answered.
            expect((cached ? protocol.getMetaItemCached : protocol.getMetaItem).mock.calls.length).toBeGreaterThanOrEqual(2);

            // …and the reader after the member still reads the whole list.
            expect((await company('reader')).body.clearedReferences).toEqual(ALL);
        });
    }

    it('the app bundle: a full reader first, then a member', async () => {
        const { bundle } = setup();
        const reader = await bundle('reader');
        expect(AppMetadataBundleResponseSchema.safeParse(reader.body).success).toBe(true);
        expect(companyOf(reader).clearedReferences).toEqual(ALL);

        const member = await bundle('member');
        expect(member.statusCode).toBe(200);
        expect(companyOf(member).clearedReferences).toEqual(MEMBERS_OWN);
        for (const name of WITHHELD) expect(JSON.stringify(member.body)).not.toContain(name);
    });
});

describe('[#47369] the validator is the caller\'s own', () => {
    for (const door of ['company', 'bundle'] as const) {
        it(`${door}: two callers hold two ETags, one's never answers the other 304, and its own does`, async () => {
            const read = setup()[door];
            const reader = (await read('reader')).headers.ETag;
            const member = (await read('member')).headers.ETag;
            expect(reader).toBeTruthy();
            expect(member).toBeTruthy();
            expect(member).not.toBe(reader);
            expect((await read('member', { 'if-none-match': reader })).statusCode).toBe(200);
            expect((await read('member', { 'if-none-match': member })).statusCode).toBe(304);
        });
    }

    it('a relation registered later moves the cached read\'s ETag', async () => {
        const references = clone(MEMBERS_OWN);
        const { company } = setup({ engine: { getClearedReferences: () => clone(references) } });
        const etag = (await company('reader')).headers.ETag;
        expect((await company('reader', { 'if-none-match': etag })).statusCode).toBe(304);
        references.push({ object: 'contact', field: 'secret_backer' });
        const moved = await company('reader', { 'if-none-match': etag });
        expect(moved.statusCode).toBe(200);
        expect(moved.body.clearedReferences).toEqual(references);
    });
});

describe('[#47369] no list rather than a wrong one', () => {
    for (const cached of [true, false]) {
        const arm = cached ? 'cached' : 'uncached';
        it(`${arm}: an object whose field visibility throws, or is undetermined, withholds the whole key and not the object`, async () => {
            for (const fault of [() => { throw new Error('security store down'); }, () => undefined]) {
                const { company } = setup({ cached, fields: (object) => (object === 'contact' ? fault() : ['name', 'company']) });
                const res = await company('reader');
                expect(res.statusCode).toBe(200);
                expect(res.body.item.name).toBe('company');
                expect(res.body).not.toHaveProperty('clearedReferences');
            }
        });

        it(`${arm}: \`[]\` where nothing is cleared; no key where no engine answers it, or where the engine read fails`, async () => {
            expect((await setup({ cached, engine: { getClearedReferences: () => [] } }).company('member')).body.clearedReferences).toEqual([]);
            for (const engine of [undefined, {}, { getClearedReferences: () => undefined }, { getClearedReferences: () => { throw new Error('x'); } }]) {
                const res = await setup({ cached, engine: engine ?? null }).company('reader');
                expect(res.statusCode).toBe(200);
                expect(res.body).not.toHaveProperty('clearedReferences');
            }
        });
    }

    it('no key where the read carries no `cascadeDeleteObjects`, its other half', async () => {
        for (const cached of [true, false]) {
            const res = await setup({ cached, cascade: null }).company('reader');
            expect(res.statusCode).toBe(200);
            expect(res.body).not.toHaveProperty('clearedReferences');
        }
    });

    it('a transport that supplies no list serves no key, and logs nothing for it', async () => {
        // A host outside this package keeps compiling: the member is optional.
        const optional: Record<string, never> extends Pick<MetaItemAnswerSources, 'resolveClearedReferences'> ? true : never = true;
        expect(optional).toBe(true);
        const passthrough = { kind: 'passthrough', reason: 'not-applicable' } as const;
        const host = {
            translateEnvelope: async (envelope: any, item: unknown) => ({ ...envelope, item }),
            requestLocale: () => undefined,
            resolveCaller: async () => ({ userId: 'u1', systemPermissions: [] }),
            resolveObjectMasker: async () => async () => passthrough,
        };
        const answerOf = (sources: object) => createMetaItemAnswer(sources as MetaItemAnswerSources, {
            metaType: 'object', name: 'company', policy: { arms: 'all', app: 'gate' }, maskPosture: passthrough,
        } as any)({ type: 'object', name: 'company', item: clone(OBJECTS.company), cascadeDeleteObjects: [] }) as Promise<any>;
        // This package's tests mute its log: without the level, "nothing logged" would hold of anything.
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const without = await answerOf(host);
            expect(without.kind).toBe('serve');
            expect(without.envelope.cascadeDeleteObjects).toEqual([]);
            expect(without.envelope).not.toHaveProperty('clearedReferences');
            expect(warn).not.toHaveBeenCalled();
            // Control: the same host serves the list once it supplies one, and a failed read of it is logged.
            expect((await answerOf({ ...host, resolveClearedReferences: async () => clone(ALL) })).envelope.clearedReferences).toEqual(ALL);
            expect((await answerOf({ ...host, resolveClearedReferences: async () => { throw new Error('x'); } })).envelope)
                .not.toHaveProperty('clearedReferences');
            expect(warn).toHaveBeenCalledTimes(1);
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });
});
