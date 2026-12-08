// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [ADR-0046 §6.7] A book's audience claim reaches only the doc it resolves to.
 *
 * A doc is the envelope a read serves: its owning package and its name. A
 * package book's claim reaches that package's doc; the environment's own doc
 * of the same name keeps its own audience — `org` when no environment book
 * claims it, its own book's gate when one does. Pinned on every
 * audience-gated docs door of `RestServer`, over a store that lists both docs
 * of the name, each under its own envelope:
 *
 *   alpha_manual  (package com.qa.alpha)  pins shared_doc  → alpha's doc
 *   env_manual    (no package)            pins shared_doc  → the environment's doc
 *
 * the plain read (bare and `?package=`), the `/meta/doc` list, the book tree
 * and the app-nav `doc` arm. CONTROL: alpha's own doc reads as its book says.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock: `RestServer` reaches
// `@objectstack/objectql` only through dynamic imports (check:test-source-alias).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling nav-gate tests).
import { RestServer } from './rest-server.js';

const ALPHA = 'com.qa.alpha';
const NAME = 'shared_doc';
const ALPHA_BODY = 'The alpha package guide.';
const ENV_BODY = 'The environment runbook.';

const ALPHA_DOC = { name: NAME, label: 'alpha doc', content: ALPHA_BODY, _packageId: ALPHA };
const ENV_DOC = { name: NAME, label: 'environment doc', content: ENV_BODY };

const alphaManual = (audience: unknown) => ({
    name: 'alpha_manual', label: 'Alpha manual', audience, _packageId: ALPHA,
    groups: [{ key: 'start', label: 'Start', pages: [NAME] }],
});
const envManual = (audience: unknown) => ({
    name: 'env_manual', label: 'Environment manual', audience,
    groups: [{ key: 'ops', label: 'Ops', pages: [NAME] }],
});
const APP = {
    name: 'probe_app', label: 'Probe',
    navigation: [{ id: 'nav_shared', type: 'doc', label: 'Shared', doc: NAME }],
};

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
const singular = (type: unknown): string => String(type ?? '').replace(/s$/, '');

interface SetupOpts {
    books: any[];
    /** Every doc the store holds; the bare address serves the environment's own where there is one. */
    docs: any[];
    /** No resolved session at all. */
    anonymous?: boolean;
}

function setup(opts: SetupOpts) {
    const byType: Record<string, any[]> = { app: [APP], book: opts.books, doc: opts.docs };
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => clone(byType[singular(type)] ?? [])),
        getMetaItem: vi.fn(async ({ type, name, packageId }: any) => {
            const named = (byType[singular(type)] ?? []).filter((i: any) => i.name === name);
            const found = packageId
                ? named.find((i: any) => i._packageId === packageId)
                : named.find((i: any) => !i._packageId) ?? named[0];
            return { type: singular(type), name, item: found ? clone(found) : undefined, lock: 'none', editable: true, deletable: true, resettable: false };
        }),
        findData: vi.fn().mockResolvedValue([]),
    };
    const rest: any = new RestServer(createMockServer() as any, protocol, {} as any);
    if (!opts.anonymous) {
        rest.resolveExecCtx = async () => ({ userId: 'u_member', systemPermissions: [] });
        // A member outside every gate.
        rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => ['member_default'] });
    }
    rest.registerRoutes();
    return rest;
}

async function call(rest: any, path: string, params: Record<string, string>, query: Record<string, string> = {}) {
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta${path}`);
    if (!route) throw new Error(`GET /meta${path} not registered`);
    const res = makeRes();
    await route.handler({ method: 'GET', params, query, body: {}, headers: {} }, res);
    return res;
}
const readDoc = (rest: any, query: Record<string, string> = {}) => call(rest, '/:type/:name', { type: 'doc', name: NAME }, query);
const listDocs = (rest: any) => call(rest, '/:type', { type: 'doc' }, { include: 'content' });
const bookTree = (rest: any, name: string) => call(rest, '/book/:name/tree', { name });
const listApps = (rest: any) => call(rest, '/:type', { type: 'app' });
const getApp = (rest: any) => call(rest, '/:type/:name', { type: 'app', name: APP.name });

/** The ADR-0112 minimum: the status and the machine code, never the prose. */
const envelope = (res: any) => ({ status: res.statusCode, code: res.body?.code ?? res.body?.error?.code });
const items = (body: any): any[] => (Array.isArray(body) ? body : (body?.items ?? []));
const listedLabels = (body: any): string[] => items(body).filter((d: any) => d?.name === NAME).map((d: any) => d.label);
const treeLabels = (body: any): string[] =>
    (body?.groups ?? []).flatMap((g: any) => (g.entries ?? []).map((e: any) => e.label));
const navDocs = (app: any): string[] =>
    (app?.navigation ?? []).filter((e: any) => e?.type === 'doc').map((e: any) => e.doc);

const ORDERS = [
    { order: 'package doc listed first', docs: [ALPHA_DOC, ENV_DOC] },
    { order: 'environment doc listed first', docs: [ENV_DOC, ALPHA_DOC] },
];

describe.each(ORDERS)('a package book\'s public claim reaches only its own package\'s doc ($order)', ({ docs }) => {
    const anonymous = () => setup({ books: [alphaManual('public')], docs, anonymous: true });

    it('the plain read of the bare address refuses an anonymous caller the environment\'s doc', async () => {
        const res = await readDoc(anonymous());
        expect(envelope(res)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(ENV_BODY);
    });

    it('the doc list serves an anonymous caller the package\'s doc and not the environment\'s', async () => {
        const res = await listDocs(anonymous());
        expect([res.statusCode, listedLabels(res.body)]).toEqual([200, ['alpha doc']]);
        expect(JSON.stringify(res.body ?? null)).not.toContain(ENV_BODY);
    });

    it('the book tree lists the package\'s doc, never the environment\'s', async () => {
        const res = await bookTree(anonymous(), 'alpha_manual');
        expect([res.statusCode, treeLabels(res.body)]).toEqual([200, ['alpha doc']]);
    });

    it('CONTROL: the package\'s own doc, at its exact address, stays public', async () => {
        const res = await readDoc(anonymous(), { package: ALPHA });
        expect([res.statusCode, res.body?.item?.label]).toEqual([200, 'alpha doc']);
    });
});

describe.each(ORDERS)('an environment book\'s gate on its own doc is not opened by a package book claiming the name ($order)', ({ docs }) => {
    const member = () => setup({ books: [alphaManual('org'), envManual({ permissionSet: 'env_ops' })], docs });

    it('the plain read of the bare address refuses the member the environment\'s doc', async () => {
        const res = await readDoc(member());
        expect(envelope(res)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(ENV_BODY);
    });

    it('the doc list serves the member the package\'s doc and not the environment\'s', async () => {
        const res = await listDocs(member());
        expect([res.statusCode, listedLabels(res.body)]).toEqual([200, ['alpha doc']]);
        expect(JSON.stringify(res.body ?? null)).not.toContain(ENV_BODY);
    });

    it('the app nav drops the `doc` entry whose bare address serves the environment\'s doc, on the list and the by-name read', async () => {
        const rest = member();
        const listed = items((await listApps(rest)).body).find((a: any) => a?.name === APP.name);
        expect(navDocs(listed)).toEqual([]);
        expect(navDocs((await getApp(rest)).body?.item)).toEqual([]);
    });

    it('CONTROL: the package\'s own doc keeps its book\'s `org`, and its tree lists it', async () => {
        const rest = member();
        const res = await readDoc(rest, { package: ALPHA });
        expect([res.statusCode, res.body?.item?.label]).toEqual([200, 'alpha doc']);
        const tree = await bookTree(rest, 'alpha_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, ['alpha doc']]);
    });
});

describe('CONTROL: with no namesake, the package\'s doc reads as its book says on every door', () => {
    it('public to an anonymous caller at the bare address, in the list and in the tree', async () => {
        const rest = setup({ books: [alphaManual('public')], docs: [ALPHA_DOC], anonymous: true });
        expect([(await readDoc(rest)).statusCode, (await readDoc(rest)).body?.item?.label]).toEqual([200, 'alpha doc']);
        expect(listedLabels((await listDocs(rest)).body)).toEqual(['alpha doc']);
        expect(treeLabels((await bookTree(rest, 'alpha_manual')).body)).toEqual(['alpha doc']);
    });

    it('served to a member through the app nav', async () => {
        const rest = setup({ books: [alphaManual('org'), envManual({ permissionSet: 'env_ops' })], docs: [ALPHA_DOC] });
        // The environment book pins a name only the package holds: the package's doc carries both audiences.
        expect(navDocs((await getApp(rest)).body?.item)).toEqual([NAME]);
    });
});
