// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#41946] A docs refusal names the KIND of gate that refused the reader.
 *
 * A `{ systemPermission }` book (the stock Setup manual, gated on
 * `setup.access`) opens for whoever holds that capability, through any of the
 * sets that grant it; telling its refused reader that "a permission set" is
 * missing names the wrong remedy. So each docs door — the book read, the book's
 * tree, the doc read — answers the `{ permissionSet }` gate with the
 * permission-set text and the `{ systemPermission }` gate with the capability
 * text, and a doc only the two kinds together explain with the text naming
 * both. Status and code are the same on every arm (`403 PERMISSION_DENIED`),
 * and no text names the set or the capability itself.
 *
 * Driven through `RestServer`'s real routes, over the shared read gate both
 * transports ask.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock: `RestServer` reaches
// `@objectstack/objectql` only through dynamic imports (check:test-source-alias).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling nav-gate tests).
import { RestServer } from './rest-server.js';

const SET_TEXT = 'This documentation is limited to holders of a permission set you do not have';
const CAPABILITY_TEXT = 'This documentation is limited to holders of a capability you do not have';
const EITHER_TEXT = 'This documentation is limited to holders of a permission set or a capability you do not have';

const SETUP_MANUAL = {
    name: 'setup_manual',
    label: 'Setup',
    audience: { systemPermission: 'setup.access' },
    _packageId: 'com.objectstack.setup',
    groups: [{ key: 'all', label: 'Documentation', include: 'setup_*' }],
};
const FINANCE_MANUAL = {
    name: 'finance_manual',
    label: 'Finance',
    audience: { permissionSet: 'finance_team' },
    _packageId: 'crm',
    groups: [{ key: 'all', label: 'Documentation', include: 'finance_*' }],
};
/** A second claim on `setup_overview`, by set: only a set AND the capability together explain its refusal. */
const SETUP_BY_SET = {
    name: 'setup_by_set',
    label: 'Setup (by set)',
    audience: { permissionSet: 'finance_team' },
    _packageId: 'com.objectstack.setup',
    groups: [{ key: 'all', label: 'Documentation', include: 'setup_*' }],
};
const DOCS = [
    { name: 'setup_overview', label: 'Setup overview', content: 'SETUP BODY', _packageId: 'com.objectstack.setup' },
    { name: 'finance_close', label: 'Month-end close', content: 'FINANCE BODY', _packageId: 'crm' },
];

function createMockServer() {
    return {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
}

function makeRes() {
    const res: any = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn(); res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    return res;
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** A signed-in member holding `member_default` and `api.read` — neither gate's token. */
function member(books: any[], held: { sets?: string[]; capabilities?: string[] } = {}) {
    const byType: Record<string, any[]> = { book: books, doc: DOCS };
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => clone(byType[String(type ?? '').replace(/s$/, '')] ?? [])),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const t = String(type ?? '').replace(/s$/, '');
            const found = (byType[t] ?? []).find((i: any) => i.name === name);
            return { type: t, name, item: found ? clone(found) : undefined };
        }),
        findData: vi.fn().mockResolvedValue([]),
    };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    rest.resolveExecCtx = async () => ({ userId: 'u1', systemPermissions: ['api.read', ...(held.capabilities ?? [])] });
    rest.securityServiceProvider = async () => ({
        resolvePermissionSetNames: vi.fn(async () => ['member_default', ...(held.sets ?? [])]),
    });
    rest.registerRoutes();
    return rest;
}

async function call(rest: any, path: string, params: Record<string, string>) {
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta${path}`);
    if (!route) throw new Error(`GET /meta${path} not registered`);
    const res = makeRes();
    await route.handler({ method: 'GET', params, query: {}, body: {}, headers: {} }, res);
    return res;
}
const readBook = (rest: any, name: string) => call(rest, '/:type/:name', { type: 'book', name });
const bookTree = (rest: any, name: string) => call(rest, '/book/:name/tree', { name });
const readDoc = (rest: any, name: string) => call(rest, '/:type/:name', { type: 'doc', name });

/** The ADR-0112 envelope plus the refusal's text — the text IS what this card pins. */
const refusal = (res: any) => ({
    status: res.statusCode,
    code: res.body?.code ?? res.body?.error?.code,
    message: res.body?.error?.message ?? res.body?.message ?? res.body?.error,
});

describe('#41946 a { systemPermission } gate refuses with the capability text', () => {
    const rest = () => member([SETUP_MANUAL, FINANCE_MANUAL]);

    it('GET /meta/book/setup_manual', async () => {
        expect(refusal(await readBook(rest(), 'setup_manual')))
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', message: CAPABILITY_TEXT });
    });

    it('GET /meta/book/setup_manual/tree', async () => {
        expect(refusal(await bookTree(rest(), 'setup_manual')))
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', message: CAPABILITY_TEXT });
    });

    it('GET /meta/doc/setup_overview — with a set-gated book in the same environment', async () => {
        expect(refusal(await readDoc(rest(), 'setup_overview')))
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', message: CAPABILITY_TEXT });
    });

    it('the capability token itself is named nowhere in the answer', async () => {
        for (const res of [await readBook(rest(), 'setup_manual'), await readDoc(rest(), 'setup_overview')]) {
            expect(JSON.stringify(res.body)).not.toContain('setup.access');
        }
    });
});

describe('#41946 a { permissionSet } gate keeps the permission-set text', () => {
    const rest = () => member([SETUP_MANUAL, FINANCE_MANUAL]);

    it('GET /meta/book/finance_manual and its tree', async () => {
        const want = { status: 403, code: 'PERMISSION_DENIED', message: SET_TEXT };
        expect(refusal(await readBook(rest(), 'finance_manual'))).toEqual(want);
        expect(refusal(await bookTree(rest(), 'finance_manual'))).toEqual(want);
    });

    it('GET /meta/doc/finance_close', async () => {
        expect(refusal(await readDoc(rest(), 'finance_close')))
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', message: SET_TEXT });
    });
});

describe('#41946 a doc both kinds claim names what the caller lacks', () => {
    const books = [SETUP_MANUAL, SETUP_BY_SET];

    it('lacking both: the text naming both', async () => {
        expect(refusal(await readDoc(member(books), 'setup_overview')))
            .toEqual({ status: 403, code: 'PERMISSION_DENIED', message: EITHER_TEXT });
    });

    it('the positive controls: either holding opens it (the claims are a union)', async () => {
        expect((await readDoc(member(books, { sets: ['finance_team'] }), 'setup_overview')).statusCode).toBe(200);
        expect((await readDoc(member(books, { capabilities: ['setup.access'] }), 'setup_overview')).statusCode).toBe(200);
    });
});
