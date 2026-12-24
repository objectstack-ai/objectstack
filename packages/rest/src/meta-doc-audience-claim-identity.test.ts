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
 *
 * And with two packages holding the name, the list lists exactly the docs
 * their by-name reads serve, however the list read is narrowed.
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
    /** The permission sets the signed-in caller holds (default: a member outside every gate). */
    permissionSets?: string[];
    /** The apps the store lists (default: the one probe app). */
    apps?: any[];
}

function setup(opts: SetupOpts) {
    const byType: Record<string, any[]> = { app: opts.apps ?? [APP], book: opts.books, doc: opts.docs };
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        // A list read honours the scope and the names the route hands the store.
        getMetaItems: vi.fn(async ({ type, packageId, names }: any) => clone((byType[singular(type)] ?? [])
            .filter((i: any) => !packageId || i._packageId === packageId)
            .filter((i: any) => !Array.isArray(names) || names.includes(i.name)))),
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
        // A member outside every gate, unless the case names the sets held.
        const held = opts.permissionSets ?? ['member_default'];
        rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => held });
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
const bookTree = (rest: any, name: string, query: Record<string, string> = {}) => call(rest, '/book/:name/tree', { name }, query);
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

// ── One verdict per doc on every door, however the list is narrowed ─────────

const BETA = 'com.qa.beta';
const BETA_BODY = 'The beta package guide.';
const BETA_DOC = { name: NAME, label: 'beta doc', content: BETA_BODY, _packageId: BETA };

/** A package's book claiming the shared name in `form`. */
const packageManual = (pkg: string, name: string, form: 'pinned page' | 'include rule', audience: unknown) => ({
    name, label: name, audience, _packageId: pkg,
    groups: [form === 'pinned page' ? { key: 'start', label: 'Start', pages: [NAME] } : { key: 'start', label: 'Start', include: NAME }],
});

const DIRECTIONS = [
    {
        direction: 'public, anonymous caller',
        anonymous: true,
        books: (form: 'pinned page' | 'include rule') => [packageManual(ALPHA, 'alpha_manual', form, 'public')],
    },
    {
        direction: 'gated, member outside the gate',
        anonymous: false,
        books: (form: 'pinned page' | 'include rule') => [
            packageManual(ALPHA, 'alpha_manual', form, 'org'),
            packageManual(BETA, 'beta_manual', form, { permissionSet: 'beta_ops' }),
        ],
    },
];
const FORMS = ['pinned page', 'include rule'] as const;
const NARROWINGS: { narrowing: string; query: Record<string, string>; holds: string[] }[] = [
    { narrowing: 'no narrowing', query: {}, holds: [ALPHA, BETA] },
    { narrowing: 'scoped to the claiming package', query: { package: ALPHA }, holds: [ALPHA] },
    { narrowing: 'scoped to the other holder', query: { package: BETA }, holds: [BETA] },
    { narrowing: 'named', query: { names: NAME }, holds: [ALPHA, BETA] },
    { narrowing: 'scoped to the other holder and named', query: { package: BETA, names: NAME }, holds: [BETA] },
];
const LABEL_OF: Record<string, string> = { [ALPHA]: 'alpha doc', [BETA]: 'beta doc' };

describe.each(DIRECTIONS)('two packages hold one name ($direction): the list serves exactly what the by-name reads serve', ({ anonymous, books }) => {
    describe.each(FORMS)('the claiming book places the name by a %s', (form) => {
        const rig = () => setup({ books: books(form), docs: [ALPHA_DOC, BETA_DOC], anonymous });

        it('the by-name read serves the claiming package\'s doc and refuses the other holder\'s', async () => {
            const rest = rig();
            const alpha = await readDoc(rest, { package: ALPHA });
            expect([alpha.statusCode, alpha.body?.item?.label]).toEqual([200, 'alpha doc']);
            const beta = await readDoc(rest, { package: BETA });
            expect(envelope(beta)).toEqual(anonymous
                ? { status: 401, code: 'UNAUTHENTICATED' }
                : { status: 403, code: 'PERMISSION_DENIED' });
            expect(JSON.stringify(beta.body ?? null)).not.toContain(BETA_BODY);
        });

        it.each(NARROWINGS)('$narrowing: the list agrees with the by-name reads', async ({ query, holds }) => {
            const rest = rig();
            const servedByName: string[] = [];
            for (const pkg of holds) {
                if ((await readDoc(rest, { package: pkg })).statusCode === 200) servedByName.push(LABEL_OF[pkg]);
            }
            const res = await call(rest, '/:type', { type: 'doc' }, { include: 'content', ...query });
            expect([res.statusCode, listedLabels(res.body)]).toEqual([200, servedByName]);
            expect(servedByName).toEqual(holds.includes(ALPHA) ? ['alpha doc'] : []);
            expect(JSON.stringify(res.body ?? null)).not.toContain(BETA_BODY);
        });
    });
});

// ── A book's entries and pages read as the doc the book resolved ────────────

/** A package's book gated on `set`, pinning the shared name. */
const gatedManual = (pkg: string, name: string, set: string) => ({
    name, label: name, audience: { permissionSet: set }, _packageId: pkg,
    groups: [{ key: 'start', label: 'Start', pages: [NAME] }],
});
/** An `org` book of the alpha package that places the shared name in a group keyed `uncategorized`. */
const alphaShelf = (form: 'pinned page' | 'include rule') => ({
    name: 'alpha_shelf', label: 'Alpha shelf', audience: 'org', _packageId: ALPHA,
    groups: [form === 'pinned page'
        ? { key: 'uncategorized', label: 'Shelf', pages: [NAME] }
        : { key: 'uncategorized', label: 'Shelf', include: NAME }],
});
const ALPHA_BOOK_APP = {
    name: 'alpha_app', label: 'Alpha',
    navigation: [{ id: 'nav_alpha_book', type: 'doc', label: 'Alpha docs', book: ALPHA }],
};
const PLACEMENTS = [
    { placement: 'the implicit per-package book', book: ALPHA, shelf: undefined },
    { placement: 'a group keyed `uncategorized` (pinned page)', book: 'alpha_shelf', shelf: 'pinned page' as const },
    { placement: 'a group keyed `uncategorized` (include rule)', book: 'alpha_shelf', shelf: 'include rule' as const },
];

describe.each(PLACEMENTS)('two packages\' gated books claim one name: $placement places the alpha doc without claiming it', ({ book, shelf }) => {
    // Each package's doc carries its own package's gate; the name's union holds both gates.
    const rig = (permissionSets: string[]) => setup({
        books: [
            gatedManual(ALPHA, 'alpha_gate', 'alpha_ops'),
            gatedManual(BETA, 'beta_gate', 'beta_ops'),
            ...(shelf ? [alphaShelf(shelf)] : []),
        ],
        docs: [ALPHA_DOC, BETA_DOC],
        permissionSets,
        apps: [ALPHA_BOOK_APP],
    });

    it('the tree does not list the alpha doc to a holder of the other gate, and its read refuses them', async () => {
        const rest = rig(['beta_ops']);
        const tree = await bookTree(rest, book);
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, []]);
        expect(envelope(await readDoc(rest, { package: ALPHA }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    });

    it('CONTROL: a holder of the alpha gate sees the entry in the tree and reads it', async () => {
        const rest = rig(['alpha_ops']);
        const tree = await bookTree(rest, book);
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, ['alpha doc']]);
        const read = await readDoc(rest, { package: ALPHA });
        expect([read.statusCode, read.body?.item?.label]).toEqual([200, 'alpha doc']);
    });
});

describe('the app nav\'s `book` entry counts a page by the doc its book resolved', () => {
    const rig = (permissionSets: string[]) => setup({
        books: [gatedManual(ALPHA, 'alpha_gate', 'alpha_ops'), gatedManual(BETA, 'beta_gate', 'beta_ops')],
        docs: [ALPHA_DOC, BETA_DOC],
        permissionSets,
        apps: [ALPHA_BOOK_APP],
    });
    const navBooks = (app: any): string[] =>
        (app?.navigation ?? []).filter((e: any) => e?.type === 'doc').map((e: any) => e.book);
    const getAlphaApp = (rest: any) => call(rest, '/:type/:name', { type: 'app', name: ALPHA_BOOK_APP.name });

    it('the implicit per-package book whose only page refuses the caller is left out', async () => {
        expect(navBooks((await getAlphaApp(rig(['beta_ops']))).body?.item)).toEqual([]);
    });

    it('CONTROL: served to a holder of the gate on its page', async () => {
        expect(navBooks((await getAlphaApp(rig(['alpha_ops']))).body?.item)).toEqual([ALPHA]);
    });
});

// ── A book whose groups carry different package scopes ──────────────────────

/**
 * A public book of the alpha package whose first group is scoped to a package
 * that ships no doc of the shared name. The book's packages are judged as one
 * set, so the name is the book's own doc whatever order the groups come in,
 * and the environment's doc keeps its own audience on the tree and the list.
 */
const multiScopeManual = (order: 'non-holder group first' | 'own group first') => {
    const other = { key: 'beta', label: 'Beta', package: BETA, include: '*' };
    const own = { key: 'own', label: 'Own', include: '*' };
    return {
        name: 'alpha_manual', label: 'Alpha manual', audience: 'public', _packageId: ALPHA,
        groups: order === 'non-holder group first' ? [other, own] : [own, other],
    };
};
const groupLabels = (body: any): Record<string, string[]> =>
    Object.fromEntries((body?.groups ?? []).map((g: any) => [g.key, (g.entries ?? []).map((e: any) => e.label)]));
const GROUP_ORDERS = ['non-holder group first', 'own group first'] as const;

describe.each(ORDERS)('a book whose groups carry different package scopes reads the name as its own doc ($order)', ({ docs }) => {
    it.each(GROUP_ORDERS)('%s: the tree places the package\'s doc in its own group, for a member', async (order) => {
        const rest = setup({ books: [multiScopeManual(order)], docs });
        const res = await bookTree(rest, 'alpha_manual');
        expect([res.statusCode, groupLabels(res.body)]).toEqual([200, { beta: [], own: ['alpha doc'] }]);
    });

    it.each(GROUP_ORDERS)('%s: an anonymous caller\'s tree and list hold the package\'s doc and not the environment\'s', async (order) => {
        const rest = setup({ books: [multiScopeManual(order)], docs, anonymous: true });
        const tree = await bookTree(rest, 'alpha_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, ['alpha doc']]);
        const list = await listDocs(rest);
        expect([list.statusCode, listedLabels(list.body)]).toEqual([200, ['alpha doc']]);
        expect(JSON.stringify(list.body ?? null)).not.toContain(ENV_BODY);
    });
});

describe.each(ORDERS)('a package\'s implicit book that places the environment\'s doc reads it by its own audience ($order)', ({ docs }) => {
    const GAMMA = 'com.qa.gamma';
    const rig = (permissionSets: string[]) =>
        setup({ books: [alphaManual('org'), envManual({ permissionSet: 'env_ops' })], docs, permissionSets });

    it('the tree leaves the environment\'s doc out for a member outside its book\'s gate', async () => {
        const res = await bookTree(rig(['member_default']), GAMMA);
        expect([res.statusCode, treeLabels(res.body)]).toEqual([200, []]);
    });

    it('CONTROL: a holder of the environment book\'s gate sees it in the tree', async () => {
        const res = await bookTree(rig(['env_ops']), GAMMA);
        expect([res.statusCode, treeLabels(res.body)]).toEqual([200, ['environment doc']]);
    });
});

// ── A doc's audience is judged by the books of its own package ──────────────

/**
 * Package alpha gates its page on `alpha_ops`; package beta ships no doc of
 * that name, and its manual reaches the page in one of the ways a book can
 * place another package's doc. Beta's audience never judges alpha's page.
 */
const GATED_NAME = 'alpha_ops_guide';
const GATED_BODY = 'The alpha operations guide.';
const ALPHA_GATED_DOC = { name: GATED_NAME, label: 'alpha ops', content: GATED_BODY, group: 'shared', _packageId: ALPHA };
const alphaGate = {
    name: 'alpha_gate', label: 'Alpha gate', audience: { permissionSet: 'alpha_ops' }, _packageId: ALPHA,
    groups: [{ key: 'start', label: 'Start', pages: [GATED_NAME] }],
};
const betaReaching = (form: string, audience: unknown) => ({
    name: 'beta_manual', label: 'Beta manual', audience, _packageId: BETA,
    groups: [
        form === 'pinned page' ? { key: 'start', label: 'Start', pages: [GATED_NAME] }
            : form === 'group scoped to another package' ? { key: 'start', label: 'Start', package: ALPHA, include: '*' }
                : { key: 'shared', label: 'Shared' },
    ],
});
const REACH_FORMS = ['pinned page', 'group scoped to another package', 'explicit group placement'];
const readGated = (rest: any, query: Record<string, string> = {}) =>
    call(rest, '/:type/:name', { type: 'doc', name: GATED_NAME }, query);
const listedGated = (body: any): string[] => items(body).filter((d: any) => d?.name === GATED_NAME).map((d: any) => d.label);

describe.each(REACH_FORMS)('a doc\'s audience is judged by the books of its own package: another package\'s book reaches it by a %s', (form) => {
    it('a member outside the package\'s gate is refused the doc at both addresses, and the list leaves it out', async () => {
        const rest = setup({ books: [alphaGate, betaReaching(form, 'org')], docs: [ALPHA_GATED_DOC] });
        for (const query of [{}, { package: ALPHA }] as Record<string, string>[]) {
            const res = await readGated(rest, query);
            expect(envelope(res)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
            expect(JSON.stringify(res.body ?? null)).not.toContain(GATED_BODY);
        }
        const list = await call(rest, '/:type', { type: 'doc' }, { include: 'content' });
        expect([list.statusCode, listedGated(list.body)]).toEqual([200, []]);
        expect(JSON.stringify(list.body ?? null)).not.toContain(GATED_BODY);
        const tree = await bookTree(rest, 'beta_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, []]);
    });

    it('an anonymous caller is refused a package\'s doc another package\'s public book reaches', async () => {
        const rest = setup({ books: [betaReaching(form, 'public')], docs: [ALPHA_GATED_DOC], anonymous: true });
        const res = await readGated(rest, { package: ALPHA });
        expect(envelope(res)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
        const list = await call(rest, '/:type', { type: 'doc' }, { include: 'content' });
        expect(JSON.stringify(list.body ?? null)).not.toContain(GATED_BODY);
    });

    it('CONTROL: the holder of the package\'s gate reads it, and the other package\'s tree lists it to them', async () => {
        const rest = setup({ books: [alphaGate, betaReaching(form, 'org')], docs: [ALPHA_GATED_DOC], permissionSets: ['alpha_ops'] });
        const res = await readGated(rest, { package: ALPHA });
        expect([res.statusCode, res.body?.item?.label]).toEqual([200, 'alpha ops']);
        const tree = await bookTree(rest, 'beta_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, ['alpha ops']]);
    });
});

describe('a doc\'s audience is judged by the books of its own package: the environment\'s doc', () => {
    const ENV_GATED_DOC = { name: GATED_NAME, label: 'environment ops', content: GATED_BODY };
    const envGate = {
        name: 'env_gate', label: 'Environment gate', audience: { permissionSet: 'env_ops' },
        groups: [{ key: 'start', label: 'Start', pages: [GATED_NAME] }],
    };

    it('a package\'s public book does not open the environment\'s gated doc to a member', async () => {
        const rest = setup({ books: [envGate, betaReaching('pinned page', 'public')], docs: [ENV_GATED_DOC] });
        const res = await readGated(rest);
        expect(envelope(res)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(GATED_BODY);
    });

    it('CONTROL: an environment book still gates a package\'s doc it claims', async () => {
        const rest = setup({ books: [envGate], docs: [ALPHA_GATED_DOC] });
        expect(envelope(await readGated(rest, { package: ALPHA }))).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        const holder = setup({ books: [envGate], docs: [ALPHA_GATED_DOC], permissionSets: ['env_ops'] });
        expect((await readGated(holder, { package: ALPHA })).statusCode).toBe(200);
    });
});

/**
 * The environment's own page, bound to no package, that no environment book
 * claims: a package's public manual reaches it in each way a book can place a
 * page bound to no package. That manual is not one of the page's own books, so
 * the page keeps the `org` default on every door.
 */
const LOOSE_DOC = { name: GATED_NAME, label: 'environment ops', content: GATED_BODY, group: 'shared', tags: ['ops'] };
const betaPublicReaching = (form: string) => ({
    name: 'beta_manual', label: 'Beta manual', audience: 'public', _packageId: BETA,
    groups: [
        form === 'pinned page' ? { key: 'start', label: 'Start', pages: [GATED_NAME] }
            : form === 'name rule' ? { key: 'start', label: 'Start', include: 'alpha_*' }
                : form === 'tag rule' ? { key: 'start', label: 'Start', include: { tag: 'ops' } }
                    : { key: 'shared', label: 'Shared' },
    ],
});
const LOOSE_FORMS = ['pinned page', 'name rule', 'tag rule', 'explicit group placement'];

describe.each(LOOSE_FORMS)('a doc\'s audience is judged by its own books: a package\'s public book reaches the environment\'s unclaimed doc by a %s', (form) => {
    it('an anonymous caller is refused it at the bare address, and the list and the tree leave it out', async () => {
        const rest = setup({ books: [betaPublicReaching(form)], docs: [LOOSE_DOC], anonymous: true });
        const res = await readGated(rest);
        expect(envelope(res)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
        expect(JSON.stringify(res.body ?? null)).not.toContain(GATED_BODY);
        const list = await call(rest, '/:type', { type: 'doc' }, { include: 'content' });
        expect(listedGated(list.body)).toEqual([]);
        expect(JSON.stringify(list.body ?? null)).not.toContain(GATED_BODY);
        const tree = await bookTree(rest, 'beta_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, []]);
    });

    it('CONTROL: a signed-in member reads it, and the package\'s tree lists it to them', async () => {
        const rest = setup({ books: [betaPublicReaching(form)], docs: [LOOSE_DOC] });
        const res = await readGated(rest);
        expect([res.statusCode, res.body?.item?.label]).toEqual([200, 'environment ops']);
        const tree = await bookTree(rest, 'beta_manual');
        expect([tree.statusCode, treeLabels(tree.body)]).toEqual([200, ['environment ops']]);
    });
});

// ── A public book reaches only the docs it owns, or names ───────────────────

describe('a public book reaches only the docs it owns, or names, on every docs door', () => {
    const LOOSE_BODY = 'A note written in this environment.';
    // A doc bound to no package that the book's catch-all names, and another
    // package's doc whose own `group` names the book's group.
    const LOOSE_DOC = { name: 'env_note', label: 'environment note', content: LOOSE_BODY };
    const PLACED_DOC = { name: 'beta_note', label: 'beta note', content: BETA_BODY, group: 'start', _packageId: BETA };
    const reachingBook = {
        name: 'alpha_manual', label: 'Alpha manual', audience: 'public', _packageId: ALPHA,
        groups: [{ key: 'start', label: 'Start', include: '*' }],
    };
    const docs = [ALPHA_DOC, LOOSE_DOC, PLACED_DOC];
    const readNamed = (rest: any, name: string) => call(rest, '/:type/:name', { type: 'doc', name });

    it('an anonymous caller is served the book\'s own doc, and neither doc its rules name without owning', async () => {
        const rest = setup({ books: [reachingBook], docs, anonymous: true });
        expect(treeLabels((await bookTree(rest, 'alpha_manual')).body)).toEqual(['alpha doc']);
        const listed = items((await listDocs(rest)).body).map((d: any) => d.label);
        expect(listed).toEqual(['alpha doc']);
        for (const name of ['env_note', 'beta_note']) {
            const res = await readNamed(rest, name);
            expect([name, envelope(res)]).toEqual([name, { status: 401, code: 'UNAUTHENTICATED' }]);
            expect(JSON.stringify(res.body ?? null)).not.toMatch(/environment\. |beta package/);
        }
    });

    it('a signed-in member still reads each doc the book does not reach', async () => {
        const rest = setup({ books: [reachingBook], docs });
        for (const name of ['env_note', 'beta_note']) {
            const res = await readNamed(rest, name);
            expect([name, res.statusCode]).toEqual([name, 200]);
        }
    });

    it('the tree read tells the book\'s author which docs the book does not reach, once each', async () => {
        // The package's tests run with `OS_REST_LOG: silent`; this case reads the line.
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const rest = setup({ books: [{ ...reachingBook, name: 'alpha_reach_manual' }], docs, anonymous: true });
            await bookTree(rest, 'alpha_reach_manual');
            await bookTree(rest, 'alpha_reach_manual');
            const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("'alpha_reach_manual'"));
            expect(lines).toHaveLength(2);
            expect(lines.find((l) => l.includes("'env_note'"))).toMatch(/group 'start' names it by its rule.*pin/);
            expect(lines.find((l) => l.includes("'beta_note'"))).toMatch(/its own `group` names the book's group 'start'.*pin/);
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });

    it('the tree read tells each environment the process serves, and names it', async () => {
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const book = { ...reachingBook, name: 'alpha_env_manual' };
            for (const env of ['env_east', 'env_west', 'env_east']) {
                const rest = setup({ books: [book], docs, anonymous: true });
                rest.resolveRequestEnvironmentId = async () => env;
                await bookTree(rest, 'alpha_env_manual');
            }
            const lines = warn.mock.calls.map((c) => String(c[0]))
                .filter((l) => l.includes("'alpha_env_manual'") && l.includes("'env_note'"));
            expect(lines.map((l) => l.match(/environment '([a-z_]+)'/)?.[1])).toEqual(['env_east', 'env_west']);
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });

    it('pinning a doc\'s exact name lists it in the book without publishing it', async () => {
        const pinning = { ...reachingBook, groups: [{ key: 'start', label: 'Start', pages: [ALPHA_DOC.name, 'env_note', 'beta_note'] }] };
        const anonymous = setup({ books: [pinning], docs, anonymous: true });
        for (const name of ['env_note', 'beta_note']) {
            const res = await readNamed(anonymous, name);
            expect([name, envelope(res)]).toEqual([name, { status: 401, code: 'UNAUTHENTICATED' }]);
            expect(JSON.stringify(res.body ?? null)).not.toMatch(/environment\. |beta package/);
        }
        expect(treeLabels((await bookTree(anonymous, 'alpha_manual')).body)).toEqual(['alpha doc']);
        // CONTROL: a signed-in member reads both, and the tree lists them to them.
        const member = setup({ books: [pinning], docs });
        for (const name of ['env_note', 'beta_note']) {
            expect([name, (await readNamed(member, name)).statusCode]).toEqual([name, 200]);
        }
        expect(treeLabels((await bookTree(member, 'alpha_manual')).body)).toEqual(['alpha doc', 'environment note', 'beta note']);
    });

    it('the tree read tells the book\'s author which pinned docs it lists but does not open, once each', async () => {
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const pinning = {
                ...reachingBook, name: 'alpha_pin_manual',
                groups: [{ key: 'start', label: 'Start', pages: [ALPHA_DOC.name, 'env_note', 'beta_note'] }],
            };
            for (const anonymous of [true, false, true]) {
                await bookTree(setup({ books: [pinning], docs, anonymous }), 'alpha_pin_manual');
            }
            const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("'alpha_pin_manual'"));
            // One line per doc the book does not govern; its own doc is opened, so not named.
            expect(lines).toHaveLength(2);
            expect(lines.some((l) => l.includes(`'${ALPHA_DOC.name}'`))).toBe(false);
            for (const name of ['env_note', 'beta_note']) {
                expect(lines.find((l) => l.includes(`'${name}'`)))
                    .toMatch(/listed in public book .* but not opened by it.*governing books.*package menu.*declare an override/);
            }
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });
});

describe('the tree read tells a members book\'s author which docs it lists but does not open', () => {
    it('another package\'s gated doc an org book pins is named once, its own docs never', async () => {
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const book = { ...betaReaching('pinned page', 'org'), name: 'beta_org_manual' };
            for (let i = 0; i < 2; i++) {
                await bookTree(setup({ books: [alphaGate, book], docs: [ALPHA_GATED_DOC] }), 'beta_org_manual');
            }
            const lines = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("'beta_org_manual'"));
            expect(lines).toHaveLength(1);
            expect(lines[0]).toMatch(new RegExp(`doc '${GATED_NAME}' \\(package '${ALPHA}'\\) is listed in org book`));
            expect(lines[0]).toMatch(/a member outside its governing books' gate is refused it/);
            // CONTROL: where the doc's own package leaves it open, nothing is said.
            warn.mockClear();
            await bookTree(setup({ books: [{ ...book, name: 'beta_org_open' }], docs: [ALPHA_GATED_DOC] }), 'beta_org_open');
            expect(warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("'beta_org_open'"))).toEqual([]);
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });
});

/**
 * `?package=` picks the book and does nothing else (ADR-0048): one book's tree
 * is the same with and without it. A group's own `package` decides whose docs
 * it takes, and the audience is judged by every book, whichever way the book
 * was addressed.
 */
describe('the book tree is the same with and without the package that holds the book', () => {
    const BETA = 'com.qa.beta';
    const doc = (packageId: string | undefined, name: string, over: Record<string, unknown> = {}) =>
        ({ name, label: name, content: `body of ${name}`, ...(packageId ? { _packageId: packageId } : {}), ...over });
    const DOCS = [
        doc(ALPHA, 'alpha_guide'), doc(ALPHA, 'alpha_loose'),
        doc(BETA, 'beta_guide'), doc(BETA, 'beta_other'), doc(BETA, 'alpha_named_by_beta'),
        doc(undefined, 'env_page'),
    ];
    const gathering = (audience?: unknown) => ({
        name: 'gathering', label: 'Gathering', ...(audience ? { audience } : {}), _packageId: ALPHA,
        groups: [
            { key: 'own', label: 'Own', include: 'alpha_*' },
            { key: 'theirs', label: 'Theirs', include: 'beta_g*', package: BETA },
            { key: 'pinned', label: 'Pinned', pages: ['beta_other'], package: BETA },
        ],
    });
    const groupsOf = (body: any): Record<string, string[]> =>
        Object.fromEntries((body?.groups ?? []).map((g: any) => [g.key, g.entries.map((e: any) => e.doc)]));
    /** The one answer of both addresses, asserted equal. */
    async function bothWays(opts: SetupOpts, name = 'gathering', packageId = ALPHA) {
        const bare = await bookTree(setup(opts), name);
        const scoped = await bookTree(setup(opts), name, { package: packageId });
        expect([scoped.statusCode, scoped.body]).toEqual([bare.statusCode, bare.body]);
        return bare;
    }

    it('a cross-package `include` and a pinned page of another package are listed; the default rule stays in the book\'s package', async () => {
        const res = await bothWays({ books: [gathering()], docs: DOCS });
        expect(res.statusCode).toBe(200);
        const groups = groupsOf(res.body);
        expect(groups.own).toEqual(['alpha_guide', 'alpha_loose']);
        expect(groups.theirs).toEqual(['beta_guide']);
        expect(groups.pinned).toEqual(['beta_other']);
    });

    it('two packages\' books of one name: the package picks its own, each with its own docs', async () => {
        const manual = (packageId: string, label: string) => ({
            name: 'manual', label, _packageId: packageId, groups: [{ key: 'all', label: 'All', include: '*_guide' }],
        });
        const rest = setup({ books: [manual(ALPHA, 'A'), manual(BETA, 'B')], docs: DOCS });
        const read = async (packageId: string) => {
            const { body } = await bookTree(rest, 'manual', { package: packageId });
            return [body.label, groupsOf(body).all];
        };
        expect(await read(ALPHA)).toEqual(['A', ['alpha_guide']]);
        expect(await read(BETA)).toEqual(['B', ['beta_guide']]);
    });

    it('another package\'s gated doc is left out for a member outside its gate, and listed to its holder', async () => {
        const gate = {
            name: 'beta_gate', label: 'Beta', audience: { permissionSet: 'beta_ops' }, _packageId: BETA,
            groups: [{ key: 'g', label: 'G', pages: ['beta_guide'] }],
        };
        const books = [gathering(), gate];
        expect(groupsOf((await bothWays({ books, docs: DOCS })).body).theirs).toBeUndefined();
        expect(groupsOf((await bothWays({ books, docs: DOCS, permissionSets: ['beta_ops'] })).body).theirs).toEqual(['beta_guide']);
    });

    it('an environment book\'s gate on the package\'s own doc holds when the read names the package', async () => {
        const gate = {
            name: 'env_gate', label: 'Env', audience: { permissionSet: 'env_ops' },
            groups: [{ key: 'g', label: 'G', pages: ['alpha_guide'] }],
        };
        const books = [{ ...gathering(), groups: [{ key: 'own', label: 'Own', pages: ['alpha_loose'] }] }, gate];
        const outside = await bothWays({ books, docs: DOCS });
        expect(JSON.stringify(outside.body)).not.toContain('alpha_guide');
    });

    it('a public book opens none of another package\'s docs to an anonymous reader, named or not', async () => {
        const book = gathering('public');
        expect(groupsOf((await bothWays({ books: [book], docs: DOCS, anonymous: true })).body))
            .toEqual({ own: ['alpha_guide', 'alpha_loose'] });
        // CONTROL: their own package publishes the pinned one, and the entry opens.
        const published = {
            name: 'beta_public', label: 'Beta', audience: 'public', _packageId: BETA,
            groups: [{ key: 'g', label: 'G', pages: ['beta_other'] }],
        };
        expect(groupsOf((await bothWays({ books: [book, published], docs: DOCS, anonymous: true })).body))
            .toEqual({ own: ['alpha_guide', 'alpha_loose'], pinned: ['beta_other'] });
    });

    it('a group that matches no doc is served empty to a member nothing is withheld from, whatever other books are gated', async () => {
        const gated = (page: string) => ({
            name: 'beta_gate', label: 'Beta', audience: { permissionSet: 'beta_ops' }, _packageId: BETA,
            groups: [{ key: 'g', label: 'G', pages: [page] }],
        });
        const book = { ...gathering(), groups: [...gathering().groups, { key: 'none', label: 'None', include: 'alpha_old_*' }] };
        const elsewhere = [doc(BETA, 'beta_secret'), ...DOCS];
        expect(groupsOf((await bothWays({ books: [book, gated('beta_secret')], docs: elsewhere })).body)).toMatchObject({
            own: ['alpha_guide', 'alpha_loose'], theirs: ['beta_guide'], none: [],
        });
        // CONTROL: one entry of this book withheld, and every empty group goes, so none points at it.
        const narrowed = groupsOf((await bothWays({ books: [book, gated('beta_guide')], docs: elsewhere })).body);
        expect([narrowed.own, narrowed.theirs, narrowed.none]).toEqual([['alpha_guide', 'alpha_loose'], undefined, undefined]);
    });

    it('the book\'s own gate still refuses the whole tree', async () => {
        const res = await bothWays({ books: [gathering({ permissionSet: 'alpha_ops' })], docs: DOCS });
        expect(envelope(res)).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
        const anonymous = await bothWays({ books: [gathering()], docs: DOCS, anonymous: true });
        expect(envelope(anonymous)).toEqual({ status: 401, code: 'UNAUTHENTICATED' });
    });

    it('a doc placed in its own package\'s book is not reported as missing from a book that shares the group key', async () => {
        vi.stubEnv('OS_REST_LOG', 'warn');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const guides = (name: string, packageId: string, audience: string) => ({
                name, label: name, audience, _packageId: packageId, groups: [{ key: 'guides', label: 'Guides' }],
            });
            const books = [guides('alpha_shared_key', ALPHA, 'public'), guides('beta_shared_key', BETA, 'org')];
            const docs = [doc(BETA, 'beta_placed', { group: 'guides' })];
            const said = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("'beta_placed'"));
            for (const query of [{}, { package: ALPHA }] as Record<string, string>[]) {
                await bookTree(setup({ books, docs }), 'alpha_shared_key', query);
            }
            expect(said()).toEqual([]);
            // CONTROL: with no such group in its own package's books, the placement means this one.
            await bookTree(setup({ books: books.slice(0, 1), docs }), 'alpha_shared_key', { package: ALPHA });
            expect(said()).toHaveLength(1);
        } finally {
            warn.mockRestore();
            vi.unstubAllEnvs();
        }
    });
});
