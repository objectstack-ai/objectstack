// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0046 §6.7, ADR-0146 D2/D8] A vendor package and its customization pair
 * are two parties to a doc's audience; the pair's lever over the vendor's
 * manual is a DECLARED override of it.
 *
 * A doc's readers are decided by its governing books, the books of its own
 * package and the environment's own. The REAL protocol's list read serves a
 * pair's declared override of a base item under the base's `_packageId`, so
 * the override IS the base's own book (or doc) to the resolver; a pair row
 * that declares nothing keeps the pair's stamp and is another party's. Pinned
 * here over the real `ObjectStackProtocolImplementation` list merge behind
 * `RestServer`'s `/meta/doc/:name` read, a signed-in member holding nothing:
 *
 *  1. a declared override of the vendor's gated manual with its audience
 *     changed: the doc follows the override;
 *  2. CONTROL: an undeclared pair book claiming the vendor's gated doc never
 *     opens it;
 *  3. a declared override of the vendor's page keeps the vendor manual's gate;
 *  4. an undeclared pair page: the vendor's public rule does not reach it, and
 *     the vendor's public pin lists it without publishing it.
 */

import { describe, it, expect, vi } from 'vitest';
import { SchemaRegistry, assertEngineFindOnePredicate } from '@objectstack/objectql';
import { ObjectStackProtocolImplementation } from '@objectstack/metadata-protocol';
import { RestServer } from './rest-server.js';

// Pay the first transform of the dist-resolved workspace dep the handlers reach
// through a dynamic `import()` at MODULE LOAD, not inside a clocked `it()` body
// (`scripts/check-test-source-alias.mjs`).
import '@objectstack/spec/system';

const BASE = 'com.example.helpdesk';
const PAIR = `${BASE}.custom`;
const DECLARATION = { package: BASE, basedOn: '1.0.0' } as const;
const ADMIN_SET = 'helpdesk_admin';

const ADMIN_PAGE = 'helpdesk_admin_guide';
const ADMIN_BODY = 'The helpdesk administration guide.';
const PAIR_PAGE = 'helpdesk_custom_tips';
const PAIR_BODY = 'Our own helpdesk tips.';

const adminDoc = (extra: Record<string, unknown> = {}) => ({ name: ADMIN_PAGE, label: 'Admin guide', content: ADMIN_BODY, ...extra });
const adminManual = (audience: unknown, extra: Record<string, unknown> = {}) => ({
    name: 'helpdesk_admin_manual', label: 'Admin manual', audience,
    groups: [{ key: 'admin', label: 'Admin', pages: [ADMIN_PAGE] }], ...extra,
});

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

interface Host {
    /** The vendor's own books and docs, as its package ships them. */
    baseBooks: any[];
    baseDocs: any[];
    /** Rows the customization pair stores, as Studio publishes them. */
    pairBooks?: any[];
    pairDocs?: any[];
    /** No session at all. */
    anonymous?: boolean;
    /** The permission sets the member holds (default: none). */
    permissionSets?: string[];
}

/**
 * The REAL protocol over a real `SchemaRegistry`: the vendor and its pair
 * installed, the vendor's books and docs registered as the boot registers a
 * package's, and the pair's rows stored bound to the pair
 * (`package_id: <base>.custom`), a declared override carrying
 * `overrides: { package: <base> }`.
 */
function makeHost(host: Host) {
    const registry = new SchemaRegistry({ multiTenant: false });
    registry.logLevel = 'silent';
    registry.installPackage({ id: BASE, name: 'helpdesk', version: '1.0.0', type: 'app', namespace: 'helpdesk' } as never, 'code');
    registry.installPackage({
        id: PAIR, name: 'helpdesk (custom)', version: '0.1.0', type: 'module', namespace: 'helpdesk_custom', dependencies: { [BASE]: '^1' },
    } as never, 'authored');
    for (const b of host.baseBooks) registry.registerItem('book', b, 'name', BASE);
    for (const d of host.baseDocs) registry.registerItem('doc', d, 'name', BASE);

    const rows: Record<string, unknown>[] = [];
    const store = (type: string, item: any) => rows.push({
        id: `${type}_${rows.length}`, type, name: item.name, package_id: PAIR, organization_id: null, state: 'active',
        metadata: JSON.stringify(item),
    });
    for (const b of host.pairBooks ?? []) store('book', b);
    for (const d of host.pairDocs ?? []) store('doc', d);

    const matches = (r: Record<string, unknown>, w: Record<string, unknown>) =>
        Object.entries(w ?? {}).every(([k, v]) => {
            if (k.startsWith('$')) throw new Error(`fake driver: unsupported operator ${k}`);
            const actual = r[k] ?? null;
            return v !== null && typeof v === 'object' && Array.isArray((v as { $in?: unknown }).$in)
                ? (v as { $in: unknown[] }).$in.includes(actual)
                : actual === (v ?? null);
        });
    const engine = {
        registry,
        find: async (table: string, q: { where: Record<string, unknown>; limit?: number }) => {
            if (table !== 'sys_metadata') return [];
            const matched = rows.filter((r) => matches(r, q.where));
            return typeof q?.limit === 'number' ? matched.slice(0, q.limit) : matched;
        },
        findOne: async (table: string, q: { where: Record<string, unknown> }) => {
            assertEngineFindOnePredicate(table, q);
            return table === 'sys_metadata' ? rows.find((r) => matches(r, q.where)) ?? null : null;
        },
    };
    const protocol = new ObjectStackProtocolImplementation(engine as never, undefined, 'env_test');
    const rest: any = new RestServer(createMockServer() as never, protocol as never, {} as never);
    if (!host.anonymous) {
        rest.resolveExecCtx = async () => ({ userId: 'u_member', systemPermissions: [] });
        const held = host.permissionSets ?? [];
        rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => held });
    }
    rest.registerRoutes();
    const read = async (name: string) => {
        const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === '/api/v1/meta/:type/:name');
        const res: any = { statusCode: 200, body: undefined };
        res.status = (c: number) => { res.statusCode = c; return res; };
        res.json = (b: unknown) => { res.body = b; return res; };
        res.send = () => res; res.header = () => res; res.setHeader = () => res;
        await route.handler({ method: 'GET', params: { type: 'doc', name }, query: {}, body: {}, headers: {} }, res);
        return { status: res.statusCode, code: res.body?.code ?? res.body?.error?.code, body: res.body };
    };
    const listed = async (type: 'book' | 'doc', name: string) =>
        (((await protocol.getMetaItems({ type } as never)) as any).items as any[]).filter((i) => i?.name === name);
    return { read, listed };
}

describe('a vendor package and its customization pair are two parties to a doc\'s audience', () => {
    it('a declared override of the vendor\'s gated manual with its audience changed decides the doc', async () => {
        const host = makeHost({
            baseBooks: [adminManual({ permissionSet: ADMIN_SET })],
            baseDocs: [adminDoc()],
            pairBooks: [adminManual('org', { overrides: { ...DECLARATION } })],
        });
        // The list serves the override as the vendor's own book.
        expect((await host.listed('book', 'helpdesk_admin_manual')).map((b) => [b._packageId, b.audience]))
            .toEqual([[BASE, 'org']]);
        const res = await host.read(ADMIN_PAGE);
        expect(res.status).toBe(200);
        expect(JSON.stringify(res.body)).toContain(ADMIN_BODY);
    });

    it('CONTROL: an undeclared pair book claiming the vendor\'s gated doc never opens it', async () => {
        const host = makeHost({
            baseBooks: [adminManual({ permissionSet: ADMIN_SET })],
            baseDocs: [adminDoc()],
            pairBooks: [{
                name: 'helpdesk_custom_onboarding', label: 'Onboarding', audience: 'org',
                groups: [{ key: 'start', label: 'Start', package: BASE, pages: [ADMIN_PAGE] }],
            }],
        });
        expect((await host.listed('book', 'helpdesk_custom_onboarding')).map((b) => b._packageId)).toEqual([PAIR]);
        const res = await host.read(ADMIN_PAGE);
        expect({ status: res.status, code: res.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(ADMIN_BODY);
        // CONTROL: the holder of the vendor's gate reads it.
        const holder = makeHost({
            baseBooks: [adminManual({ permissionSet: ADMIN_SET })], baseDocs: [adminDoc()], permissionSets: [ADMIN_SET],
        });
        expect((await holder.read(ADMIN_PAGE)).status).toBe(200);
    });

    it('a declared override of the vendor\'s page keeps the vendor manual\'s gate', async () => {
        const OVERRIDE_BODY = 'Our rewrite of the administration guide.';
        const rig = (permissionSets: string[]) => makeHost({
            baseBooks: [adminManual({ permissionSet: ADMIN_SET })],
            baseDocs: [adminDoc()],
            pairDocs: [adminDoc({ content: OVERRIDE_BODY, overrides: { ...DECLARATION } })],
            permissionSets,
        });
        const member = rig([]);
        // The list serves the override as the vendor's own page.
        expect((await member.listed('doc', ADMIN_PAGE)).map((d) => d._packageId)).toEqual([BASE]);
        const res = await member.read(ADMIN_PAGE);
        expect({ status: res.status, code: res.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(OVERRIDE_BODY);
        // CONTROL: the holder reads the override.
        const holder = await rig([ADMIN_SET]).read(ADMIN_PAGE);
        expect(holder.status).toBe(200);
        expect(JSON.stringify(holder.body)).toContain(OVERRIDE_BODY);
    });

    describe('an undeclared pair page under the vendor\'s public book', () => {
        const pairDoc = { name: PAIR_PAGE, label: 'Tips', content: PAIR_BODY };
        const publicBook = (group: Record<string, unknown>) => ({
            name: 'helpdesk_help', label: 'Help', audience: 'public', groups: [{ key: 'help', label: 'Help', ...group }],
        });

        it('the vendor\'s public rule does not reach it, and an anonymous reader is refused it', async () => {
            const host = makeHost({
                baseBooks: [publicBook({ include: 'helpdesk_*' })], baseDocs: [], pairDocs: [pairDoc], anonymous: true,
            });
            expect((await host.listed('doc', PAIR_PAGE)).map((d) => d._packageId)).toEqual([PAIR]);
            const res = await host.read(PAIR_PAGE);
            expect({ status: res.status, code: res.code }).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
            expect(JSON.stringify(res.body ?? null)).not.toContain(PAIR_BODY);
        });

        it('the vendor\'s public pin lists it without publishing it: anonymous refused, a member reads it', async () => {
            const book = publicBook({ pages: [PAIR_PAGE] });
            const anonymous = await makeHost({ baseBooks: [book], baseDocs: [], pairDocs: [pairDoc], anonymous: true }).read(PAIR_PAGE);
            expect({ status: anonymous.status, code: anonymous.code }).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
            expect(JSON.stringify(anonymous.body ?? null)).not.toContain(PAIR_BODY);
            const member = await makeHost({ baseBooks: [book], baseDocs: [], pairDocs: [pairDoc] }).read(PAIR_PAGE);
            expect(member.status).toBe(200);
            expect(JSON.stringify(member.body)).toContain(PAIR_BODY);
        });
    });
});
