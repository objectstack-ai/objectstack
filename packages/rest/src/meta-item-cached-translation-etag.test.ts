// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.
//
// [#38288] The default `GET /meta/:type/:name` (the CACHED door,
// `metadata.enableCache` defaults to `true`) issues a validator that moves when
// the served TRANSLATION moves.
//
// The defect: the protocol's validator (`getMetaItemCached`) hashes the stored
// document and the locale, and the REST door translated the item only after
// that validator was judged. A client revalidating with `If-None-Match` after a
// translation edit was answered `304` and kept the old labels; a client that
// read the item during a translation fault was answered `304` after the fault
// cleared and kept the `translationWarning`.
//
// ADR-0156 D3: the translation and the `ETag` are computed on every request,
// over the cached part. So the door translates first and folds what the
// translation contributed into the validator before it judges the request.
//
// Everything is real but the i18n service: the REST route handlers over the
// real `ObjectStackProtocolImplementation` over a real `SchemaRegistry`. The
// i18n double holds mutable bundles, the way `loadTranslations` replaces a
// locale's bundle on a live service, and can be made to fail its read.
//
// Two arms of the cached door, both measured:
//  - `object`: the door folds and judges the validator itself (its per-caller
//    gate); before the fix it judged it before translating.
//  - `report`: no per-caller step, so the protocol judged the validator; the
//    door now judges it after translating, for every type.

import { describe, it, expect, vi } from 'vitest';
import { SchemaRegistry } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server.js';
import { META_TRANSLATION_FAULT_WARNING } from './meta-item-read-gate.js';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const CUSTOMER = {
    name: 'crm_customer',
    label: 'Customer',
    fields: { title: { name: 'title', type: 'text', label: 'Title' } },
};
const PIPELINE = { name: 'crm_pipeline', label: 'Pipeline', objectName: 'crm_customer', type: 'tabular' };

/** A `de` bundle naming the object and the report with `label`. */
function deBundle(label: string) {
    return {
        objects: { crm_customer: { label, fields: { title: { label: `${label} Titel` } } } },
        reports: { crm_pipeline: { label } },
    };
}

/** An `II18nService` double: bundles replaced in place, a read that can be made to fail. */
function i18nDouble() {
    const bundles: Record<string, Record<string, unknown>> = { en: {}, de: deBundle('Kunde') };
    const state = { fault: false };
    const svc = {
        getLocales: () => Object.keys(bundles),
        getTranslations: (locale: string) => {
            if (state.fault) throw new Error('translation store unreachable');
            return bundles[locale] ?? {};
        },
        loadTranslations: (locale: string, data: Record<string, unknown>) => { bundles[locale] = data; },
        getDefaultLocale: () => 'en',
        getFallbackLocale: () => 'en',
        t: (key: string) => key,
    };
    return { svc, state };
}

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(),
        use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined),
    };
}

function host() {
    const registry = new SchemaRegistry();
    registry.registerObject(clone(CUSTOMER) as never, 'pkg_code', undefined, 'own');
    registry.registerItem('report', clone(PIPELINE) as never, 'name' as never, 'pkg_code');
    const engine = { registry, find: async () => [], count: async () => 0 };
    const protocol: any = new ObjectStackProtocolImplementation(engine as never, () => new Map());
    const cached = vi.spyOn(protocol, 'getMetaItemCached');
    const i18n = i18nDouble();
    const rest = new RestServer(
        createMockServer() as never, protocol as never, { api: { requireAuth: false } } as never,
        undefined, undefined, undefined, undefined, undefined,
        undefined, undefined, undefined, undefined, undefined,
        // i18nServiceProvider — the 14th constructor argument.
        async () => i18n.svc,
    );
    (rest as unknown as { resolveExecCtx: () => Promise<unknown> }).resolveExecCtx =
        async () => ({ userId: 'test-user', systemPermissions: [] });
    rest.registerRoutes();
    return { rest, i18n, cached };
}

async function read(h: ReturnType<typeof host>, type: string, name: string, ifNoneMatch?: string) {
    const route = (h.rest as any).getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
    if (!route) throw new Error('route not registered: GET /api/v1/meta/:type/:name');
    let status = 200;
    let body: any;
    const headers: Record<string, string> = {};
    const res: any = {
        status: (c: number) => { status = c; return res; },
        json: (b: unknown) => { body = b; return res; },
        send: (b: unknown) => { body = b; return res; },
        header: (k: string, v: string) => { headers[k] = v; return res; },
        setHeader: () => res, write: () => true, end: () => res,
    };
    const requestHeaders: Record<string, string> = { 'accept-language': 'de' };
    if (ifNoneMatch !== undefined) requestHeaders['if-none-match'] = ifNoneMatch;
    await route.handler({ method: 'GET', params: { type, name }, query: {}, headers: requestHeaders, body: {} }, res);
    return { status, body, etag: headers.ETag };
}

const CASES = [
    { type: 'object', name: CUSTOMER.name },
    { type: 'report', name: PIPELINE.name },
] as const;

for (const { type, name } of CASES) {
    describe(`[#38288] the cached GET /meta/${type}/:name revalidates across a translation change`, () => {
        it('a translation edit moves the ETag: the earlier ETag is answered 200 with the new label', async () => {
            const h = host();
            const first = await read(h, type, name);
            expect(first.status).toBe(200);
            expect(first.body.item.label).toBe('Kunde');
            expect(typeof first.etag).toBe('string');
            // The cached door, measured — not the uncached read.
            expect(h.cached).toHaveBeenCalled();

            h.i18n.svc.loadTranslations('de', deBundle('Kundin'));
            const again = await read(h, type, name, first.etag);
            expect(again.status).toBe(200);
            expect(again.body.item.label).toBe('Kundin');
            expect(again.etag).not.toBe(first.etag);

            // …and the new ETag revalidates to 304 while nothing moves.
            const settled = await read(h, type, name, again.etag);
            expect(settled.status).toBe(304);
            expect(settled.body).toBeUndefined();
        });

        it('control: an unchanged translation revalidates to 304 under the ETag it issued', async () => {
            const h = host();
            const first = await read(h, type, name);
            expect(first.status).toBe(200);
            const again = await read(h, type, name, first.etag);
            expect(again.status).toBe(304);
            expect(again.body).toBeUndefined();
        });

        it('a read served during a translation fault is answered 200, without the warning, once the fault clears', async () => {
            const h = host();
            h.i18n.state.fault = true;
            const faulted = await read(h, type, name);
            expect(faulted.status).toBe(200);
            expect(faulted.body.translationWarning).toBe(META_TRANSLATION_FAULT_WARNING);
            expect(faulted.body.item.label).toBe(type === 'object' ? CUSTOMER.label : PIPELINE.label);

            h.i18n.state.fault = false;
            const healed = await read(h, type, name, faulted.etag);
            expect(healed.status).toBe(200);
            expect(healed.body).not.toHaveProperty('translationWarning');
            expect(healed.body.item.label).toBe('Kunde');
            expect(healed.etag).not.toBe(faulted.etag);
        });

        it('a fault that begins after a healthy read is answered 200 with the warning', async () => {
            const h = host();
            const healthy = await read(h, type, name);
            expect(healthy.status).toBe(200);
            expect(healthy.body).not.toHaveProperty('translationWarning');

            h.i18n.state.fault = true;
            const faulted = await read(h, type, name, healthy.etag);
            expect(faulted.status).toBe(200);
            expect(faulted.body.translationWarning).toBe(META_TRANSLATION_FAULT_WARNING);
            expect(faulted.etag).not.toBe(healthy.etag);
        });
    });
}
