// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * One fold of a `/meta/:type` segment, shared by both transports and the
 * protocol — pinned over EVERY spelling the protocol serves.
 *
 * The protocol resolves a URL type by `canonicalMetaUrlType` (its own
 * `canonicalMetaType` is that function). The REST server (`metaTypeSingular`)
 * and the runtime dispatcher's `/meta` domain fold the segment once at their
 * entry, and every fixed-name gate reads that one result. A second fold — the
 * manifest-collection map, `pluralToSingular` — leaves some served plurals as
 * written, so a gate keyed on the singular would never run for the spelling
 * the protocol still serves. These cases walk every served spelling (each
 * singular and each accepted plural, quantified over the spelling contract,
 * never a hand-copied list) through each door, and pin that the type the
 * gates read is the protocol's canonical type.
 */

import { describe, it, expect, vi } from 'vitest';
import { META_URL_TO_SINGULAR, PLURAL_TO_SINGULAR, canonicalMetaUrlType } from '@objectstack/spec/shared';
import {
    RestServer,
    META_TYPE_READ_CAPABILITIES,
    META_TYPE_WRITE_CAPABILITIES,
    isPublicAudienceRead,
    metaCallerPackageQuery,
    metaTypeReadRefusal,
    metaTypeWriteRefusal,
} from '@objectstack/rest';
import { HttpDispatcher } from '../http-dispatcher.js';
// Pays this dist-resolved dep's first load at collection, never inside a clocked case.
import '@objectstack/metadata';

/** Every spelling the protocol serves: each URL spelling, each manifest spelling, each canonical singular. */
const SPELLINGS: readonly string[] = [...new Set([
    ...Object.keys(META_URL_TO_SINGULAR),
    ...Object.values(META_URL_TO_SINGULAR),
    ...Object.keys(PLURAL_TO_SINGULAR),
    ...Object.values(PLURAL_TO_SINGULAR),
])].sort();

/** The spellings that are not their own canonical type: the plurals (and camelCase plurals) a door must fold. */
const FOLDED = SPELLINGS.filter((s) => canonicalMetaUrlType(s) !== s);

const NAME = 'census_item';
const META = '/api/v1/meta';

/** A caller holding every capability a type-level `/meta` gate asks, so no type is refused before its read. */
const CALLER = {
    userId: 'u_census',
    isSystem: false,
    systemPermissions: [...new Set([
        ...Object.values(META_TYPE_READ_CAPABILITIES),
        ...Object.values(META_TYPE_WRITE_CAPABILITIES),
        'manage_metadata', 'studio.access', 'setup.access',
    ])],
};
const MEMBER = { userId: 'u_member', isSystem: false, systemPermissions: [] as string[] };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('the census itself', () => {
    it('covers singulars and folded plurals alike', () => {
        // A floor, not a count: the quantifier must still reach both halves.
        expect(SPELLINGS.length).toBeGreaterThan(FOLDED.length);
        expect(FOLDED.length).toBeGreaterThan(0);
        expect(FOLDED).toContain('object_extensions');
        expect(FOLDED).toContain('knowledge_sources');
    });
});

describe('the REST door folds a segment by the protocol\'s URL fold', () => {
    for (const spelling of SPELLINGS) {
        it(`${spelling} → ${canonicalMetaUrlType(spelling)}`, () => {
            expect((RestServer as any).metaTypeSingular(spelling)).toBe(canonicalMetaUrlType(spelling));
        });
    }
});

describe('every type-keyed gate answers a spelling as it answers its canonical type', () => {
    for (const spelling of FOLDED) {
        const canonical = canonicalMetaUrlType(spelling);
        it(`${spelling} ≡ ${canonical}`, () => {
            for (const route of ['list', 'item', 'book-tree'] as const) {
                expect({ route, served: isPublicAudienceRead('GET', route, spelling) })
                    .toEqual({ route, served: isPublicAudienceRead('GET', route, canonical) });
            }
            for (const caller of [MEMBER, undefined]) {
                expect(metaTypeReadRefusal('GET', spelling, caller)).toEqual(metaTypeReadRefusal('GET', canonical, caller));
                expect(metaTypeWriteRefusal('PUT', spelling, caller)).toEqual(metaTypeWriteRefusal('PUT', canonical, caller));
            }
            const resolveCallerPackageAddress = vi.fn(() => ({ kind: 'package', packageId: 'pkg_reader' }));
            metaCallerPackageQuery({ resolveCallerPackageAddress }, { type: spelling, name: NAME }, { callerPackage: 'pkg_reader' });
            expect(resolveCallerPackageAddress).toHaveBeenCalledWith(expect.objectContaining({ type: canonical }));
        });
    }
});

// ── The doors, driven ──────────────────────────────────────────────────────

function protocolDouble(seen: string[]) {
    return {
        getMetaTypes: vi.fn(async () => ({ types: [] })),
        getMetaItems: vi.fn(async () => []),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            seen.push(String(type));
            return { type, name, item: { name }, packageId: 'pkg_census', lock: 'none', editable: true, deletable: true, resettable: false };
        }),
        getMetaItemLayered: vi.fn(async ({ type, name }: any) => ({ type, name, code: { name }, overlay: null, effective: { name } })),
    };
}

/**
 * The runtime dispatcher's `/meta` domain. What it hands the protocol's
 * plain read and the published read's holder lookup is the folded local every
 * gate of that read is asked with.
 */
function bootDispatcher() {
    const itemTypes: string[] = [];
    const holderTypes: string[] = [];
    const protocol = protocolDouble(itemTypes);
    const objectql = {
        registry: {
            isPackageDisabled: () => false,
            packageScopedHoldersOf: vi.fn((type: string) => { holderTypes.push(type); return ['pkg_census']; }),
        },
    };
    const metadata = { getPublished: vi.fn(async (_t: string, name: string) => ({ name })) };
    const security = { resolvePermissionSetNames: async () => [], getMetadataReadableFields: async () => [] };
    const services: Record<string, unknown> = { protocol, security, metadata, objectql };
    const get = (n: string) => services[n] ?? null;
    const kernel: any = { context: { getService: get }, getService: get, getServiceAsync: async (n: string) => get(n) };
    const dispatcher = new HttpDispatcher(kernel);
    (dispatcher as any).timedResolveExecutionContext = async () => clone(CALLER);
    const read = async (path: string) => {
        await dispatcher.dispatch('GET', path, undefined, {}, { request: { headers: {} } } as any).catch(() => undefined);
    };
    return { read, itemTypes, holderTypes };
}

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined, headers: {} as Record<string, string> };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn((k: string, v: string) => { res.headers[k] = v; return res; });
    res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

/**
 * The REST server. The object-schema masker is resolved with the door's
 * folded `:type` — the local every gate of the item, `/published` and
 * `/layers` reads — before any fetch, so its argument is what the gates read.
 */
function bootRest() {
    const maskedTypes: string[] = [];
    const rest: any = new RestServer(createMockServer() as any, protocolDouble([]) as any, {} as any);
    rest.resolveExecCtx = async () => clone(CALLER);
    rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => [], getMetadataReadableFields: async () => [] });
    rest.serviceExistsProvider = () => true;
    rest.metadataServiceProvider = async () => ({ getPublished: async (_t: string, name: string) => ({ name }) });
    rest.resolveObjectMasker = vi.fn(async (_env: unknown, _req: unknown, metaType: string) => {
        maskedTypes.push(metaType);
        return async () => ({ kind: 'passthrough', reason: 'not-applicable' });
    });
    rest.registerRoutes();
    const read = async (type: string, sub?: string) => {
        const routePath = sub === undefined ? `${META}/:type/:name` : `${META}/:type/:name/${sub}`;
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === routePath);
        if (!route) throw new Error(`GET ${routePath} is not registered`);
        const path = `${META}/${type}/${NAME}${sub === undefined ? '' : `/${sub}`}`;
        await Promise.resolve(route.handler({ method: 'GET', path, params: { type, name: NAME }, query: {}, body: {}, headers: {} }, makeRes()))
            .catch(() => undefined);
    };
    return { read, maskedTypes };
}

describe('each door hands its gates the protocol\'s canonical type, for every served spelling', () => {
    it('the REST server: item, /published and /layers', async () => {
        const answered: Array<{ spelling: string; read: string; types: string[] }> = [];
        for (const spelling of SPELLINGS) {
            for (const sub of [undefined, 'published', 'layers']) {
                const { read, maskedTypes } = bootRest();
                await read(spelling, sub);
                answered.push({ spelling, read: sub ?? 'item', types: maskedTypes });
            }
        }
        const reached = answered.filter((a) => a.types.length > 0);
        // Every folded spelling reaches a gate on at least one read — the census is not vacuous.
        for (const spelling of FOLDED) expect(reached.some((a) => a.spelling === spelling), spelling).toBe(true);
        for (const a of reached) {
            // The FIRST masker is the door's, asked with its fold before any fetch; a later
            // one is a step's own fixed-type masker (an action's `object`).
            expect({ spelling: a.spelling, read: a.read, type: a.types[0] })
                .toEqual({ spelling: a.spelling, read: a.read, type: canonicalMetaUrlType(a.spelling) });
        }
    });

    it('the runtime dispatcher: item and /published', async () => {
        const answered: Array<{ spelling: string; read: string; types: string[] }> = [];
        for (const spelling of SPELLINGS) {
            const item = bootDispatcher();
            await item.read(`/meta/${spelling}/${NAME}`);
            answered.push({ spelling, read: 'item', types: item.itemTypes });
            const published = bootDispatcher();
            await published.read(`/meta/${spelling}/${NAME}/published`);
            answered.push({ spelling, read: 'published', types: published.holderTypes });
        }
        const reached = answered.filter((a) => a.types.length > 0);
        for (const spelling of FOLDED) expect(reached.some((a) => a.spelling === spelling), spelling).toBe(true);
        for (const a of reached) {
            const canonical = canonicalMetaUrlType(a.spelling);
            expect({ spelling: a.spelling, read: a.read, types: [...new Set(a.types)] })
                .toEqual({ spelling: a.spelling, read: a.read, types: [canonical] });
        }
    });
});
