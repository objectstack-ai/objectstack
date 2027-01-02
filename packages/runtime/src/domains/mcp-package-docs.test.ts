// Copyright (c) 2026 ObjectStack. Licensed under the Apache-2.0 license.

/**
 * [#35442] The HTTP MCP door's app-docs members (`search_package_docs` /
 * `read_package_doc`), driven through the bridge the real `/mcp` entry builds
 * for a caller, over a fixture package with two manual pages.
 *
 * - The maintainer's two questions reach the right pages: 「什么是回款」 (the
 *   client lifts 回款) finds the order-and-payment manual, and 「商机的审批流程」
 *   (商机, 审批) finds the opportunity stages-and-approval manual, each with the
 *   console address it opens at.
 * - One visibility rule, the `/meta/doc` docs-audience gate (ADR-0046 §6.7):
 *   a page only a `{ permissionSet }` manual claims is neither found nor read
 *   by a caller without that set, and is both for a holder — the control that
 *   it is a match at all.
 * - On an OAuth grant (ADR-0090 D10) the holdings are the delegating person's
 *   own, read by grant resolution in the token's organization: a holder finds
 *   and reads the page, a non-holder does not, a person who does not exist or
 *   holds no membership there holds no set, a set only the token's ceiling
 *   carries opens nothing, and a token whose scope does not reach the docs
 *   tools is carried no docs member at all.
 * - The address follows the Console's home-manual pick: the manual that claims
 *   the page, else the package's implicit manual (ADR-0046 §6.4).
 * - [#36854] A cited manual's name is served in the request's locale, as the
 *   `/meta/book` door serves it (`books.<name>.label`), its authored label
 *   when the bundle carries none.
 * - [#38445] A search that finds nothing answers `contents`: exactly the pages
 *   the caller may read, in the Console's manual order, each as a hit's
 *   address, within `package`, capped with `contentsTruncated`; the answer is
 *   the same with or without a page the caller cannot read. A search with a
 *   hit answers as it always did.
 * - [#38977, ruling 6942962369] A read naming no package answers the
 *   environment's own page of the name (no package) beside one or two apps
 *   shipping it, as `/meta/doc/:name` serves it; `package` still reads each
 *   app's page; with no such page two apps' name is refused, naming only the
 *   apps; a search hit for the environment's page reads back as that page.
 * - The door's twin for the tool layer is `packages/mcp/src/mcp-package-doc-tools-35442.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { MCP_AGENT_PERMISSION_SET_READ } from '@objectstack/spec/ai';
import { HttpDispatcher } from '../http-dispatcher.js';
import { resolveExecutionContext } from '../security/resolve-execution-context.js';
import { PACKAGE_DOC_CONTENTS_DEFAULT_MAX } from './mcp-package-docs.js';
import { bindCatalogFromTables } from '../security/security-catalog.testkit.js';
// Paid at collection, not inside a case's clock: the dispatcher's reach loads it lazily.
import '@objectstack/metadata';

const CRM = 'com.example.crm';
const HR = 'com.example.hr';

const BOOKS = [
    {
        name: 'crm_sales',
        slug: 'sales',
        label: 'Sales manuals',
        order: 1,
        _packageId: CRM,
        groups: [
            { key: 'orders', label: 'Orders', pages: ['crm_order_payment'] },
            { key: 'opportunities', label: 'Opportunities', pages: ['crm_opportunity_stages'] },
        ],
    },
    {
        name: 'crm_admin_book',
        slug: 'admin',
        label: 'Administration',
        order: 2,
        audience: { permissionSet: 'crm_admin' },
        _packageId: CRM,
        groups: [{ key: 'rules', label: 'Rules', pages: ['crm_commission_rules'] }],
    },
];

const DOCS = [
    {
        name: 'crm_order_payment',
        label: '订单与回款手册',
        description: '从下单到回款的全过程。',
        _packageId: CRM,
        content: '# 订单与回款手册\n\n## 订单\n\n订单在报价确认后生成。\n\n## 回款\n\n回款是客户按合同约定支付的款项，到账后登记回款记录。\n',
        translations: {
            en: { label: 'Orders and payments', content: '# Orders and payments\n\n## Payment collection\n\nA payment is money the customer pays under the contract.\n' },
        },
    },
    {
        name: 'crm_opportunity_stages',
        label: '商机——阶段、提醒与审批',
        _packageId: CRM,
        content: '# 商机——阶段、提醒与审批\n\n## 阶段\n\n商机按阶段推进。\n\n## 审批\n\n折扣超过 20% 的商机需经 opportunity_approval 审批。\n',
    },
    {
        name: 'crm_commission_rules',
        label: '佣金规则',
        _packageId: CRM,
        content: '# 佣金规则\n\n回款到账后计提佣金。\n',
    },
    {
        name: 'hr_leave',
        label: 'Leave',
        _packageId: HR,
        content: '# Leave\n\nLeave requests go through approval.\n',
    },
];

/**
 * [#36854] An i18n service double: a zh-CN bundle naming the sales manual (and
 * not the admin one), an empty `en` one, and `en` as the default.
 */
const i18nService = {
    getLocales: () => ['en', 'zh-CN'],
    getTranslations: (locale: string) => (locale === 'zh-CN'
        ? { books: { crm_sales: { label: '销售手册' } } }
        : locale === 'en' ? {} : undefined),
    getDefaultLocale: () => 'en',
};

/**
 * The grant rows behind the OAuth pins: `admin` holds `crm_admin` in `orgA`;
 * `u1` is a member of `orgA` holding it only in `orgB`; `ghost` has grant and
 * membership rows and no `sys_user` row.
 */
function grantQl() {
    const tables: Record<string, any[]> = {
        sys_user: [{ id: 'admin' }, { id: 'u1' }],
        sys_organization: [{ id: 'orgA' }, { id: 'orgB' }],
        sys_member: ['admin', 'u1', 'ghost'].map((user_id) => ({ user_id, organization_id: 'orgA', role: 'member' })),
        sys_user_permission_set: [
            { id: 'g1', user_id: 'admin', permission_set_id: 'ps_crm_admin', permission_set: 'crm_admin', organization_id: 'orgA' },
            { id: 'g2', user_id: 'ghost', permission_set_id: 'ps_crm_admin', permission_set: 'crm_admin', organization_id: 'orgA' },
            { id: 'g3', user_id: 'u1', permission_set_id: 'ps_crm_admin', permission_set: 'crm_admin', organization_id: 'orgB' },
        ],
        // `crm_admin` also grants the `crm.read_rules` capability a
        // `{ systemPermission }` manual reads (ADR-0046 §6.7).
        sys_permission_set: [{ id: 'ps_crm_admin', name: 'crm_admin', object_permissions: '{}', system_permissions: ['crm.read_rules'] }],
        sys_position: [], sys_position_permission_set: [], sys_user_position: [],
    };
    const match = (opts: any) => (row: any) => Object.entries(opts?.where ?? {}).every(([k, v]) =>
        v !== null && typeof v === 'object'
            ? (Array.isArray((v as any).$in) ? (v as any).$in.includes(row[k]) : true)
            : (v ?? null) === (row[k] ?? null));
    return bindCatalogFromTables({
        async find(object: string, opts: any) {
            const rows = (tables[object] ?? []).filter(match(opts));
            return typeof opts?.limit === 'number' ? rows.slice(0, opts.limit) : rows;
        },
        async findOne(object: string, opts: any) {
            return (tables[object] ?? []).find(match(opts)) ?? null;
        },
    }, tables);
}

/** The envelope the real `/mcp` identity door resolves for an OAuth token `person` consented to in `orgA`. */
async function oauthEnvelope(person: string, scopes: string[], ql = grantQl()) {
    return resolveExecutionContext({
        acceptOAuthAccessToken: true,
        getService: async (name: string) => name === 'auth'
            ? { verifyMcpAccessToken: async () => ({ userId: person, scopes, clientId: 'c1', organizationId: 'orgA' }) }
            : undefined,
        getQl: async () => ql,
        request: { headers: { authorization: 'Bearer a.b.c' } },
    } as never) as Promise<Record<string, unknown>>;
}

/**
 * A kernel over a protocol serving `items`, a security service, a data engine
 * (`grantQl`) and an `mcp` service that hands back the bridge. The security
 * fake answers the set names a context carries (`permissions`), as the real
 * resolver requests them with the baseline left out: an agent envelope's are
 * the token's scope-derived ceiling, a person's are their own.
 */
function kernelOver(items: { doc: any[]; book: any[] } | null) {
    const mcp: any = {
        lastOpts: undefined,
        handleHttpRequest: async (_req: Request, o: any) => {
            mcp.lastOpts = o;
            return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
        },
    };
    const protocol = items
        ? { getMetaItems: async ({ type }: { type: string }) => ({ type, items: (items as any)[type] ?? [] }) }
        : {};
    const security = { resolvePermissionSetNames: async (ctx: any) => [...(ctx?.permissions ?? [])] };
    const all: Record<string, any> = { protocol, security, mcp, objectql: grantQl(), i18n: i18nService };
    const get = (n: string) => all[n] ?? null;
    return { getService: get, getServiceAsync: async (n: string) => get(n), context: { getService: get } } as any;
}

/** A signed-in session's envelope carries the person's own sets: `admin` holds `crm_admin`. */
const session = (userId: string) => ({ userId, isSystem: false, permissions: userId === 'admin' ? ['crm_admin'] : [] });

/** The options the `/mcp` route hands the MCP runtime for this caller. */
async function servedFor(
    caller: string | Record<string, unknown>,
    items: { doc: any[]; book: any[] } | null = { doc: DOCS, book: BOOKS },
    headers: Record<string, string> = {},
) {
    const kernel = kernelOver(items);
    const dispatcher = new HttpDispatcher(kernel, undefined, { enforceProjectMembership: false });
    const res = await dispatcher.handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, {
        request: new Request('http://localhost/api/v1/mcp', {
            method: 'POST',
            headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers },
            body: '{}',
        }),
        response: {},
        environmentId: undefined,
        executionContext: typeof caller === 'string' ? session(caller) : caller,
    } as any);
    expect(res.response?.status, 'precondition: the MCP route must have been served').toBe(200);
    return kernel.getService('mcp').lastOpts;
}

async function bridgeFor(caller: string | Record<string, unknown>, items?: { doc: any[]; book: any[] } | null) {
    return (await servedFor(caller, items)).bridge;
}

/** The caps the tool layer sends (`PACKAGE_DOC_SEARCH_MAX_RESULTS`, `PACKAGE_DOC_CONTENTS_MAX_ENTRIES`). */
const MAX = { maxResults: 10, maxContents: 50 };

describe('[#35442] the maintainer\'s two questions reach the right manual pages', () => {
    it('「什么是回款」: 回款 finds the order-and-payment manual, with the address it opens at', async () => {
        const bridge = await bridgeFor('u1');
        const answer = await bridge.searchPackageDocs({ terms: ['回款'] }, MAX);
        expect(answer.results[0]).toMatchObject({
            name: 'crm_order_payment',
            package: CRM,
            title: '订单与回款手册',
            book: { name: 'crm_sales', label: 'Sales manuals' },
            url: `/_console/apps/${CRM}/docs/sales/crm_order_payment`,
            matchedOn: 'title',
            matchedTerms: ['回款'],
        });
        // [#47682] Asked for in Chinese: a request naming no language reads the app's default, `en` here.
        const page = await bridge.readPackageDoc({ name: 'crm_order_payment', locale: 'zh-CN' });
        expect(page.content).toContain('回款是客户按合同约定支付的款项');
        expect(page.url).toBe(`/_console/apps/${CRM}/docs/sales/crm_order_payment`);
    });

    it('「商机的审批流程」: 商机 and 审批 find the opportunity manual first, both terms matched', async () => {
        const bridge = await bridgeFor('u1');
        const answer = await bridge.searchPackageDocs({ terms: ['商机', '审批'] }, MAX);
        expect(answer.results[0]).toMatchObject({
            name: 'crm_opportunity_stages',
            title: '商机——阶段、提醒与审批',
            url: `/_console/apps/${CRM}/docs/sales/crm_opportunity_stages`,
            matchedTerms: ['商机', '审批'],
        });
        const page = await bridge.readPackageDoc({ name: 'crm_opportunity_stages' });
        expect(page.content).toContain('opportunity_approval');
    });
});

describe('[#35442] one visibility rule: the /meta/doc docs-audience gate', () => {
    it('a page only a permission-set manual claims is neither found nor read without the set', async () => {
        const bridge = await bridgeFor('u1');
        const names = (await bridge.searchPackageDocs({ terms: ['回款'] }, MAX)).results.map((r: any) => r.name);
        expect(names).toEqual(['crm_order_payment']);
        await expect(bridge.readPackageDoc({ name: 'crm_commission_rules' })).rejects.toMatchObject({
            code: 'RESOURCE_NOT_FOUND',
            status: 404,
        });
    });

    it('control: the holder of the set finds and reads it, addressed through the manual that claims it', async () => {
        const bridge = await bridgeFor('admin');
        const names = (await bridge.searchPackageDocs({ terms: ['回款'] }, MAX)).results.map((r: any) => r.name);
        expect(names).toEqual(expect.arrayContaining(['crm_order_payment', 'crm_commission_rules']));
        const page = await bridge.readPackageDoc({ name: 'crm_commission_rules' });
        expect(page.url).toBe(`/_console/apps/${CRM}/docs/admin/crm_commission_rules`);
    });
});

/** The page names a search for 回款 finds, and whether the restricted page reads. */
async function reach(bridge: any): Promise<{ found: string[]; reads: boolean }> {
    const found = (await bridge.searchPackageDocs({ terms: ['回款'] }, MAX)).results.map((r: any) => r.name).sort();
    const reads = await bridge.readPackageDoc({ name: 'crm_commission_rules' }).then(
        () => true,
        (e: any) => {
            expect(e).toMatchObject({ code: 'RESOURCE_NOT_FOUND', status: 404 });
            return false;
        },
    );
    return { found, reads };
}

const OPEN = { found: ['crm_commission_rules', 'crm_order_payment'], reads: true };
const CLOSED = { found: ['crm_order_payment'], reads: false };

describe('[#35584] on an OAuth grant the audience reads the delegating person\'s own holdings (ADR-0090 D10)', () => {
    it('precondition: the envelope is the agent acting for the person, its sets the token\'s ceiling', async () => {
        const ec = await oauthEnvelope('admin', ['data:read']);
        expect(ec).toMatchObject({ principalKind: 'agent', onBehalfOf: { userId: 'admin' }, tenantId: 'orgA', permissions: [MCP_AGENT_PERMISSION_SET_READ] });
    });

    // Edited in place: before ADR-0090 D10 was applied here the agent envelope's
    // ceiling was the caller, and this holder answered CLOSED.
    it('the holder of the set finds and reads the page, addressed through the manual that claims it', async () => {
        const bridge = await bridgeFor(await oauthEnvelope('admin', ['data:read']));
        expect(await reach(bridge)).toEqual(OPEN);
        expect((await bridge.readPackageDoc({ name: 'crm_commission_rules' })).url).toBe(`/_console/apps/${CRM}/docs/admin/crm_commission_rules`);
    });

    it('control: a person who does not hold the set in the token\'s organization neither finds nor reads it', async () => {
        expect(await reach(await bridgeFor(await oauthEnvelope('u1', ['data:read'])))).toEqual(CLOSED);
    });

    it('a token whose scope does not reach the docs tools is carried no docs member, whatever the person holds', async () => {
        const opts = await servedFor(await oauthEnvelope('admin', ['metadata:write', 'actions:execute']));
        expect(opts.toolOptions).toEqual({ grantedScopes: ['metadata:write', 'actions:execute'] });
        expect(opts.bridge.searchPackageDocs).toBeUndefined();
        expect(opts.bridge.readPackageDoc).toBeUndefined();
    });

    it('fails closed: a person with no user row, or with no membership in the request\'s organization, holds no set', async () => {
        const held = await oauthEnvelope('admin', ['data:read']);
        const ghost = { ...held, userId: 'ghost', onBehalfOf: { userId: 'ghost', principalKind: 'human' } };
        expect(await reach(await bridgeFor(ghost))).toEqual(CLOSED);
        // `u1` holds the set in orgB only, and is a member of orgA only.
        const outside = { ...(await oauthEnvelope('u1', ['data:read'])), tenantId: 'orgB' };
        expect(await reach(await bridgeFor(outside))).toEqual(CLOSED);
    });

    it('no union: a manual whose audience is a set only the token\'s ceiling carries stays closed', async () => {
        const books = [...BOOKS.slice(0, 1), { ...BOOKS[1], audience: { permissionSet: MCP_AGENT_PERMISSION_SET_READ } }];
        expect(await reach(await bridgeFor(await oauthEnvelope('admin', ['data:read']), { doc: DOCS, book: books }))).toEqual(CLOSED);
    });

    it('an AI service account keeps its own sets', async () => {
        const account = { userId: 'svc_bot', isSystem: false, principalKind: 'agent', positions: [], permissions: ['crm_admin'] };
        expect(await reach(await bridgeFor(account))).toEqual(OPEN);
    });
});

// [ADR-0046 §6.7] A `{ systemPermission }` manual: the same gate, read off the
// caller's capabilities — through whichever set grants them — and, on an OAuth
// grant, off the delegating person's, never the envelope's.
describe('a manual gated on a capability: found and read by its holders only', () => {
    const CAPABILITY_BOOKS = [BOOKS[0], { ...BOOKS[1], audience: { systemPermission: 'crm.read_rules' } }];
    const items = { doc: DOCS, book: CAPABILITY_BOOKS };
    const member = (systemPermissions: unknown) => ({ userId: 'u1', isSystem: false, permissions: [], systemPermissions });

    it('a session holding the capability finds and reads the page; one without it neither finds nor reads it', async () => {
        expect(await reach(await bridgeFor(member(['crm.read_rules']), items))).toEqual(OPEN);
        expect(await reach(await bridgeFor(member(['api.read']), items))).toEqual(CLOSED);
    });

    it('the capability is not a set: a session holding a SET named crm_admin, and no capability, stays closed', async () => {
        expect(await reach(await bridgeFor({ ...member([]), permissions: ['crm_admin'] }, items))).toEqual(CLOSED);
    });

    it('fails closed when the caller carries no capability list', async () => {
        expect(await reach(await bridgeFor({ userId: 'u1', isSystem: false, permissions: [] }, items))).toEqual(CLOSED);
    });

    it('an audience shape the gate does not know is judged, not skipped: neither found nor read', async () => {
        for (const audience of [{ role: 'crm_admin' }, 'crm_admin', {}]) {
            const unknown = { doc: DOCS, book: [BOOKS[0], { ...BOOKS[1], audience }] };
            expect(await reach(await bridgeFor('admin', unknown)), JSON.stringify(audience)).toEqual(CLOSED);
        }
    });

    it('OAuth: the delegating person\'s own grants decide — the holder opens it, a non-holder does not', async () => {
        expect(await reach(await bridgeFor(await oauthEnvelope('admin', ['data:read']), items))).toEqual(OPEN);
        expect(await reach(await bridgeFor(await oauthEnvelope('u1', ['data:read']), items))).toEqual(CLOSED);
    });

    it('OAuth, no union: the envelope carrying the capability opens nothing the person does not hold', async () => {
        const envelope = { ...(await oauthEnvelope('u1', ['data:read'])), systemPermissions: ['crm.read_rules'] };
        expect(await reach(await bridgeFor(envelope, items))).toEqual(CLOSED);
    });

    // A stored doc bound to no package carries no `_packageId`, and so is in
    // every package scope: a manual claiming by namespace leaves it alone, a
    // catch-all would gate it on the manual's capability.
    const LOOSE = { name: 'loose_payment_note', label: '回款备注', content: '# 回款备注\n\n回款登记后核对。\n' };
    const SETUP_MANUAL = (include: string) => ({
        name: 'setup_manual',
        slug: 'setup',
        label: 'Setup',
        audience: { systemPermission: 'setup.access' },
        _packageId: 'com.objectstack.setup',
        groups: [{ key: 'all', label: 'Documentation', include }],
    });
    const looseReach = async (include: string) => {
        const bridge = await bridgeFor(member(['api.read']), { doc: [...DOCS, LOOSE], book: [...BOOKS, SETUP_MANUAL(include)] });
        const found = (await bridge.searchPackageDocs({ terms: ['回款'] }, MAX)).results.map((r: any) => r.name);
        const reads = await bridge.readPackageDoc({ name: 'loose_payment_note' }).then(() => true, () => false);
        return { found: found.includes('loose_payment_note'), reads };
    };

    it('an unstamped doc no other manual claims stays found and read by a member beside a namespaced manual', async () => {
        expect(await looseReach('setup_*')).toEqual({ found: true, reads: true });
    });

    it('control: a catch-all manual would claim that doc and shut the member out', async () => {
        expect(await looseReach('*')).toEqual({ found: false, reads: false });
    });
});

describe('[#35442] search and read details', () => {
    it('a page no manual claims opens in its package\'s implicit manual; package narrows the search', async () => {
        const bridge = await bridgeFor('u1');
        const all = await bridge.searchPackageDocs({ terms: ['approval'] }, MAX);
        expect(all.results.map((r: any) => r.name)).toEqual(expect.arrayContaining(['hr_leave', 'crm_opportunity_stages']));
        const hr = await bridge.searchPackageDocs({ terms: ['approval'], package: HR }, MAX);
        expect(hr.results).toHaveLength(1);
        expect(hr.results[0]).toMatchObject({
            name: 'hr_leave',
            book: { name: HR },
            url: `/_console/apps/${HR}/docs/${HR}/hr_leave`,
            matchedOn: 'text',
        });
    });

    it('a term found only in a translation is reported in that locale, and read serves that translation', async () => {
        const bridge = await bridgeFor('u1');
        const answer = await bridge.searchPackageDocs({ terms: ['payment collection'] }, MAX);
        expect(answer.results[0]).toMatchObject({ name: 'crm_order_payment', matchedOn: 'heading', heading: 'Payment collection', locale: 'en' });
        const page = await bridge.readPackageDoc({ name: 'crm_order_payment', locale: 'en' });
        expect(page).toMatchObject({ title: 'Orders and payments', locale: 'en' });
        expect(page.content).toContain('money the customer pays');
    });

    it('the cap holds and says more matched; no term at all is refused', async () => {
        const bridge = await bridgeFor('u1');
        const capped = await bridge.searchPackageDocs({ terms: ['商机', '回款'] }, { ...MAX, maxResults: 1 });
        expect(capped.results).toHaveLength(1);
        expect(capped.truncated).toBe(true);
        await expect(bridge.searchPackageDocs({ terms: ['  '] }, MAX)).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
    });

    it('a name two packages ship is refused until package names one', async () => {
        const twin = { ...DOCS[3], _packageId: CRM };
        const bridge = await bridgeFor('u1', { doc: [...DOCS, twin], book: BOOKS });
        await expect(bridge.readPackageDoc({ name: 'hr_leave' })).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
        expect((await bridge.readPackageDoc({ name: 'hr_leave', package: HR })).package).toBe(HR);
    });

    it('a long-whitespace heading parses fast', async () => {
        const WIKI = 'com.example.wiki';
        const doc = { name: 'wiki_wide', _packageId: WIKI, content: `# a${' '.repeat(20_000)}b\n\nBody text.\n` };
        const bridge = await bridgeFor('u1', { doc: [doc], book: [] });
        const started = Date.now();
        const answer = await bridge.searchPackageDocs({ terms: ['body'] }, MAX);
        expect(Date.now() - started).toBeLessThan(1_000);
        expect(answer.results).toHaveLength(1);
        expect(answer.results[0].title.startsWith('a ')).toBe(true);
        expect(answer.results[0].title.endsWith(' b')).toBe(true);
        expect(answer.results[0].matchedOn).toBe('text');
    });

    it('a bare \'#\' line followed by text is not a heading', async () => {
        const WIKI = 'com.example.wiki';
        const doc = { name: 'wiki_bare', _packageId: WIKI, content: '#\nPlain words under no heading.\n' };
        const bridge = await bridgeFor('u1', { doc: [doc], book: [] });
        const answer = await bridge.searchPackageDocs({ terms: ['plain words'] }, MAX);
        expect(answer.results[0]).toMatchObject({ name: 'wiki_bare', title: 'wiki_bare', matchedOn: 'text' });
        expect(answer.results[0].heading).toBeUndefined();
        expect((await bridge.readPackageDoc({ name: 'wiki_bare' })).title).toBe('wiki_bare');
    });

    it('a host whose protocol has no list read carries neither member', async () => {
        const bridge = await bridgeFor('u1', null);
        expect(bridge.searchPackageDocs).toBeUndefined();
        expect(bridge.readPackageDoc).toBeUndefined();
    });
});

describe('[#36854] a cited manual\'s name is served in the request\'s locale', () => {
    const zh = { 'accept-language': 'zh-CN' };

    it('zh-CN: search and read both name the manual by its translated label', async () => {
        const bridge = (await servedFor('u1', undefined, zh)).bridge;
        const answer = await bridge.searchPackageDocs({ terms: ['回款'] }, MAX);
        expect(answer.results[0]).toMatchObject({
            name: 'crm_order_payment',
            book: { name: 'crm_sales', label: '销售手册' },
            url: `/_console/apps/${CRM}/docs/sales/crm_order_payment`,
        });
        const page = await bridge.readPackageDoc({ name: 'crm_order_payment' });
        expect(page.book).toEqual({ name: 'crm_sales', label: '销售手册' });
    });

    it('a manual the bundle does not name keeps its authored label; the address is unchanged', async () => {
        const bridge = (await servedFor('admin', undefined, zh)).bridge;
        const page = await bridge.readPackageDoc({ name: 'crm_commission_rules' });
        expect(page.book).toEqual({ name: 'crm_admin_book', label: 'Administration' });
        expect(page.url).toBe(`/_console/apps/${CRM}/docs/admin/crm_commission_rules`);
    });

    it('control: no locale on the request, or a read asking for en, serves the authored label', async () => {
        const plain = await bridgeFor('u1');
        expect((await plain.readPackageDoc({ name: 'crm_order_payment' })).book).toEqual({ name: 'crm_sales', label: 'Sales manuals' });
        const asked = (await servedFor('u1', undefined, zh)).bridge;
        const page = await asked.readPackageDoc({ name: 'crm_order_payment', locale: 'en' });
        expect(page).toMatchObject({ title: 'Orders and payments', locale: 'en', book: { name: 'crm_sales', label: 'Sales manuals' } });
    });
});

describe('[#38445] a search that finds nothing lists the pages the caller may read', () => {
    /** A term no page contains, in any text or translation. */
    const MISS = ['潜在客户'];
    const names = (answer: any) => answer.contents.map((c: any) => c.name);

    it('contents are exactly the readable pages, in manual order, each as the address a hit carries', async () => {
        // In the language the pages are authored in, so a hit's title and an entry's are one text.
        const bridge = (await servedFor('u1', undefined, { 'accept-language': 'zh-CN' })).bridge;
        const answer = await bridge.searchPackageDocs({ terms: MISS }, MAX);
        expect(answer).toMatchObject({ terms: MISS, results: [], truncated: false, contentsTruncated: false });
        // The sales manual (order 1) in its groups' order, then HR's implicit
        // manual; the admin manual's page is behind a set u1 does not hold.
        expect(names(answer)).toEqual(['crm_order_payment', 'crm_opportunity_stages', 'hr_leave']);
        for (const [entry, term] of [[answer.contents[0], '回款'], [answer.contents[2], 'Leave']] as const) {
            const hit = (await bridge.searchPackageDocs({ terms: [term] }, MAX)).results.find((r: any) => r.name === entry.name);
            const { matchedOn: _on, matchedTerms: _terms, heading: _heading, excerpt: _excerpt, locale: _locale, ...address } = hit;
            expect(entry).toStrictEqual(address);
        }
        expect(answer.contents[2]).toStrictEqual({
            name: 'hr_leave', package: HR, title: 'Leave', book: { name: HR, label: HR }, url: `/_console/apps/${HR}/docs/${HR}/hr_leave`,
        });
    });

    it('gate first: the answer is the same with and without a page the caller cannot read', async () => {
        const hidden = DOCS.find((d) => d.name === 'crm_commission_rules')!;
        const without = { doc: DOCS.filter((d) => d !== hidden), book: BOOKS };
        const tight = { ...MAX, maxContents: 3 };
        for (const opts of [MAX, tight]) {
            const withIt = await (await bridgeFor('u1')).searchPackageDocs({ terms: MISS }, opts);
            const withoutIt = await (await bridgeFor('u1', without)).searchPackageDocs({ terms: MISS }, opts);
            expect(withIt).toEqual(withoutIt);
            expect(withIt.contentsTruncated).toBe(false);
        }
        // Control: the hidden page is a real page, listed (and counted) for its holder.
        const admin = await (await bridgeFor('admin')).searchPackageDocs({ terms: MISS }, tight);
        expect(names(admin)).toEqual(['crm_order_payment', 'crm_opportunity_stages', 'crm_commission_rules']);
        expect(admin.contentsTruncated).toBe(true);
    });

    it('package scopes the contents', async () => {
        const answer = await (await bridgeFor('u1')).searchPackageDocs({ terms: MISS, package: HR }, MAX);
        expect(names(answer)).toEqual(['hr_leave']);
        const none = await (await bridgeFor('u1')).searchPackageDocs({ terms: MISS, package: 'com.example.none' }, MAX);
        expect(none).toEqual({ terms: MISS, results: [], truncated: false, contents: [], contentsTruncated: false });
    });

    it('over the cap: the first maxContents pages in manual order, and contentsTruncated', async () => {
        const WIKI = 'com.example.wiki';
        const many = Array.from({ length: 60 }, (_, i) => ({
            name: `wiki_page_${String(i).padStart(2, '0')}`, label: `Page ${i}`, order: 60 - i, _packageId: WIKI, content: `# Page ${i}\n`,
        }));
        const answer = await (await bridgeFor('u1', { doc: many, book: [] })).searchPackageDocs({ terms: MISS }, MAX);
        expect(answer.contents).toHaveLength(50);
        expect(answer.contentsTruncated).toBe(true);
        // The implicit manual lists its pages by `order`: page 59 (order 1) first.
        expect(answer.contents[0].name).toBe('wiki_page_59');
        expect(answer.contents[49].name).toBe('wiki_page_10');
    });

    it('a call without maxContents is capped all the same, at the tool\'s cap', async () => {
        // The same 50 as `PACKAGE_DOC_CONTENTS_MAX_ENTRIES` in `@objectstack/mcp`, pinned to 50 there too.
        expect(PACKAGE_DOC_CONTENTS_DEFAULT_MAX).toBe(50);
        const WIKI = 'com.example.wiki';
        const many = Array.from({ length: 60 }, (_, i) => ({ name: `wiki_p${i}`, label: `P${i}`, _packageId: WIKI, content: `# P${i}\n` }));
        const bridge = await bridgeFor('u1', { doc: many, book: [] });
        const answer = await bridge.searchPackageDocs({ terms: MISS }, { maxResults: 10 });
        expect(answer.contents).toHaveLength(PACKAGE_DOC_CONTENTS_DEFAULT_MAX);
        expect(answer.contentsTruncated).toBe(true);
    });

    it('manuals in display order, authored before implicit; pages with no package last', async () => {
        const OPS = 'com.example.ops';
        const books = [
            { name: 'ops_late', label: 'Alpha manual', order: 2, _packageId: OPS, groups: [{ key: 'g', label: 'G', include: 'ops_late_*' }] },
            { name: 'ops_early', label: 'Zulu manual', order: 1, _packageId: OPS, groups: [{ key: 'g', label: 'G', include: 'ops_early_*' }] },
        ];
        const docs = [
            { name: 'loose_note', label: 'Loose note', content: '# Loose note\n' },
            { name: 'ops_late_b', label: 'B', order: 2, _packageId: OPS, content: '# B\n' },
            { name: 'ops_late_a', label: 'A', order: 1, _packageId: OPS, content: '# A\n' },
            { name: 'ops_early_x', label: 'X', _packageId: OPS, content: '# X\n' },
            { name: 'hr_leave', label: 'Leave', _packageId: HR, content: '# Leave\n' },
        ];
        const answer = await (await bridgeFor('u1', { doc: docs, book: books })).searchPackageDocs({ terms: MISS }, MAX);
        expect(names(answer)).toEqual(['ops_early_x', 'ops_late_a', 'ops_late_b', 'hr_leave', 'loose_note']);
        expect(answer.contents[4]).toStrictEqual({ name: 'loose_note', title: 'Loose note' });
    });

    it('a page no manual of its package claims is listed under that package\'s first manual, after its claimed pages', async () => {
        const OPS = 'com.example.ops';
        const books = [{ name: 'ops_manual', label: 'Ops', _packageId: OPS, groups: [{ key: 'g', label: 'G', pages: ['ops_b'] }] }];
        const docs = [
            { name: 'ops_a', label: 'A', _packageId: OPS, content: '# A\n' },
            { name: 'ops_b', label: 'B', _packageId: OPS, content: '# B\n' },
        ];
        const answer = await (await bridgeFor('u1', { doc: docs, book: books })).searchPackageDocs({ terms: MISS }, MAX);
        expect(names(answer)).toEqual(['ops_b', 'ops_a']);
        expect(answer.contents[1]).toMatchObject({ name: 'ops_a', book: { name: 'ops_manual' }, url: `/_console/apps/${OPS}/docs/ops_manual/ops_a` });
    });

    it('titles and manual names follow the request\'s locale, as read serves them', async () => {
        const bridge = (await servedFor('u1', undefined, { 'accept-language': 'zh-CN' })).bridge;
        const zh = await bridge.searchPackageDocs({ terms: ['不存在的词'] }, MAX);
        expect(zh.contents[0]).toMatchObject({ name: 'crm_order_payment', title: '订单与回款手册', book: { name: 'crm_sales', label: '销售手册' } });
        const en = (await servedFor('u1', undefined, { 'accept-language': 'en' })).bridge;
        const page = (await en.searchPackageDocs({ terms: ['不存在的词'] }, MAX)).contents[0];
        expect(page).toMatchObject({ name: 'crm_order_payment', title: 'Orders and payments' });
        expect(page.title).toBe((await en.readPackageDoc({ name: 'crm_order_payment' })).title);
    });

    it('a search with a hit answers exactly as before: no contents, no contentsTruncated', async () => {
        const answer = await (await bridgeFor('u1')).searchPackageDocs({ terms: ['回款'] }, MAX);
        expect(Object.keys(answer)).toEqual(['terms', 'results', 'truncated']);
        expect(answer).toStrictEqual({
            terms: ['回款'],
            results: [{
                name: 'crm_order_payment',
                package: CRM,
                title: '订单与回款手册',
                book: { name: 'crm_sales', label: 'Sales manuals' },
                url: `/_console/apps/${CRM}/docs/sales/crm_order_payment`,
                matchedOn: 'title',
                matchedTerms: ['回款'],
                excerpt: '从下单到回款的全过程。',
            }],
            truncated: false,
        });
    });
});

describe('[#38977] a name the environment\'s own page shares with apps: the environment\'s page answers first', () => {
    const SHARED = 'shared_doc';
    const entry = { name: SHARED, label: 'Our own page', content: '# Our own page\n\nWritten in this environment.\n' };
    const shipped = (pkg: string) => ({ name: SHARED, label: `${pkg} page`, _packageId: pkg, content: `# ${pkg} page\n\nShipped by ${pkg}.\n` });
    const ENTRY_READ = { name: SHARED, title: 'Our own page', content: entry.content };

    it.each([
        { cell: 'one app', holders: [CRM] },
        { cell: 'two apps', holders: [CRM, HR] },
    ])('$cell: a read naming no package answers the environment\'s page; `package` reads each app\'s own', async ({ holders }) => {
        // Listed after the apps' pages, as the `/meta/doc` list lists it.
        const bridge = await bridgeFor('u1', { doc: [...holders.map(shipped), entry], book: [] });
        expect(await bridge.readPackageDoc({ name: SHARED })).toStrictEqual(ENTRY_READ);
        for (const pkg of holders) {
            const read = await bridge.readPackageDoc({ name: SHARED, package: pkg });
            expect([read.package, read.title, read.content]).toEqual([pkg, `${pkg} page`, shipped(pkg).content]);
        }
    });

    it('the environment\'s page answers whatever order the list carries it in', async () => {
        const bridge = await bridgeFor('u1', { doc: [entry, shipped(CRM), shipped(HR)], book: [] });
        expect(await bridge.readPackageDoc({ name: SHARED })).toStrictEqual(ENTRY_READ);
    });

    it('CONTROL (no environment page): two apps\' name is refused until package names one, naming only the apps', async () => {
        const bridge = await bridgeFor('u1', { doc: [shipped(CRM), shipped(HR)], book: [] });
        const refused = await bridge.readPackageDoc({ name: SHARED }).then(() => undefined, (e: any) => e);
        expect([refused?.code, refused?.status]).toEqual(['VALIDATION_ERROR', 400]);
        expect(refused.message).toContain(`(${CRM}, ${HR})`);
        expect(refused.message).not.toContain('(none)');
    });

    it('CONTROL (no environment page): one app\'s page is read with no package, as before', async () => {
        const bridge = await bridgeFor('u1', { doc: [shipped(CRM)], book: [] });
        expect((await bridge.readPackageDoc({ name: SHARED })).package).toBe(CRM);
    });

    it('a search hit for the environment\'s page reads back as that page', async () => {
        const bridge = await bridgeFor('u1', { doc: [shipped(CRM), shipped(HR), entry], book: [] });
        const found = await bridge.searchPackageDocs({ terms: ['Written in this environment'] }, MAX);
        expect(found.results).toHaveLength(1);
        const [hit] = found.results;
        expect(hit).toMatchObject({ name: SHARED, title: 'Our own page' });
        expect(hit).not.toHaveProperty('package');
        expect(await bridge.readPackageDoc({ name: hit.name, ...(hit.package ? { package: hit.package } : {}) })).toStrictEqual(ENTRY_READ);
    });

    it('a page the named app does not ship is not found, and the refusal names no package-less placeholder', async () => {
        const bridge = await bridgeFor('u1', { doc: [shipped(CRM), entry], book: [] });
        const refused = await bridge.readPackageDoc({ name: SHARED, package: HR }).then(() => undefined, (e: any) => e);
        expect([refused?.code, refused?.status]).toEqual(['RESOURCE_NOT_FOUND', 404]);
        expect(refused.message).not.toContain('(none)');
    });
});

describe('a doc\'s audience is judged by the books of its own package', () => {
    /** An `org` manual of the HR package reaching the CRM package's gated page. */
    const hrReaching = (groups: any[]) => ({ name: 'hr_manual', label: 'HR', _packageId: HR, audience: 'org', groups });
    /** The CRM page filing itself into the HR manual's `filed` group by an explicit `doc.group`. */
    const FILED_DOCS = DOCS.map((d) => (d.name === 'crm_commission_rules' ? { ...d, group: 'filed' } : d));
    const FORMS: Array<[string, any[], any[]]> = [
        ['a pinned page', [{ key: 'rules', label: 'Rules', pages: ['crm_commission_rules'] }], DOCS],
        ['a group scoped to another package', [{ key: 'rules', label: 'Rules', package: CRM, include: 'crm_commission_*' }], DOCS],
        ['an explicit group placement', [{ key: 'filed', label: 'Filed' }], FILED_DOCS],
    ];

    it.each(FORMS)('another package\'s manual reaching the page by %s opens it to no one outside the gate', async (_, groups, docs) => {
        const bridge = await bridgeFor('u1', { doc: docs, book: [...BOOKS, hrReaching(groups)] });
        expect(await reach(bridge)).toEqual(CLOSED);
    });

    it.each(FORMS)('CONTROL (%s): the holder of the gate still finds and reads it', async (_, groups, docs) => {
        const bridge = await bridgeFor('admin', { doc: docs, book: [...BOOKS, hrReaching(groups)] });
        expect(await reach(bridge)).toEqual(OPEN);
    });
});
