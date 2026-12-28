// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#45077] The refusal of a manual speaks the reader's language.
 *
 * A reader refused a book or a doc read one of four English sentences whatever
 * the request's `Accept-Language` said. The gate now renders the operation
 * catalog's `docs_*_required` keys, as it renders `permission_denied`.
 *
 * Pinned, on `RestServer`'s real routes, for the four kinds of refusal (sign-in,
 * permission set, capability, either) on the three doors that answer them (the
 * book read, the book's tree, the doc read):
 *  - `Accept-Language: zh-CN` answers the catalog's Chinese sentence, an
 *    anonymous reader (who has no execution context) included;
 *  - no language answers the English bytes of before;
 *  - the status and the code are the same in both, and no sentence names the
 *    permission set or the capability (#41946).
 *
 * [#45429] And on the doors that read the item another way: `/published`,
 * `/layers` and `?layers=true`.
 */

import { describe, it, expect, vi } from 'vitest';
// Paid at collection, not inside a case's clock: `RestServer` reaches
// `@objectstack/objectql` only through dynamic imports (check:test-source-alias).
import '@objectstack/objectql';
// Explicit `.js` extension: NodeNext resolution (see the sibling nav-gate tests).
import { RestServer } from './rest-server.js';
import { createMetaItemReadGate } from './meta-item-read-gate.js';

const SIGN_IN = {
    en: 'This documentation requires sign-in',
    zh: '请先登录再阅读这份文档。',
};
const PERMISSION_SET = {
    en: 'This documentation is limited to holders of a permission set you do not have',
    zh: '只有拥有指定权限集的人才能阅读这份文档，您没有该权限集。',
};
const CAPABILITY = {
    en: 'This documentation is limited to holders of a capability you do not have',
    zh: '只有拥有指定能力的人才能阅读这份文档，您没有该能力。',
};
const EITHER = {
    en: 'This documentation is limited to holders of a permission set or a capability you do not have',
    zh: '只有拥有指定权限集或能力的人才能阅读这份文档，您没有该权限集或能力。',
};

const spine = (include: string) => [{ key: 'all', label: 'Documentation', include }];
const BOOKS = [
    { name: 'finance_manual', label: 'Finance', audience: { permissionSet: 'finance_team' }, _packageId: 'crm', groups: spine('finance_*') },
    { name: 'setup_manual', label: 'Setup', audience: { systemPermission: 'setup.access' }, _packageId: 'crm', groups: spine('setup_*') },
    // An audience shape this server does not know: refused, and no one kind explains it.
    { name: 'odd_manual', label: 'Odd', audience: { team: 'ops' }, _packageId: 'crm', groups: spine('odd_*') },
    // Both kinds claim `shared_*`: only the two together explain its refusal.
    { name: 'shared_by_set', label: 'Shared', audience: { permissionSet: 'finance_team' }, _packageId: 'crm', groups: spine('shared_*') },
    { name: 'shared_by_capability', label: 'Shared', audience: { systemPermission: 'setup.access' }, _packageId: 'crm', groups: spine('shared_*') },
];
const DOCS = ['finance_close', 'setup_overview', 'shared_guide']
    .map((name) => ({ name, label: name, content: `BODY OF ${name}`, _packageId: 'crm' }));

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));

function boot(context: Record<string, unknown> | undefined, i18n?: unknown) {
    const byType: Record<string, any[]> = { book: BOOKS, doc: DOCS };
    const singular = (type: unknown) => String(type ?? '').replace(/s$/, '');
    const find = (type: unknown, name: unknown) => (byType[singular(type)] ?? []).find((i) => i.name === name);
    const protocol: any = {
        getDiscovery: vi.fn().mockResolvedValue({ version: 'v0', routes: { data: '', metadata: '', ui: '', auth: '/auth' } }),
        getMetaTypes: vi.fn().mockResolvedValue([]),
        getMetaItems: vi.fn(async ({ type }: any) => clone(byType[singular(type)] ?? [])),
        getMetaItem: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            return { type: singular(type), name, item: found ? clone(found) : undefined };
        }),
        getMetaItemLayered: vi.fn(async ({ type, name }: any) => {
            const found = find(type, name);
            return { code: null, overlay: found ? clone(found) : null, effective: found ? clone(found) : null };
        }),
    };
    const server = {
        get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn(), patch: vi.fn(), use: vi.fn(),
        listen: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined),
    };
    const rest: any = new RestServer(server as any, protocol, {} as any);
    rest.resolveExecCtx = async () => context;
    rest.securityServiceProvider = async () => ({ resolvePermissionSetNames: async () => ['member_default'] });
    if (i18n) rest.resolveI18nService = async () => i18n;
    rest.registerRoutes();
    return rest;
}

const MEMBER = { userId: 'u1', systemPermissions: ['api.read'] };

async function get(rest: any, path: string, params: Record<string, string>, headers: Record<string, string>, query: Record<string, string> = {}) {
    const route = rest.getRoutes().find((r: any) => r.method === 'GET' && r.path === `/api/v1/meta${path}`);
    if (!route) throw new Error(`GET /meta${path} not registered`);
    const res: any = { statusCode: 200, body: undefined };
    res.status = vi.fn((c: number) => { res.statusCode = c; return res; });
    res.json = vi.fn((b: any) => { res.body = b; return res; });
    res.send = vi.fn(() => res);
    res.header = vi.fn(); res.setHeader = vi.fn(); res.write = vi.fn(); res.end = vi.fn();
    await route.handler({ method: 'GET', params, query, body: {}, headers }, res);
    return { status: res.statusCode, code: res.body?.code, message: res.body?.error };
}

type Door = 'book' | 'tree' | 'doc';
const read = (rest: any, door: Door, name: string, headers: Record<string, string>) => (door === 'tree'
    ? get(rest, '/book/:name/tree', { name }, headers)
    : get(rest, '/:type/:name', { type: door, name }, headers));

const KINDS: ReadonlyArray<{ kind: string; context: typeof MEMBER | undefined; status: number; code: string; text: { en: string; zh: string }; names: Record<Door, string> }> = [
    { kind: 'sign-in', context: undefined, status: 401, code: 'UNAUTHENTICATED', text: SIGN_IN, names: { book: 'finance_manual', tree: 'finance_manual', doc: 'finance_close' } },
    { kind: 'permission set', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', text: PERMISSION_SET, names: { book: 'finance_manual', tree: 'finance_manual', doc: 'finance_close' } },
    { kind: 'capability', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', text: CAPABILITY, names: { book: 'setup_manual', tree: 'setup_manual', doc: 'setup_overview' } },
    { kind: 'either', context: MEMBER, status: 403, code: 'PERMISSION_DENIED', text: EITHER, names: { book: 'odd_manual', tree: 'odd_manual', doc: 'shared_guide' } },
];

describe('[#45077] a refused manual says why in the language of the request', () => {
    for (const { kind, context, status, code, text, names } of KINDS) {
        for (const door of ['book', 'tree', 'doc'] as const) {
            it(`${kind}, ${door}: Chinese for Accept-Language zh-CN, the English bytes without a language`, async () => {
                const zh = await read(boot(context), door, names[door], { 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' });
                expect(zh).toEqual({ status, code, message: text.zh });
                expect(zh.message).not.toMatch(/finance_team|setup\.access/);

                expect(await read(boot(context), door, names[door], {})).toEqual({ status, code, message: text.en });
            });
        }
    }

    it('a language the catalog lacks reads English; a caller whose request names none reads their own', async () => {
        expect((await read(boot(undefined), 'doc', 'finance_close', { 'accept-language': 'ko-KR' })).message).toBe(SIGN_IN.en);
        expect((await read(boot({ ...MEMBER, locale: 'zh-CN' }), 'tree', 'finance_manual', {})).message).toBe(PERMISSION_SET.zh);
    });

    it('a deployment override wins, under `errors.`, for an anonymous reader too', async () => {
        const i18n = { t: (key: string, locale: string) => (key === 'errors.docs_sign_in_required' && locale === 'zh-CN' ? '请用公司账号登录。' : key) };
        expect((await read(boot(undefined, i18n), 'book', 'finance_manual', { 'accept-language': 'zh-CN' })).message).toBe('请用公司账号登录。');
        expect((await read(boot(MEMBER, i18n), 'book', 'finance_manual', { 'accept-language': 'zh-CN' })).message).toBe(PERMISSION_SET.zh);
    });

    it('a host whose language port throws still refuses, worded in the caller\'s language or English', async () => {
        const refusedBy = async (ctx: Record<string, unknown> | undefined) => {
            const sources = {
                resolveCaller: async () => ctx,
                resolveSecurityService: async () => undefined,
                requestLocale: () => { throw new Error('no request here'); },
            } as unknown as Parameters<typeof createMetaItemReadGate>[0];
            const judge = createMetaItemReadGate(sources, 'book', 'finance_manual', [BOOKS[0]], {} as Parameters<typeof createMetaItemReadGate>[4]);
            return judge(BOOKS[0]);
        };
        expect(await refusedBy(undefined)).toMatchObject({ kind: 'refuse', refusal: { status: 401, message: SIGN_IN.en } });
        expect(await refusedBy({ ...MEMBER, locale: 'zh-CN' })).toMatchObject({ kind: 'refuse', refusal: { status: 403, message: PERMISSION_SET.zh } });
    });
});

describe('[#45429] the other item doors word the refusal in the language of the request', () => {
    // `/published` and `/layers` answer an anonymous caller from the sign-in wall
    // in front of `/meta`, before this gate: only the `?layers=true` spelling of
    // the public item route reaches it without a session.
    const DOORS: ReadonlyArray<{ path: string; query: Record<string, string>; anonymous: boolean }> = [
        { path: '/:type/:name/published', query: {}, anonymous: false },
        { path: '/:type/:name/layers', query: {}, anonymous: false },
        { path: '/:type/:name', query: { layers: 'true' }, anonymous: true },
    ];
    for (const { path, query, anonymous } of DOORS) {
        for (const { kind, context, status, code, text, names } of KINDS) {
            if (context === undefined && !anonymous) continue;
            it(`${path} ${JSON.stringify(query)}, ${kind}: Chinese for zh-CN, the English bytes without a language`, async () => {
                for (const type of ['book', 'doc'] as const) {
                    const ask = (headers: Record<string, string>) =>
                        get(boot(context), path, { type, name: names[type] }, headers, query);
                    expect(await ask({ 'accept-language': 'zh-CN,zh;q=0.9' })).toEqual({ status, code, message: text.zh });
                    expect(await ask({})).toEqual({ status, code, message: text.en });
                }
            });
        }
    }
});
